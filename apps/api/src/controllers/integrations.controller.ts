import { Router, Request, Response } from 'express';
import { apiPublicUrl } from '../config/env';
import { AuthedRequest, requireAuth } from '../middleware/auth';
import { IntegrationRecord, SlackLinkRecord, User, loadIntegrationOptions, loadIntegrations, loadSlackLinkCodes, loadSlackLinks, loadUsers, saveIntegrationOptions, saveIntegrations, saveSlackLinkCodes, saveSlackLinks } from '../models/store';
import { getJwtSecret } from '../services/auth';
import { IntegrationOptions, optionsForUser, validateIntegrationOptions } from '../services/integrationOptions';
import { cacheIntegrationState, clearIntegrationCache, syncIntegration } from '../services/integrationSync';
import { INTEGRATION_PROVIDERS, INTEGRATION_STATE_TTL_MS, IntegrationError, IntegrationProvider, buildAuthorizeUrl, decryptTokens, encryptTokens, encryptionConfigured, ensureFreshTokens, exchangeIntegrationCode, listNotionDatabases, missingEnvFor, parseIntegrationState, resolveProvider, signIntegrationState } from '../services/integrations';
import { SLACK_LINK_CODE_MAX_ATTEMPTS, hashSlackLinkCode, normalizeSlackLinkCode } from '../services/slack';
import { broadcastTagsUpdated, broadcastTasksUpdated } from '../services/syncBroadcast';
import { oauthResultPage } from '../services/userService';
import { fail, isPlainObject } from '../utils/http';

const router = Router();

// --- Sync integrations (Calendar / Jira / Notion / GitHub / GitLab sync; Slack slash command; Confluence, Outlook connect-only) ---
// See integrations.ts for the framework, encryption and provider registry,
// README for per-provider app creation + redirect URIs.

function integrationCallbackUrl(req: Request, provider: IntegrationProvider): string {
  return `${apiPublicUrl(req)}/api/integrations/${provider.id}/callback`;
}

function integrationStatus(
  provider: IntegrationProvider,
  record: IntegrationRecord | undefined,
  slackLink: SlackLinkRecord | undefined,
  options: IntegrationOptions,
) {
  const missingEnv = missingEnvFor(provider);
  const configured = missingEnv.length === 0;
  const needsReconnect = record?.needsReconnect === true;
  return {
    provider: provider.id,
    id: provider.id,
    name: provider.name,
    configured,
    // A needs-reconnect account still has a stored record, so `connected`
    // stays true for existing clients; `status` / `needsReconnect` carry the
    // actionable state (prompt the user to reconnect).
    connected: Boolean(record) || Boolean(slackLink),
    needsReconnect,
    /** Sync imports tasks (Calendar, Jira, Notion, GitHub, GitLab). */
    implemented: provider.syncImplemented,
    syncImplemented: provider.syncImplemented,
    status: needsReconnect
      ? 'needs_reconnect'
      : record || slackLink
        ? 'connected'
        : configured
          ? 'not_connected'
          : 'not_configured',
    missingEnv,
    accountLabel: slackLink?.teamName ?? record?.accountLabel ?? null,
    connectedAt: slackLink?.connectedAt ?? record?.connectedAt ?? null,
    lastSyncAt: record?.lastSyncAt ?? null,
    lastSyncError: record?.lastSyncError ?? null,
    /** Provider API calls in the last sync attempt (cost estimate). */
    lastSyncApiCalls: record?.lastSyncApiCalls ?? null,
    /** Notion only: the database picked in Settings (null = not
     * picked yet; sync then asks the user to choose one). */
    notionDatabaseId: record?.notionDatabaseId ?? null,
    notionDatabaseName: record?.notionDatabaseName ?? null,
    /** Per-user options, always fully defaulted (integrationOptions.ts).
     * Kept on disconnect and settable before connecting. */
    options,
  };
}

/** One user's options for one provider, fully defaulted. */
async function userIntegrationOptions(
  userId: string,
  provider: IntegrationProvider,
): Promise<IntegrationOptions> {
  return optionsForUser(await loadIntegrationOptions(), userId, provider.id);
}

