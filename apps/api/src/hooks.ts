import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { isDateKey, normalizeTags, Task, todayInTimezone } from './tasks';
import {
  normalizeIntegrationOptions,
  SlackIntegrationOptions,
} from './integrationOptions';

/**
 * Generic webhook / API token: one personal URL per user that any
 * tool can POST to (Slack slash command or workflow, GitHub Actions,
 * Zapier/Make, phone shortcuts, curl) to add a task — no per-app
 * OAuth. The raw token is shown exactly once (create/rotate); only
 * its SHA-256 hash is stored (see store.ts WebhookRecord).
 */

export const WEBHOOK_TOKEN_PREFIX = 'ydwh_';

export function generateWebhookToken(): string {
  return WEBHOOK_TOKEN_PREFIX + randomBytes(32).toString('base64url');
}

export function hashWebhookToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Constant-time compare of a presented token against a stored hash. */
export function webhookTokenMatches(token: string, storedHash: string): boolean {
  const presented = Buffer.from(hashWebhookToken(token), 'hex');
  const stored = Buffer.from(storedHash, 'hex');
  return presented.length === stored.length && timingSafeEqual(presented, stored);
}

export function isWebhookTokenShape(token: string): boolean {
  return /^ydwh_[A-Za-z0-9_-]{32,}$/.test(token);
}

// --- Rate limit (in-memory, single instance like the other stores) ---

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_PER_WINDOW = 60;
const rateBuckets = new Map<string, number[]>();

/** True when this key (token hash / IP) may make another request. */
export function consumeHookRateLimit(key: string, now: number = Date.now()): boolean {
  const recent = (rateBuckets.get(key) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (recent.length >= RATE_MAX_PER_WINDOW) {
    rateBuckets.set(key, recent);
    return false;
  }
  recent.push(now);
  rateBuckets.set(key, recent);
  if (rateBuckets.size > 10_000) {
    for (const [k, v] of rateBuckets) {
      if (!v.length || now - v[v.length - 1] >= RATE_WINDOW_MS) rateBuckets.delete(k);
    }
  }
  return true;
}

// --- Payload parsing ---

export interface HookTaskInput {
  title: string;
  date: string;
  tags: string[];
  source: string;
  externalId?: string;
  /** True when the payload was a Slack slash-command form post. */
  slack: boolean;
}

function sanitizeSource(raw: unknown): string {
  if (typeof raw !== 'string') return 'webhook';
  const source = raw.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 64);
  return source || 'webhook';
}

function addDays(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * Pull `#tag` words and a trailing today/tomorrow out of free text
 * (Slack `/yoloday buy milk tomorrow #home`). Only a trailing
 * today/tomorrow counts, so "call tomorrow's client" stays intact.
 */
function parseFreeText(
  raw: string,
  today: string,
): { title: string; date: string; tags: string[]; explicitDate: boolean } {
  const tags: string[] = [];
  let text = raw.replace(/#([A-Za-z0-9_-]+)/g, (_m, tag: string) => {
    tags.push(tag);
    return ' ';
  });
  let date = today;
  let explicitDate = false;
  const trailing = text.match(/\b(today|tomorrow)\s*$/i);
  if (trailing) {
    explicitDate = true;
    if (trailing[1].toLowerCase() === 'tomorrow') date = addDays(today, 1);
    text = text.slice(0, trailing.index);
  }
  return {
    title: text.replace(/\s+/g, ' ').trim().slice(0, 500),
    date,
    tags: normalizeTags(tags),
    explicitDate,
  };
}

/**
 * Accept the three shapes callers actually send:
 *  - JSON { title, date?, tags? (array or "a,b"), source?, externalId? }
 *  - Slack slash-command form { command, text, trigger_id, user_name }
 *  - text/plain body = the task title
 * Returns null when there is no usable title. `slackOptions` is
 * the account's Slack integration options (default tag/date),
 * applied only to the Slack slash-command shape.
 */
export function parseHookPayload(
  body: unknown,
  timezone: string,
  idempotencyKey?: string | null,
  slackOptions?: Partial<SlackIntegrationOptions> | null,
): HookTaskInput | null {
  const today = todayInTimezone(timezone);

  if (typeof body === 'string') {
    const parsed = parseFreeText(body.split('\n')[0] ?? '', today);
    if (!parsed.title) return null;
    return {
      title: parsed.title,
      date: parsed.date,
      tags: [...new Set(['webhook', ...parsed.tags])],
      source: 'webhook',
      ...(idempotencyKey ? { externalId: idempotencyKey.slice(0, 256) } : {}),
      slack: false,
    };
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;

  // Slack slash command: form-encoded, title in `text`. The user's
  // Slack options apply: tags = [defaultTag] + explicit #tags
  // (deduped; a custom defaultTag replaces the plain 'slack' tag),
  // and defaultDate decides the date unless the command ended in
  // an explicit today/tomorrow word, which always wins.
  const isSlack = typeof b.command === 'string' && typeof b.text === 'string';
  if (isSlack) {
    const parsed = parseFreeText(b.text as string, today);
    if (!parsed.title) return null;
    const options = normalizeIntegrationOptions(
      'slack',
      slackOptions,
    ) as SlackIntegrationOptions;
    const externalId =
      idempotencyKey ??
      (typeof b.trigger_id === 'string' && b.trigger_id ? b.trigger_id : undefined);
    return {
      title: parsed.title,
      date: parsed.explicitDate
        ? parsed.date
        : options.defaultDate === 'tomorrow'
          ? addDays(today, 1)
          : today,
      tags: [...new Set([options.defaultTag, ...parsed.tags])],
      source: 'slack',
      ...(externalId ? { externalId: String(externalId).slice(0, 256) } : {}),
      slack: true,
    };
  }

  const rawTitle =
    typeof b.title === 'string' ? b.title : typeof b.text === 'string' ? b.text : '';
  const parsed = parseFreeText(rawTitle, today);
  if (!parsed.title) return null;
  // (explicitDate only matters for the Slack options below.)

  const source = sanitizeSource(b.source);
  const rawTags =
    typeof b.tags === 'string' ? b.tags.split(',') : b.tags;
  const tags = [...new Set([source, ...normalizeTags(rawTags), ...parsed.tags])];
  const externalRaw = b.externalId ?? b.external_id ?? b.idempotencyKey ?? idempotencyKey;
  const externalId =
    externalRaw != null && String(externalRaw).trim()
      ? String(externalRaw).trim().slice(0, 256)
      : undefined;

  return {
    title: parsed.title,
    date: isDateKey(b.date) ? b.date : parsed.date,
    tags,
    source,
    ...(externalId ? { externalId } : {}),
    slack: false,
  };
}

export function hookInputToTask(input: HookTaskInput, id: string): Task {
  return {
    id,
    title: input.title,
    done: false,
    date: input.date,
    tags: input.tags,
    createdAt: Date.now(),
    source: input.source,
    ...(input.externalId ? { externalId: input.externalId } : {}),
  };
}
