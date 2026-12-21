import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'crypto';
import { Task, todayInTimezone, zonedDayRange, isDateKey } from './tasks';

/**
 * Sync integrations framework.
 *
 * Providers: Google Calendar and Jira are fully implemented
 * (OAuth connect + sync importing items as tasks). Slack, Microsoft
 * Teams, Confluence, Notion, GitHub and Outlook are registered with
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
 */

export type IntegrationProviderId =
  | 'google-calendar'
  | 'jira'
  | 'slack'
  | 'teams'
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
  tokenStyle: 'form' | 'json' | 'basic-form';
  /** Whether the token request includes scope (Microsoft). */
  tokenIncludesScope?: boolean;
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
  },
  {
    id: 'slack',
    name: 'Slack',
    syncImplemented: false,
    clientIdEnv: 'SLACK_CLIENT_ID',
    clientSecretEnv: 'SLACK_CLIENT_SECRET',
    authorizeUrl: 'https://slack.com/oauth/v2/authorize',
    tokenUrl: 'https://slack.com/api/oauth.v2.access',
    scopes: ['channels:read', 'users:read'],
    tokenStyle: 'form',
  },
  {
    id: 'teams',
    name: 'Microsoft Teams',
    syncImplemented: false,
    clientIdEnv: 'TEAMS_CLIENT_ID',
    clientSecretEnv: 'TEAMS_CLIENT_SECRET',
    authorizeUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scopes: ['offline_access', 'User.Read', 'Team.ReadBasic.All', 'Channel.ReadBasic.All'],
    tokenStyle: 'form',
    tokenIncludesScope: true,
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
    syncImplemented: false,
    clientIdEnv: 'NOTION_CLIENT_ID',
    clientSecretEnv: 'NOTION_CLIENT_SECRET',
    authorizeUrl: 'https://api.notion.com/v1/oauth/authorize',
    tokenUrl: 'https://api.notion.com/v1/oauth/token',
    scopes: [], // Notion grants capabilities in the integration settings, not scopes.
    authorizeParams: { owner: 'user' },
    tokenStyle: 'basic-form',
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
  'microsoft-teams': 'teams',
  microsoftteams: 'teams',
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
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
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
): Promise<any> {
  const credentials = providerCredentials(provider);
  if (!credentials) {
    throw new IntegrationError(503, 'NOT_CONFIGURED', `${provider.name} is not configured.`);
  }
  let res: Response;
  if (provider.tokenStyle === 'json') {
    res = await fetch(provider.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
        ...fields,
      }),
    });
  } else {
    const headers: Record<string, string> = {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    };
    const body = new URLSearchParams(fields);
    if (provider.tokenStyle === 'basic-form') {
      // Notion: HTTP Basic client auth, no client_id/secret in body.
      headers.Authorization =
        'Basic ' +
        Buffer.from(`${credentials.clientId}:${credentials.clientSecret}`).toString('base64');
      body.set('grant_type', fields.grant_type);
    } else {
      body.set('client_id', credentials.clientId);
      body.set('client_secret', credentials.clientSecret);
    }
    if (provider.tokenIncludesScope && provider.scopes.length) {
      body.set('scope', provider.scopes.join(' '));
    }
    res = await fetch(provider.tokenUrl, { method: 'POST', headers, body });
  }
  const data: any = await res.json().catch(() => ({}));
  // Slack reports errors as { ok: false, error } with HTTP 200.
  if (!res.ok || data.ok === false || !(data.access_token || data.authed_user?.access_token)) {
    throw new IntegrationError(
      502,
      'PROVIDER_ERROR',
      `${provider.name} token exchange failed${data.error ? ` (${String(data.error).slice(0, 80)})` : ''}.`,
    );
  }
  return data;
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
  };
}