function integrationNotConfigured(res: Response, provider: IntegrationProvider) {
  const missingEnv = missingEnvFor(provider);
  return res.status(503).json({
    error:
      `${provider.name} integration is not configured. ` +
      `Set ${missingEnv.join(', ')} on the API service (see README).`,
    code: 'NOT_CONFIGURED',
    provider: provider.id,
    missingEnv,
  });
}

function unknownProvider(res: Response) {
  return res.status(404).json({
    error: 'Unknown integration provider.',
    code: 'UNKNOWN_PROVIDER',
    providers: INTEGRATION_PROVIDERS.map((provider) => provider.id),
  });
}

async function userIntegrationRecord(
  userId: string,
  provider: IntegrationProvider,
): Promise<IntegrationRecord | undefined> {
  const records = await loadIntegrations();
  return records.find((r) => r.userId === userId && r.provider === provider.id);
}

router.get('/api/integrations', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = req.user as User;
    const records = await loadIntegrations();
    const slackLinks = await loadSlackLinks();
    const slackLink = slackLinks.find((l) => l.userId === user.id);
    const optionRecords = await loadIntegrationOptions();
    return res.json({
      encryptionConfigured: encryptionConfigured(),
      integrations: INTEGRATION_PROVIDERS.map((provider) =>
        integrationStatus(
          provider,
          records.find((r) => r.userId === user.id && r.provider === provider.id),
          provider.id === 'slack' ? slackLink : undefined,
          optionsForUser(optionRecords, user.id, provider.id),
        ),
      ),
    });
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/api/integrations/:provider/connect',
  requireAuth,
  async (req: AuthedRequest, res, next) => {
    try {
      const provider = resolveProvider(req.params.provider);
      if (!provider) return unknownProvider(res);
      // Fail closed: no provider credentials or no encryption key
      // means no connect flow at all (tokens are never plaintext).
      if (missingEnvFor(provider).length) return integrationNotConfigured(res, provider);
      const secret = getJwtSecret();
      if (!secret) {
        return fail(res, 503, 'AUTH_NOT_CONFIGURED', 'JWT_SECRET is not configured.');
      }
      const user = req.user as User;
      const state = signIntegrationState({ userId: user.id, provider: provider.id }, secret);
      const redirectUri = integrationCallbackUrl(req, provider);
      return res.json({
        provider: provider.id,
        authUrl: buildAuthorizeUrl(provider, redirectUri, state),
        redirectUri,
        expiresInSeconds: INTEGRATION_STATE_TTL_MS / 1000,
      });
    } catch (err) {
      if (err instanceof IntegrationError) return fail(res, err.status, err.code, err.message);
      return next(err);
    }
  },
);

