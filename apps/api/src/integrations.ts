import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'crypto';
import {
  Task,
  todayInTimezone,
  timeInTimezone,
  zonedDayRange,
  isDateKey,
  isTimeKey,
} from './tasks';
import {
  GoogleCalendarIntegrationOptions,
  JiraIntegrationOptions,
  normalizeIntegrationOptions,
  NotionIntegrationOptions,
} from './integrationOptions';

// Per-user options (integrationOptions.ts): re-exported here so
// sync callers and smoke tests have one import surface.
export {
  defaultIntegrationOptions,
  normalizeIntegrationOptions,
  validateIntegrationOptions,
} from './integrationOptions';
export type {
  GoogleCalendarIntegrationOptions,
  IntegrationOptions,
  JiraIntegrationOptions,
  NotionIntegrationOptions,
  SlackIntegrationOptions,
} from './integrationOptions';

/**
 * Sync integrations framework.
 *
 * Providers: Google Calendar, Jira and Notion are fully implemented
 * (OAuth connect + sync importing items as tasks; Notion syncs the
 * database the user picks after connecting). Slack is a
 * multi-user slash-command integration (install + account linking
 * + signed /yoloday command — see slack.ts; no item sync).
 * Confluence, GitHub and Outlook are registered with
 * real OAuth connect (authorize URL + code exchange + encrypted
 * token storage) but no sync yet — sync returns 501 NOT_IMPLEMENTED,
 * never a fake success. A provider whose env is missing reports
 * `not_configured` and connect/sync return 503 NOT_CONFIGURED with
 * the exact missing env names.
 *
 * Tokens are stored AES-256-GCM encrypted (see store.ts
 * `integrations` collection / integrations.json) under
 * INTEGRATION_ENCRYPTION_KEY (32 bytes, hex or base64). Connecting
 * fails closed when the key is missing/invalid — tokens are never
 * stored in plaintext. Generate a key: `openssl rand -hex 32`.
 * Rotating the key invalidates stored tokens (users reconnect).
 *
 * Connect flow: POST /api/integrations/:provider/connect (Bearer)
 * returns { authUrl }; the client opens it in a browser; the
 * provider redirects to GET /api/integrations/:provider/callback
 * (the redirect URI to register — see README) carrying a signed,
 * 10-minute `state` that binds the flow to the account. The client
 * then polls GET /api/integrations until `connected: true` (the
 * auth-session poll is not reused: it hands out a JWT, which an
 * integration connect must never do).
 *
 * Sessions persist: Google (`access_type=offline` + `prompt=consent`),
 * Jira (`offline_access` scope) and Notion (refresh token in the
 * token response, rotating on refresh) return a refresh token,
 * stored encrypted alongside the access token. Sync refreshes an
 * expired/expiring access token automatically (persisting a rotated
 * refresh token when the provider issues one). Transient failures
 * (network, 408/429/5xx) retry with backoff and NEVER disconnect the
 * account; only a revoked/invalid refresh grant (`invalid_grant`)
 * marks it `needs_reconnect` (see integrationSync.ts). The hourly
 * background sync lives in integrationSync.ts; Redis caching of the
 * encrypted token payload is optional (redisCache.ts).
 *
 * Per-user options (integrationOptions.ts) shape each sync: Jira
 * JQL (assignee/project/done/order), Notion undated/done pages,
 * Calendar range/all-day, Slack default tag/date. Manual and
 * hourly syncs share syncIntegration, so both honour them.
 */

export type IntegrationProviderId =
  | 'google-calendar'
  | 'jira'
  | 'slack'
  | 'confluence'
  | 'notion'
  | 'github'
  | 'outlook';

export interface IntegrationProvider {
  id: IntegrationProviderId;
  name: string;
  /** True when sync imports tasks; false = connect-only for now. */
  syncImplemented: boolean;
  clientIdEnv: string;
  clientSecretEnv: string;
  /** Fallback env names (e.g. reuse the sign-in OAuth client). */
  clientIdFallbackEnv?: string;
  clientSecretFallbackEnv?: string;
  authorizeUrl: string;
  tokenUrl: string;
  scopes: string[];
  /** Extra authorize-query params (audience, access_type, ...). */
  authorizeParams?: Record<string, string>;
  /** How the token endpoint wants the request. */
  tokenStyle: 'form' | 'json' | 'basic-json';
  /** Sync providers that must return a refresh token at connect.
   * Notion is exempt: older public integrations may return only a
   * long-lived access token, which still persists encrypted. */
  refreshTokenRequired?: boolean;
  /** Whether the token request includes scope (Microsoft). */
  tokenIncludesScope?: boolean;
  /** Extra env that must be set before connect (Slack signing secret). */
  requiredEnv?: string[];
}

