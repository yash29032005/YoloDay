import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';

/**
 * Multi-user Slack integration: one Slack app installed into many
 * workspaces. `/yoloday <task>` posts to POST /api/slack/command,
 * verified with the app signing secret (never a per-user URL — the
 * generic webhook in hooks.ts remains as a fallback for other
 * tools). Each Slack (team, user) pair is linked to one YoloDay
 * account: the installer is linked automatically by the OAuth
 * callback; other workspace members get a one-time link code from
 * the slash command and enter it in YoloDay Settings.
 */

export const SLACK_SIGNING_SECRET_ENV = 'SLACK_SIGNING_SECRET';

/** Slack rejects requests older than 5 minutes; so do we (replay). */
export const SLACK_SIGNATURE_MAX_AGE_SECONDS = 5 * 60;

/**
 * Verify Slack's `v0` request signature:
 * HMAC-SHA256(signingSecret, `v0:${timestamp}:${rawBody}`), hex,
 * sent as `x-slack-signature: v0=...` with `x-slack-request-timestamp`.
 * The raw body must be the exact bytes Slack sent — re-serializing
 * parsed form fields would break the signature.
 */
export function verifySlackSignature(
  rawBody: Buffer | string,
  timestamp: string | undefined,
  signature: string | undefined,
  signingSecret: string | undefined,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): boolean {
  if (!signingSecret || !timestamp || !signature) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(nowSeconds - ts) > SLACK_SIGNATURE_MAX_AGE_SECONDS) {
    return false;
  }
  const body = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
  const expected =
    'v0=' + createHmac('sha256', signingSecret).update(`v0:${timestamp}:${body}`).digest('hex');
  const actual = Buffer.from(signature);
  const wanted = Buffer.from(expected);
  return actual.length === wanted.length && timingSafeEqual(actual, wanted);
}

// --- One-time link codes (unlinked workspace member -> account) ---

export const SLACK_LINK_CODE_TTL_MS = 15 * 60 * 1000;
export const SLACK_LINK_CODE_MAX_ATTEMPTS = 5;

// Unambiguous alphabet (no 0/O, 1/I/L) — codes are read off a Slack
// message and typed into Settings.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** `XXXX-XXXX` from 8 random chars (~40 bits; 15-min TTL + attempt cap). */
export function generateSlackLinkCode(): string {
  const bytes = randomBytes(8);
  const chars = [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]);
  return `${chars.slice(0, 4).join('')}-${chars.slice(4).join('')}`;
}

/** Normalize user-typed code (case/spaces/dash-insensitive) or null. */
export function normalizeSlackLinkCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const compact = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[A-Z2-9]{8}$/.test(compact)) return null;
  return `${compact.slice(0, 4)}-${compact.slice(4)}`;
}

/** Only the hash is stored, like webhook tokens. */
export function hashSlackLinkCode(code: string): string {
  return createHash('sha256').update(code).digest('hex');
}