router.get('/api/integrations/:provider/callback', async (req, res, next) => {
  try {
    const provider = resolveProvider(req.params.provider);
    if (!provider) {
      return oauthResultPage(res, 404, 'Connection failed', 'Unknown integration provider.');
    }
    const secret = getJwtSecret();
    if (!secret) {
      return oauthResultPage(res, 503, 'Connection unavailable', 'Auth is not configured.');
    }
    const stateParam = typeof req.query.state === 'string' ? req.query.state : '';
    const state = stateParam ? parseIntegrationState(stateParam, secret) : null;
    if (!state || state.provider !== provider.id) {
      return oauthResultPage(
        res,
        400,
        'Connection failed',
        'This connection link is invalid or expired. You can close this tab and try again in YoloDay.',
      );
    }
    const providerError = typeof req.query.error === 'string' ? req.query.error : '';
    if (providerError) {
      return oauthResultPage(
        res,
        401,
        'Connection failed',
        `${provider.name} connection was cancelled or denied. You can close this tab and try again in YoloDay.`,
      );
    }
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    if (!code) {
      return oauthResultPage(
        res,
        400,
        'Connection failed',
        'Missing authorization code. You can close this tab and try again in YoloDay.',
      );
    }
    if (missingEnvFor(provider).length) {
      return oauthResultPage(
        res,
        503,
        'Connection unavailable',
        `${provider.name} integration is not configured on the server. You can close this tab.`,
      );
    }
    const users = await loadUsers();
    if (!users.some((u) => u.id === state.userId)) {
      return oauthResultPage(
        res,
        400,
        'Connection failed',
        'This account no longer exists. You can close this tab.',
      );
    }
    let encryptedTokens: string;
    let accountLabel: string | null;
    let connectedTokens;
    try {
      const tokens = await exchangeIntegrationCode(
        provider,
        code,
        integrationCallbackUrl(req, provider),
      );
      connectedTokens = tokens;
      encryptedTokens = encryptTokens(tokens); // throws without a valid key
      accountLabel = tokens.accountLabel;
    } catch (err) {
      if (err instanceof IntegrationError) {
        return oauthResultPage(res, err.status, 'Connection failed', err.message);
      }
      console.error(err);
      return oauthResultPage(
        res,
        502,
        'Connection failed',
        `Could not connect ${provider.name}. You can close this tab and try again in YoloDay.`,
      );
    }
    const records = await loadIntegrations();
    const now = new Date().toISOString();
    const existing = records.find(
      (r) => r.userId === state.userId && r.provider === provider.id,
    );
    let savedRecord: IntegrationRecord;
    if (existing) {
      existing.encryptedTokens = encryptedTokens;
      existing.accountLabel = accountLabel;
      existing.updatedAt = now;
      existing.lastSyncError = null;
      existing.needsReconnect = false;
      if (provider.id === 'notion') {
        // Reconnecting a different workspace invalidates the picked
        // database; same workspace keeps it.
        if (
          connectedTokens.notionWorkspaceId &&
          existing.notionWorkspaceId &&
          connectedTokens.notionWorkspaceId !== existing.notionWorkspaceId
        ) {
          existing.notionDatabaseId = null;
          existing.notionDatabaseName = null;
        }
        existing.notionWorkspaceId =
          connectedTokens.notionWorkspaceId ?? existing.notionWorkspaceId ?? null;
      }
      savedRecord = existing;
    } else {
      savedRecord = {
        id: `${state.userId}:${provider.id}`,
        userId: state.userId,
        provider: provider.id,
        encryptedTokens,
        accountLabel,
        connectedAt: now,
        updatedAt: now,
        lastSyncAt: null,
        lastSyncError: null,
        needsReconnect: false,
        lastSyncApiCalls: null,
        notionWorkspaceId: connectedTokens.notionWorkspaceId ?? null,
        notionDatabaseId: null,
        notionDatabaseName: null,
      };
      records.push(savedRecord);
    }
    await saveIntegrations();
    if (
      provider.id === 'slack' &&
      connectedTokens.slackTeamId &&
      connectedTokens.slackUserId
    ) {
      // Link the installing Slack member to this account; other
      // workspace members link by code from /yoloday (slack.ts).
      const links = await loadSlackLinks();
      const linkId = `${connectedTokens.slackTeamId}:${connectedTokens.slackUserId}`;
      const existingLink = links.find((l) => l.id === linkId);
      const linkRecord: SlackLinkRecord = {
        id: linkId,
        teamId: connectedTokens.slackTeamId,
        teamName: connectedTokens.slackTeamName ?? null,
        slackUserId: connectedTokens.slackUserId,
        userId: state.userId,
        encryptedBotToken: encryptedTokens,
        connectedAt: existingLink?.connectedAt ?? now,
        updatedAt: now,
        lastUsedAt: existingLink?.lastUsedAt ?? null,
      };
      if (existingLink) Object.assign(existingLink, linkRecord);
      else links.push(linkRecord);
      await saveSlackLinks();
    }
    await cacheIntegrationState(savedRecord, connectedTokens);
    return oauthResultPage(
      res,
      200,
      'Connected',
      `${provider.name} connected — you can close this tab.`,
    );
  } catch (err) {
    return next(err);
  }
});

