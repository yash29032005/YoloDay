import cors from 'cors';
import express, { NextFunction, Request, Response } from 'express';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'crypto';
import {
  CODE_TTL_MS,
  EmailCodeStore,
  getJwtSecret,
  isProduction,
  sendEmailCode,
  signJwt,
  verifyJwt,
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
  loadOrders,
  loadTasks,
  loadUsers,
  publicUser,
  saveOrders,
  saveTasks,
  saveUsers,
  Settings,
  Theme,
  User,
} from './store';

export {
  verifyRazorpayCheckoutSignature,
  verifyRazorpayWebhookSignature,
} from './razorpay';

/**
 * YoloDay API — production auth / entitlement / payments / sync.
 *
 * Auth: email 6-digit code (Brevo), Google OAuth, GitHub OAuth → JWT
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

function authResponse(res: Response, user: User, isNewUser: boolean) {
  const secret = getJwtSecret();
  if (!secret) {
    return fail(res, 503, 'AUTH_NOT_CONFIGURED', 'JWT_SECRET is not configured.');
  }
  return res.json({
    token: signJwt(user, secret),
    user: publicUser(user),
    entitlement: user.entitlement,
    devices: user.devices,
    isNewUser,
  });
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
    });
    users.push(user);
    await saveUsers();
    return { user, isNewUser: true };
  }

  if (identity.googleId) user.googleId = identity.googleId;
  if (identity.githubId) user.githubId = identity.githubId;
  if (!user.email) user.email = identity.email;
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
      // No Origin = native app / curl. With WEB_URL set, browsers are
      // restricted to it; without it (dev) any origin is allowed.
      if (!origin || webOrigins.length === 0 || webOrigins.includes(origin)) {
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

app.use(express.json({ limit: '512kb' }));

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'yoloday-api',
    version: '0.3.0',
    auth: {
      email: Boolean(process.env.BREVO_API_KEY) || !isProduction(),
      google: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
      github: Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET),
    },
    payments: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
  });
});

// --- JWT auth middleware ---

interface AuthedRequest extends Request {
  user?: User;
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    const secret = getJwtSecret();
    if (!secret) {
      return fail(res, 503, 'AUTH_NOT_CONFIGURED', 'JWT_SECRET is not configured.');
    }
    const header = req.header('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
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
}

// --- Email code auth ---

app.post('/api/auth/email/request', async (req, res, next) => {
  try {
    const body = isPlainObject(req.body) ? req.body : {};
    const email = validateEmail(body.email);
    if (!email) return fail(res, 400, 'INVALID_EMAIL', 'A valid email is required.');

    const result = emailCodes.request(email, req.ip ?? 'unknown');
    if ('rateLimited' in result) {
      return fail(res, 429, 'RATE_LIMITED', 'Too many code requests. Try again later.');
    }
    let sent: Awaited<ReturnType<typeof sendEmailCode>>;
    try {
      sent = await sendEmailCode(email, result.code);
    } catch (err) {
      emailCodes.discard(email);
      console.error(err);
      return fail(res, 502, 'EMAIL_SEND_FAILED', 'Could not send the login code email.');
    }
    if (sent === 'not_configured') {
      emailCodes.discard(email);
      return fail(res, 503, 'EMAIL_NOT_CONFIGURED', 'Email login is not configured.');
    }
    if (sent === 'dev') {
      // Dev fallback only (never in production): no Brevo key configured.
      console.log(`[dev] YoloDay login code for ${email}: ${result.code}`);
      return res.json({
        ok: true,
        expiresInSeconds: CODE_TTL_MS / 1000,
        devCode: result.code,
      });
    }
    return res.json({ ok: true, expiresInSeconds: CODE_TTL_MS / 1000 });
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
    const result = emailCodes.verify(email, code);
    if (!result.ok) {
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
    const { user, isNewUser } = await upsertIdentityUser({
      email,
      name: typeof body.name === 'string' ? body.name : null,
    });
    return authResponse(res, user, isNewUser);
  } catch (err) {
    return next(err);
  }
});

// --- Google OAuth (authorization-code flow; client obtains the code) ---

app.post('/api/auth/google', async (req, res, next) => {
  try {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
      return fail(res, 503, 'GOOGLE_NOT_CONFIGURED', 'Google login is not configured.');
    }
    const body = isPlainObject(req.body) ? req.body : {};
    const code = typeof body.code === 'string' ? body.code : '';
    const redirectUri = typeof body.redirectUri === 'string' ? body.redirectUri : '';
    if (!code || !redirectUri) {
      return fail(res, 400, 'INVALID_REQUEST', 'code and redirectUri are required.');
    }

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });
    const tokenData: any = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokenData.access_token) {
      return fail(res, 401, 'GOOGLE_AUTH_FAILED', 'Google code exchange failed.');
    }

    const infoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const info: any = await infoRes.json().catch(() => ({}));
    const email = validateEmail(info.email);
    if (!infoRes.ok || !info.sub || !email) {
      return fail(res, 401, 'GOOGLE_AUTH_FAILED', 'Could not read Google profile.');
    }
    if (info.email_verified === false) {
      return fail(res, 401, 'EMAIL_NOT_VERIFIED', 'Google email is not verified.');
    }

    const { user, isNewUser } = await upsertIdentityUser({
      email,
      name: info.name ?? null,
      avatarUrl: info.picture ?? null,
      googleId: String(info.sub),
    });
    return authResponse(res, user, isNewUser);
  } catch (err) {
    return next(err);
  }
});

// --- GitHub OAuth (authorization-code flow; client obtains the code) ---

app.post('/api/auth/github', async (req, res, next) => {
  try {
    const clientId = process.env.GITHUB_CLIENT_ID;
    const clientSecret = process.env.GITHUB_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
      return fail(res, 503, 'GITHUB_NOT_CONFIGURED', 'GitHub login is not configured.');
    }
    const body = isPlainObject(req.body) ? req.body : {};
    const code = typeof body.code === 'string' ? body.code : '';
    if (!code) return fail(res, 400, 'INVALID_REQUEST', 'code is required.');

    const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        ...(typeof body.redirectUri === 'string' && body.redirectUri
          ? { redirect_uri: body.redirectUri }
          : {}),
      }),
    });
    const tokenData: any = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokenData.access_token) {
      return fail(res, 401, 'GITHUB_AUTH_FAILED', 'GitHub code exchange failed.');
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
      return fail(res, 401, 'GITHUB_AUTH_FAILED', 'Could not read GitHub profile.');
    }
    // Only a verified email may identify/link an account.
    const verified = Array.isArray(ghEmails)
      ? ghEmails.filter((e: any) => e && e.verified && validateEmail(e.email))
      : [];
    const primary = verified.find((e: any) => e.primary) ?? verified[0];
    const email = primary ? validateEmail(primary.email) : null;
    if (!email) {
      return fail(
        res,
        401,
        'EMAIL_NOT_VERIFIED',
        'GitHub account has no verified email (request the user:email scope).',
      );
    }

    const { user, isNewUser } = await upsertIdentityUser({
      email,
      name: ghUser.name ?? ghUser.login ?? null,
      avatarUrl: ghUser.avatar_url ?? null,
      githubId: String(ghUser.id),
    });
    return authResponse(res, user, isNewUser);
  } catch (err) {
    return next(err);
  }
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

// --- Tasks sync (last-write-wins on client updatedAt) ---

app.get('/api/tasks', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const all = await loadTasks();
    const record = all[(req.user as User).id];
    return res.json({
      tasks: record?.tasks ?? [],
      updatedAt: record?.updatedAt ?? null,
    });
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
    let updatedAt = new Date().toISOString();
    if (body.updatedAt !== undefined) {
      if (typeof body.updatedAt !== 'string' || Number.isNaN(Date.parse(body.updatedAt))) {
        return fail(res, 400, 'VALIDATION', 'updatedAt must be an ISO date string.');
      }
      updatedAt = new Date(body.updatedAt).toISOString();
    }

    const all = await loadTasks();
    const stored = all[user.id];
    if (stored && Date.parse(updatedAt) < Date.parse(stored.updatedAt)) {
      // Stale write: keep the newer stored copy and tell the client.
      return res.json({ tasks: stored.tasks, updatedAt: stored.updatedAt, conflict: true });
    }
    all[user.id] = { tasks: body.tasks, updatedAt };
    await saveTasks();
    return res.json({ tasks: body.tasks, updatedAt, conflict: false });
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
