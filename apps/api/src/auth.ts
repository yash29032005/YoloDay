import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  scrypt,
  timingSafeEqual,
} from 'crypto';
import { promisify } from 'util';

/**
 * Auth primitives: HS256 JWT (manual, no dependency), scrypt password
 * hashing, email 6-digit codes (hashed, expiring, rate-limited,
 * in-memory), password-reset link tokens (SHA-256 hash + expiry stored
 * on the user), signed OAuth state, desktop auth sessions, Brevo
 * sending.
 */

export const isProduction = () => process.env.NODE_ENV === 'production';

// --- JWT (HS256) ---

let warnedDevSecret = false;

/**
 * JWT signing secret. In production JWT_SECRET is required (null when
 * missing → auth endpoints return 503). Outside production a fixed dev
 * fallback is used with a loud warning so local dev works zero-config.
 */
export function getJwtSecret(): string | null {
  const secret = process.env.JWT_SECRET;
  if (secret) return secret;
  if (isProduction()) return null;
  if (!warnedDevSecret) {
    warnedDevSecret = true;
    console.warn(
      'WARNING: JWT_SECRET is not set — using an insecure dev fallback secret. ' +
        'Set JWT_SECRET before deploying.',
    );
  }
  return 'yoloday-dev-only-jwt-secret-do-not-use-in-production';
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export interface JwtPayload {
  sub: string;
  email: string | null;
  iat: number;
  exp: number;
}

export const JWT_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

export function signJwt(user: { id: string; email: string | null }, secret: string): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64url(
    JSON.stringify({ sub: user.id, email: user.email, iat: now, exp: now + JWT_TTL_SECONDS }),
  );
  const signature = base64url(
    createHmac('sha256', secret).update(`${header}.${payload}`).digest(),
  );
  return `${header}.${payload}.${signature}`;
}

export function verifyJwt(token: string, secret: string): JwtPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;
  let headerJson: any;
  let payloadJson: any;
  try {
    headerJson = JSON.parse(Buffer.from(header, 'base64url').toString('utf8'));
    payloadJson = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (headerJson.alg !== 'HS256') return null;
  const expected = createHmac('sha256', secret).update(`${header}.${payload}`).digest();
  const actual = Buffer.from(signature, 'base64url');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  if (typeof payloadJson.sub !== 'string') return null;
  if (typeof payloadJson.exp !== 'number' || payloadJson.exp < Math.floor(Date.now() / 1000)) {
    return null;
  }
  return payloadJson as JwtPayload;
}

// --- Password hashing (scrypt) ---

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;