export const INTEGRATION_PROVIDERS: IntegrationProvider[] = [
  {
    id: 'google-calendar',
    name: 'Google Calendar',
    syncImplemented: true,
    clientIdEnv: 'GOOGLE_CALENDAR_CLIENT_ID',
    clientSecretEnv: 'GOOGLE_CALENDAR_CLIENT_SECRET',
    // Reuse the Google sign-in OAuth client when no calendar-specific
    // client is set (same client, calendar redirect URI added to it).
    clientIdFallbackEnv: 'GOOGLE_CLIENT_ID',
    clientSecretFallbackEnv: 'GOOGLE_CLIENT_SECRET',
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scopes: [
      'openid',
      'email',
      'https://www.googleapis.com/auth/calendar.readonly',
    ],
    authorizeParams: { access_type: 'offline', prompt: 'consent' },
    tokenStyle: 'form',
    refreshTokenRequired: true,
  },
  {
    id: 'jira',
    name: 'Jira',
    syncImplemented: true,
    clientIdEnv: 'JIRA_CLIENT_ID',
    clientSecretEnv: 'JIRA_CLIENT_SECRET',
    authorizeUrl: 'https://auth.atlassian.com/authorize',
    tokenUrl: 'https://auth.atlassian.com/oauth/token',
    scopes: ['read:jira-work', 'read:jira-user', 'offline_access'],
    authorizeParams: { audience: 'api.atlassian.com', prompt: 'consent' },
    tokenStyle: 'json',
    refreshTokenRequired: true,
  },
  {
    id: 'slack',
    name: 'Slack',
    syncImplemented: false,
    clientIdEnv: 'SLACK_CLIENT_ID',
    clientSecretEnv: 'SLACK_CLIENT_SECRET',
    authorizeUrl: 'https://slack.com/oauth/v2/authorize',
    tokenUrl: 'https://slack.com/api/oauth.v2.access',
    // Bot scopes: `commands` enables /yoloday; `chat:write` lets the
    // bot post confirmations later. No message-reading scopes — tasks
    // are only created from what a user explicitly types.
    scopes: ['commands', 'chat:write'],
    // Slash commands are verified with the signing secret; without
    // it Connect stays disabled rather than installing a broken app.
    requiredEnv: ['SLACK_SIGNING_SECRET'],
    tokenStyle: 'form',
  },
  {
    id: 'confluence',
    name: 'Confluence',
    syncImplemented: false,
    clientIdEnv: 'CONFLUENCE_CLIENT_ID',
    clientSecretEnv: 'CONFLUENCE_CLIENT_SECRET',
    authorizeUrl: 'https://auth.atlassian.com/authorize',
    tokenUrl: 'https://auth.atlassian.com/oauth/token',
    scopes: [
      'read:confluence-content.all',
      'read:confluence-space.summary',
      'offline_access',
    ],
    authorizeParams: { audience: 'api.atlassian.com', prompt: 'consent' },
    tokenStyle: 'json',
  },
  {
    id: 'notion',
    name: 'Notion',
    syncImplemented: true,
    clientIdEnv: 'NOTION_CLIENT_ID',
    clientSecretEnv: 'NOTION_CLIENT_SECRET',
    authorizeUrl: 'https://api.notion.com/v1/oauth/authorize',
    tokenUrl: 'https://api.notion.com/v1/oauth/token',
    scopes: [], // Notion grants capabilities in the integration settings, not scopes.
    authorizeParams: { owner: 'user' },
    tokenStyle: 'basic-json',
  },
  {
    id: 'github',
    name: 'GitHub',
    syncImplemented: false,
    // Separate from the sign-in GITHUB_CLIENT_ID app: a GitHub OAuth
    // App has exactly one callback URL, so integrations need their own.
    clientIdEnv: 'GITHUB_INTEGRATION_CLIENT_ID',
    clientSecretEnv: 'GITHUB_INTEGRATION_CLIENT_SECRET',
    authorizeUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    scopes: ['read:user', 'notifications'],
    tokenStyle: 'json',
  },
  {
    id: 'outlook',
    name: 'Outlook',
    syncImplemented: false,
    clientIdEnv: 'OUTLOOK_CLIENT_ID',
    clientSecretEnv: 'OUTLOOK_CLIENT_SECRET',
    authorizeUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scopes: ['offline_access', 'User.Read', 'Calendars.Read', 'Tasks.Read'],
    tokenStyle: 'form',
    tokenIncludesScope: true,
  },
];

const PROVIDER_ALIASES: Record<string, IntegrationProviderId> = {
  google: 'google-calendar',
  calendar: 'google-calendar',
  googlecalendar: 'google-calendar',
  'microsoft-outlook': 'outlook',
};

export function resolveProvider(raw: string): IntegrationProvider | null {
  const key = raw.trim().toLowerCase();
  const id = (PROVIDER_ALIASES[key] ?? key) as IntegrationProviderId;
  return INTEGRATION_PROVIDERS.find((p) => p.id === id) ?? null;
}

// --- Configuration ---

export const ENCRYPTION_KEY_ENV = 'INTEGRATION_ENCRYPTION_KEY';

/**
 * Parse a 32-byte key from hex (64 chars) or base64/base64url.
 * Returns null when missing or not exactly 32 bytes.
 */
export function parseEncryptionKey(value: string | undefined | null): Buffer | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) return Buffer.from(trimmed, 'hex');
  try {
    const decoded = Buffer.from(trimmed, 'base64url');
    return decoded.length === 32 ? decoded : null;
  } catch {
    return null;
  }
}

export function encryptionConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return parseEncryptionKey(env[ENCRYPTION_KEY_ENV]) !== null;
}

/** Env names that must be set before this provider can connect. */
export function missingEnvFor(
  provider: IntegrationProvider,
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const missing: string[] = [];
  const hasId =
    env[provider.clientIdEnv]?.trim() ||
    (provider.clientIdFallbackEnv && env[provider.clientIdFallbackEnv]?.trim());
  if (!hasId) missing.push(provider.clientIdEnv);
  const hasSecret =
    env[provider.clientSecretEnv]?.trim() ||
    (provider.clientSecretFallbackEnv && env[provider.clientSecretFallbackEnv]?.trim());
  if (!hasSecret) missing.push(provider.clientSecretEnv);
  for (const name of provider.requiredEnv ?? []) {
    if (!env[name]?.trim()) missing.push(name);
  }
  if (!encryptionConfigured(env)) missing.push(ENCRYPTION_KEY_ENV);
  return missing;
}

function providerCredentials(
  provider: IntegrationProvider,
): { clientId: string; clientSecret: string } | null {
  const clientId =
    process.env[provider.clientIdEnv]?.trim() ||
    (provider.clientIdFallbackEnv
      ? process.env[provider.clientIdFallbackEnv]?.trim()
      : undefined);
  const clientSecret =
    process.env[provider.clientSecretEnv]?.trim() ||
    (provider.clientSecretFallbackEnv
      ? process.env[provider.clientSecretFallbackEnv]?.trim()
      : undefined);
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

// --- AES-256-GCM token encryption ---

export interface IntegrationTokens {
  accessToken: string;
  refreshToken: string | null;
  /** ISO expiry of the access token, null when the provider gives none. */
  expiresAt: string | null;
  scope: string | null;
  /** Provider account label (email / site / workspace), display only. */
  accountLabel: string | null;
  /** Jira/Confluence cloud id + site URL from accessible-resources. */
  cloudId?: string | null;
  siteUrl?: string | null;
  /** Slack workspace + installing user from oauth.v2.access. */
  slackTeamId?: string | null;
  slackTeamName?: string | null;
  slackUserId?: string | null;
  /** Notion workspace + bot from the OAuth token response. */
  notionWorkspaceId?: string | null;
  notionBotId?: string | null;
}

/**
 * Encrypt a token payload. Format: `v1.<iv>.<authTag>.<ciphertext>`
 * (base64url parts). `keyValue` defaults to the env key; explicit
 * values exist for smoke tests. Throws when no valid key — callers
 * must fail closed, never fall back to plaintext.
 */
export function encryptTokens(
  tokens: IntegrationTokens,
  keyValue: string | undefined = process.env[ENCRYPTION_KEY_ENV],
): string {
  const key = parseEncryptionKey(keyValue);
  if (!key) throw new Error(`${ENCRYPTION_KEY_ENV} is missing or not a 32-byte key.`);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(tokens), 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), ciphertext.toString('base64url')].join('.');
}

