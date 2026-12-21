import cors from 'cors';
import express, { NextFunction, Request, Response } from 'express';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'crypto';
import {
  AuthPlatform,
  AuthSessionStore,
  CODE_TTL_MS,
  CodePurpose,
  createResetToken,
  EmailCodeStore,
  getJwtSecret,
  hashPassword,
  hashResetToken,
  isProduction,
  parseOAuthState,
  RESET_TOKEN_TTL_MS,
  sendEmailCode,
  sendPasswordResetEmail,
  signJwt,
  signOAuthState,
  verifyJwt,
  verifyPassword,
} from './auth';
import {
  createRazorpayOrder,
  LIFETIME_AMOUNT_PAISE,
  LIFETIME_CURRENCY,
  verifyRazorpayCheckoutSignature,
  verifyRazorpayWebhookSignature,
} from './razorpay';
import {
  DEFAULT_ENTITLEMENT,
  DEFAULT_SETTINGS,
  DEFAULT_TIMEZONE,
  Device,
  DevicePlatform,
  Language,
  IntegrationRecord,
  loadCountdowns,
  loadIntegrationOptions,
  loadIntegrations,
  loadNotes,
  loadOrders,
  loadSlackLinkCodes,
  loadSlackLinks,
  loadTags,
  loadTasks,
  loadUsers,
  loadWebhooks,
  publicUser,
  saveCountdowns,
  saveIntegrationOptions,
  saveIntegrations,
  saveNotes,
  saveOrders,
  saveSlackLinkCodes,
  saveSlackLinks,
  saveTags,
  saveTasks,
  saveUsers,
  saveWebhooks,
  Settings,
  SlackLinkRecord,
  Theme,
  User,
} from './store';
import { databaseStatus } from './db';
import { sendResultPage } from './resultPage';
import { mergeImportedTasks, normalizeTasks, Task, todayInTimezone } from './tasks';
import {
  Countdown,
  normalizeCountdowns,
  normalizeNotes,
  Note,
} from './notes';
import {
  cascadeTagDefsToTasks,
  ensureTagDefs,
  normalizeTagDefs,
  TagDef,
  TAG_COLORS,
  TAGS_MAX,
} from './tags';
import {
  consumeHookRateLimit,
  generateWebhookToken,
  hashWebhookToken,
  hookInputToTask,
  isWebhookTokenShape,
  parseHookPayload,
  webhookTokenMatches,
} from './hooks';
import {
  buildAuthorizeUrl,
  decryptTokens,
  encryptTokens,
  ensureFreshTokens,
  encryptionConfigured,
  exchangeIntegrationCode,
  INTEGRATION_PROVIDERS,
  INTEGRATION_STATE_TTL_MS,
  IntegrationError,
  IntegrationProvider,
  listNotionDatabases,
  missingEnvFor,
  parseIntegrationState,
  resolveProvider,
  signIntegrationState,
} from './integrations';
import {
  IntegrationOptions,
  optionsForUser,
  SlackIntegrationOptions,
  validateIntegrationOptions,
} from './integrationOptions';
import {
  cacheIntegrationState,
  clearIntegrationCache,
  registerTagsBroadcaster,
  registerTasksBroadcaster,
  syncIntegration,
  syncSchedulerStatus,
} from './integrationSync';
import { redisConfigured } from './redisCache';
import {
  generateSlackLinkCode,
  hashSlackLinkCode,
  normalizeSlackLinkCode,
  SLACK_LINK_CODE_MAX_ATTEMPTS,
  SLACK_LINK_CODE_TTL_MS,
  SLACK_SIGNING_SECRET_ENV,
  verifySlackSignature,
} from './slack';

export {
  verifyRazorpayCheckoutSignature,
  verifyRazorpayWebhookSignature,
} from './razorpay';

/**
 * YoloDay API — production auth / entitlement / payments / sync.
 *
 * Auth: email+password (signup verified by Brevo code, password reset
 * by emailed link or 6-digit code), legacy email
 * 6-digit code, Google/GitHub OAuth via a server-side bounce (one
 * registered callback URI per provider; mobile deep-links back,
 * desktop polls an auth session) → JWT
 * (HS256, 30d) sent as `Authorization: Bearer <token>`. Login first,
 * then the client checks entitlement.lifetime via GET /api/me and
 * redirects unpaid users to the website pricing page.
 *
 * Entitlement: ₹99 lifetime, account-wise, granted ONLY by verified
 * Razorpay checkout signature or webhook — never client-settable.
 *
 * Legacy profile API (/api/profile/*, x-device-token) keeps working on
 * the same user store; see README for the migration notes.
 */

const emailCodes = new EmailCodeStore();
const authSessions = new AuthSessionStore();

/** Pending password signups awaiting email-code verification. */
interface PendingSignup {
  name: string;
  passwordHash: string;
  expiresAt: number;
}
const pendingSignups = new Map<string, PendingSignup>();

// --- Small helpers ---

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function fail(res: Response, status: number, code: string, error: string) {
  return res.status(status).json({ error, code });
}

function unknownKeys(
  value: Record<string, unknown>,
  allowed: string[],
  label: string,
): string | null {
  const unknown = Object.keys(value).filter((k) => !allowed.includes(k));
  return unknown.length ? `Unknown ${label} field(s): ${unknown.join(', ')}.` : null;
}

function validateName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  return name.length >= 1 && name.length <= 60 ? name : null;
}

/** Returns normalized email, null for explicit null, undefined if invalid. */
function validateEmail(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== 'string') return undefined;
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return undefined;
  return email;
}

function validateAvatarUrl(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== 'string' || value.length > 2048) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? value : undefined;
  } catch {
    return undefined;
  }
}

function validateTimezone(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 64) return null;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: value });
    return value;
  } catch {
    return null;
  }
}

const BOOLEAN_SETTINGS = [
  'autoUpdateWallpaper',
  'widget',
  'screensaver',
  'morningSummary',
  'taskReminders',
] as const;

function validateSettings(
  value: unknown,
): { patch: Partial<Settings> } | { error: string } {
  if (value === undefined) return { patch: {} };
  if (!isPlainObject(value)) return { error: 'settings must be an object.' };
  const unknown = unknownKeys(
    value,
    [...BOOLEAN_SETTINGS, 'morningSummaryTime', 'weekStartsOn'],
    'settings',
  );
  if (unknown) return { error: unknown };
  const patch: Partial<Settings> = {};
  for (const key of BOOLEAN_SETTINGS) {
    const v = value[key];
    if (v !== undefined) {
      if (typeof v !== 'boolean') return { error: `settings.${key} must be a boolean.` };
      patch[key] = v;
    }
  }
  if (value.morningSummaryTime !== undefined) {
    const t = value.morningSummaryTime;
    if (typeof t !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) {
      return { error: 'settings.morningSummaryTime must be "HH:MM" (24-hour), e.g. "08:00".' };
    }
    patch.morningSummaryTime = t;
  }
  if (value.weekStartsOn !== undefined) {
    if (value.weekStartsOn !== 'monday' && value.weekStartsOn !== 'sunday') {
      return { error: "settings.weekStartsOn must be 'monday' or 'sunday'." };
    }
    patch.weekStartsOn = value.weekStartsOn;
  }
  return { patch };
}

/**
 * Validate shared profile fields for POST /api/profile, PUT
 * /api/profile/:id and PUT /api/me. `entitlement` is rejected: it is
 * granted only by verified payment. `allowEmail` is false for /api/me
 * (email is the login identity; changing it needs a verified flow).
 */
function validateProfileFields(
  body: Record<string, unknown>,
  opts: { requireName: boolean; allowEmail: boolean },
): { patch: Partial<User> } | { error: string } {
  if (body.entitlement !== undefined) {
    return {
      error:
        'entitlement cannot be set by clients; it is granted after verified payment.',
    };
  }
  const allowed = [
    'name',
    'avatarUrl',
    'language',
    'theme',
    'timezone',
    'settings',
    ...(opts.allowEmail ? ['email'] : []),
  ];
  const unknown = unknownKeys(body, allowed, 'profile');
  if (unknown) return { error: unknown };
  const patch: Partial<User> = {};

  if (body.name !== undefined || opts.requireName) {
    const name = validateName(body.name);
    if (!name) return { error: 'name is required (1-60 characters).' };
    patch.name = name;
  }
  if (opts.allowEmail && body.email !== undefined) {
    const email = validateEmail(body.email);
    if (email === undefined) return { error: 'email must be a valid email address or null.' };
    patch.email = email;
  }
  if (body.avatarUrl !== undefined) {
    const avatarUrl = validateAvatarUrl(body.avatarUrl);
    if (avatarUrl === undefined) return { error: 'avatarUrl must be an http(s) URL or null.' };
    patch.avatarUrl = avatarUrl;
  }
  if (body.language !== undefined) {
    if (body.language !== 'en' && body.language !== 'hi') {
      return { error: "language must be 'en' or 'hi'." };
    }
    patch.language = body.language as Language;
  }
  if (body.theme !== undefined) {
    if (body.theme !== 'cream' && body.theme !== 'ink') {
      return { error: "theme must be 'cream' or 'ink'." };
    }
    patch.theme = body.theme as Theme;
  }
  if (body.timezone !== undefined) {
    const timezone = validateTimezone(body.timezone);
    if (!timezone) {
      return { error: 'timezone must be a valid IANA timezone, e.g. "Asia/Kolkata".' };
    }
    patch.timezone = timezone;
  }
  if (body.settings !== undefined) {
    const result = validateSettings(body.settings);
    if ('error' in result) return result;
    patch.settings = result.patch as Settings; // deep-merged by caller
  }
  return { patch };
}

function applyProfilePatch(user: User, patch: Partial<User>): void {
  if (patch.settings) user.settings = { ...user.settings, ...patch.settings };
  const { settings, ...rest } = patch;
  Object.assign(user, rest);
  const now = new Date().toISOString();
  user.updatedAt = now;
  user.lastSeenAt = now;
}

function newUser(partial: Partial<User> & { email: string | null; name: string }): User {
  const now = new Date().toISOString();
  return {
    id: randomUUID(),
    avatarUrl: null,
    googleId: null,
    githubId: null,
    passwordHash: null,
    emailVerified: false,
    passwordResetTokenHash: null,
    passwordResetExpiresAt: null,
    language: 'en',
    theme: 'cream',
    timezone: DEFAULT_TIMEZONE,
    settings: { ...DEFAULT_SETTINGS },
    entitlement: { ...DEFAULT_ENTITLEMENT },
    devices: [],
    createdAt: now,
    updatedAt: now,
    lastSeenAt: now,
    ...partial,
  };
}

function authResponse(
  res: Response,
  user: User,
  isNewUser: boolean,
  extra: Record<string, unknown> = {},
) {
  const secret = getJwtSecret();
  if (!secret) {
    return fail(res, 503, 'AUTH_NOT_CONFIGURED', 'JWT_SECRET is not configured.');
  }
  return res.json({
    ...extra,
    token: signJwt(user, secret),
    user: publicUser(user),
    entitlement: user.entitlement,
    devices: user.devices,
    isNewUser,
  });
}

/** Passwords: 8-128 characters. Returns the password or null. */
function validatePassword(value: unknown): string | null {
  return typeof value === 'string' && value.length >= 8 && value.length <= 128
    ? value
    : null;
}

/** Map an EmailCodeStore.verify failure to the API error response. */
function codeVerifyError(
  res: Response,
  result: { ok: false; reason: 'expired' | 'invalid' | 'too_many_attempts' },
) {
  const messages = {
    expired: 'Code expired or not requested. Request a new code.',
    invalid: 'Incorrect code.',
    too_many_attempts: 'Too many incorrect attempts. Request a new code.',
  } as const;
  return fail(
    res,
    result.reason === 'too_many_attempts' ? 429 : 401,
    result.reason === 'expired'
      ? 'CODE_EXPIRED'
      : result.reason === 'too_many_attempts'
        ? 'TOO_MANY_ATTEMPTS'
        : 'INVALID_CODE',
    messages[result.reason],
  );
}

type IssueCodeResult =
  | { kind: 'sent' }
  | { kind: 'dev'; code: string }
  | { kind: 'rate_limited' | 'not_configured' | 'send_failed' };

/**
 * Issue + email a 6-digit code for a purpose. The stored code is
 * discarded when sending fails / email is unconfigured. `dev` (code
 * returned to the caller) only happens outside production with no
 * Brevo key configured.
 */
