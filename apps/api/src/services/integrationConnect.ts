import { Request, Response } from 'express';
import {
  IntegrationRecord,
  SlackLinkRecord,
  loadIntegrations,
  loadSlackLinks,
  loadUsers,
  saveIntegrations,
  saveSlackLinks,
} from '../models/store';
import { cacheIntegrationState } from './integrationSync';
import {
  IntegrationError,
  IntegrationProvider,
  encryptTokens,
  exchangeIntegrationCode,
  missingEnvFor,
  parseIntegrationState,
} from './integrations';
import { oauthResultPage } from './userService';

/**
 * Complete an integration OAuth callback: validate the signed state,
 * exchange the code at `redirectUri` (must match the authorize request),
 * persist encrypted tokens (+ Slack workspace link).
 *
 * Shared by /api/integrations/:provider/callback and, when the GitHub
 * integration reuses the sign-in OAuth app, /api/auth/github/callback —
 * that app's single registered callback, where the integration-marked
 * state routes here instead of to login.
 */
export async function handleIntegrationCallback(
  req: Request,
  res: Response,
  provider: IntegrationProvider,
  redirectUri: string,
  secret: string,
) {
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
    const tokens = await exchangeIntegrationCode(provider, code, redirectUri);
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
}