/** Decrypt a payload from encryptTokens. Throws on tamper/wrong key. */
export function decryptTokens(
  payload: string,
  keyValue: string | undefined = process.env[ENCRYPTION_KEY_ENV],
): IntegrationTokens {
  const key = parseEncryptionKey(keyValue);
  if (!key) throw new Error(`${ENCRYPTION_KEY_ENV} is missing or not a 32-byte key.`);
  const parts = payload.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('Unknown token payload format.');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(parts[1], 'base64url'));
  decipher.setAuthTag(Buffer.from(parts[2], 'base64url'));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(parts[3], 'base64url')),
    decipher.final(),
  ]).toString('utf8');
  const parsed = JSON.parse(plaintext);
  if (!parsed || typeof parsed.accessToken !== 'string' || !parsed.accessToken) {
    throw new Error('Token payload is malformed.');
  }
  return parsed as IntegrationTokens;
}

// --- Signed connect state (binds callback to account + provider) ---

export const INTEGRATION_STATE_TTL_MS = 10 * 60 * 1000;

export interface IntegrationState {
  userId: string;
  provider: IntegrationProviderId;
  nonce: string;
  exp: number;
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

export function signIntegrationState(
  input: { userId: string; provider: IntegrationProviderId },
  secret: string,
): string {
  const payload: IntegrationState = {
    ...input,
    nonce: randomBytes(16).toString('base64url'),
    exp: Date.now() + INTEGRATION_STATE_TTL_MS,
  };
  const body = base64url(JSON.stringify(payload));
  const signature = base64url(createHmac('sha256', secret).update(body).digest());
  return `${body}.${signature}`;
}

export function parseIntegrationState(state: string, secret: string): IntegrationState | null {
  const parts = state.split('.');
  if (parts.length !== 2) return null;
  const [body, signature] = parts;
  const expected = createHmac('sha256', secret).update(body).digest();
  const actual = Buffer.from(signature, 'base64url');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  let payload: any;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (typeof payload.userId !== 'string' || !payload.userId) return null;
  if (!INTEGRATION_PROVIDERS.some((p) => p.id === payload.provider)) return null;
  if (typeof payload.exp !== 'number' || payload.exp < Date.now()) return null;
  return payload as IntegrationState;
}

// --- OAuth authorize / token exchange / refresh ---

export class IntegrationError extends Error {
  /** True only for a revoked/invalid refresh grant: the one failure
   * that marks an account needs-reconnect. Transient failures and
   * provider/config errors never set this. */
  public needsReconnect: boolean;
  /** True for network/408/429/5xx failures worth retrying later. */
  public transient: boolean;

  constructor(
    public status: number,
    public code: string,
    message: string,
    opts: { needsReconnect?: boolean; transient?: boolean } = {},
  ) {
    super(message);
    this.needsReconnect = opts.needsReconnect === true;
    this.transient = opts.transient === true;
  }
}

/** Counts provider HTTP calls (token + data, retries included) for
 * one sync, for cost estimation. Pass one counter through a sync. */
export interface ApiCallCounter {
  count: number;
}

export interface ProviderCallOptions {
  counter?: ApiCallCounter;
  /** Injectable for smoke tests; defaults to global fetch. */
  fetchImpl?: typeof fetch;
  /** Injectable for smoke tests; defaults to a real timer. */
  sleep?: (ms: number) => Promise<void>;
  /** Total attempts for transient failures (default 3). */
  maxAttempts?: number;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/** 408/429/5xx from a provider: retry, never disconnect. */
export function isTransientProviderStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

/**
 * True when a token-endpoint error means the refresh grant itself is
 * dead (revoked by the user, expired, or already rotated away):
 * OAuth `invalid_grant`, plus Atlassian's wording for the same.
 * Deliberately NOT `invalid_client`/`unauthorized_client` — that is
 * server misconfiguration, not the user's grant, and must not mark
 * every account needs-reconnect.
 */
export function isRevokedGrantError(data: any): boolean {
  const error = typeof data?.error === 'string' ? data.error : '';
  const description = [
    typeof data?.error_description === 'string' ? data.error_description : '',
    typeof data?.message === 'string' ? data.message : '',
  ].join(' ');
  if (error === 'invalid_grant') return true;
  return /refresh token (is )?(invalid|expired|revoked)|token (has been )?(revoked|expired)/i.test(
    description,
  );
}

/** Retry-After header (seconds or HTTP date) as ms, else null. */
export function retryAfterMs(headers: Headers): number | null {
  const raw = headers.get('retry-after');
  if (!raw) return null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(raw);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

const BACKOFF_BASE_MS = 500;
const BACKOFF_CAP_MS = 15_000;

/**
 * Exponential backoff with jitter for attempt `attempt` (0-based
 * retry index). A provider Retry-After wins but is capped so a
 * manual sync cannot hang for minutes; the hourly job simply tries
 * again next run.
 */
export function providerBackoffMs(attempt: number, retryAfter: number | null = null): number {
  if (retryAfter !== null) return Math.min(retryAfter, BACKOFF_CAP_MS);
  const exponential = BACKOFF_BASE_MS * 2 ** attempt;
  return Math.min(exponential + Math.random() * BACKOFF_BASE_MS, BACKOFF_CAP_MS);
}

function transientError(provider: IntegrationProvider, status: number): IntegrationError {
  return status === 429
    ? new IntegrationError(
        429,
        'PROVIDER_RATE_LIMITED',
        `${provider.name} is rate-limiting sync. Your connection is kept — sync will retry automatically.`,
        { transient: true },
      )
    : new IntegrationError(
        502,
        'PROVIDER_UNAVAILABLE',
        `${provider.name} is temporarily unavailable. Your connection is kept — sync will retry automatically.`,
        { transient: true },
      );
}

function needsReconnectError(provider: IntegrationProvider): IntegrationError {
  return new IntegrationError(
    401,
    'NEEDS_RECONNECT',
    `${provider.name} access was revoked or expired. Reconnect ${provider.name} to sync again.`,
    { needsReconnect: true },
  );
}

export function buildAuthorizeUrl(
  provider: IntegrationProvider,
  redirectUri: string,
  state: string,
): string {
  const credentials = providerCredentials(provider);
  if (!credentials) {
    throw new IntegrationError(503, 'NOT_CONFIGURED', `${provider.name} is not configured.`);
  }
  const params = new URLSearchParams({
    client_id: credentials.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    state,
    ...(provider.authorizeParams ?? {}),
  });
  if (provider.scopes.length) {
    // Slack bot scopes go in `scope`; that is what we request.
    params.set('scope', provider.scopes.join(' '));
  }
  return `${provider.authorizeUrl}?${params}`;
}

async function tokenRequest(
  provider: IntegrationProvider,
  fields: Record<string, string>,
  opts: ProviderCallOptions = {},
): Promise<any> {
  const credentials = providerCredentials(provider);
  if (!credentials) {
    throw new IntegrationError(503, 'NOT_CONFIGURED', `${provider.name} is not configured.`);
  }
  // Only refresh grants retry: an authorization code is single-use,
  // so re-sending it after a lost response would burn a good connect.
  const isRefresh = fields.grant_type === 'refresh_token';
  const maxAttempts = isRefresh ? Math.max(1, opts.maxAttempts ?? 3) : 1;
  const doFetch = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? defaultSleep;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    let res: Response;
    try {
      if (opts.counter) opts.counter.count += 1;
      if (provider.tokenStyle === 'json') {
        res = await doFetch(provider.tokenUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            client_id: credentials.clientId,
            client_secret: credentials.clientSecret,
            ...fields,
          }),
        });
      } else if (provider.tokenStyle === 'basic-json') {
        // Notion: HTTP Basic client auth + JSON body, no
        // client_id/secret in the body.
        res = await doFetch(provider.tokenUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization:
              'Basic ' +
              Buffer.from(`${credentials.clientId}:${credentials.clientSecret}`).toString('base64'),
          },
          body: JSON.stringify(fields),
        });
      } else {
        const headers: Record<string, string> = {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        };
        const body = new URLSearchParams(fields);
        {
          body.set('client_id', credentials.clientId);
          body.set('client_secret', credentials.clientSecret);
        }
        if (provider.tokenIncludesScope && provider.scopes.length) {
          body.set('scope', provider.scopes.join(' '));
        }
        res = await doFetch(provider.tokenUrl, { method: 'POST', headers, body });
      }
    } catch {
      // Network failure: transient, connection is kept.
      if (attempt + 1 < maxAttempts) {
        await sleep(providerBackoffMs(attempt));
        continue;
      }
      throw transientError(provider, 502);
    }
    const data: any = await res.json().catch(() => ({}));
    // Slack reports errors as { ok: false, error } with HTTP 200.
    if (res.ok && data.ok !== false && (data.access_token || data.authed_user?.access_token)) {
      return data;
    }
    if (isRefresh && isRevokedGrantError(data)) {
      // The one failure that ends the session: user revoked access
      // (or the refresh token expired / was rotated away elsewhere).
      throw needsReconnectError(provider);
    }
    if (isRefresh && isTransientProviderStatus(res.status)) {
      if (attempt + 1 < maxAttempts) {
        await sleep(providerBackoffMs(attempt, retryAfterMs(res.headers)));
        continue;
      }
      throw transientError(provider, res.status);
    }
    throw new IntegrationError(
      502,
      'PROVIDER_ERROR',
      `${provider.name} token exchange failed${data.error ? ` (${String(data.error).slice(0, 80)})` : ''}.`,
    );
  }
  // Unreachable: the loop always returns or throws.
  throw transientError(provider, 502);
}