async function issueCode(
  req: Request,
  email: string,
  purpose: CodePurpose,
): Promise<IssueCodeResult> {
  const result = emailCodes.request(email, req.ip ?? 'unknown', purpose);
  if ('rateLimited' in result) return { kind: 'rate_limited' };
  let sent: Awaited<ReturnType<typeof sendEmailCode>>;
  try {
    sent = await sendEmailCode(email, result.code, purpose);
  } catch (err) {
    emailCodes.discard(email, purpose);
    console.error(err);
    return { kind: 'send_failed' };
  }
  if (sent === 'not_configured') {
    emailCodes.discard(email, purpose);
    return { kind: 'not_configured' };
  }
  if (sent === 'dev') {
    console.log(`[dev] YoloDay ${purpose} code for ${email}: ${result.code}`);
    return { kind: 'dev', code: result.code };
  }
  return { kind: 'sent' };
}

/** Map an issueCode failure to an API error; null when the code went out. */
function issueCodeError(res: Response, result: IssueCodeResult) {
  if (result.kind === 'rate_limited') {
    return fail(res, 429, 'RATE_LIMITED', 'Too many code requests. Try again later.');
  }
  if (result.kind === 'send_failed') {
    return fail(res, 502, 'EMAIL_SEND_FAILED', 'Could not send the code email.');
  }
  if (result.kind === 'not_configured') {
    return fail(res, 503, 'EMAIL_NOT_CONFIGURED', 'Email login is not configured.');
  }
  return null;
}

/**
 * Public base URL of this API, used to build the OAuth callback URIs
 * (which must match the single URI registered with each provider
 * exactly). API_PUBLIC_URL wins; otherwise derive from the request
 * (trust proxy is on, so req.protocol honours X-Forwarded-Proto).
 */
function apiPublicUrl(req: Request): string {
  const configured = (process.env.API_PUBLIC_URL ?? '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  return `${req.protocol}://${req.get('host')}`;
}

type OAuthProvider = 'google' | 'github';

function oauthCallbackUrl(req: Request, provider: OAuthProvider): string {
  return `${apiPublicUrl(req)}/api/auth/${provider}/callback`;
}

export const DEFAULT_WEB_URL = 'https://yoloday.onrender.com';

/**
 * Public website base URL for emailed links (password reset). WEB_URL
 * may hold a comma-separated CORS origin list — the first entry is the
 * canonical site. Unset/invalid → the production website default.
 */
function webBaseUrl(): string {
  const first = (process.env.WEB_URL ?? '')
    .split(',')[0]
    .trim()
    .replace(/\/+$/, '');
  if (first) {
    try {
      const url = new URL(first);
      if (url.protocol === 'https:' || url.protocol === 'http:') return first;
    } catch {
      // fall through to the default
    }
    console.error(`WEB_URL is not a valid http(s) URL; using ${DEFAULT_WEB_URL} for links.`);
  }
  return DEFAULT_WEB_URL;
}

/** Professional black/light-yellow page shown after OAuth (resultPage.ts). */
function oauthResultPage(res: Response, status: number, title: string, message: string) {
  return sendResultPage(res, status, title, message);
}

/** Error with an HTTP status + API error code, for provider exchanges. */
class AuthFlowError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Find-or-create an account for a verified identity. Matching order:
 * provider id first, then email (links the provider to the existing
 * account). Callers must only pass provider-verified emails.
 */
async function upsertIdentityUser(identity: {
  email: string;
  name?: string | null;
  avatarUrl?: string | null;
  googleId?: string;
  githubId?: string;
}): Promise<{ user: User; isNewUser: boolean }> {
  const users = await loadUsers();
  let user =
    (identity.googleId && users.find((u) => u.googleId === identity.googleId)) ||
    (identity.githubId && users.find((u) => u.githubId === identity.githubId)) ||
    users.find((u) => u.email === identity.email) ||
    undefined;

  const now = new Date().toISOString();
  if (!user) {
    user = newUser({
      email: identity.email,
      name: validateName(identity.name) ?? identity.email.split('@')[0],
      avatarUrl: validateAvatarUrl(identity.avatarUrl ?? null) ?? null,
      googleId: identity.googleId ?? null,
      githubId: identity.githubId ?? null,
      // Callers only pass verified emails (code / provider-verified).
      emailVerified: true,
    });
    users.push(user);
    await saveUsers();
    return { user, isNewUser: true };
  }

  if (identity.googleId) user.googleId = identity.googleId;
  if (identity.githubId) user.githubId = identity.githubId;
  if (!user.email) user.email = identity.email;
  if (user.email === identity.email) user.emailVerified = true;
  // Replace a placeholder name (email prefix) with the provider name;
  // never overwrite a name the user set themselves.
  const providerName = validateName(identity.name);
  if (providerName && user.name === identity.email.split('@')[0]) user.name = providerName;
  if (!user.avatarUrl && identity.avatarUrl) {
    user.avatarUrl = validateAvatarUrl(identity.avatarUrl) ?? null;
  }
  user.updatedAt = now;
  user.lastSeenAt = now;
  await saveUsers();
  return { user, isNewUser: false };
}

// --- App setup ---

const app = express();
app.set('trust proxy', 1); // Render etc. sit behind one proxy hop (for req.ip)

const webOrigins = (process.env.WEB_URL ?? '')
  .split(',')
  .map((s) => s.trim().replace(/\/$/, ''))
  .filter(Boolean);
app.use(
  cors({
    origin(origin, callback) {
      // No Origin = native app / curl. Allowed: WEB_URL origins, the
      // production website, Tauri desktop origins, and localhost dev.
      const allowed =
        !origin ||
        webOrigins.length === 0 ||
        webOrigins.includes(origin) ||
        origin === 'https://yoloday.onrender.com' ||
        origin === 'tauri://localhost' ||
        origin === 'https://tauri.localhost' ||
        origin === 'http://tauri.localhost' ||
        /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
      if (allowed) {
        callback(null, true);
      } else {
        callback(new Error('Origin not allowed by CORS.'));
      }
    },
  }),
);

// Razorpay webhook needs the exact raw body for signature verification,
// so it is registered before the JSON parser.
app.post(
  '/api/payments/razorpay/webhook',
  express.raw({ type: '*/*', limit: '256kb' }),
  async (req, res, next) => {
    try {
      const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
      if (!webhookSecret) {
        return fail(res, 503, 'PAYMENTS_NOT_CONFIGURED', 'Razorpay webhook is not configured.');
      }
      const rawBody: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
      const signature = req.header('x-razorpay-signature');
      if (!verifyRazorpayWebhookSignature(rawBody, signature, webhookSecret)) {
        return fail(res, 400, 'INVALID_SIGNATURE', 'Invalid webhook signature.');
      }
      let event: any;
      try {
        event = JSON.parse(rawBody.toString('utf8'));
      } catch {
        return fail(res, 400, 'INVALID_PAYLOAD', 'Webhook body is not valid JSON.');
      }

      if (event.event !== 'payment.captured' && event.event !== 'order.paid') {
        return res.json({ ok: true, ignored: true });
      }
      const payment = event.payload?.payment?.entity;
      const order = event.payload?.order?.entity;
      const userId: unknown = payment?.notes?.userId ?? order?.notes?.userId;
      const orderId: string | undefined = payment?.order_id ?? order?.id;
      const paymentId: string | undefined = payment?.id;
      if (typeof userId !== 'string' || !userId) {
        return res.json({ ok: true, ignored: true, reason: 'missing notes.userId' });
      }
      const users = await loadUsers();
      const user = users.find((u) => u.id === userId);
      if (!user) return res.json({ ok: true, ignored: true, reason: 'unknown user' });

      const result = await grantLifetime(user, orderId, paymentId);
      if (result === 'payment_claimed_by_other') {
        // Still 200 so Razorpay stops retrying; the payment belongs to
        // another account and must not unlock this one.
        return res.json({ ok: true, ignored: true, reason: 'payment already claimed' });
      }
      return res.json({ ok: true, entitlement: user.entitlement });
    } catch (err) {
      return next(err);
    }
  },
);


// Slack slash command: signature is over the exact raw form body, so
// this route is registered before the body parsers (like Razorpay).
// One fixed Request URL for every workspace —
//   ${API_PUBLIC_URL}/api/slack/command
// (Socket Mode must be OFF in the Slack app or Slack never calls it.)
// The generic per-user webhook (/api/hooks/:token) stays as fallback.
app.post(
  '/api/slack/command',
  express.raw({ type: '*/*', limit: '64kb' }),
  async (req, res, next) => {
    const ephemeral = (text: string) =>
      res.json({ response_type: 'ephemeral', text });
    try {
      const signingSecret = process.env[SLACK_SIGNING_SECRET_ENV]?.trim();
      if (!signingSecret) {
        return res.status(503).json({
          response_type: 'ephemeral',
          text: 'Slack is not configured on the YoloDay server yet.',
        });
      }
      const rawBody: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
      if (
        !verifySlackSignature(
          rawBody,
          req.header('x-slack-request-timestamp'),
          req.header('x-slack-signature'),
          signingSecret,
        )
      ) {
        return fail(res, 401, 'INVALID_SIGNATURE', 'Invalid Slack signature.');
      }
      const form = Object.fromEntries(new URLSearchParams(rawBody.toString('utf8')));
      const teamId = typeof form.team_id === 'string' ? form.team_id : '';
      const slackUserId = typeof form.user_id === 'string' ? form.user_id : '';
      const teamName =
        typeof form.team_domain === 'string' && form.team_domain ? form.team_domain : null;
      if (!teamId || !slackUserId) {
        return ephemeral('YoloDay could not identify your Slack workspace/user.');
      }
      if (!consumeHookRateLimit(`slack:${teamId}:${slackUserId}`)) {
        return ephemeral('Too many /yoloday calls. Try again in a minute.');
      }

      const links = await loadSlackLinks();
      const link = links.find((l) => l.teamId === teamId && l.slackUserId === slackUserId);
      if (!link) {
        // Unlinked member: issue a one-time code (replaces any prior
        // code for this member) to enter in YoloDay Settings.
        const code = generateSlackLinkCode();
        const now = new Date();
        const codes = await loadSlackLinkCodes();
        const kept = codes.filter(
          (c) => !(c.teamId === teamId && c.slackUserId === slackUserId),
        );
        codes.length = 0;
        codes.push(
          ...kept,
          {
            id: `${teamId}:${slackUserId}`,
            teamId,
            teamName,
            slackUserId,
            codeHash: hashSlackLinkCode(code),
            expiresAt: new Date(now.getTime() + SLACK_LINK_CODE_TTL_MS).toISOString(),
            attempts: 0,
            createdAt: now.toISOString(),
          },
        );
        await saveSlackLinkCodes();
        return ephemeral(
          `Link Slack to YoloDay first: open YoloDay → Settings → Integrations → Slack, ` +
            `enter code ${code} (valid 15 minutes), then run /yoloday again. ` +
            `No account yet? Create one in the app, then enter the code.`,
        );
      }

      const users = await loadUsers();
      const user = users.find((u) => u.id === link.userId);
      if (!user) {
        return ephemeral('Your linked YoloDay account no longer exists. Disconnect Slack in YoloDay Settings and link again.');
      }
      // The linked account's Slack options (default tag/date);
      // settable in Settings even for link-code members, who have
      // no integration record.
      const slackOptions = optionsForUser(
        await loadIntegrationOptions(),
        user.id,
        'slack',
      ) as SlackIntegrationOptions;
      const input = parseHookPayload(form, user.timezone, null, slackOptions);
      if (!input) {
        return ephemeral('Usage: /yoloday <task> [today|tomorrow] [6pm] [#tag] — e.g. /yoloday buy milk tomorrow 6pm #home');
      }
      const all = await loadTasks();
      const stored = all[user.id];
      const { tasks: existing } = normalizeTasks(
        Array.isArray(stored?.tasks) ? stored.tasks : [],
        todayInTimezone(user.timezone),
      );
      const incoming = hookInputToTask(input, randomUUID());
      const { tasks, counts } = mergeImportedTasks(existing, [incoming]);
      const deduped = counts.imported === 0;
      const task =
        tasks.find(
          (t) => input.externalId && t.source === input.source && t.externalId === input.externalId,
        ) ?? incoming;
      if (!deduped || counts.updated > 0) {
        const updatedAt = new Date().toISOString();
        all[user.id] = { tasks, updatedAt };
        // Registry entries for the new task's tags (default tag + #tags),
        // broadcast before tasks-updated so clients can colour it.
        await autoRegisterTaskTags(user.id, incoming.tags);
        broadcastTasksUpdated(user.id, {
          tasks,
          updatedAt,
          originDeviceId: null,
          originConnectionId: null,
        });
        await saveTasks();
      }
      link.lastUsedAt = new Date().toISOString();
      link.updatedAt = link.lastUsedAt;
      if (teamName && !link.teamName) link.teamName = teamName;
      await saveSlackLinks();
      return ephemeral(
        deduped
          ? `Already in YoloDay: ${task.title} (${task.date}${task.time ? ` ${task.time}` : ''})`
          : `Added to YoloDay: ${task.title} (${task.date}${task.time ? ` ${task.time}` : ''})`,
      );
    } catch (err) {
      return next(err);
    }
  },
);

app.use(express.json({ limit: '512kb' }));
// Webhook callers: Slack slash commands are form-encoded, simple
// tools POST text/plain. Small limits — a task title is tiny.
app.use(express.urlencoded({ extended: false, limit: '64kb' }));
app.use(express.text({ type: 'text/plain', limit: '64kb' }));

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'yoloday-api',
    version: '0.3.0',
    database: databaseStatus(),
    auth: {
      email: Boolean(process.env.BREVO_API_KEY) || !isProduction(),
      google: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
      github: Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET),
    },
    payments: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
    integrations: {
      encryption: encryptionConfigured(),
      configured: INTEGRATION_PROVIDERS.filter(
        (provider) => missingEnvFor(provider).length === 0,
      ).map((provider) => provider.id),
      // Optional cache + hourly scheduler (counts only, no accounts).
      redisConfigured: redisConfigured(),
      syncScheduler: syncSchedulerStatus(),
    },
  });
});