router.delete(
  '/api/integrations/:provider',
  requireAuth,
  async (req: AuthedRequest, res, next) => {
    try {
      const provider = resolveProvider(req.params.provider);
      if (!provider) return unknownProvider(res);
      const user = req.user as User;
      const records = await loadIntegrations();
      const kept = records.filter(
        (r) => !(r.userId === user.id && r.provider === provider.id),
      );
      if (kept.length !== records.length) {
        records.length = 0;
        records.push(...kept);
        await saveIntegrations();
      }
      if (provider.id === 'slack') {
        const links = await loadSlackLinks();
        const keptLinks = links.filter((l) => l.userId !== user.id);
        if (keptLinks.length !== links.length) {
          links.length = 0;
          links.push(...keptLinks);
          await saveSlackLinks();
        }
      }
      await clearIntegrationCache(user.id, provider.id);
      // Idempotent: disconnecting a not-connected provider is a no-op.
      // Already-imported tasks are kept (they are the user's tasks now).
      return res.json({
        ok: true,
        integration: integrationStatus(
          provider,
          undefined,
          undefined,
          await userIntegrationOptions(user.id, provider),
        ),
      });
    } catch (err) {
      return next(err);
    }
  },
);


/**
 * PUT /api/integrations/:provider/options — partial merge, unknown keys
 * dropped, bad value is 400 INVALID_OPTIONS. Persisted even when not
 * connected, kept on disconnect; connect-only providers are a {} no-op.
 */
router.put(
  '/api/integrations/:provider/options',
  requireAuth,
  async (req: AuthedRequest, res, next) => {
    try {
      const provider = resolveProvider(req.params.provider);
      if (!provider) return unknownProvider(res);
      const user = req.user as User;
      const body = isPlainObject(req.body) ? req.body : {};
      if (!isPlainObject(body.options)) {
        return fail(
          res,
          400,
          'INVALID_OPTIONS',
          'options must be an object, e.g. { "options": { "includeDone": true } }.',
        );
      }
      const optionRecords = await loadIntegrationOptions();
      const current = optionsForUser(optionRecords, user.id, provider.id);
      const validated = validateIntegrationOptions(
        provider.id,
        body.options,
        current,
      );
      if (validated.error || !validated.options) {
        return res.status(400).json({
          error: validated.error ?? 'Invalid options.',
          code: 'INVALID_OPTIONS',
          provider: provider.id,
          options: current,
        });
      }
      const options = validated.options;
      const now = new Date().toISOString();
      const existing = optionRecords.find(
        (r) => r.userId === user.id && r.provider === provider.id,
      );
      if (existing) {
        existing.options = options as Record<string, unknown>;
        existing.updatedAt = now;
      } else {
        optionRecords.push({
          id: `${user.id}:${provider.id}`,
          userId: user.id,
          provider: provider.id,
          options: options as Record<string, unknown>,
          updatedAt: now,
        });
      }
      await saveIntegrationOptions();
      const record = await userIntegrationRecord(user.id, provider);
      const slackLink =
        provider.id === 'slack'
          ? (await loadSlackLinks()).find((l) => l.userId === user.id)
          : undefined;
      return res.json({
        ok: true,
        provider: provider.id,
        options,
        integration: integrationStatus(provider, record, slackLink, options),
      });
    } catch (err) {
      return next(err);
    }
  },
);


// Notion database picker: list databases shared with the connection, then
// store the user's pick on the integration record.
async function notionRecordOrFail(
  req: AuthedRequest,
  res: Response,
): Promise<{ provider: IntegrationProvider; record: IntegrationRecord } | null> {
  const provider = resolveProvider('notion') as IntegrationProvider;
  if (missingEnvFor(provider).length) {
    integrationNotConfigured(res, provider);
    return null;
  }
  const user = req.user as User;
  const record = await userIntegrationRecord(user.id, provider);
  if (!record) {
    res.status(409).json({
      error: 'Notion is not connected. Connect it first, then choose a database.',
      code: 'NOT_CONNECTED',
      provider: provider.id,
    });
    return null;
  }
  return { provider, record };
}

/**
 * Run `fn` with a fresh Notion access token: refresh on expiry, persist
 * rotated tokens before use, one forced refresh on 401 — the same contract
 * as sync (integrationSync.ts).
 */