/**
 * One provider data call with transient retry (network/408/429/5xx,
 * Retry-After honoured). Returns the parsed body for every
 * non-transient status so callers keep their own error mapping
 * (401 -> force refresh, Google 403 -> plain-language fix, ...).
 * Throws PROVIDER_UNAVAILABLE / PROVIDER_RATE_LIMITED (transient)
 * when retries are exhausted — never a disconnect.
 */
async function providerDataRequest(
  provider: IntegrationProvider,
  url: string,
  init: RequestInit,
  opts: ProviderCallOptions,
): Promise<{ status: number; data: any }> {
  const maxAttempts = Math.max(1, opts.maxAttempts ?? 3);
  const doFetch = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? defaultSleep;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    let res: Response;
    try {
      if (opts.counter) opts.counter.count += 1;
      res = await doFetch(url, init);
    } catch {
      if (attempt + 1 < maxAttempts) {
        await sleep(providerBackoffMs(attempt));
        continue;
      }
      throw transientError(provider, 502);
    }
    if (isTransientProviderStatus(res.status)) {
      if (attempt + 1 < maxAttempts) {
        await sleep(providerBackoffMs(attempt, retryAfterMs(res.headers)));
        continue;
      }
      throw transientError(provider, res.status);
    }
    const data: any = await res.json().catch(() => ({}));
    return { status: res.status, data };
  }
  throw transientError(provider, 502);
}

function tokensFromResponse(data: any, previous?: IntegrationTokens): IntegrationTokens {
  const accessToken = data.access_token ?? data.authed_user?.access_token;
  return {
    accessToken: String(accessToken),
    refreshToken:
      typeof data.refresh_token === 'string' && data.refresh_token
        ? data.refresh_token
        : previous?.refreshToken ?? null,
    expiresAt:
      typeof data.expires_in === 'number' && data.expires_in > 0
        ? new Date(Date.now() + data.expires_in * 1000).toISOString()
        : null,
    scope: typeof data.scope === 'string' ? data.scope : previous?.scope ?? null,
    accountLabel: previous?.accountLabel ?? null,
    cloudId: previous?.cloudId ?? null,
    siteUrl: previous?.siteUrl ?? null,
    slackTeamId: previous?.slackTeamId ?? null,
    slackTeamName: previous?.slackTeamName ?? null,
    slackUserId: previous?.slackUserId ?? null,
    notionWorkspaceId: previous?.notionWorkspaceId ?? null,
    notionBotId: previous?.notionBotId ?? null,
  };
}