// --- JWT auth middleware ---

interface AuthedRequest extends Request {
  user?: User;
}

/**
 * JWT auth. `allowQueryToken` is ONLY for GET /api/tasks/stream:
 * browser EventSource (and some React Native SSE clients) cannot set
 * an Authorization header, so that one endpoint also accepts
 * `?token=<jwt>`. Every other endpoint stays Bearer-only (query
 * tokens can end up in proxy/server logs — prefer the header).
 */
function requireAuthWith(opts: { allowQueryToken?: boolean } = {}) {
  return async (req: AuthedRequest, res: Response, next: NextFunction) => {
    try {
      const secret = getJwtSecret();
      if (!secret) {
        return fail(res, 503, 'AUTH_NOT_CONFIGURED', 'JWT_SECRET is not configured.');
      }
      const header = req.header('authorization') ?? '';
      let token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
      if (!token && opts.allowQueryToken && typeof req.query.token === 'string') {
        token = req.query.token.trim();
      }
      const payload = token ? verifyJwt(token, secret) : null;
      if (!payload) {
        return fail(res, 401, 'UNAUTHORIZED', 'Missing or invalid Bearer token.');
      }
      const users = await loadUsers();
      const user = users.find((u) => u.id === payload.sub);
      if (!user) return fail(res, 401, 'UNAUTHORIZED', 'Account no longer exists.');
      req.user = user;
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

const requireAuth = requireAuthWith();

// --- Email code auth ---

app.post('/api/auth/email/request', async (req, res, next) => {
  try {
    const body = isPlainObject(req.body) ? req.body : {};
    const email = validateEmail(body.email);
    if (!email) return fail(res, 400, 'INVALID_EMAIL', 'A valid email is required.');

    const result = await issueCode(req, email, 'login');
    const error = issueCodeError(res, result);
    if (error) return error;
    return res.json({
      ok: true,
      expiresInSeconds: CODE_TTL_MS / 1000,
      // Dev fallback only (never in production): no Brevo key configured.
      ...(result.kind === 'dev' ? { devCode: result.code } : {}),
    });
  } catch (err) {
    return next(err);
  }
});

app.post('/api/auth/email/verify', async (req, res, next) => {
  try {
    const body = isPlainObject(req.body) ? req.body : {};
    const email = validateEmail(body.email);
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    if (!email) return fail(res, 400, 'INVALID_EMAIL', 'A valid email is required.');
    if (!/^\d{6}$/.test(code)) {
      return fail(res, 400, 'INVALID_CODE', 'code must be the 6-digit code from the email.');
    }
    const result = emailCodes.verify(email, code, 'login');
    if (!result.ok) return codeVerifyError(res, result);
    const { user, isNewUser } = await upsertIdentityUser({
      email,
      name: typeof body.name === 'string' ? body.name : null,
    });
    return authResponse(res, user, isNewUser);
  } catch (err) {
    return next(err);
  }
});

// --- Password auth (signup verified by email code, like CodeTogether) ---

app.post('/api/auth/signup', async (req, res, next) => {
  try {
    const body = isPlainObject(req.body) ? req.body : {};
    const name = validateName(body.name);
    const email = validateEmail(body.email);
    const password = validatePassword(body.password);
    if (!name) return fail(res, 400, 'INVALID_NAME', 'name is required (1-60 characters).');
    if (!email) return fail(res, 400, 'INVALID_EMAIL', 'A valid email is required.');
    if (!password) {
      return fail(res, 400, 'INVALID_PASSWORD', 'password must be 8-128 characters.');
    }

    const users = await loadUsers();
    const existing = users.find((u) => u.email === email);
    if (existing?.passwordHash && existing.emailVerified) {
      return fail(
        res,
        409,
        'EMAIL_TAKEN',
        'An account with this email already exists. Sign in instead.',
      );
    }

    // Hash before issuing the code; the pending signup (never the raw
    // password) lives in memory until the code is verified (10 min,
    // same TTL as the code). An existing passwordless account (legacy
    // email-code / OAuth) gets the password attached on verify.
    const passwordHash = await hashPassword(password);
    const result = await issueCode(req, email, 'signup');
    const error = issueCodeError(res, result);
    if (error) return error;
    pendingSignups.set(email, { name, passwordHash, expiresAt: Date.now() + CODE_TTL_MS });
    return res.json({
      ok: true,
      email,
      expiresInSeconds: CODE_TTL_MS / 1000,
      ...(result.kind === 'dev' ? { devCode: result.code } : {}),
    });
  } catch (err) {
    return next(err);
  }
});

app.post('/api/auth/signup/verify', async (req, res, next) => {
  try {
    const body = isPlainObject(req.body) ? req.body : {};
    const email = validateEmail(body.email);
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    if (!email) return fail(res, 400, 'INVALID_EMAIL', 'A valid email is required.');
    if (!/^\d{6}$/.test(code)) {
      return fail(res, 400, 'INVALID_CODE', 'code must be the 6-digit code from the email.');
    }
    const pending = pendingSignups.get(email);
    if (!pending || pending.expiresAt < Date.now()) {
      pendingSignups.delete(email);
      return fail(res, 401, 'CODE_EXPIRED', 'Signup expired or not started. Sign up again.');
    }
    const result = emailCodes.verify(email, code, 'signup');
    if (!result.ok) return codeVerifyError(res, result);
    pendingSignups.delete(email);

    const users = await loadUsers();
    const now = new Date().toISOString();
    let user = users.find((u) => u.email === email);
    const isNewUser = !user;
    if (!user) {
      user = newUser({
        email,
        name: pending.name,
        passwordHash: pending.passwordHash,
        emailVerified: true,
      });
      users.push(user);
    } else {
      user.passwordHash = pending.passwordHash;
      user.emailVerified = true;
      user.updatedAt = now;
      user.lastSeenAt = now;
    }
    await saveUsers();
    return authResponse(res, user, isNewUser);
  } catch (err) {
    return next(err);
  }
});

// Verified against when the email is unknown, so signin timing does
// not reveal whether an account exists. Lazily generated once.
let dummyPasswordHash: Promise<string> | null = null;

app.post('/api/auth/signin', async (req, res, next) => {
  try {
    const body = isPlainObject(req.body) ? req.body : {};
    const email = validateEmail(body.email);
    const password = typeof body.password === 'string' ? body.password : '';
    if (!email) return fail(res, 400, 'INVALID_EMAIL', 'A valid email is required.');
    if (!password) return fail(res, 400, 'INVALID_PASSWORD', 'password is required.');

    const users = await loadUsers();
    const user = users.find((u) => u.email === email);
    if (!user) {
      dummyPasswordHash ??= hashPassword(randomBytes(24).toString('hex'));
      await verifyPassword(password, await dummyPasswordHash);
      return fail(res, 401, 'INVALID_CREDENTIALS', 'Incorrect email or password.');
    }
    if (!user.passwordHash) {
      // Legacy email-code / OAuth-only account: no password to check.
      return fail(
        res,
        401,
        'PASSWORD_NOT_SET',
        'No password is set for this account. Use "forgot password" to set one.',
      );
    }
    if (!(await verifyPassword(password, user.passwordHash))) {
      return fail(res, 401, 'INVALID_CREDENTIALS', 'Incorrect email or password.');
    }
    user.lastSeenAt = new Date().toISOString();
    await saveUsers();
    return authResponse(res, user, false);
  } catch (err) {
    return next(err);
  }
});

app.post('/api/auth/password/forgot', async (req, res, next) => {
  try {
    const body = isPlainObject(req.body) ? req.body : {};
    const email = validateEmail(body.email);
    if (!email) return fail(res, 400, 'INVALID_EMAIL', 'A valid email is required.');

    // Always ok — never reveal whether the account exists. Rate limits
    // are consumed either way; a code is only issued/emailed when the
    // account exists. Also serves legacy passwordless accounts:
    // resetting is how they set their first password.
    const users = await loadUsers();
    const exists = users.some((u) => u.email === email);
    if (!exists) {
      if (!emailCodes.consumeRateLimit(email, req.ip ?? 'unknown')) {
        return fail(res, 429, 'RATE_LIMITED', 'Too many code requests. Try again later.');
      }
      return res.json({ ok: true, expiresInSeconds: CODE_TTL_MS / 1000 });
    }
    const result = await issueCode(req, email, 'reset');
    if (result.kind === 'rate_limited') {
      return fail(res, 429, 'RATE_LIMITED', 'Too many code requests. Try again later.');
    }
    if (result.kind === 'send_failed' || result.kind === 'not_configured') {
      // Still ok (no enumeration / provider-state leak); logged server-side.
      console.error(`password reset code for ${email} not sent: ${result.kind}`);
      return res.json({ ok: true, expiresInSeconds: CODE_TTL_MS / 1000 });
    }
    return res.json({
      ok: true,
      expiresInSeconds: CODE_TTL_MS / 1000,
      // Dev only: devCode is returned only for an existing account, so
      // in dev this endpoint does reveal existence. Never in production.
      ...(result.kind === 'dev' ? { devCode: result.code } : {}),
    });
  } catch (err) {
    return next(err);
  }
});

app.post('/api/auth/password/reset', async (req, res, next) => {
  try {
    const body = isPlainObject(req.body) ? req.body : {};
    const email = validateEmail(body.email);
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    const password = validatePassword(body.password);
    if (!email) return fail(res, 400, 'INVALID_EMAIL', 'A valid email is required.');
    if (!/^\d{6}$/.test(code)) {
      return fail(res, 400, 'INVALID_CODE', 'code must be the 6-digit code from the email.');
    }
    if (!password) {
      return fail(res, 400, 'INVALID_PASSWORD', 'password must be 8-128 characters.');
    }
    const result = emailCodes.verify(email, code, 'reset');
    if (!result.ok) return codeVerifyError(res, result);

    const users = await loadUsers();
    const user = users.find((u) => u.email === email);
    if (!user) return fail(res, 401, 'INVALID_CODE', 'Incorrect code.');
    const now = new Date().toISOString();
    user.passwordHash = await hashPassword(password);
    user.emailVerified = true;
    // A successful reset kills any outstanding reset link too.
    user.passwordResetTokenHash = null;
    user.passwordResetExpiresAt = null;
    user.updatedAt = now;
    user.lastSeenAt = now;
    await saveUsers();
    return authResponse(res, user, false);
  } catch (err) {
    return next(err);
  }
});

// --- Password reset LINK flow ---
//
// POST /api/auth/forgot-password emails `${WEB_URL}/reset-password?token=…`
// (1-hour, single-use; only the SHA-256 hash is stored on the user).
// The code-based /password/forgot + /password/reset above keep working
// alongside it. Both share the email-code rate limits.

const FORGOT_PASSWORD_MESSAGE =
  'If an account exists for that email, a password reset link has been sent.';

app.post('/api/auth/forgot-password', async (req, res, next) => {
  try {
    const body = isPlainObject(req.body) ? req.body : {};
    const email = validateEmail(body.email);
    if (!email) return fail(res, 400, 'INVALID_EMAIL', 'A valid email is required.');

    // Generic 200 either way — never reveal whether the account exists
    // (rate limits are consumed identically; 429 reveals nothing).
    const generic = (extra: Record<string, unknown> = {}) =>
      res.json({
        ok: true,
        message: FORGOT_PASSWORD_MESSAGE,
        expiresInSeconds: RESET_TOKEN_TTL_MS / 1000,
        ...extra,
      });

    if (!emailCodes.consumeRateLimit(email, req.ip ?? 'unknown')) {
      return fail(res, 429, 'RATE_LIMITED', 'Too many reset requests. Try again later.');
    }

    const users = await loadUsers();
    const user = users.find((u) => u.email === email);
    if (!user) return generic();

    // Also serves legacy passwordless accounts: resetting is how they
    // set their first password. A new request replaces the old token.
    const { token, tokenHash, expiresAt } = createResetToken();
    user.passwordResetTokenHash = tokenHash;
    user.passwordResetExpiresAt = expiresAt;
    await saveUsers();

    const resetLink = `${webBaseUrl()}/reset-password?token=${encodeURIComponent(token)}`;
    let sent: Awaited<ReturnType<typeof sendPasswordResetEmail>>;
    try {
      sent = await sendPasswordResetEmail(email, resetLink);
    } catch (err) {
      console.error(err);
      sent = 'not_configured'; // handled below: clear + generic 200
    }
    if (sent === 'dev') {
      // Dev only (NODE_ENV != production and no Brevo key): hand the
      // token back for testing. This does reveal existence in dev —
      // never in production, where the response is always generic.
      console.log(`[dev] YoloDay password reset link for ${email}: ${resetLink}`);
      return generic({ devResetToken: token });
    }
    if (sent === 'not_configured') {
      // Email not configured / send failed: don't leave a live token
      // nobody received, and don't leak provider state — still generic.
      console.error(`password reset link for ${email} not sent (email not configured/failed)`);
      user.passwordResetTokenHash = null;
      user.passwordResetExpiresAt = null;
      await saveUsers();
      return generic();
    }
    return generic();
  } catch (err) {
    return next(err);
  }
});

app.post('/api/auth/reset-password', async (req, res, next) => {
  try {
    const body = isPlainObject(req.body) ? req.body : {};
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    const password = validatePassword(body.password);
    if (!token || token.length > 512) {
      return fail(
        res,
        400,
        'INVALID_RESET_TOKEN',
        'This password reset link is invalid. Request a new one.',
      );
    }
    if (!password) {
      // Checked before consuming the token, so a weak password doesn't
      // burn the link — the user can retry from the same email.
      return fail(res, 400, 'INVALID_PASSWORD', 'password must be 8-128 characters.');
    }

    const tokenHash = hashResetToken(token);
    const users = await loadUsers();
    const user = users.find((u) => {
      if (!u.passwordResetTokenHash) return false;
      const expected = Buffer.from(u.passwordResetTokenHash);
      const actual = Buffer.from(tokenHash);
      return expected.length === actual.length && timingSafeEqual(expected, actual);
    });
    if (!user) {
      return fail(
        res,
        400,
        'INVALID_RESET_TOKEN',
        'This password reset link is invalid or has already been used. Request a new one.',
      );
    }
    const expiresAt = user.passwordResetExpiresAt
      ? Date.parse(user.passwordResetExpiresAt)
      : NaN;
    if (Number.isNaN(expiresAt) || expiresAt < Date.now()) {
      user.passwordResetTokenHash = null;
      user.passwordResetExpiresAt = null;
      await saveUsers();
      return fail(
        res,
        400,
        'RESET_TOKEN_EXPIRED',
        'This password reset link has expired. Request a new one.',
      );
    }

    const now = new Date().toISOString();
    user.passwordHash = await hashPassword(password);
    user.emailVerified = true;
    // Single-use: clear the link token (and any outstanding reset code).
    user.passwordResetTokenHash = null;
    user.passwordResetExpiresAt = null;
    if (user.email) emailCodes.discard(user.email, 'reset');
    user.updatedAt = now;
    user.lastSeenAt = now;
    await saveUsers();
    // Auto sign-in: same auth response as signin, plus ok:true.
    return authResponse(res, user, false, { ok: true });
  } catch (err) {
    return next(err);
  }
});

// --- Google / GitHub OAuth ---
//
// Primary flow is the server-side "bounce": clients open
// GET /api/auth/<provider>/start and the provider redirects back to
// the single registered callback URI
//   ${API_PUBLIC_URL}/api/auth/google/callback
//   ${API_PUBLIC_URL}/api/auth/github/callback
// Mobile then deep-links to yoloday://auth?token=…; desktop completes
// an auth session the app polls. The legacy POST code-exchange
// endpoints stay for clients that obtain a code themselves.

interface OAuthIdentity {
  email: string;
  name: string | null;
  avatarUrl: string | null;
  googleId?: string;
  githubId?: string;
}

function providerConfig(provider: OAuthProvider): { clientId: string; clientSecret: string } | null {
  const clientId =
    provider === 'google' ? process.env.GOOGLE_CLIENT_ID : process.env.GITHUB_CLIENT_ID;
  const clientSecret =
    provider === 'google' ? process.env.GOOGLE_CLIENT_SECRET : process.env.GITHUB_CLIENT_SECRET;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

function providerNotConfigured(res: Response, provider: OAuthProvider) {
  return fail(
    res,
    503,
    provider === 'google' ? 'GOOGLE_NOT_CONFIGURED' : 'GITHUB_NOT_CONFIGURED',
    `${provider === 'google' ? 'Google' : 'GitHub'} login is not configured.`,
  );
}

async function exchangeGoogleCode(code: string, redirectUri: string): Promise<OAuthIdentity> {
  const config = providerConfig('google');
  if (!config) throw new AuthFlowError(503, 'GOOGLE_NOT_CONFIGURED', 'Google login is not configured.');
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  const tokenData: any = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new AuthFlowError(401, 'GOOGLE_AUTH_FAILED', 'Google code exchange failed.');
  }
  const infoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  const info: any = await infoRes.json().catch(() => ({}));
  const email = validateEmail(info.email);
  if (!infoRes.ok || !info.sub || !email) {
    throw new AuthFlowError(401, 'GOOGLE_AUTH_FAILED', 'Could not read Google profile.');
  }
  if (info.email_verified === false) {
    throw new AuthFlowError(401, 'EMAIL_NOT_VERIFIED', 'Google email is not verified.');
  }
  return {
    email,
    name: info.name ?? null,
    avatarUrl: info.picture ?? null,
    googleId: String(info.sub),
  };
}

async function exchangeGithubCode(
  code: string,
  redirectUri?: string,
): Promise<OAuthIdentity> {
  const config = providerConfig('github');
  if (!config) throw new AuthFlowError(503, 'GITHUB_NOT_CONFIGURED', 'GitHub login is not configured.');
  const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code,
      ...(redirectUri ? { redirect_uri: redirectUri } : {}),
    }),
  });
  const tokenData: any = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new AuthFlowError(401, 'GITHUB_AUTH_FAILED', 'GitHub code exchange failed.');
  }
  const ghHeaders = {
    Authorization: `Bearer ${tokenData.access_token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'YoloDay-API',
  };
  const [userRes, emailsRes] = await Promise.all([
    fetch('https://api.github.com/user', { headers: ghHeaders }),
    fetch('https://api.github.com/user/emails', { headers: ghHeaders }),
  ]);
  const ghUser: any = await userRes.json().catch(() => ({}));
  const ghEmails: any = await emailsRes.json().catch(() => []);
  if (!userRes.ok || !ghUser.id) {
    throw new AuthFlowError(401, 'GITHUB_AUTH_FAILED', 'Could not read GitHub profile.');
  }
  // Only a verified email may identify/link an account.
  const verified = Array.isArray(ghEmails)
    ? ghEmails.filter((e: any) => e && e.verified && validateEmail(e.email))
    : [];
  const primary = verified.find((e: any) => e.primary) ?? verified[0];
  const email = primary ? validateEmail(primary.email) : null;
  if (!email) {
    throw new AuthFlowError(
      401,
      'EMAIL_NOT_VERIFIED',
      'GitHub account has no verified email (request the user:email scope).',
    );
  }
  return {
    email,
    name: ghUser.name ?? ghUser.login ?? null,
    avatarUrl: ghUser.avatar_url ?? null,
    githubId: String(ghUser.id),
  };
}

function exchangeProviderCode(
  provider: OAuthProvider,
  code: string,
  redirectUri: string,
): Promise<OAuthIdentity> {
  return provider === 'google'
    ? exchangeGoogleCode(code, redirectUri)
    : exchangeGithubCode(code, redirectUri);
}

// Legacy direct code exchange (client obtained the code itself).

app.post('/api/auth/google', async (req, res, next) => {
  try {
    if (!providerConfig('google')) return providerNotConfigured(res, 'google');
    const body = isPlainObject(req.body) ? req.body : {};
    const code = typeof body.code === 'string' ? body.code : '';
    const redirectUri = typeof body.redirectUri === 'string' ? body.redirectUri : '';
    if (!code || !redirectUri) {
      return fail(res, 400, 'INVALID_REQUEST', 'code and redirectUri are required.');
    }
    const identity = await exchangeGoogleCode(code, redirectUri);
    const { user, isNewUser } = await upsertIdentityUser(identity);
    return authResponse(res, user, isNewUser);
  } catch (err) {
    if (err instanceof AuthFlowError) return fail(res, err.status, err.code, err.message);
    return next(err);
  }
});

app.post('/api/auth/github', async (req, res, next) => {
  try {
    if (!providerConfig('github')) return providerNotConfigured(res, 'github');
    const body = isPlainObject(req.body) ? req.body : {};
    const code = typeof body.code === 'string' ? body.code : '';
    if (!code) return fail(res, 400, 'INVALID_REQUEST', 'code is required.');
    const redirectUri =
      typeof body.redirectUri === 'string' && body.redirectUri ? body.redirectUri : undefined;
    const identity = await exchangeGithubCode(code, redirectUri);
    const { user, isNewUser } = await upsertIdentityUser(identity);
    return authResponse(res, user, isNewUser);
  } catch (err) {
    if (err instanceof AuthFlowError) return fail(res, err.status, err.code, err.message);
    return next(err);
  }
});

// OAuth bounce: start → provider → callback → deep link / session.

function oauthAuthorizeUrl(
  req: Request,
  provider: OAuthProvider,
  platform: AuthPlatform,
  sessionId: string | null,
  secret: string,
): string {
  const config = providerConfig(provider) as { clientId: string; clientSecret: string };
  const state = signOAuthState({ platform, sessionId }, secret);
  const redirectUri = oauthCallbackUrl(req, provider);
  if (provider === 'google') {
    const params = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      prompt: 'select_account',
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
  }
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: redirectUri,
    scope: 'read:user user:email',
    state,
    allow_signup: 'true',
  });
  return `https://github.com/login/oauth/authorize?${params}`;
}