async function withNotionToken<T>(
  provider: IntegrationProvider,
  record: IntegrationRecord,
  fn: (accessToken: string) => Promise<T>,
): Promise<T> {
  let tokens;
  try {
    tokens = decryptTokens(record.encryptedTokens);
  } catch {
    throw new IntegrationError(
      500,
      'INTEGRATION_TOKEN_INVALID',
      'Notion connection could not be read (encryption key changed?). Disconnect and reconnect Notion.',
    );
  }
  const persist = async (fresh: typeof tokens) => {
    record.encryptedTokens = encryptTokens(fresh);
    record.accountLabel = fresh.accountLabel;
    record.updatedAt = new Date().toISOString();
    await saveIntegrations();
    await cacheIntegrationState(record, fresh);
  };
  let fresh = await ensureFreshTokens(provider, tokens, false);
  if (fresh.changed) await persist(fresh.tokens);
  try {
    return await fn(fresh.tokens.accessToken);
  } catch (err) {
    if (
      err instanceof IntegrationError &&
      err.code === 'INTEGRATION_EXPIRED' &&
      fresh.tokens.refreshToken
    ) {
      fresh = await ensureFreshTokens(provider, fresh.tokens, true);
      if (fresh.changed) await persist(fresh.tokens);
      return fn(fresh.tokens.accessToken);
    }
    throw err;
  }
}

function notionRouteError(res: Response, err: unknown) {
  if (err instanceof IntegrationError) {
    return res.status(err.status).json({
      error: err.message,
      code: err.code,
      provider: 'notion',
      needsReconnect: err.needsReconnect,
    });
  }
  throw err;
}

router.get(
  '/api/integrations/notion/databases',
  requireAuth,
  async (req: AuthedRequest, res, next) => {
    try {
      const found = await notionRecordOrFail(req, res);
      if (!found) return;
      const databases = await withNotionToken(found.provider, found.record, (token) =>
        listNotionDatabases(token),
      );
      return res.json({
        ok: true,
        databases,
        selectedDatabaseId: found.record.notionDatabaseId ?? null,
        selectedDatabaseName: found.record.notionDatabaseName ?? null,
      });
    } catch (err) {
      try {
        return notionRouteError(res, err);
      } catch {
        return next(err);
      }
    }
  },
);

router.put(
  '/api/integrations/notion/database',
  requireAuth,
  async (req: AuthedRequest, res, next) => {
    try {
      const found = await notionRecordOrFail(req, res);
      if (!found) return;
      const databaseId =
        typeof req.body?.databaseId === 'string' ? req.body.databaseId.trim() : '';
      if (!databaseId || databaseId.length > 100) {
        return fail(res, 400, 'INVALID_DATABASE', 'Choose a Notion database.');
      }
      // Verify against the live list: the pick must be a database actually
      // shared with this connection, and the stored name comes from Notion,
      // not the client.
      const databases = await withNotionToken(found.provider, found.record, (token) =>
        listNotionDatabases(token),
      );
      const picked = databases.find((d) => d.id === databaseId);
      if (!picked) {
        return res.status(409).json({
          error:
            'That database is not shared with YoloDay. Reconnect Notion and select its page, then pick it again.',
          code: 'NOTION_NOT_SHARED',
          provider: 'notion',
        });
      }
      found.record.notionDatabaseId = picked.id;
      found.record.notionDatabaseName = picked.name;
      found.record.lastSyncError = null;
      found.record.updatedAt = new Date().toISOString();
      await saveIntegrations();
      return res.json({
        ok: true,
        database: picked,
        integration: integrationStatus(
          found.provider,
          found.record,
          undefined,
          await userIntegrationOptions(
            (req.user as User).id,
            found.provider,
          ),
        ),
      });
    } catch (err) {
      try {
        return notionRouteError(res, err);
      } catch {
        return next(err);
      }
    }
  },
);