export async function exchangeIntegrationCode(
  provider: IntegrationProvider,
  code: string,
  redirectUri: string,
  opts: ProviderCallOptions = {},
): Promise<IntegrationTokens> {
  const data = await tokenRequest(
    provider,
    {
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
    },
    opts,
  );
  const tokens = tokensFromResponse(data);
  // Sync providers must yield a refresh token, or the session would
  // silently die when the access token expires (~1h). Google is
  // asked with access_type=offline + prompt=consent and Jira with
  // the offline_access scope, so a missing refresh token means the
  // grant is incomplete — fail the connect loudly instead of
  // storing a connection that cannot persist.
  if (provider.refreshTokenRequired && !tokens.refreshToken) {
    throw new IntegrationError(
      502,
      'PROVIDER_ERROR',
      `${provider.name} did not return a refresh token, so the connection would not persist. ` +
        `Remove YoloDay from your ${provider.name} account's connected apps, then connect again and approve all permissions.`,
    );
  }
  // Best-effort account label / site discovery; never fail connect on it
  // except Jira, where the cloud id is required for every API call.
  if (provider.id === 'google-calendar') {
    tokens.accountLabel = await googleAccountLabel(tokens.accessToken).catch(() => null);
  } else if (provider.id === 'jira' || provider.id === 'confluence') {
    const site = await atlassianSite(tokens.accessToken).catch(() => null);
    if (site) {
      tokens.cloudId = site.id;
      tokens.siteUrl = site.url;
      tokens.accountLabel = site.name;
    } else if (provider.id === 'jira') {
      throw new IntegrationError(
        502,
        'PROVIDER_ERROR',
        'Jira connected but no accessible Jira site was returned. Check the app permissions and site access.',
      );
    }
  } else if (provider.id === 'slack') {
    // Bot token is data.access_token (xoxb-); team + installing user
    // identify the link (teamId + slackUserId -> YoloDay account).
    tokens.slackTeamId = typeof data.team?.id === 'string' ? data.team.id : null;
    tokens.slackTeamName = typeof data.team?.name === 'string' ? data.team.name : null;
    tokens.slackUserId =
      typeof data.authed_user?.id === 'string' ? data.authed_user.id : null;
    tokens.accountLabel = tokens.slackTeamName ?? null;
    if (!tokens.slackTeamId || !tokens.slackUserId) {
      throw new IntegrationError(
        502,
        'PROVIDER_ERROR',
        'Slack connected but did not return a workspace/user, so /yoloday could not be linked. Try connecting again.',
      );
    }
  } else if (provider.id === 'notion') {
    tokens.accountLabel =
      typeof data.workspace_name === 'string' && data.workspace_name
        ? data.workspace_name
        : 'Notion workspace';
    tokens.notionWorkspaceId =
      typeof data.workspace_id === 'string' ? data.workspace_id : null;
    tokens.notionBotId = typeof data.bot_id === 'string' ? data.bot_id : null;
  }
  return tokens;
}

async function googleAccountLabel(accessToken: string): Promise<string | null> {
  const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return null;
  const info: any = await res.json().catch(() => ({}));
  return typeof info.email === 'string' ? info.email : null;
}

async function atlassianSite(
  accessToken: string,
): Promise<{ id: string; name: string; url: string } | null> {
  const res = await fetch('https://api.atlassian.com/oauth/token/accessible-resources', {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
  });
  if (!res.ok) return null;
  const sites: any = await res.json().catch(() => []);
  const site = Array.isArray(sites) ? sites[0] : null;
  if (!site?.id) return null;
  return { id: String(site.id), name: String(site.name ?? site.url ?? 'Jira'), url: String(site.url ?? '') };
}

/**
 * Return tokens with a fresh access token, refreshing when expired
 * or expiring within a minute (or `force` after a 401). `changed`
 * tells the caller to persist — including a rotated refresh token
 * (Atlassian rotates on every refresh; Google usually keeps the
 * same one and omits it, in which case the stored one is kept).
 *
 * Failure contract: transient failures retry with backoff inside
 * tokenRequest and then throw PROVIDER_UNAVAILABLE /
 * PROVIDER_RATE_LIMITED (connection kept); a revoked/invalid grant
 * throws NEEDS_RECONNECT — the only outcome that marks the account
 * needs-reconnect. An expired token with no refresh token stored
 * (pre-refresh-token connections) is also NEEDS_RECONNECT.
 */
export async function ensureFreshTokens(
  provider: IntegrationProvider,
  tokens: IntegrationTokens,
  force = false,
  opts: ProviderCallOptions = {},
): Promise<{ tokens: IntegrationTokens; changed: boolean }> {
  const expiringSoon =
    tokens.expiresAt !== null && Date.parse(tokens.expiresAt) < Date.now() + 60_000;
  if (!force && !expiringSoon) return { tokens, changed: false };
  if (!tokens.refreshToken) throw needsReconnectError(provider);
  const data = await tokenRequest(
    provider,
    {
      grant_type: 'refresh_token',
      refresh_token: tokens.refreshToken,
    },
    opts,
  );
  return { tokens: tokensFromResponse(data, tokens), changed: true };
}

// --- Imported date/time mapping ---

/**
 * Split a provider date/datetime string into the task { date, time }
 * pair. Date-only -> time null (all-day). A datetime with an offset
 * (or Z) is an instant: converted to `timezone` when given, else
 * taken as written. A naive datetime (no offset) is a wall time and
 * is taken as written. Null when unusable.
 */
function dateTimeParts(
  raw: unknown,
  timezone?: string,
): { date: string; time: string | null } | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const value = raw.trim();
  const match = value.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/);
  if (!match) return isDateKey(value) ? { date: value, time: null } : null;
  if (!isDateKey(match[1]) || !isTimeKey(match[2])) return null;
  if (match[3] && timezone) {
    const instant = new Date(value);
    if (!Number.isNaN(instant.getTime())) {
      return {
        date: todayInTimezone(timezone, instant),
        time: timeInTimezone(timezone, instant),
      };
    }
  }
  return { date: match[1], time: match[2] };
}

// --- Google Calendar sync ---