function oauthStartHandler(provider: OAuthProvider) {
  return (req: Request, res: Response) => {
    const config = providerConfig(provider);
    if (!config) return providerNotConfigured(res, provider);
    const secret = getJwtSecret();
    if (!secret) {
      return fail(res, 503, 'AUTH_NOT_CONFIGURED', 'JWT_SECRET is not configured.');
    }
    const platformParam = typeof req.query.platform === 'string' ? req.query.platform : '';
    if (platformParam && platformParam !== 'mobile' && platformParam !== 'desktop') {
      return fail(res, 400, 'INVALID_PLATFORM', "platform must be 'mobile' or 'desktop'.");
    }
    let platform: AuthPlatform = platformParam === 'mobile' ? 'mobile' : 'desktop';
    const sessionId =
      typeof req.query.sessionId === 'string' && req.query.sessionId
        ? req.query.sessionId
        : null;
    if (sessionId) {
      const session = authSessions.peek(sessionId);
      if (!session) {
        return fail(res, 400, 'INVALID_SESSION', 'Auth session is unknown or expired.');
      }
      platform = session.platform; // session is authoritative
    }
    return res.redirect(302, oauthAuthorizeUrl(req, provider, platform, sessionId, secret));
  };
}

app.get('/api/auth/google/start', oauthStartHandler('google'));
app.get('/api/auth/github/start', oauthStartHandler('github'));

/** Route an OAuth failure back to the client that started the flow. */
function oauthFailure(
  res: Response,
  platform: AuthPlatform,
  sessionId: string | null,
  status: number,
  code: string,
  message: string,
) {
  if (sessionId) authSessions.fail(sessionId, code);
  if (platform === 'mobile') {
    return res.redirect(302, `yoloday://auth?error=${encodeURIComponent(code)}`);
  }
  return oauthResultPage(
    res,
    status,
    'Sign-in failed',
    `${message} You can close this tab and try again in YoloDay.`,
  );
}