/**
 * Hash a password with scrypt + random salt.
 * Stored format: `scrypt$<N>$<r>$<p>$<salt base64>$<hash base64>`
 * (params embedded so they can be raised later without breaking
 * existing hashes).
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAXMEM,
  });
  return [
    'scrypt',
    SCRYPT_N,
    SCRYPT_R,
    SCRYPT_P,
    salt.toString('base64'),
    hash.toString('base64'),
  ].join('$');
}

/** Constant-time password check against a stored scrypt hash. */
export async function verifyPassword(
  password: string,
  stored: string | null | undefined,
): Promise<boolean> {
  if (!stored) return false;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (![N, r, p].every((n) => Number.isInteger(n) && n > 0)) return false;
  let salt: Buffer;
  let expected: Buffer;
  try {
    salt = Buffer.from(parts[4], 'base64');
    expected = Buffer.from(parts[5], 'base64');
  } catch {
    return false;
  }
  if (!salt.length || !expected.length) return false;
  const actual = await scryptAsync(password, salt, expected.length, {
    N,
    r,
    p,
    maxmem: SCRYPT_MAXMEM,
  });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// --- Email 6-digit codes ---

export const CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const CODE_MAX_ATTEMPTS = 5;
const RATE_WINDOW_MS = 60 * 60 * 1000; // 1 hour
const RATE_MAX_PER_EMAIL = 5;
const RATE_MAX_PER_IP = 20;

interface CodeRecord {
  hash: string;
  expiresAt: number;
  attempts: number;
}

/** Code purposes are namespaced so a login code can never be replayed
 * as a signup/reset code (and vice versa). */
export type CodePurpose = 'login' | 'signup' | 'reset';

function hashCode(purpose: CodePurpose, email: string, code: string): string {
  return createHash('sha256').update(`${purpose}:${email}:${code}`).digest('hex');
}

/**
 * In-memory code store. Codes are stored only as SHA-256 hashes, expire
 * after 10 minutes, allow 5 verify attempts, and requests are rate
 * limited per email and per IP (shared across purposes, so switching
 * purpose does not reset the limit). Single-instance only (like the
 * JSON store); move to Redis/Postgres when scaling out.
 */
export class EmailCodeStore {
  private codes = new Map<string, CodeRecord>();
  private emailRequests = new Map<string, number[]>();
  private ipRequests = new Map<string, number[]>();

  private prune(map: Map<string, number[]>, key: string, now: number): number[] {
    const recent = (map.get(key) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
    map.set(key, recent);
    return recent;
  }

  /**
   * Consume one rate-limit slot without issuing a code. Used by
   * forgot-password for unknown emails, so rate limiting behaves
   * identically whether or not the account exists (no enumeration)
   * and no email is sent. Returns false when rate limited.
   */
  consumeRateLimit(email: string, ip: string): boolean {
    const now = Date.now();
    const byEmail = this.prune(this.emailRequests, email, now);
    const byIp = this.prune(this.ipRequests, ip, now);
    if (byEmail.length >= RATE_MAX_PER_EMAIL || byIp.length >= RATE_MAX_PER_IP) {
      return false;
    }
    byEmail.push(now);
    byIp.push(now);
    return true;
  }

  /** Returns { code } or { rateLimited: true }. A new request replaces
   * any old code for the same purpose. */
  request(
    email: string,
    ip: string,
    purpose: CodePurpose = 'login',
  ): { code: string } | { rateLimited: true } {
    const now = Date.now();
    if (!this.consumeRateLimit(email, ip)) return { rateLimited: true };
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    this.codes.set(`${purpose}:${email}`, {
      hash: hashCode(purpose, email, code),
      expiresAt: now + CODE_TTL_MS,
      attempts: 0,
    });
    return { code };
  }

  /** Discard a code (e.g. when sending the email failed). */
  discard(email: string, purpose: CodePurpose = 'login'): void {
    this.codes.delete(`${purpose}:${email}`);
  }

  verify(
    email: string,
    code: string,
    purpose: CodePurpose = 'login',
  ): { ok: true } | { ok: false; reason: 'expired' | 'invalid' | 'too_many_attempts' } {
    const key = `${purpose}:${email}`;
    const record = this.codes.get(key);
    if (!record || Date.now() > record.expiresAt) {
      this.codes.delete(key);
      return { ok: false, reason: 'expired' };
    }
    if (record.attempts >= CODE_MAX_ATTEMPTS) {
      this.codes.delete(key);
      return { ok: false, reason: 'too_many_attempts' };
    }
    const expected = Buffer.from(record.hash);
    const actual = Buffer.from(hashCode(purpose, email, code));
    if (actual.length === expected.length && timingSafeEqual(actual, expected)) {
      this.codes.delete(key);
      return { ok: true };
    }
    record.attempts += 1;
    if (record.attempts >= CODE_MAX_ATTEMPTS) {
      this.codes.delete(key);
      return { ok: false, reason: 'too_many_attempts' };
    }
    return { ok: false, reason: 'invalid' };
  }
}

// --- Password-reset link tokens ---

export const RESET_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour

/** SHA-256 hex hash of a reset token — the only form ever stored. */
export function hashResetToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Mint a reset-link token: 256-bit random, base64url. Only its hash
 * and expiry are persisted on the user; the raw token goes in the
 * emailed link. A new request replaces any previous token.
 */
export function createResetToken(): {
  token: string;
  tokenHash: string;
  expiresAt: string;
} {
  const token = randomBytes(32).toString('base64url');
  return {
    token,
    tokenHash: hashResetToken(token),
    expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS).toISOString(),
  };
}

// --- OAuth bounce state (signed, stateless) ---

export type AuthPlatform = 'mobile' | 'desktop';

export interface OAuthState {
  platform: AuthPlatform;
  /** Desktop polling session to complete, or null (mobile / direct). */
  sessionId: string | null;
  nonce: string;
  /** Expiry, epoch ms. */
  exp: number;
}

export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes

/**
 * Sign the OAuth `state` parameter (HMAC-SHA256 with the JWT secret).
 * Carries platform + optional auth-session id through the provider
 * redirect so a single registered callback URI serves every client.
 */
export function signOAuthState(
  input: { platform: AuthPlatform; sessionId?: string | null },
  secret: string,
): string {
  const payload: OAuthState = {
    platform: input.platform,
    sessionId: input.sessionId ?? null,
    nonce: randomBytes(16).toString('base64url'),
    exp: Date.now() + OAUTH_STATE_TTL_MS,
  };
  const body = base64url(JSON.stringify(payload));
  const signature = base64url(createHmac('sha256', secret).update(body).digest());
  return `${body}.${signature}`;
}

/** Verify + decode an OAuth state. Null when tampered or expired. */
export function parseOAuthState(state: string, secret: string): OAuthState | null {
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
  if (payload.platform !== 'mobile' && payload.platform !== 'desktop') return null;
  if (typeof payload.exp !== 'number' || payload.exp < Date.now()) return null;
  if (payload.sessionId !== null && typeof payload.sessionId !== 'string') return null;
  return payload as OAuthState;
}

// --- Desktop auth sessions (OAuth polling) ---

export const AUTH_SESSION_TTL_MS = 10 * 60 * 1000; // 10 minutes

export type AuthSessionStatus = 'pending' | 'complete' | 'error';

interface AuthSession {
  platform: AuthPlatform;
  status: AuthSessionStatus;
  token: string | null;
  error: string | null;
  expiresAt: number;
}

/**
 * In-memory sessions for the desktop OAuth flow: the desktop app
 * creates a session, opens the start URL in the system browser, and
 * polls until the provider callback completes the session. The token
 * (or error) is returned exactly once, then the session is consumed.
 * Session ids are 256-bit random — knowing the id is what authorizes
 * polling, so treat it like a secret. Single-instance only.
 */
export class AuthSessionStore {
  private sessions = new Map<string, AuthSession>();

  private prune(now: number): void {
    for (const [id, s] of this.sessions) {
      if (s.expiresAt < now) this.sessions.delete(id);
    }
  }

  create(platform: AuthPlatform): { sessionId: string; expiresInSeconds: number } {
    const now = Date.now();
    this.prune(now);
    const sessionId = randomBytes(32).toString('base64url');
    this.sessions.set(sessionId, {
      platform,
      status: 'pending',
      token: null,
      error: null,
      expiresAt: now + AUTH_SESSION_TTL_MS,
    });
    return { sessionId, expiresInSeconds: AUTH_SESSION_TTL_MS / 1000 };
  }

  /** Pending session lookup (for validating a start request). */
  peek(sessionId: string): { platform: AuthPlatform } | null {
    const s = this.sessions.get(sessionId);
    if (!s || s.expiresAt < Date.now() || s.status !== 'pending') {
      if (s && s.expiresAt < Date.now()) this.sessions.delete(sessionId);
      return null;
    }
    return { platform: s.platform };
  }

  complete(sessionId: string, token: string): boolean {
    const s = this.sessions.get(sessionId);
    if (!s || s.expiresAt < Date.now()) return false;
    s.status = 'complete';
    s.token = token;
    return true;
  }

  fail(sessionId: string, error: string): boolean {
    const s = this.sessions.get(sessionId);
    if (!s || s.expiresAt < Date.now()) return false;
    s.status = 'error';
    s.error = error;
    return true;
  }

  /**
   * Poll a session. `complete`/`error` results are consumed (deleted)
   * so the token is handed out exactly once. Null = unknown/expired.
   */
  poll(
    sessionId: string,
  ):
    | { status: 'pending' }
    | { status: 'complete'; token: string }
    | { status: 'error'; error: string }
    | null {
    const s = this.sessions.get(sessionId);
    if (!s || s.expiresAt < Date.now()) {
      this.sessions.delete(sessionId);
      return null;
    }
    if (s.status === 'pending') return { status: 'pending' };
    this.sessions.delete(sessionId);
    if (s.status === 'complete' && s.token) return { status: 'complete', token: s.token };
    return { status: 'error', error: s.error ?? 'OAUTH_FAILED' };
  }
}

// --- Brevo transactional email ---

/** Parse EMAIL_FROM: `YoloDay <a@b.c>`, `"YoloDay" <a@b.c>`, or bare `a@b.c`. */
export function parseEmailFrom(
  value: string | undefined,
): { name: string; email: string } | null {
  if (!value) return null;
  const trimmed = value.trim().replace(/^"|"$/g, '');
  const match = trimmed.match(/^(.*?)\s*<\s*([^<>\s]+@[^<>\s]+)\s*>$/);
  if (match) {
    const name = match[1].replace(/^"|"$/g, '').trim() || 'YoloDay';
    return { name, email: match[2].toLowerCase() };
  }
  if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed)) {
    return { name: 'YoloDay', email: trimmed.toLowerCase() };
  }
  return null;
}