function addDaysToDateKey(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * Map one Calendar event to a task, dated by the event's start day
 * (in `timezone` for timed events; all-day events carry a plain
 * date). Timed events carry their start time as HH:mm in
 * `timezone` (as written when no timezone is given); all-day
 * events have time null. An event that started before `today` but
 * is still running (multi-day) is dated today, never in the past,
 * with time null — its start time belongs to the earlier day.
 * All-day events (start.date, no dateTime) are skipped when
 * includeAllDay is false. Exported for smoke tests.
 */
export function googleEventToTask(
  event: any,
  today: string,
  opts: { timezone?: string; includeAllDay?: boolean } = {},
): Task | null {
  if (!event || event.status === 'cancelled' || !event.id) return null;
  const self = Array.isArray(event.attendees)
    ? event.attendees.find((a: any) => a?.self)
    : undefined;
  if (self?.responseStatus === 'declined') return null;
  const allDayDate =
    typeof event.start?.date === 'string' && isDateKey(event.start.date)
      ? event.start.date
      : null;
  const startDateTime =
    typeof event.start?.dateTime === 'string' ? event.start.dateTime : null;
  if (allDayDate && !startDateTime && opts.includeAllDay === false) return null;
  let date = today;
  let time: string | null = null;
  const startParts = startDateTime ? dateTimeParts(startDateTime, opts.timezone) : null;
  if (startParts) {
    date = startParts.date;
    time = startParts.time;
  } else if (allDayDate) {
    date = allDayDate;
  }
  if (date < today) {
    date = today; // still-running multi-day event
    time = null;
  }
  const title =
    typeof event.summary === 'string' && event.summary.trim()
      ? event.summary.trim().slice(0, 500)
      : '(No title)';
  return {
    id: `google-calendar:${String(event.id)}`,
    title,
    done: false,
    date,
    time,
    tags: ['calendar'],
    createdAt: Date.now(),
    source: 'google-calendar',
    externalId: String(event.id),
  };
}

/**
 * Plain-language reason for a Google Calendar API failure. Google's
 * 403 covers two very different fixes — Calendar API not enabled in
 * the Cloud project vs. the calendar scope not granted at consent —
 * and the response body says which, so surface that instead of a
 * bare status code. Exported for smoke tests.
 */
export function googleCalendarErrorMessage(status: number, data: any): string {
  const err = data?.error ?? {};
  const detail = [
    typeof err.message === 'string' ? err.message : '',
    typeof err.status === 'string' ? err.status : '',
    ...(Array.isArray(err.details)
      ? err.details.map((d: any) => String(d?.reason ?? d?.['@type'] ?? ''))
      : []),
    ...(Array.isArray(err.errors)
      ? err.errors.map((e: any) => String(e?.reason ?? ''))
      : []),
  ].join(' ');
  if (/SERVICE_DISABLED|has not been used|is disabled|accessNotConfigured/i.test(detail)) {
    return 'Google Calendar API is not enabled in your Google Cloud project. Enable it (APIs & Services → Library → Google Calendar API), wait a minute, then sync again.';
  }
  if (/insufficient|ACCESS_TOKEN_SCOPE_INSUFFICIENT|scope/i.test(detail)) {
    return 'Calendar permission was not granted. Disconnect Google Calendar, reconnect, and tick the calendar permission on the consent screen.';
  }
  const message = typeof err.message === 'string' ? err.message.trim().slice(0, 200) : '';
  return message
    ? `Google Calendar sync failed (${status}): ${message}`
    : `Google Calendar sync failed (${status}).`;
}

/**
 * Primary-calendar events as tasks: today only by default, or
 * today + the next 6 days with options.rangeDays=7 (7 days total),
 * each dated by its event day. options.includeAllDay=false skips
 * all-day events. Provider API calls: 1 per page (maxResults 250,
 * up to 4 pages) — typically exactly 1, plus retries on transient
 * failures. Counted via opts.counter.
 */
export async function fetchGoogleCalendarTasks(
  accessToken: string,
  timezone: string,
  opts: ProviderCallOptions & {
    options?: Partial<GoogleCalendarIntegrationOptions> | null;
  } = {},
): Promise<Task[]> {
  const provider = resolveProvider('google-calendar') as IntegrationProvider;
  const options = normalizeIntegrationOptions(
    'google-calendar',
    opts.options,
  ) as GoogleCalendarIntegrationOptions;
  const today = todayInTimezone(timezone);
  const { start } = zonedDayRange(today, timezone);
  const { start: end } = zonedDayRange(
    addDaysToDateKey(today, options.rangeDays),
    timezone,
  );
  const tasks: Task[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 4; page++) {
    const params = new URLSearchParams({
      timeMin: start.toISOString(),
      timeMax: end.toISOString(),
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: '250',
      timeZone: timezone,
      ...(pageToken ? { pageToken } : {}),
    });
    const { status, data } = await providerDataRequest(
      provider,
      `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params}`,
      { headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' } },
      opts,
    );
    if (status === 401) {
      throw new IntegrationError(401, 'INTEGRATION_EXPIRED', 'Google Calendar access expired.');
    }
    if (status < 200 || status >= 300) {
      throw new IntegrationError(
        502,
        'PROVIDER_ERROR',
        googleCalendarErrorMessage(status, data),
      );
    }
    for (const event of Array.isArray(data.items) ? data.items : []) {
      const task = googleEventToTask(event, today, {
        timezone,
        includeAllDay: options.includeAllDay,
      });
      if (task) tasks.push(task);
    }
    pageToken = typeof data.nextPageToken === 'string' ? data.nextPageToken : undefined;
    if (!pageToken) break;
  }
  return tasks;
}

// --- Jira sync ---

/**
 * SLA tag from a Jira issue's fields, best effort. The SLA custom
 * field id differs per Jira instance (customfield_xxxxx), so:
 * 1. If JIRA_SLA_FIELD_ID is set, that field is read directly.
 * 2. Otherwise every customfield_* value is scanned for the SLA
 *    shape Jira Service Management returns ({ ongoingCycle:
 *    { remainingTime: { millis }, breachTime }, completedCycles }).
 * Returns 'sla-breached' | 'sla-at-risk' (≤4h left) | 'sla' | null.
 * Exported for smoke tests.
 */
function jiraSlaCandidates(fields: Record<string, any>): any[] {
  const candidates: any[] = [];
  const configured = process.env.JIRA_SLA_FIELD_ID?.trim();
  if (configured && fields[configured] != null) candidates.push(fields[configured]);
  for (const [key, value] of Object.entries(fields)) {
    if (key.startsWith('customfield_') && value && typeof value === 'object') {
      candidates.push(value);
    }
  }
  return candidates;
}

export function jiraSlaTag(fields: Record<string, any>): string | null {
  for (const value of jiraSlaCandidates(fields)) {
    const ongoing = value?.ongoingCycle;
    const completed = Array.isArray(value?.completedCycles) ? value.completedCycles : [];
    if (!ongoing && !completed.length) continue;
    const remaining = ongoing?.remainingTime?.millis;
    if (typeof remaining === 'number') {
      if (remaining <= 0) return 'sla-breached';
      if (remaining <= 4 * 60 * 60 * 1000) return 'sla-at-risk';
      return 'sla';
    }
    if (ongoing?.breachTime && Date.parse(ongoing.breachTime) < Date.now()) {
      return 'sla-breached';
    }
    return 'sla';
  }
  return null;
}

/**
 * The ongoing SLA cycle's breach datetime (ISO string), when the
 * SLA field carries one. Exported for smoke tests.
 */
export function jiraSlaBreachTime(fields: Record<string, any>): string | null {
  for (const value of jiraSlaCandidates(fields)) {
    const breach = value?.ongoingCycle?.breachTime;
    if (typeof breach === 'string' && breach.trim()) return breach.trim();
    // A completed-only SLA has no upcoming deadline to surface.
    if (value?.ongoingCycle || (Array.isArray(value?.completedCycles) && value.completedCycles.length)) {
      return null;
    }
  }
  return null;
}

/**
 * Map one Jira issue to a task. `duedate` is normally date-only
 * (time null); when an instance returns a full datetime its time
 * is used (converted to `timezone` when given). Otherwise the SLA
 * breach time is used, but only when it falls on the task's date —
 * a breach on another day must not invent a time for this one.
 * Exported for smoke tests.
 */
export function jiraIssueToTask(
  issue: any,
  today: string,
  opts: { timezone?: string } = {},
): Task | null {
  if (!issue?.key) return null;
  const fields = issue.fields && typeof issue.fields === 'object' ? issue.fields : {};
  const summary =
    typeof fields.summary === 'string' && fields.summary.trim()
      ? fields.summary.trim()
      : '(No summary)';
  const tags = ['jira'];
  const priority =
    typeof fields.priority?.name === 'string' ? fields.priority.name.trim().toLowerCase() : '';
  if (priority) tags.push(priority.slice(0, 40));
  const sla = jiraSlaTag(fields);
  if (sla) tags.push(sla);
  // Only fetched when options.includeDone is on (the default JQL
  // excludes Done); imported as a done task, like Notion.
  const statusCategory = fields.status?.statusCategory;
  const done =
    statusCategory?.key === 'done' ||
    (typeof statusCategory?.name === 'string' &&
      statusCategory.name.trim().toLowerCase() === 'done');
  const due = dateTimeParts(fields.duedate, opts.timezone);
  const date = due?.date ?? today;
  let time = due?.time ?? null;
  if (!time) {
    const breach = dateTimeParts(jiraSlaBreachTime(fields), opts.timezone);
    if (breach?.time && breach.date === date) time = breach.time;
  }
  return {
    id: `jira:${String(issue.key)}`,
    title: `${String(issue.key)}: ${summary}`.slice(0, 500),
    done,
    date,
    time,
    tags,
    createdAt: Date.now(),
    source: 'jira',
    externalId: String(issue.key),
  };
}

/**
 * JQL from the user's Jira options. Defaults reproduce the
 * original query exactly. projectFilter is comma-separated
 * project keys, each sanitized to [A-Za-z0-9_-] (anything else is
 * stripped, empties dropped, max 20 keys, quoted in the IN list)
 * so user text can never break out of the clause. orderBy 'sla'
 * and 'due' both order by due date ('sla' additionally keeps the
 * SLA tags jiraIssueToTask adds); 'updated' is newest first.
 * Exported for smoke tests.
 */
export function buildJiraJql(
  rawOptions?: Partial<JiraIntegrationOptions> | null,
): string {
  const options = normalizeIntegrationOptions(
    'jira',
    rawOptions,
  ) as JiraIntegrationOptions;
  const clauses: string[] = [];
  if (options.assignedToMeOnly) clauses.push('assignee = currentUser()');
  const projects: string[] = [];
  for (const part of options.projectFilter.split(',')) {
    const key = part.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
    if (key && !projects.some((k) => k.toLowerCase() === key.toLowerCase())) {
      projects.push(key);
    }
    if (projects.length >= 20) break;
  }
  if (projects.length) {
    clauses.push(`project IN (${projects.map((k) => `"${k}"`).join(', ')})`);
  }
  if (!options.includeDone) clauses.push('statusCategory != Done');
  const order =
    options.orderBy === 'updated' ? 'ORDER BY updated DESC' : 'ORDER BY due ASC';
  return clauses.length ? `${clauses.join(' AND ')} ${order}` : order;
}

export const JIRA_JQL = buildJiraJql();

/**
 * Issues as tasks, scoped by the user's Jira options (default:
 * open issues assigned to the user). Provider API calls:
 * 1 search request per page (maxResults 100, up to 5 pages) —
 * typically exactly 1, plus retries on transient failures.
 * Counted via opts.counter.
 */
export async function fetchJiraTasks(
  accessToken: string,
  cloudId: string | null | undefined,
  timezone: string,
  opts: ProviderCallOptions & {
    options?: Partial<JiraIntegrationOptions> | null;
  } = {},
): Promise<Task[]> {
  const provider = resolveProvider('jira') as IntegrationProvider;
  if (!cloudId) {
    throw new IntegrationError(
      409,
      'INTEGRATION_INCOMPLETE',
      'Jira connection has no site recorded. Disconnect and reconnect Jira.',
    );
  }
  const today = todayInTimezone(timezone);
  const slaField = process.env.JIRA_SLA_FIELD_ID?.trim();
  // `*all` is needed for the SLA custom-field scan; without a known
  // field id there is no narrower way to request it.
  const fields = slaField
    ? ['summary', 'duedate', 'priority', 'status', slaField]
    : ['summary', 'duedate', 'priority', 'status', '*all'];
  const tasks: Task[] = [];
  let nextPageToken: string | undefined;
  for (let page = 0; page < 5; page++) {
    const { status, data } = await providerDataRequest(
      provider,
      `https://api.atlassian.com/ex/jira/${encodeURIComponent(cloudId)}/rest/api/3/search/jql`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          jql: buildJiraJql(opts.options),
          maxResults: 100,
          fields,
          ...(nextPageToken ? { nextPageToken } : {}),
        }),
      },
      opts,
    );
    if (status === 401) {
      throw new IntegrationError(401, 'INTEGRATION_EXPIRED', 'Jira access expired.');
    }
    if (status < 200 || status >= 300) {
      throw new IntegrationError(502, 'PROVIDER_ERROR', `Jira sync failed (${status}).`);
    }
    for (const issue of Array.isArray(data.issues) ? data.issues : []) {
      const task = jiraIssueToTask(issue, today, { timezone });
      if (task) tasks.push(task);
    }
    nextPageToken =
      typeof data.nextPageToken === 'string' && !data.isLast ? data.nextPageToken : undefined;
    if (!nextPageToken) break;
  }
  return tasks;
}