function oauthCallbackHandler(provider: OAuthProvider) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const secret = getJwtSecret();
      if (!secret) {
        return oauthResultPage(res, 503, 'Sign-in unavailable', 'Auth is not configured.');
      }
      const stateParam = typeof req.query.state === 'string' ? req.query.state : '';
      const state = stateParam ? parseOAuthState(stateParam, secret) : null;
      if (!state) {
        // Platform unknown (state untrusted) → plain HTML error page.
        return oauthResultPage(
          res,
          400,
          'Sign-in failed',
          'This sign-in link is invalid or expired. You can close this tab and try again in YoloDay.',
        );
      }
      const { platform, sessionId } = state;

      const providerError = typeof req.query.error === 'string' ? req.query.error : '';
      if (providerError) {
        return oauthFailure(
          res,
          platform,
          sessionId,
          401,
          providerError === 'access_denied' ? 'ACCESS_DENIED' : 'OAUTH_FAILED',
          'Sign-in was cancelled or denied.',
        );
      }
      const code = typeof req.query.code === 'string' ? req.query.code : '';
      if (!code) {
        return oauthFailure(res, platform, sessionId, 400, 'OAUTH_FAILED', 'Missing authorization code.');
      }
      if (!providerConfig(provider)) {
        return oauthFailure(
          res,
          platform,
          sessionId,
          503,
          provider === 'google' ? 'GOOGLE_NOT_CONFIGURED' : 'GITHUB_NOT_CONFIGURED',
          'This sign-in provider is not configured.',
        );
      }

      let identity: OAuthIdentity;
      try {
        identity = await exchangeProviderCode(provider, code, oauthCallbackUrl(req, provider));
      } catch (err) {
        if (err instanceof AuthFlowError) {
          return oauthFailure(res, platform, sessionId, err.status, err.code, err.message);
        }
        throw err;
      }
      const { user } = await upsertIdentityUser(identity);
      const token = signJwt(user, secret);

      if (platform === 'mobile') {
        return res.redirect(302, `yoloday://auth?token=${encodeURIComponent(token)}`);
      }
      if (sessionId && !authSessions.complete(sessionId, token)) {
        return oauthResultPage(
          res,
          410,
          'Sign-in expired',
          'This sign-in session expired. You can close this tab and try again in YoloDay.',
        );
      }
      return oauthResultPage(
        res,
        200,
        'Signed in',
        'Signed in — you can close this tab.',
      );
    } catch (err) {
      return next(err);
    }
  };
}

app.get('/api/auth/google/callback', oauthCallbackHandler('google'));
app.get('/api/auth/github/callback', oauthCallbackHandler('github'));

// Auth sessions: desktop (or mobile fallback) creates one, opens a
// start URL in the browser, then polls for the token.

app.post('/api/auth/session', (req, res) => {
  const secret = getJwtSecret();
  if (!secret) {
    return fail(res, 503, 'AUTH_NOT_CONFIGURED', 'JWT_SECRET is not configured.');
  }
  const body = isPlainObject(req.body) ? req.body : {};
  if (body.platform !== undefined && body.platform !== 'mobile' && body.platform !== 'desktop') {
    return fail(res, 400, 'INVALID_PLATFORM', "platform must be 'mobile' or 'desktop'.");
  }
  const platform: AuthPlatform = body.platform === 'mobile' ? 'mobile' : 'desktop';
  const { sessionId, expiresInSeconds } = authSessions.create(platform);
  const startUrl = (provider: OAuthProvider) =>
    `${apiPublicUrl(req)}/api/auth/${provider}/start?platform=${platform}` +
    `&sessionId=${encodeURIComponent(sessionId)}`;
  return res.json({
    sessionId,
    platform,
    googleUrl: startUrl('google'),
    githubUrl: startUrl('github'),
    googleConfigured: Boolean(providerConfig('google')),
    githubConfigured: Boolean(providerConfig('github')),
    expiresInSeconds,
  });
});

app.get('/api/auth/session/:id', (req, res) => {
  const result = authSessions.poll(req.params.id);
  if (!result) {
    return fail(res, 404, 'SESSION_NOT_FOUND', 'Auth session is unknown or expired.');
  }
  // complete/error are consumed by poll(): token is returned once.
  return res.json(result);
});

// --- Current account ---

app.get('/api/me', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user as User;
  return res.json({
    user: publicUser(user),
    entitlement: user.entitlement,
    devices: user.devices,
  });
});

/** Profile sync: name/avatar/language/theme/timezone/settings. */
app.put('/api/me', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = req.user as User;
    const body = isPlainObject(req.body) ? req.body : {};
    const result = validateProfileFields(body, { requireName: false, allowEmail: false });
    if ('error' in result) return fail(res, 400, 'VALIDATION', result.error);
    applyProfilePatch(user, result.patch);
    await saveUsers();
    return res.json({
      user: publicUser(user),
      entitlement: user.entitlement,
      devices: user.devices,
    });
  } catch (err) {
    return next(err);
  }
});

// --- Devices: max 1 mobile + 1 desktop per account ---

/**
 * Register/refresh a device enforcing the 1-mobile + 1-desktop limit.
 * Returns an error payload instead of mutating when a different device
 * of the same platform is registered and `replace` is not set.
 */
function registerDevice(
  user: User,
  input: { id: string; platform: DevicePlatform; name: string; replace?: boolean },
): { device: Device } | { conflict: Device } {
  const now = new Date().toISOString();
  const sameId = user.devices.find((d) => d.id === input.id);
  const samePlatformOther = user.devices.find(
    (d) => d.platform === input.platform && d.id !== input.id,
  );
  if (samePlatformOther && !input.replace) return { conflict: samePlatformOther };
  if (samePlatformOther) {
    user.devices = user.devices.filter((d) => d.id !== samePlatformOther.id);
  }
  if (sameId) {
    sameId.platform = input.platform;
    sameId.name = input.name;
    sameId.lastSeenAt = now;
    return { device: sameId };
  }
  const device: Device = {
    id: input.id,
    platform: input.platform,
    name: input.name,
    lastSeenAt: now,
  };
  user.devices.push(device);
  return { device };
}

app.get('/api/devices', requireAuth, (req: AuthedRequest, res) => {
  return res.json({ devices: (req.user as User).devices });
});

app.post('/api/devices', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = req.user as User;
    const body = isPlainObject(req.body) ? req.body : {};
    const unknown = unknownKeys(body, ['id', 'platform', 'name', 'replace'], 'device');
    if (unknown) return fail(res, 400, 'VALIDATION', unknown);
    if (typeof body.id !== 'string' || !body.id.trim() || body.id.length > 128) {
      return fail(res, 400, 'VALIDATION', 'id is required (stable client device id, max 128 chars).');
    }
    if (body.platform !== 'mobile' && body.platform !== 'desktop') {
      return fail(res, 400, 'VALIDATION', "platform must be 'mobile' or 'desktop'.");
    }
    const name = validateName(body.name);
    if (!name) return fail(res, 400, 'VALIDATION', 'name is required (1-60 characters).');
    if (body.replace !== undefined && typeof body.replace !== 'boolean') {
      return fail(res, 400, 'VALIDATION', 'replace must be a boolean.');
    }

    const result = registerDevice(user, {
      id: body.id.trim(),
      platform: body.platform,
      name,
      replace: body.replace === true,
    });
    if ('conflict' in result) {
      return res.status(409).json({
        error: `A ${body.platform} device is already registered on this account. ` +
          'Send replace:true to switch to this device.',
        code: 'DEVICE_LIMIT',
        existing: result.conflict,
      });
    }
    const now = new Date().toISOString();
    user.updatedAt = now;
    user.lastSeenAt = now;
    await saveUsers();
    return res.status(201).json({ device: result.device, devices: user.devices });
  } catch (err) {
    return next(err);
  }
});

app.delete('/api/devices/:id', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = req.user as User;
    const before = user.devices.length;
    user.devices = user.devices.filter((d) => d.id !== req.params.id);
    if (user.devices.length === before) {
      return fail(res, 404, 'NOT_FOUND', 'Device not found.');
    }
    user.updatedAt = new Date().toISOString();
    await saveUsers();
    return res.json({ devices: user.devices });
  } catch (err) {
    return next(err);
  }
});

// --- Tasks / notes / countdowns / tags sync (last-write-wins) ---
//
// Realtime: GET /api/tasks/stream is a per-user SSE channel shared
// by all four sync lists. A successful (non-conflict) PUT
// /api/tasks broadcasts a `tasks-updated` event (likewise
// PUT /api/notes -> `notes-updated`, PUT /api/countdowns ->
// `countdowns-updated`, PUT /api/tags -> `tags-updated`) to that
// user's OTHER stream subscribers so
// e.g. ticking a task on desktop updates mobile without a refresh.
// The event carries the full tasks payload (bounded by the 512kb
// JSON body limit, sent only to the same account's subscribers), so
// clients can apply it directly when its updatedAt is newer than
// local state — no follow-up GET needed, though pulling
// GET /api/tasks instead is equally valid. Echo avoidance: clients
// identify themselves with a stable device id (stream: `?deviceId=`
// or `x-device-id` header; PUT: `originDeviceId` body field or
// `x-device-id` header) and ignore events whose originDeviceId is
// their own; a client may also pass a per-connection id (stream:
// `?connectionId=` or `x-connection-id` header, echoed in the
// `ready` event; PUT: `originConnectionId` body field or
// `x-connection-id` header) and the server then skips that exact
// connection. The registry is in-memory: single-instance only, like
// the email-code/auth-session stores.

const TASK_STREAM_HEARTBEAT_MS = 15_000;
/** Generous cap (1 mobile + 1 desktop + tabs/reconnect overlap). */
const TASK_STREAM_MAX_PER_USER = 20;

interface TaskStreamSubscriber {
  connectionId: string;
  deviceId: string | null;
  res: Response;
}

const taskStreamSubscribers = new Map<string, Set<TaskStreamSubscriber>>();

/** Client-supplied id (device/connection): trimmed string, 1-128 chars. */
function validClientId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const id = value.trim();
  return id.length >= 1 && id.length <= 128 ? id : null;
}

function writeSseEvent(res: Response, event: string, data: unknown): boolean {
  if (res.writableEnded || res.destroyed) return false;
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    return true;
  } catch {
    return false;
  }
}

interface SyncBroadcastPayload {
  updatedAt: string;
  originDeviceId: string | null;
  originConnectionId: string | null;
}

/** Send a sync event to a user's subscribers, skipping the origin connection. */
function broadcastSyncUpdated<P extends SyncBroadcastPayload>(
  userId: string,
  event:
    | 'tasks-updated'
    | 'notes-updated'
    | 'countdowns-updated'
    | 'tags-updated',
  payload: P,
): void {
  const subscribers = taskStreamSubscribers.get(userId);
  if (!subscribers?.size) return;
  for (const subscriber of [...subscribers]) {
    if (
      payload.originConnectionId &&
      subscriber.connectionId === payload.originConnectionId
    ) {
      continue; // the connection that made the PUT — no echo
    }
    if (!writeSseEvent(subscriber.res, event, payload)) {
      subscribers.delete(subscriber); // dead socket; close handler also cleans up
    }
  }
  if (!subscribers.size) taskStreamSubscribers.delete(userId);
}

/** Send `tasks-updated` to a user's subscribers, skipping the origin connection. */
function broadcastTasksUpdated(
  userId: string,
  payload: SyncBroadcastPayload & { tasks: Task[] },
): void {
  broadcastSyncUpdated(userId, 'tasks-updated', payload);
}

function broadcastNotesUpdated(
  userId: string,
  payload: SyncBroadcastPayload & { notes: Note[] },
): void {
  broadcastSyncUpdated(userId, 'notes-updated', payload);
}

function broadcastCountdownsUpdated(
  userId: string,
  payload: SyncBroadcastPayload & { countdowns: Countdown[] },
): void {
  broadcastSyncUpdated(userId, 'countdowns-updated', payload);
}

function broadcastTagsUpdated(
  userId: string,
  payload: SyncBroadcastPayload & { tags: TagDef[] },
): void {
  broadcastSyncUpdated(userId, 'tags-updated', payload);
}

// Scheduled integration syncs broadcast through the same channel.
registerTasksBroadcaster(broadcastTasksUpdated);
registerTagsBroadcaster(broadcastTagsUpdated);

/**
 * Auto-register tag-registry entries for task tag names that have
 * none yet (default colours — source tags get their fixed colour,
 * see tags.ts; existing entries are never removed or recoloured).
 * Called whenever tasks enter/change server-side: PUT /api/tasks,
 * integration sync (integrationSync.ts has its own copy of this
 * flow), the Slack slash command and the webhook hook. Only saves
 * and broadcasts `tags-updated` when something was added, with the
 * registry updatedAt bumped past the stored version so
 * last-write-wins clients pull/apply it. Origin ids are null: this
 * is a server-generated change, so every device (including the one
 * whose write introduced the tag) should apply it.
 *
 * Never called from PUT /api/tags itself: that handler cascades
 * renames/deletes onto tasks instead, so a tag deleted in that
 * request cannot be resurrected by auto-register in the same
 * request.
 */
