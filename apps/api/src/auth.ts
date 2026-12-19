import { createHash, createHmac, randomInt, timingSafeEqual } from 'crypto';

/**
 * Auth primitives: HS256 JWT (manual, no dependency), email 6-digit
 * codes (hashed, expiring, rate-limited, in-memory), Brevo sending.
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

function hashCode(email: string, code: string): string {
  return createHash('sha256').update(`${email}:${code}`).digest('hex');
}

/**
 * In-memory code store. Codes are stored only as SHA-256 hashes, expire
 * after 10 minutes, allow 5 verify attempts, and requests are rate
 * limited per email and per IP. Single-instance only (like the JSON
 * store); move to Redis/Postgres when scaling out.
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

  /** Returns { code } or { rateLimited: true }. A new request replaces any old code. */
  request(email: string, ip: string): { code: string } | { rateLimited: true } {
    const now = Date.now();
    const byEmail = this.prune(this.emailRequests, email, now);
    const byIp = this.prune(this.ipRequests, ip, now);
    if (byEmail.length >= RATE_MAX_PER_EMAIL || byIp.length >= RATE_MAX_PER_IP) {
      return { rateLimited: true };
    }
    byEmail.push(now);
    byIp.push(now);
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    this.codes.set(email, { hash: hashCode(email, code), expiresAt: now + CODE_TTL_MS, attempts: 0 });
    return { code };
  }

  /** Discard a code (e.g. when sending the email failed). */
  discard(email: string): void {
    this.codes.delete(email);
  }

  verify(
    email: string,
    code: string,
  ): { ok: true } | { ok: false; reason: 'expired' | 'invalid' | 'too_many_attempts' } {
    const record = this.codes.get(email);
    if (!record || Date.now() > record.expiresAt) {
      this.codes.delete(email);
      return { ok: false, reason: 'expired' };
    }
    if (record.attempts >= CODE_MAX_ATTEMPTS) {
      this.codes.delete(email);
      return { ok: false, reason: 'too_many_attempts' };
    }
    const expected = Buffer.from(record.hash);
    const actual = Buffer.from(hashCode(email, code));
    if (actual.length === expected.length && timingSafeEqual(actual, expected)) {
      this.codes.delete(email);
      return { ok: true };
    }
    record.attempts += 1;
    if (record.attempts >= CODE_MAX_ATTEMPTS) {
      this.codes.delete(email);
      return { ok: false, reason: 'too_many_attempts' };
    }
    return { ok: false, reason: 'invalid' };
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

/**
 * Send the login code via Brevo's HTTPS API (Render blocks SMTP ports).
 * Without BREVO_API_KEY: production → 'not_configured'; otherwise dev
 * fallback (caller logs/returns the code, never in production).
 * Throws on Brevo API/network failure.
 */
export async function sendEmailCode(email: string, code: string): Promise<SendCodeResult> {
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
      subject: `${code} is your YoloDay login code`,
      textContent:
        `Your YoloDay login code is ${code}. It expires in 10 minutes.\n\n` +
        `If you didn't request this, you can ignore this email.`,
      htmlContent:
        `<p>Your YoloDay login code is <strong style="font-size:24px;letter-spacing:4px">${code}</strong></p>` +
        `<p>It expires in 10 minutes. If you didn't request this, you can ignore this email.</p>`,
    }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Brevo send failed (${res.status}): ${detail.slice(0, 300)}`);
  }
  return 'sent';
}