export type SendCodeResult = 'sent' | 'dev' | 'not_configured';
export type SendEmailResult = SendCodeResult;

const CODE_EMAIL_COPY: Record<CodePurpose, { subject: string; intro: string }> = {
  login: { subject: 'is your YoloDay login code', intro: 'Your YoloDay login code is' },
  signup: {
    subject: 'is your YoloDay verification code',
    intro: 'Your YoloDay verification code is',
  },
  reset: {
    subject: 'is your YoloDay password reset code',
    intro: 'Your YoloDay password reset code is',
  },
};

/**
 * Send one transactional email via Brevo's HTTPS API (Render blocks
 * SMTP ports). Without BREVO_API_KEY: production → 'not_configured';
 * otherwise dev fallback (caller logs/returns the secret, never in
 * production). Throws on Brevo API/network failure.
 */
async function sendBrevoEmail(
  email: string,
  subject: string,
  textContent: string,
  htmlContent: string,
): Promise<SendEmailResult> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) {
    return isProduction() ? 'not_configured' : 'dev';
  }
  const sender = parseEmailFrom(process.env.EMAIL_FROM);
  if (!sender) {
    console.error('BREVO_API_KEY is set but EMAIL_FROM is missing/invalid.');
    return 'not_configured';
  }
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': apiKey,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      sender,
      to: [{ email }],
      subject,
      textContent,
      htmlContent,
    }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Brevo send failed (${res.status}): ${detail.slice(0, 300)}`);
  }
  return 'sent';
}

/** Send a 6-digit code. See sendBrevoEmail for the dev fallback. */
export async function sendEmailCode(
  email: string,
  code: string,
  purpose: CodePurpose = 'login',
): Promise<SendCodeResult> {
  return sendBrevoEmail(
    email,
    `${code} ${CODE_EMAIL_COPY[purpose].subject}`,
    `${CODE_EMAIL_COPY[purpose].intro} ${code}. It expires in 10 minutes.\n\n` +
      `If you didn't request this, you can ignore this email.`,
    `<p>${CODE_EMAIL_COPY[purpose].intro} <strong style="font-size:24px;letter-spacing:4px">${code}</strong></p>` +
      `<p>It expires in 10 minutes. If you didn't request this, you can ignore this email.</p>`,
  );
}

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string,
  );
}

/**
 * Send the password-reset link email. The link is
 * `${WEB_URL}/reset-password?token=…` (built by the caller) and
 * expires in 1 hour. See sendBrevoEmail for the dev fallback — in dev
 * the caller returns the token as devResetToken instead.
 */
export async function sendPasswordResetEmail(
  email: string,
  resetLink: string,
): Promise<SendEmailResult> {
  const safeLink = escapeHtml(resetLink);
  return sendBrevoEmail(
    email,
    'Reset your YoloDay password',
    `We received a request to reset your YoloDay password.\n\n` +
      `Open this link to choose a new password (it expires in 1 hour):\n${resetLink}\n\n` +
      `If you didn't request this, you can ignore this email — your password won't change.`,
    `<p>We received a request to reset your YoloDay password.</p>` +
      `<p><a href="${safeLink}">Choose a new password</a> — this link expires in 1 hour.</p>` +
      `<p>If you didn't request this, you can ignore this email — your password won't change.</p>`,
  );
}