async function autoRegisterTaskTags(
  userId: string,
  names: Iterable<string>,
): Promise<void> {
  const allTags = await loadTags();
  const stored = allTags[userId];
  const { tags: existing } = normalizeTagDefs(
    Array.isArray(stored?.tags) ? stored.tags : [],
  );
  const ensured = ensureTagDefs(existing, names);
  if (!ensured.changed) return;
  const updatedAt = new Date(
    Math.max(Date.now(), (stored ? Date.parse(stored.updatedAt) : 0) + 1),
  ).toISOString();
  allTags[userId] = { tags: ensured.tags, updatedAt };
  broadcastTagsUpdated(userId, {
    tags: ensured.tags,
    updatedAt,
    originDeviceId: null,
    originConnectionId: null,
  });
  await saveTags();
}

app.get(
  '/api/tasks/stream',
  requireAuthWith({ allowQueryToken: true }),
  async (req: AuthedRequest, res) => {
    const user = req.user as User;
    const existing = taskStreamSubscribers.get(user.id);
    if (existing && existing.size >= TASK_STREAM_MAX_PER_USER) {
      return fail(
        res,
        429,
        'TOO_MANY_STREAMS',
        `Too many open task streams for this account (max ${TASK_STREAM_MAX_PER_USER}).`,
      );
    }
    const subscriber: TaskStreamSubscriber = {
      connectionId:
        validClientId(req.query.connectionId) ??
        validClientId(req.header('x-connection-id')) ??
        randomUUID(),
      deviceId:
        validClientId(req.query.deviceId) ?? validClientId(req.header('x-device-id')),
      res,
    };

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no'); // disable proxy buffering (nginx/Render)
    res.flushHeaders();
    // Padding comment defeats proxy/CDN buffering of small SSE chunks
    // (Render/Cloudflare can hold events for seconds without it).
    res.write(`: connected ${' '.repeat(2048)}\n\n`);
    req.socket.setTimeout(0);
    req.socket.setNoDelay(true);

    // Register before reading current state so a PUT landing during
    // setup is broadcast to this connection rather than missed (the
    // `ready` event may then follow a `tasks-updated`; clients
    // compare updatedAt either way).
    let subscribers = taskStreamSubscribers.get(user.id);
    if (!subscribers) {
      subscribers = new Set();
      taskStreamSubscribers.set(user.id, subscribers);
    }
    const userSubscribers: Set<TaskStreamSubscriber> = subscribers;
    userSubscribers.add(subscriber);

    const heartbeat = setInterval(() => {
      if (res.writableEnded || res.destroyed) {
        cleanup();
        return;
      }
      try {
        res.write(`: heartbeat ${new Date().toISOString()}\n\n`);
      } catch {
        cleanup();
      }
    }, TASK_STREAM_HEARTBEAT_MS);
    heartbeat.unref?.();

    let cleanedUp = false;
    function cleanup() {
      if (cleanedUp) return;
      cleanedUp = true;
      clearInterval(heartbeat);
      userSubscribers.delete(subscriber);
      if (!userSubscribers.size) taskStreamSubscribers.delete(user.id);
      if (!res.writableEnded && !res.destroyed) res.end();
    }
    req.on('close', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);

    try {
      const [all, allNotes, allCountdowns, allTags] = await Promise.all([
        loadTasks(),
        loadNotes(),
        loadCountdowns(),
        loadTags(),
      ]);
      writeSseEvent(res, 'ready', {
        serverTime: new Date().toISOString(),
        // Current stored tasks version (null before first sync):
        // clients compare with local state and pull GET /api/tasks
        // if this is newer (covers anything missed while offline).
        // notesUpdatedAt / countdownsUpdatedAt / tagsUpdatedAt are
        // the same signal for GET /api/notes, GET /api/countdowns
        // and GET /api/tags (additive — older clients ignore them).
        updatedAt: all[user.id]?.updatedAt ?? null,
        notesUpdatedAt: allNotes[user.id]?.updatedAt ?? null,
        countdownsUpdatedAt: allCountdowns[user.id]?.updatedAt ?? null,
        tagsUpdatedAt: allTags[user.id]?.updatedAt ?? null,
        connectionId: subscriber.connectionId,
        deviceId: subscriber.deviceId,
      });
    } catch (err) {
      // Headers are already flushed — no JSON error possible; just
      // close the stream (client reconnects and retries).
      console.error('tasks stream setup failed', err);
      cleanup();
    }
  },
);

app.get('/api/tasks', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = req.user as User;
    const all = await loadTasks();
    const record = all[user.id];
    // Normalize on read: legacy stored tasks ({box}, no date/tags)
    // are migrated to the canonical model in the response.
    const { tasks } = normalizeTasks(
      Array.isArray(record?.tasks) ? record.tasks : [],
      todayInTimezone(user.timezone),
    );
    return res.json({ tasks, updatedAt: record?.updatedAt ?? null });
  } catch (err) {
    return next(err);
  }
});

app.put('/api/tasks', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = req.user as User;
    const body = isPlainObject(req.body) ? req.body : {};
    if (!Array.isArray(body.tasks)) {
      return fail(res, 400, 'VALIDATION', 'tasks must be an array.');
    }
    if (body.tasks.length > 5000 || !body.tasks.every((t) => isPlainObject(t))) {
      return fail(res, 400, 'VALIDATION', 'tasks must be an array of task objects (max 5000).');
    }
    // Canonical model {id,title,done,date,time,tags,createdAt,source?,
    // externalId?}; legacy box migrates to tags:[box], missing date
    // becomes today (user timezone), unknown fields are dropped.
    const { tasks: normalizedTasks, invalidIndex } = normalizeTasks(
      body.tasks,
      todayInTimezone(user.timezone),
    );
    if (invalidIndex !== -1) {
      return fail(
        res,
        400,
        'VALIDATION',
        `tasks[${invalidIndex}].title is required (non-empty string).`,
      );
    }
    let updatedAt = new Date().toISOString();
    if (body.updatedAt !== undefined) {
      if (typeof body.updatedAt !== 'string' || Number.isNaN(Date.parse(body.updatedAt))) {
        return fail(res, 400, 'VALIDATION', 'updatedAt must be an ISO date string.');
      }
      updatedAt = new Date(body.updatedAt).toISOString();
    }
    // Optional realtime origin ids (see stream notes above). Invalid
    // values are ignored, not rejected — older clients send neither.
    const originDeviceId =
      validClientId(body.originDeviceId) ?? validClientId(req.header('x-device-id'));
    const originConnectionId =
      validClientId(body.originConnectionId) ??
      validClientId(req.header('x-connection-id'));

    const all = await loadTasks();
    const stored = all[user.id];
    if (stored && Date.parse(updatedAt) < Date.parse(stored.updatedAt)) {
      // Stale write: keep the newer stored copy and tell the client.
      // No broadcast — nothing changed.
      const { tasks: storedTasks } = normalizeTasks(
        Array.isArray(stored.tasks) ? stored.tasks : [],
        todayInTimezone(user.timezone),
      );
      return res.json({ tasks: storedTasks, updatedAt: stored.updatedAt, conflict: true });
    }
    all[user.id] = { tasks: normalizedTasks, updatedAt };
    // Auto-register registry entries for any task tags the registry
    // does not know yet (default colours; existing entries are never
    // recoloured). Broadcasts tags-updated before tasks-updated so
    // other devices can colour the incoming tasks immediately. A
    // stale/conflict write above registers nothing.
    await autoRegisterTaskTags(
      user.id,
      normalizedTasks.flatMap((t) => t.tags),
    );
    // Broadcast BEFORE the Mongo write: realtime clients (wallpaper,
    // screensaver, other device) must not wait on database latency.
    // Cache already holds the new state; persistence follows immediately.
    broadcastTasksUpdated(user.id, {
      tasks: normalizedTasks,
      updatedAt,
      originDeviceId,
      originConnectionId,
    });
    await saveTasks();
    return res.json({ tasks: normalizedTasks, updatedAt, conflict: false });
  } catch (err) {
    return next(err);
  }
});



// --- Notes / countdowns / tags sync ---
//
// Same last-write-wins contract as PUT /api/tasks above, per list:
// GET -> { <key>, updatedAt } (updatedAt null before first sync);
// PUT { <key>, updatedAt?, originDeviceId?, originConnectionId? }
// -> { <key>, updatedAt, conflict }. A stale write returns the
// stored copy with conflict:true and broadcasts nothing; a fresh
// write stores, broadcasts `<key>-updated` on the shared SSE
// stream (skipping the origin connection), and returns
// conflict:false. Models/normalization live in notes.ts / tags.ts:
// a note's invalid/missing date becomes null (never a 400); a
// countdown without a valid targetDate and a tag with an empty
// name or unknown colour are 400 naming the index/field.
//
// Tags additionally cascade onto tasks on a successful PUT (see
// tagsSyncConfig.prepareSideEffects): a renamed tag (same id, new
// name) renames that tag on all the user's tasks, a deleted tag
// (id gone, name not present under another id) is removed from all
// tasks; changed tasks are persisted with a bumped updatedAt and
// broadcast as tasks-updated with the tags PUT's origin ids.

const NOTES_MAX = 1000;
const COUNTDOWNS_MAX = 200;

/** Extra broadcast/save a list PUT triggers (tags -> tasks cascade). */
interface SyncListSideEffect {
  broadcast?: () => void;
  save?: () => Promise<void>;
}

interface SyncListConfig<T> {
  key: 'notes' | 'countdowns' | 'tags';
  max: number;
  load: () => Promise<Record<string, { updatedAt: string } & Record<string, unknown>>>;
  save: () => Promise<void>;
  normalize: (raw: unknown[]) => {
    items: T[];
    invalidIndex: number;
    invalidField: string | null;
  };
  invalidMessage: (index: number, field: string | null) => string;
  broadcast: (
    userId: string,
    payload: SyncBroadcastPayload & Record<string, unknown>,
  ) => void;
  /**
   * Optional, fresh writes only: given the new items and the
   * previously stored ones, prepare a side effect (mutating other
   * caches is fine — they are the in-memory source of truth). The
   * handler broadcasts the list first, then sideEffect.broadcast(),
   * then persists both. Returning null means nothing extra.
   */
  prepareSideEffects?: (ctx: {
    user: User;
    items: T[];
    previousItems: T[];
    originDeviceId: string | null;
    originConnectionId: string | null;
  }) => Promise<SyncListSideEffect | null>;
}

function syncListGetHandler<T>(config: SyncListConfig<T>) {
  return async (req: AuthedRequest, res: Response, next: NextFunction) => {
    try {
      const user = req.user as User;
      const all = await config.load();
      const record = all[user.id];
      // Normalize on read, like tasks: stored entries always match
      // the canonical model in the response.
      const { items } = config.normalize(
        Array.isArray(record?.[config.key]) ? (record[config.key] as unknown[]) : [],
      );
      return res.json({ [config.key]: items, updatedAt: record?.updatedAt ?? null });
    } catch (err) {
      return next(err);
    }
  };
}

function syncListPutHandler<T>(config: SyncListConfig<T>) {
  return async (req: AuthedRequest, res: Response, next: NextFunction) => {
    try {
      const user = req.user as User;
      const body = isPlainObject(req.body) ? req.body : {};
      const rawList = body[config.key];
      if (!Array.isArray(rawList)) {
        return fail(res, 400, 'VALIDATION', `${config.key} must be an array.`);
      }
      if (rawList.length > config.max || !rawList.every((t) => isPlainObject(t))) {
        return fail(
          res,
          400,
          'VALIDATION',
          `${config.key} must be an array of objects (max ${config.max}).`,
        );
      }
      const { items, invalidIndex, invalidField } = config.normalize(rawList);
      if (invalidIndex !== -1) {
        return fail(res, 400, 'VALIDATION', config.invalidMessage(invalidIndex, invalidField));
      }
      let updatedAt = new Date().toISOString();
      if (body.updatedAt !== undefined) {
        if (typeof body.updatedAt !== 'string' || Number.isNaN(Date.parse(body.updatedAt))) {
          return fail(res, 400, 'VALIDATION', 'updatedAt must be an ISO date string.');
        }
        updatedAt = new Date(body.updatedAt).toISOString();
      }
      // Optional realtime origin ids (see stream notes above).
      // Invalid values are ignored, not rejected.
      const originDeviceId =
        validClientId(body.originDeviceId) ?? validClientId(req.header('x-device-id'));
      const originConnectionId =
        validClientId(body.originConnectionId) ??
        validClientId(req.header('x-connection-id'));

      const all = await config.load();
      const stored = all[user.id];
      if (stored && Date.parse(updatedAt) < Date.parse(stored.updatedAt)) {
        // Stale write: keep the newer stored copy and tell the
        // client. No broadcast — nothing changed.
        const { items: storedItems } = config.normalize(
          Array.isArray(stored[config.key]) ? (stored[config.key] as unknown[]) : [],
        );
        return res.json({
          [config.key]: storedItems,
          updatedAt: stored.updatedAt,
          conflict: true,
        });
      }
      // Side effects (tags cascade) are prepared against the
      // previously stored list before it is overwritten. A stale
      // write above never reaches here, so it cascades nothing.
      let sideEffect: SyncListSideEffect | null = null;
      if (config.prepareSideEffects) {
        const { items: previousItems } = config.normalize(
          Array.isArray(stored?.[config.key])
            ? (stored[config.key] as unknown[])
            : [],
        );
        sideEffect = await config.prepareSideEffects({
          user,
          items,
          previousItems,
          originDeviceId,
          originConnectionId,
        });
      }
      all[user.id] = { [config.key]: items, updatedAt };
      // Broadcast BEFORE the Mongo write, like tasks: realtime
      // clients must not wait on database latency. Cache already
      // holds the new state; persistence follows immediately.
      config.broadcast(user.id, {
        [config.key]: items,
        updatedAt,
        originDeviceId,
        originConnectionId,
      });
      sideEffect?.broadcast?.();
      await config.save();
      await sideEffect?.save?.();
      return res.json({ [config.key]: items, updatedAt, conflict: false });
    } catch (err) {
      return next(err);
    }
  };
}