// --- Notion sync ---

/** Pinned Notion API version: 2025-09-03 split databases into a
 * container + data sources; search/query use data_source ids. */
export const NOTION_API_VERSION = '2025-09-03';

export interface NotionDatabaseOption {
  /** Data source id — what sync queries. Shown to users as a database. */
  id: string;
  name: string;
}

function notionHeaders(accessToken: string): Record<string, string> {
  return {
    Authorization: `Bearer ${accessToken}`,
    'Notion-Version': NOTION_API_VERSION,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
}

function richTextPlain(value: any): string {
  if (!Array.isArray(value)) return '';
  return value
    .map((part: any) =>
      typeof part?.plain_text === 'string'
        ? part.plain_text
        : typeof part?.text?.content === 'string'
          ? part.text.content
          : '',
    )
    .join('')
    .trim();
}

function notionError(status: number, data: any, action: string): IntegrationError {
  if (status === 401) {
    return new IntegrationError(401, 'INTEGRATION_EXPIRED', 'Notion access expired.');
  }
  if (status === 403 || status === 404) {
    return new IntegrationError(
      409,
      'NOTION_NOT_SHARED',
      'Notion could not access that database. Reconnect Notion and select the database page, then pick it again in Settings.',
    );
  }
  const message =
    typeof data?.message === 'string' ? data.message.trim().slice(0, 200) : '';
  return new IntegrationError(
    502,
    'PROVIDER_ERROR',
    message ? `Notion ${action} failed (${status}): ${message}` : `Notion ${action} failed (${status}).`,
  );
}

/**
 * Databases (data sources) shared with the connection, for the
 * Settings picker. Provider API calls: 1 search request per page
 * (page_size 100, up to 5 pages) — typically exactly 1.
 */
export async function listNotionDatabases(
  accessToken: string,
  opts: ProviderCallOptions = {},
): Promise<NotionDatabaseOption[]> {
  const provider = resolveProvider('notion') as IntegrationProvider;
  const databases: NotionDatabaseOption[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 5; page++) {
    const { status, data } = await providerDataRequest(
      provider,
      'https://api.notion.com/v1/search',
      {
        method: 'POST',
        headers: notionHeaders(accessToken),
        body: JSON.stringify({
          filter: { value: 'data_source', property: 'object' },
          page_size: 100,
          ...(cursor ? { start_cursor: cursor } : {}),
        }),
      },
      opts,
    );
    if (status < 200 || status >= 300) throw notionError(status, data, 'database list');
    for (const result of Array.isArray(data.results) ? data.results : []) {
      if (!result?.id) continue;
      const name =
        richTextPlain(result.title) ||
        (typeof result.name === 'string' ? result.name.trim() : '') ||
        'Untitled database';
      databases.push({ id: String(result.id), name: name.slice(0, 200) });
    }
    cursor =
      data.has_more && typeof data.next_cursor === 'string' ? data.next_cursor : undefined;
    if (!cursor) break;
  }
  databases.sort((a, b) => a.name.localeCompare(b.name));
  return databases;
}

const NOTION_DONE = /^(done|completed|complete|finished|closed)$/i;

/**
 * Map one Notion database page to a task. Title = the title
 * property; date = the due/deadline/date property (first date
 * property otherwise). A start with a time component becomes the
 * task time: offset-bearing values are converted to `timezone`
 * when given (date moves with it), naive values are taken as
 * written; date-only starts have time null. Archived pages are
 * always skipped. By
 * default undated pages and done/completed pages (checkbox or
 * status) are skipped too — an undated backlog page must not land
 * on today unasked; options.includeUndated imports undated pages
 * dated `today`, options.includeDone imports done pages as done
 * tasks. Exported for smoke tests.
 */
export function notionPageToTask(
  page: any,
  opts: {
    options?: Partial<NotionIntegrationOptions> | null;
    /** YYYY-MM-DD for undated pages (user's today); UTC if omitted. */
    today?: string;
    /** User timezone for converting offset-bearing start times. */
    timezone?: string;
  } = {},
): Task | null {
  if (!page?.id || page.archived === true || page.in_trash === true) return null;
  const options = normalizeIntegrationOptions(
    'notion',
    opts.options,
  ) as NotionIntegrationOptions;
  const properties =
    page.properties && typeof page.properties === 'object' ? page.properties : {};
  const entries = Object.entries(properties) as [string, any][];
  const titleEntry = entries.find(([, v]) => v?.type === 'title');
  const title = titleEntry ? richTextPlain(titleEntry[1].title) : '';
  if (!title) return null;
  let done = false;
  for (const [name, value] of entries) {
    if (value?.type === 'checkbox' && value.checkbox === true && /done|complete/i.test(name)) {
      done = true;
    }
    if (
      (value?.type === 'status' || value?.type === 'select') &&
      /status|state/i.test(name) &&
      NOTION_DONE.test(String(value[value.type]?.name ?? '').trim())
    ) {
      done = true;
    }
  }
  if (done && !options.includeDone) return null;
  const dateEntries = entries.filter(([, v]) => v?.type === 'date');
  const dueEntry =
    dateEntries.find(([name]) => /due|deadline/i.test(name)) ??
    dateEntries.find(([name]) => /date/i.test(name)) ??
    dateEntries[0];
  const startParts = dateTimeParts(dueEntry?.[1]?.date?.start, opts.timezone);
  let date = startParts?.date ?? '';
  let time = startParts?.time ?? null;
  if (!isDateKey(date)) {
    if (!options.includeUndated) return null;
    date = isDateKey(opts.today) ? opts.today : todayInTimezone('UTC');
    time = null;
  }
  const tags = ['notion'];
  const tagsEntry = entries.find(
    ([name, v]) => v?.type === 'multi_select' && /tags?/i.test(name),
  );
  if (tagsEntry && Array.isArray(tagsEntry[1].multi_select)) {
    for (const option of tagsEntry[1].multi_select.slice(0, 5)) {
      const tag = String(option?.name ?? '').trim().toLowerCase().slice(0, 40);
      if (tag && !tags.includes(tag)) tags.push(tag);
    }
  }
  return {
    id: `notion:${String(page.id)}`,
    title: title.slice(0, 500),
    done,
    date,
    time,
    tags,
    createdAt: Date.now(),
    source: 'notion',
    externalId: String(page.id),
  };
}

/**
 * Pages of the chosen database as tasks (undated/done pages per
 * the user's Notion options). Provider API calls: 1
 * query request per page (page_size 100, up to 10 pages) —
 * typically exactly 1, plus retries on transient failures.
 * Counted via opts.counter. No database chosen is a plain 409,
 * never a silent empty sync.
 */
export async function fetchNotionTasks(
  accessToken: string,
  databaseId: string | null | undefined,
  opts: ProviderCallOptions & {
    options?: Partial<NotionIntegrationOptions> | null;
    /** User's today (YYYY-MM-DD) for options.includeUndated. */
    today?: string;
    /** User timezone for converting offset-bearing start times. */
    timezone?: string;
  } = {},
): Promise<Task[]> {
  const provider = resolveProvider('notion') as IntegrationProvider;
  if (!databaseId) {
    throw new IntegrationError(
      409,
      'NOTION_DATABASE_NOT_SELECTED',
      'Choose a Notion database in Settings first, then sync.',
    );
  }
  const tasks: Task[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 10; page++) {
    const { status, data } = await providerDataRequest(
      provider,
      `https://api.notion.com/v1/data_sources/${encodeURIComponent(databaseId)}/query`,
      {
        method: 'POST',
        headers: notionHeaders(accessToken),
        body: JSON.stringify({
          page_size: 100,
          ...(cursor ? { start_cursor: cursor } : {}),
        }),
      },
      opts,
    );
    if (status < 200 || status >= 300) throw notionError(status, data, 'sync');
    for (const result of Array.isArray(data.results) ? data.results : []) {
      const task = notionPageToTask(result, {
        options: opts.options,
        today: opts.today,
        timezone: opts.timezone,
      });
      if (task) tasks.push(task);
    }
    cursor =
      data.has_more && typeof data.next_cursor === 'string' ? data.next_cursor : undefined;
    if (!cursor) break;
  }
  return tasks;
}