export async function exchangeIntegrationCode(
  provider: IntegrationProvider,
  code: string,
  redirectUri: string,
): Promise<IntegrationTokens> {
  const data = await tokenRequest(provider, {
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
  });
  const tokens = tokensFromResponse(data);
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
    tokens.accountLabel =
      typeof data.team?.name === 'string' ? data.team.name : null;
  } else if (provider.id === 'notion') {
    tokens.accountLabel =
      typeof data.workspace_name === 'string' ? data.workspace_name : null;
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
 * (or `force` after a 401). `changed` tells the caller to persist.
 */
export async function ensureFreshTokens(
  provider: IntegrationProvider,
  tokens: IntegrationTokens,
  force = false,
): Promise<{ tokens: IntegrationTokens; changed: boolean }> {
  const expiringSoon =
    tokens.expiresAt !== null && Date.parse(tokens.expiresAt) < Date.now() + 60_000;
  if (!force && !expiringSoon) return { tokens, changed: false };
  if (!tokens.refreshToken) {
    if (force) {
      throw new IntegrationError(
        401,
        'INTEGRATION_EXPIRED',
        `${provider.name} access expired. Reconnect ${provider.name} to sync again.`,
      );
    }
    return { tokens, changed: false };
  }
  const data = await tokenRequest(provider, {
    grant_type: 'refresh_token',
    refresh_token: tokens.refreshToken,
  });
  return { tokens: tokensFromResponse(data, tokens), changed: true };
}

// --- Google Calendar sync ---

/** Map one Calendar event to a task. Exported for smoke tests. */
export function googleEventToTask(event: any, today: string): Task | null {
  if (!event || event.status === 'cancelled' || !event.id) return null;
  const self = Array.isArray(event.attendees)
    ? event.attendees.find((a: any) => a?.self)
    : undefined;
  if (self?.responseStatus === 'declined') return null;
  const title =
    typeof event.summary === 'string' && event.summary.trim()
      ? event.summary.trim().slice(0, 500)
      : '(No title)';
  return {
    id: `google-calendar:${String(event.id)}`,
    title,
    done: false,
    date: today,
    tags: ['calendar'],
    createdAt: Date.now(),
    source: 'google-calendar',
    externalId: String(event.id),
  };
}

export async function fetchGoogleCalendarTasks(
  accessToken: string,
  timezone: string,
): Promise<Task[]> {
  const today = todayInTimezone(timezone);
  const { start, end } = zonedDayRange(today, timezone);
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
    const res = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params}`,
      { headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' } },
    );
    if (res.status === 401) {
      throw new IntegrationError(401, 'INTEGRATION_EXPIRED', 'Google Calendar access expired.');
    }
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new IntegrationError(
        502,
        'PROVIDER_ERROR',
        `Google Calendar sync failed (${res.status}).`,
      );
    }
    for (const event of Array.isArray(data.items) ? data.items : []) {
      const task = googleEventToTask(event, today);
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
export function jiraSlaTag(fields: Record<string, any>): string | null {
  const candidates: any[] = [];
  const configured = process.env.JIRA_SLA_FIELD_ID?.trim();
  if (configured && fields[configured] != null) candidates.push(fields[configured]);
  for (const [key, value] of Object.entries(fields)) {
    if (key.startsWith('customfield_') && value && typeof value === 'object') {
      candidates.push(value);
    }
  }
  for (const value of candidates) {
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

/** Map one Jira issue to a task. Exported for smoke tests. */
export function jiraIssueToTask(issue: any, today: string): Task | null {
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
  return {
    id: `jira:${String(issue.key)}`,
    title: `${String(issue.key)}: ${summary}`.slice(0, 500),
    done: false,
    date: isDateKey(fields.duedate) ? fields.duedate : today,
    tags,
    createdAt: Date.now(),
    source: 'jira',
    externalId: String(issue.key),
  };
}

export const JIRA_JQL =
  'assignee = currentUser() AND statusCategory != Done ORDER BY due ASC';

export async function fetchJiraTasks(
  accessToken: string,
  cloudId: string | null | undefined,
  timezone: string,
): Promise<Task[]> {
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
    const res = await fetch(
      `https://api.atlassian.com/ex/jira/${encodeURIComponent(cloudId)}/rest/api/3/search/jql`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          jql: JIRA_JQL,
          maxResults: 100,
          fields,
          ...(nextPageToken ? { nextPageToken } : {}),
        }),
      },
    );
    if (res.status === 401) {
      throw new IntegrationError(401, 'INTEGRATION_EXPIRED', 'Jira access expired.');
    }
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new IntegrationError(502, 'PROVIDER_ERROR', `Jira sync failed (${res.status}).`);
    }
    for (const issue of Array.isArray(data.issues) ? data.issues : []) {
      const task = jiraIssueToTask(issue, today);
      if (task) tasks.push(task);
    }
    nextPageToken =
      typeof data.nextPageToken === 'string' && !data.isLast ? data.nextPageToken : undefined;
    if (!nextPageToken) break;
  }
  return tasks;
}