const notesSyncConfig: SyncListConfig<Note> = {
  key: 'notes',
  max: NOTES_MAX,
  load: loadNotes,
  save: saveNotes,
  normalize: (raw) => {
    const { notes, invalidIndex, invalidField } = normalizeNotes(raw);
    return { items: notes, invalidIndex, invalidField };
  },
  invalidMessage: (index) =>
    `notes[${index}] needs a non-empty title or body.`,
  broadcast: (userId, payload) =>
    broadcastNotesUpdated(userId, payload as unknown as SyncBroadcastPayload & { notes: Note[] }),
};

const countdownsSyncConfig: SyncListConfig<Countdown> = {
  key: 'countdowns',
  max: COUNTDOWNS_MAX,
  load: loadCountdowns,
  save: saveCountdowns,
  normalize: (raw) => {
    const { countdowns, invalidIndex, invalidField } = normalizeCountdowns(raw);
    return { items: countdowns, invalidIndex, invalidField };
  },
  invalidMessage: (index, field) =>
    field === 'targetDate'
      ? `countdowns[${index}].targetDate must be a valid YYYY-MM-DD date.`
      : `countdowns[${index}].title is required (non-empty string).`,
  broadcast: (userId, payload) =>
    broadcastCountdownsUpdated(
      userId,
      payload as unknown as SyncBroadcastPayload & { countdowns: Countdown[] },
    ),
};

const tagsSyncConfig: SyncListConfig<TagDef> = {
  key: 'tags',
  max: TAGS_MAX,
  load: loadTags,
  save: saveTags,
  normalize: (raw) => {
    const { tags, invalidIndex, invalidField } = normalizeTagDefs(raw);
    return { items: tags, invalidIndex, invalidField };
  },
  invalidMessage: (index, field) =>
    field === 'color'
      ? `tags[${index}].color must be one of: ${TAG_COLORS.join(', ')}.`
      : `tags[${index}].name is required (non-empty after normalization).`,
  broadcast: (userId, payload) =>
    broadcastTagsUpdated(
      userId,
      payload as unknown as SyncBroadcastPayload & { tags: TagDef[] },
    ),
  // Cascade renames/deletes onto the user's tasks (by tag id; see
  // cascadeTagDefsToTasks in tags.ts). Runs only on a successful
  // (non-conflict) PUT, and auto-register is deliberately NOT run
  // here, so a tag deleted in this request stays deleted.
  prepareSideEffects: async ({
    user,
    items,
    previousItems,
    originDeviceId,
    originConnectionId,
  }) => {
    const allTasks = await loadTasks();
    const storedTasks = allTasks[user.id];
    const { tasks: existing } = normalizeTasks(
      Array.isArray(storedTasks?.tasks) ? storedTasks.tasks : [],
      todayInTimezone(user.timezone),
    );
    const cascaded = cascadeTagDefsToTasks(existing, previousItems, items);
    if (!cascaded.changed) return null;
    // Bumped past the stored tasks version so last-write-wins
    // clients apply the cascaded tasks.
    const tasksUpdatedAt = new Date(
      Math.max(
        Date.now(),
        (storedTasks ? Date.parse(storedTasks.updatedAt) : 0) + 1,
      ),
    ).toISOString();
    allTasks[user.id] = { tasks: cascaded.tasks, updatedAt: tasksUpdatedAt };
    return {
      broadcast: () =>
        broadcastTasksUpdated(user.id, {
          tasks: cascaded.tasks,
          updatedAt: tasksUpdatedAt,
          originDeviceId,
          originConnectionId,
        }),
      save: () => saveTasks(),
    };
  },
};

app.get('/api/notes', requireAuth, syncListGetHandler(notesSyncConfig));
app.put('/api/notes', requireAuth, syncListPutHandler(notesSyncConfig));
app.get('/api/countdowns', requireAuth, syncListGetHandler(countdownsSyncConfig));
app.put('/api/countdowns', requireAuth, syncListPutHandler(countdownsSyncConfig));
app.get('/api/tags', requireAuth, syncListGetHandler(tagsSyncConfig));
app.put('/api/tags', requireAuth, syncListPutHandler(tagsSyncConfig));

// --- Sync integrations (Google Calendar / Jira / Notion sync; Slack
// slash command; Confluence, GitHub, Outlook connect-only) ---
// See integrations.ts for the framework, encryption and provider
// registry, README for per-provider app creation + redirect URIs.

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
    // A needs-reconnect account still has a stored record, so
    // `connected` stays true for existing clients; `status` /
    // `needsReconnect` carry the actionable state (prompt the user
    // to reconnect). Transient sync failures never set this — only
    // a revoked/invalid refresh grant does.
    // Slack: connected when this account is linked to a workspace
    // member (installer via OAuth, or member via link code).
    connected: Boolean(record) || Boolean(slackLink),
    needsReconnect,
    /** Sync imports tasks (Google Calendar, Jira, Notion). */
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

app.get('/api/integrations', requireAuth, async (req: AuthedRequest, res, next) => {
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

app.post(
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

app.get('/api/integrations/:provider/callback', async (req, res, next) => {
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

app.delete(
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
      // Options are kept too — a user preference, not connection
      // state — so reconnecting restores the same sync behaviour.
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
 * PUT /api/integrations/:provider/options { options: {...partial} }
 * — per-user integration options (integrationOptions.ts). Partial
 * merge over the stored value; unknown keys dropped; a bad
 * boolean/enum/type is 400 INVALID_OPTIONS naming the field.
 * Persisted even when the provider is not connected (Slack
 * link-code members have no integration record) and kept on
 * disconnect. Connect-only providers (confluence/github/outlook)
 * accept the call as a {} no-op. No provider-env requirement:
 * options are a preference, settable before the server is even
 * configured for that provider. Returns the full normalized
 * options plus the provider's status object.
 */
app.put(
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


// Notion database picker: list databases shared with the connection,
// then store the user's pick on the integration record. Sync (manual
// + hourly) imports that database only; disconnect deletes the
// record, which stops the job.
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

/** Run `fn` with a fresh Notion access token: refresh on expiry,
 * persist rotated tokens before use, one forced refresh on 401 —
 * the same contract as sync (integrationSync.ts). */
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

app.get(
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

app.put(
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
      // Verify against the live list: the pick must be a database
      // actually shared with this connection, and the stored name
      // comes from Notion, not the client.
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

app.post(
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
      // refresh-on-expiry, transient retry, needs-reconnect only on
      // a revoked grant, provider API-call counting, SSE broadcast.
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
 * POST /api/slack/link { code } — redeem the one-time code an
 * unlinked workspace member got from /yoloday, linking that Slack
 * (team, user) to the signed-in account. Codes are hashed at rest,
 * expire in 15 minutes, single-use, attempt-capped.
 */
app.post('/api/slack/link', requireAuth, async (req: AuthedRequest, res, next) => {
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

// --- Generic webhook / API token ---
// One personal URL any tool can POST to add a task (Slack slash
// command/workflow, GitHub Actions, Zapier/Make, shortcuts, curl).
// Token hashed at rest, shown once on create/rotate; see hooks.ts.

function webhookStatus(record: { tokenHint: string; createdAt: string; rotatedAt: string | null; lastUsedAt: string | null } | undefined) {
  return record
    ? {
        enabled: true,
        tokenHint: record.tokenHint,
        createdAt: record.createdAt,
        rotatedAt: record.rotatedAt,
        lastUsedAt: record.lastUsedAt,
      }
    : { enabled: false, tokenHint: null, createdAt: null, rotatedAt: null, lastUsedAt: null };
}

app.get('/api/webhook', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = req.user as User;
    const records = await loadWebhooks();
    return res.json({ webhook: webhookStatus(records.find((r) => r.userId === user.id)) });
  } catch (err) {
    return next(err);
  }
});

/** Create or rotate. The raw token + URL are returned ONLY here. */
app.post('/api/webhook', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = req.user as User;
    const records = await loadWebhooks();
    const token = generateWebhookToken();
    const now = new Date().toISOString();
    const existing = records.find((r) => r.userId === user.id);
    const record = {
      id: user.id,
      userId: user.id,
      tokenHash: hashWebhookToken(token),
      tokenHint: token.slice(-4),
      createdAt: existing?.createdAt ?? now,
      rotatedAt: existing ? now : null,
      lastUsedAt: existing?.lastUsedAt ?? null,
    };
    if (existing) Object.assign(existing, record);
    else records.push(record);
    await saveWebhooks();
    return res.json({
      ok: true,
      rotated: Boolean(existing),
      token,
      url: `${apiPublicUrl(req)}/api/hooks/${token}`,
      webhook: webhookStatus(record),
    });
  } catch (err) {
    return next(err);
  }
});

app.delete('/api/webhook', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = req.user as User;
    const records = await loadWebhooks();
    const idx = records.findIndex((r) => r.userId === user.id);
    if (idx !== -1) {
      records.splice(idx, 1);
      await saveWebhooks();
    }
    return res.json({ ok: true, webhook: webhookStatus(undefined) });
  } catch (err) {
    return next(err);
  }
});

/**
 * POST /api/hooks/:token — add a task. Accepts JSON
 * {title,date?,time?,tags?,source?,externalId?}, Slack slash-command
 * form (text field; replies in Slack's ephemeral format), or
 * text/plain. Free text may end in today/tomorrow and a clock time
 * ("gym tomorrow 6pm #home").
 * Dedupe: (source, externalId / Idempotency-Key / Slack trigger_id)
 * merges instead of duplicating, so retries are safe.
 */
app.post('/api/hooks/:token', async (req, res, next) => {
  try {
    const token = String(req.params.token ?? '');
    if (!isWebhookTokenShape(token)) {
      return fail(res, 401, 'INVALID_TOKEN', 'Invalid webhook token.');
    }
    if (!consumeHookRateLimit(`ip:${req.ip ?? 'unknown'}`) ||
        !consumeHookRateLimit(`token:${hashWebhookToken(token)}`)) {
      return fail(res, 429, 'RATE_LIMITED', 'Too many webhook calls. Try again in a minute.');
    }
    const records = await loadWebhooks();
    const record = records.find((r) => webhookTokenMatches(token, r.tokenHash));
    if (!record) return fail(res, 401, 'INVALID_TOKEN', 'Invalid webhook token.');
    const users = await loadUsers();
    const user = users.find((u) => u.id === record.userId);
    if (!user) return fail(res, 401, 'INVALID_TOKEN', 'Invalid webhook token.');

    const idempotencyKey = req.header('idempotency-key')?.trim() || null;
    const input = parseHookPayload(req.body, user.timezone, idempotencyKey);
    if (!input) {
      const message = 'A task title is required (JSON {title}, Slack text, or plain text).';
      if (isPlainObject(req.body) && typeof req.body.command === 'string') {
        return res.json({ response_type: 'ephemeral', text: `Usage: /yoloday <task> — ${message}` });
      }
      return fail(res, 400, 'VALIDATION', message);
    }

    const all = await loadTasks();
    const stored = all[user.id];
    const { tasks: existing } = normalizeTasks(
      Array.isArray(stored?.tasks) ? stored.tasks : [],
      todayInTimezone(user.timezone),
    );
    const incoming = hookInputToTask(input, randomUUID());
    const { tasks, counts } = mergeImportedTasks(existing, [incoming]);
    const deduped = counts.imported === 0;
    const task = tasks.find(
      (t) => input.externalId && t.source === input.source && t.externalId === input.externalId,
    ) ?? incoming;

    if (!deduped || counts.updated > 0) {
      const updatedAt = new Date().toISOString();
      all[user.id] = { tasks, updatedAt };
      // Registry entries for the new task's tags (source tag +
      // payload tags), broadcast before tasks-updated.
      await autoRegisterTaskTags(user.id, incoming.tags);
      broadcastTasksUpdated(user.id, {
        tasks,
        updatedAt,
        originDeviceId: null,
        originConnectionId: null,
      });
      await saveTasks();
    }
    record.lastUsedAt = new Date().toISOString();
    await saveWebhooks();

    if (input.slack) {
      return res.json({
        response_type: 'ephemeral',
        text: deduped
          ? `Already in YoloDay: ${task.title} (${task.date}${task.time ? ` ${task.time}` : ''})`
          : `Added to YoloDay: ${task.title} (${task.date}${task.time ? ` ${task.time}` : ''})`,
      });
    }
    return res.status(deduped ? 200 : 201).json({ ok: true, task, deduped });
  } catch (err) {
    return next(err);
  }
});

// --- Razorpay payments (₹99 lifetime) ---

/**
 * Mark an account lifetime-paid and record the payment claim so the
 * same payment can never unlock a second account (replay protection).
 * Returns 'payment_claimed_by_other' without mutating the user then.
 */
async function grantLifetime(
  user: User,
  orderId: string | undefined,
  paymentId: string | undefined,
): Promise<'granted' | 'payment_claimed_by_other'> {
  const orders = await loadOrders();
  if (paymentId) {
    const claimed = orders.find(
      (o) => o.status === 'paid' && o.paymentId === paymentId && o.userId !== user.id,
    );
    if (claimed) return 'payment_claimed_by_other';
  }
  const now = new Date().toISOString();
  let order = orderId ? orders.find((o) => o.id === orderId) : undefined;
  if (!order && orderId) {
    order = {
      id: orderId,
      userId: user.id,
      amount: LIFETIME_AMOUNT_PAISE,
      currency: LIFETIME_CURRENCY,
      status: 'created',
      paymentId: null,
      createdAt: now,
      paidAt: null,
    };
    orders.push(order);
  }
  if (order) {
    order.status = 'paid';
    if (paymentId) order.paymentId = paymentId;
    order.paidAt = order.paidAt ?? now;
    await saveOrders();
  }
  if (!user.entitlement.lifetime) {
    user.entitlement = { lifetime: true, purchasedAt: now, source: 'razorpay' };
  }
  user.updatedAt = now;
  await saveUsers();
  return 'granted';
}

app.post('/api/payments/razorpay/order', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = req.user as User;
    const keyId = process.env.RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keyId || !keySecret) {
      return fail(res, 503, 'PAYMENTS_NOT_CONFIGURED', 'Payments are not configured.');
    }
    if (user.entitlement.lifetime) {
      return res.status(409).json({
        error: 'This account already has lifetime access.',
        code: 'ALREADY_LIFETIME',
        entitlement: user.entitlement,
      });
    }
    let order;
    try {
      order = await createRazorpayOrder(keyId, keySecret, user);
    } catch (err) {
      console.error(err);
      return fail(res, 502, 'PAYMENT_PROVIDER_ERROR', 'Could not create the payment order.');
    }
    const orders = await loadOrders();
    orders.push({
      id: order.id,
      userId: user.id,
      amount: LIFETIME_AMOUNT_PAISE,
      currency: LIFETIME_CURRENCY,
      status: 'created',
      paymentId: null,
      createdAt: new Date().toISOString(),
      paidAt: null,
    });
    await saveOrders();
    return res.status(201).json({
      order: { id: order.id, amount: order.amount, currency: order.currency, status: order.status },
      keyId, // public key id, needed by Razorpay Checkout on the client
      amount: LIFETIME_AMOUNT_PAISE,
      currency: LIFETIME_CURRENCY,
    });
  } catch (err) {
    return next(err);
  }
});

app.post('/api/payments/razorpay/verify', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = req.user as User;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keySecret) {
      return fail(res, 503, 'PAYMENTS_NOT_CONFIGURED', 'Payments are not configured.');
    }
    const body = isPlainObject(req.body) ? req.body : {};
    const orderId = typeof body.razorpay_order_id === 'string' ? body.razorpay_order_id : '';
    const paymentId =
      typeof body.razorpay_payment_id === 'string' ? body.razorpay_payment_id : '';
    if (!orderId || !paymentId || typeof body.razorpay_signature !== 'string') {
      return fail(
        res,
        400,
        'INVALID_REQUEST',
        'razorpay_order_id, razorpay_payment_id and razorpay_signature are required.',
      );
    }
    if (
      !verifyRazorpayCheckoutSignature(orderId, paymentId, body.razorpay_signature, keySecret)
    ) {
      return fail(res, 400, 'INVALID_SIGNATURE', 'Payment signature verification failed.');
    }
    // A known order must belong to this account; an unknown order is
    // accepted on signature validity alone (e.g. order created before a
    // data reset), but the payment claim check still blocks replays.
    const orders = await loadOrders();
    const known = orders.find((o) => o.id === orderId);
    if (known && known.userId !== user.id) {
      return fail(res, 403, 'ORDER_NOT_YOURS', 'This order belongs to another account.');
    }
    const result = await grantLifetime(user, orderId, paymentId);
    if (result === 'payment_claimed_by_other') {
      return fail(res, 409, 'PAYMENT_ALREADY_CLAIMED', 'This payment already unlocked another account.');
    }
    return res.json({ ok: true, entitlement: user.entitlement, user: publicUser(user) });
  } catch (err) {
    return next(err);
  }
});

