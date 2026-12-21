import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import {
  isDateKey,
  normalizeTags,
  normalizeTime,
  Task,
  todayInTimezone,
} from './tasks';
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
  /** 24h HH:mm local start time; null = all-day. */
  time: string | null;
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
 * Trailing clock time: "6pm", "6:30pm", "6:30 pm", "at 6pm",
 * "18:30", "6:30" (24h). A bare hour ("gym 6") is not a time —
 * too easily a count — and out-of-range values ("25:00", "13pm",
 * "6:99pm") are rejected so the title is left untouched.
 * Returns the HH:mm time and the text with the phrase removed.
 */
function stripTrailingTime(
  text: string,
): { text: string; time: string } | null {
  const match = text.match(
    /(?:^|\s)(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*$/i,
  );
  if (!match || match.index === undefined) return null;
  const [, hourRaw, minuteRaw, meridiemRaw] = match;
  // Require minutes or am/pm; a bare trailing number stays in the title.
  if (!minuteRaw && !meridiemRaw) return null;
  let hour = Number(hourRaw);
  const minute = minuteRaw ? Number(minuteRaw) : 0;
  if (minute > 59) return null;
  if (meridiemRaw) {
    if (hour < 1 || hour > 12) return null;
    if (meridiemRaw.toLowerCase() === 'pm' && hour !== 12) hour += 12;
    if (meridiemRaw.toLowerCase() === 'am' && hour === 12) hour = 0;
  } else if (hour > 23) {
    return null;
  }
  const time =
    `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  return { text: text.slice(0, match.index), time };
}

/**
 * Pull `#tag` words, a trailing today/tomorrow and a trailing
 * clock time out of free text (Slack `/yoloday gym tomorrow 6pm
 * #home`). The date word and time may appear in either order
 * ("gym 6pm tomorrow" works too); at most one of each is taken.
 * Only trailing today/tomorrow/time count, so "call tomorrow's
 * client" and "flight 6:30am departure" stay intact.
 */
function parseFreeText(
  raw: string,
  today: string,
): {
  title: string;
  date: string;
  time: string | null;
  tags: string[];
  explicitDate: boolean;
} {
  const tags: string[] = [];
  let text = raw.replace(/#([A-Za-z0-9_-]+)/g, (_m, tag: string) => {
    tags.push(tag);
    return ' ';
  });
  let date = today;
  let time: string | null = null;
  let explicitDate = false;
  // Strip one trailing date word and one trailing time, any order.
  for (let i = 0; i < 2; i++) {
    if (!explicitDate) {
      const trailing = text.match(/\b(today|tomorrow)\s*$/i);
      if (trailing) {
        explicitDate = true;
        if (trailing[1].toLowerCase() === 'tomorrow') date = addDays(today, 1);
        text = text.slice(0, trailing.index);
        continue;
      }
    }
    if (!time) {
      const stripped = stripTrailingTime(text);
      if (stripped) {
        time = stripped.time;
        text = stripped.text;
        continue;
      }
    }
    break;
  }
  return {
    title: text.replace(/\s+/g, ' ').trim().slice(0, 500),
    date,
    time,
    tags: normalizeTags(tags),
    explicitDate,
  };
}

/**
 * Accept the three shapes callers actually send:
 *  - JSON { title, date?, time? (HH:mm), tags? (array or "a,b"),
 *    source?, externalId? }
 *  - Slack slash-command form { command, text, trigger_id, user_name }
 *  - text/plain body = the task title
 * Free text (all shapes' title/text) may carry #tags plus a
 * trailing today/tomorrow and clock time ("gym tomorrow 6pm");
 * an explicit JSON date/time field wins over the parsed one, and
 * an invalid JSON time falls back to the parsed time, else null.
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
      time: parsed.time,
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
      time: parsed.time,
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
    time: normalizeTime(b.time) ?? parsed.time,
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
    time: input.time ?? null,
    tags: input.tags,
    createdAt: Date.now(),
    source: input.source,
    ...(input.externalId ? { externalId: input.externalId } : {}),
  };
}