router.post(
  '/api/integrations/:provider/sync',
  requireAuth,
  async (req: AuthedRequest, res, next) => {
    try {
      const provider = resolveProvider(req.params.provider);
      if (!provider) return unknownProvider(res);
      if (missingEnvFor(provider).length) return integrationNotConfigured(res, provider);
      if (!provider.syncImplemented) {
        return res.status(501).json({
          error:
            provider.id === 'slack'
              ? 'Slack has no sync — use /yoloday <task> in Slack to add tasks.'
              : `${provider.name} sync is not implemented yet. Connecting stores the account, but no items are imported.`,
          code: 'NOT_IMPLEMENTED',
          provider: provider.id,
        });
      }
      const user = req.user as User;
      const record = await userIntegrationRecord(user.id, provider);
      if (!record) {
        return res.status(409).json({
          error: `${provider.name} is not connected. Connect it first, then sync.`,
          code: 'NOT_CONNECTED',
          provider: provider.id,
        });
      }
      // Shared with the hourly scheduler (integrationSync.ts):
      // refresh-on-expiry, transient retry, needs-reconnect only on a revoked
      // grant, provider API-call counting, SSE broadcast.
      try {
        const result = await syncIntegration({
          user,
          provider,
          record,
          broadcast: broadcastTasksUpdated,
          broadcastTags: broadcastTagsUpdated,
        });
        return res.json({ ok: true, ...result });
      } catch (err) {
        if (err instanceof IntegrationError) {
          return res.status(err.status).json({
            error: err.message,
            code: err.code,
            provider: provider.id,
            needsReconnect: err.needsReconnect,
            providerApiCalls: record.lastSyncApiCalls ?? null,
          });
        }
        throw err;
      }
    } catch (err) {
      return next(err);
    }
  },
);



/**
 * POST /api/slack/link { code } — redeem the one-time code an unlinked
 * workspace member got from /yoloday, linking that Slack (team, user) to the
 * signed-in account.
 */
router.post('/api/slack/link', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const slack = resolveProvider('slack') as IntegrationProvider;
    if (missingEnvFor(slack).length) return integrationNotConfigured(res, slack);
    const user = req.user as User;
    const code = normalizeSlackLinkCode(isPlainObject(req.body) ? req.body.code : null);
    if (!code) {
      return fail(res, 400, 'INVALID_CODE', 'Enter the 8-character code from Slack (e.g. ABCD-2345).');
    }
    const codes = await loadSlackLinkCodes();
    const codeHash = hashSlackLinkCode(code);
    const record = codes.find((c) => c.codeHash === codeHash);
    if (!record || Date.parse(record.expiresAt) < Date.now()) {
      if (record) {
        codes.splice(codes.indexOf(record), 1);
        await saveSlackLinkCodes();
      }
      return fail(res, 400, 'INVALID_CODE', 'That code is invalid or expired. Run /yoloday in Slack to get a new one.');
    }
    record.attempts += 1;
    if (record.attempts > SLACK_LINK_CODE_MAX_ATTEMPTS) {
      codes.splice(codes.indexOf(record), 1);
      await saveSlackLinkCodes();
      return fail(res, 429, 'TOO_MANY_ATTEMPTS', 'Too many attempts. Run /yoloday in Slack to get a new code.');
    }
    // Single use: consume before linking.
    codes.splice(codes.indexOf(record), 1);
    await saveSlackLinkCodes();

    const links = await loadSlackLinks();
    // Reuse the workspace bot token from the installer's link when
    // available (slash replies don't need it; chat:write may later).
    const teamLink = links.find((l) => l.teamId === record.teamId && l.encryptedBotToken);
    const now = new Date().toISOString();
    const linkId = `${record.teamId}:${record.slackUserId}`;
    const existing = links.find((l) => l.id === linkId);
    const linkRecord: SlackLinkRecord = {
      id: linkId,
      teamId: record.teamId,
      teamName: record.teamName ?? teamLink?.teamName ?? null,
      slackUserId: record.slackUserId,
      userId: user.id,
      encryptedBotToken: teamLink?.encryptedBotToken ?? existing?.encryptedBotToken ?? null,
      connectedAt: existing?.connectedAt ?? now,
      updatedAt: now,
      lastUsedAt: existing?.lastUsedAt ?? null,
    };
    if (existing) Object.assign(existing, linkRecord);
    else links.push(linkRecord);
    await saveSlackLinks();
    return res.json({
      ok: true,
      integration: integrationStatus(
        slack,
        undefined,
        linkRecord,
        await userIntegrationOptions(user.id, slack),
      ),
    });
  } catch (err) {
    return next(err);
  }
});


export default router;