// --- Legacy profile API (x-device-token), same user store ---
//
// Kept for existing clients. Differences from the MVP: profiles are
// users in users.json; entitlement is no longer client-settable; an
// email already registered to another account returns 409; device
// platforms android/ios/web are mapped to mobile/desktop and the
// 1-mobile + 1-desktop limit applies (send replace:true to switch).
// A Bearer JWT for the same account is also accepted instead of
// x-device-token.

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function tokenMatches(user: User, token: string): boolean {
  if (user.deviceTokenHash) {
    const a = Buffer.from(hashToken(token));
    const b = Buffer.from(user.deviceTokenHash);
    return a.length === b.length && timingSafeEqual(a, b);
  }
  return Boolean(user.deviceToken) && token === user.deviceToken;
}

app.post('/api/profile', async (req, res, next) => {
  try {
    const body = isPlainObject(req.body) ? req.body : {};
    const result = validateProfileFields(body, { requireName: true, allowEmail: true });
    if ('error' in result) return fail(res, 400, 'VALIDATION', result.error);
    const patch = result.patch;

    const users = await loadUsers();
    if (patch.email && users.some((u) => u.email === patch.email)) {
      return fail(
        res,
        409,
        'EMAIL_TAKEN',
        'An account with this email already exists. Log in instead.',
      );
    }
    const deviceToken = randomBytes(32).toString('hex');
    const user = newUser({
      name: patch.name as string,
      email: patch.email ?? null,
      avatarUrl: patch.avatarUrl ?? null,
      language: patch.language ?? 'en',
      theme: patch.theme ?? 'cream',
      timezone: patch.timezone ?? DEFAULT_TIMEZONE,
      settings: { ...DEFAULT_SETTINGS, ...(patch.settings ?? {}) },
      deviceTokenHash: hashToken(deviceToken),
    });
    users.push(user);
    await saveUsers();
    return res.status(201).json({ profile: publicUser(user), deviceToken });
  } catch (err) {
    return next(err);
  }
});

/** Load user by :id and verify x-device-token (or Bearer JWT). Null = error sent. */
async function authorizeProfile(
  req: Request,
  res: Response,
): Promise<{ users: User[]; user: User } | null> {
  const users = await loadUsers();
  const user = users.find((u) => u.id === req.params.id);
  if (!user) {
    fail(res, 404, 'NOT_FOUND', 'Profile not found.');
    return null;
  }
  const token = req.header('x-device-token');
  let authorized = Boolean(token) && tokenMatches(user, token as string);
  if (!authorized) {
    const secret = getJwtSecret();
    const header = req.header('authorization') ?? '';
    const bearer = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const payload = secret && bearer ? verifyJwt(bearer, secret) : null;
    authorized = payload?.sub === user.id;
  }
  if (!authorized) {
    fail(res, 401, 'UNAUTHORIZED', 'Missing or invalid x-device-token header.');
    return null;
  }
  if (!user.deviceTokenHash && user.deviceToken) {
    user.deviceTokenHash = hashToken(user.deviceToken);
    delete user.deviceToken;
    await saveUsers();
  }
  return { users, user };
}

app.get('/api/profile/:id', async (req, res, next) => {
  try {
    const auth = await authorizeProfile(req, res);
    if (!auth) return;
    return res.json({ profile: publicUser(auth.user) });
  } catch (err) {
    return next(err);
  }
});

app.put('/api/profile/:id', async (req, res, next) => {
  try {
    const auth = await authorizeProfile(req, res);
    if (!auth) return;
    const { users, user } = auth;
    const body = isPlainObject(req.body) ? req.body : {};
    const result = validateProfileFields(body, { requireName: false, allowEmail: true });
    if ('error' in result) return fail(res, 400, 'VALIDATION', result.error);
    if (
      result.patch.email &&
      users.some((u) => u.id !== user.id && u.email === result.patch.email)
    ) {
      return fail(res, 409, 'EMAIL_TAKEN', 'That email belongs to another account.');
    }
    applyProfilePatch(user, result.patch);
    await saveUsers();
    return res.json({ profile: publicUser(user) });
  } catch (err) {
    return next(err);
  }
});

const LEGACY_PLATFORM_MAP: Record<string, DevicePlatform> = {
  android: 'mobile',
  ios: 'mobile',
  mobile: 'mobile',
  desktop: 'desktop',
  web: 'desktop',
};

app.post('/api/profile/:id/devices', async (req, res, next) => {
  try {
    const auth = await authorizeProfile(req, res);
    if (!auth) return;
    const { user } = auth;
    const body = isPlainObject(req.body) ? req.body : {};
    const unknown = unknownKeys(body, ['id', 'platform', 'name', 'replace'], 'device');
    if (unknown) return fail(res, 400, 'VALIDATION', unknown);
    const platform =
      typeof body.platform === 'string' ? LEGACY_PLATFORM_MAP[body.platform] : undefined;
    if (!platform) {
      return fail(
        res,
        400,
        'VALIDATION',
        "platform must be one of: mobile, desktop (legacy android/ios/web also accepted).",
      );
    }
    const name = validateName(body.name);
    if (!name) return fail(res, 400, 'VALIDATION', 'name is required (1-60 characters).');
    if (body.id !== undefined && (typeof body.id !== 'string' || body.id.length > 128)) {
      return fail(res, 400, 'VALIDATION', 'id must be a string (max 128 characters).');
    }

    const result = registerDevice(user, {
      id: (body.id as string) || randomUUID(),
      platform,
      name,
      replace: body.replace === true,
    });
    if ('conflict' in result) {
      return res.status(409).json({
        error: `A ${platform} device is already registered on this account. ` +
          'Send replace:true to switch to this device.',
        code: 'DEVICE_LIMIT',
        existing: result.conflict,
      });
    }
    const now = new Date().toISOString();
    user.lastSeenAt = now;
    user.updatedAt = now;
    await saveUsers();
    return res.status(201).json({ device: result.device, profile: publicUser(user) });
  } catch (err) {
    return next(err);
  }
});

app.delete('/api/profile/:id', async (req, res, next) => {
  try {
    const auth = await authorizeProfile(req, res);
    if (!auth) return;
    const remaining = auth.users.filter((u) => u.id !== auth.user.id);
    auth.users.length = 0;
    auth.users.push(...remaining);
    await saveUsers();
    const allTasks = await loadTasks();
    if (allTasks[auth.user.id]) {
      delete allTasks[auth.user.id];
      await saveTasks();
    }
    const allTags = await loadTags();
    if (allTags[auth.user.id]) {
      delete allTags[auth.user.id];
      await saveTags();
    }
    return res.status(204).send();
  } catch (err) {
    return next(err);
  }
});

app.use((_req, res) => fail(res, 404, 'NOT_FOUND', 'Not found.'));

// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  if ((err as any)?.type === 'entity.parse.failed' || err instanceof SyntaxError) {
    return fail(res, 400, 'INVALID_JSON', 'Request body is not valid JSON.');
  }
  if (err.message === 'Origin not allowed by CORS.') {
    return fail(res, 403, 'CORS', err.message);
  }
  console.error(err);
  return fail(res, 500, 'INTERNAL', 'Internal server error.');
});

export default app;
