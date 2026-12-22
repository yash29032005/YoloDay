import { randomUUID } from 'crypto';
import { normalizeTagName } from './tags';

/**
 * Canonical task model shared by every surface:
 * {id,title,done,date,time,tags,createdAt,source?,externalId?}. Legacy box
 * migrates to tags:[box].
 */

export interface Task {
  id: string;
  title: string;
  done: boolean;
  /** Local day key, YYYY-MM-DD. */
  date: string;
  /** Local start time, 24h HH:mm; null = all-day. */
  time: string | null;
  tags: string[];
  /** Epoch milliseconds. */
  createdAt: number;
  /** Epoch ms of last client edit; mobile merges last-write-wins by it. */
  updatedAt?: number;
  /** Import origin, e.g. 'google-calendar' | 'jira'. */
  source?: string;
  /** Id in the source system; (source, externalId) is the dedupe key. */
  externalId?: string;
  /** 'needs-you' = blocking someone (dev integrations); sorts first. */
  priority?: 'needs-you';
  /** Link back to the source item (PR/MR/issue). */
  url?: string;
}

export function isDateKey(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** True for a 24h HH:mm wall-clock time (00:00–23:59). */
export function isTimeKey(value: unknown): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/**
 * Normalize a raw time to HH:mm, or null (all-day) when absent or invalid.
 * Only the canonical HH:mm shape is accepted — free-text forms like "6pm"
 * are parsed by hooks.ts, not here.
 */
export function normalizeTime(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return isTimeKey(trimmed) ? trimmed : null;
}

/** Epoch ms from a number-or-ISO stamp; 0 when absent/unparseable. */
export function normalizeUpdatedAt(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return Math.floor(raw);
  if (typeof raw === 'string') return Date.parse(raw) || 0;
  return 0;
}

/** Today's YYYY-MM-DD in an IANA timezone (falls back to UTC). */
export function todayInTimezone(timezone: string, now: Date = new Date()): string {
  try {
    // en-CA formats as YYYY-MM-DD.
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/** An instant's HH:mm wall time in an IANA timezone (falls back to UTC). */
export function timeInTimezone(timezone: string, instant: Date): string {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(instant);
  } catch {
    return instant.toISOString().slice(11, 16);
  }
}

/** UTC instants bounding a local day in `timezone` (for calendar queries). */
export function zonedDayRange(
  dateKey: string,
  timezone: string,
): { start: Date; end: Date } {
  const [y, m, d] = dateKey.split('-').map(Number);
  const start = zonedMidnightUtc(y, m, d, timezone);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  const end = zonedMidnightUtc(
    next.getUTCFullYear(),
    next.getUTCMonth() + 1,
    next.getUTCDate(),
    timezone,
  );
  return { start, end };
}

function zonedMidnightUtc(y: number, m: number, d: number, timezone: string): Date {
  // Guess UTC midnight, measure the zone offset at that instant via
  // Intl parts, then shift. Two passes settle DST-transition days.
  let utc = Date.UTC(y, m - 1, d);
  for (let i = 0; i < 2; i++) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(utc));
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
    const offset = asUtc - utc; // zone offset east of UTC, ms
    const corrected = Date.UTC(y, m - 1, d) - offset;
    if (corrected === utc) break;
    utc = corrected;
  }
  return new Date(utc);
}

export function normalizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const v of raw) {
    // Same normalization as registry names (tags.ts) so a task tag always
    // matches its TagDef name: trim, lowercase, strip leading #, whitespace ->
    // '-', max 40.
    const tag = normalizeTagName(v);
    if (tag && !out.includes(tag)) out.push(tag);
    if (out.length >= 20) break;
  }
  return out;
}

function normalizeCreatedAt(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    // Epoch seconds (pre-2001 in ms) -> ms.
    return raw < 1e11 ? Math.round(raw * 1000) : Math.round(raw);
  }
  if (typeof raw === 'string' && raw) {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return Date.now();
}

/**
 * Normalize one raw task. Returns null when there is no usable title
 * (callers decide: PUT rejects, stored-data reads drop).
 */
export function normalizeTask(raw: unknown, today: string): Task | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const t = raw as Record<string, unknown>;
  const titleRaw = typeof t.title === 'string' ? t.title : typeof t.text === 'string' ? t.text : '';
  const title = titleRaw.trim().slice(0, 500);
  if (!title) return null;

  let tags = normalizeTags(t.tags);
  const legacyBox =
    typeof t.box === 'string' ? t.box : typeof t.category === 'string' ? t.category : '';
  if (tags.length === 0 && legacyBox.trim()) {
    const boxTag = normalizeTagName(legacyBox);
    tags = boxTag ? [boxTag] : [];
  }

  const id =
    typeof t.id === 'string' && t.id.trim()
      ? t.id.trim().slice(0, 128)
      : typeof t.id === 'number' && Number.isFinite(t.id)
        ? String(t.id)
        : randomUUID();

  const source =
    typeof t.source === 'string' && t.source.trim() ? t.source.trim().slice(0, 64) : undefined;
  const externalId =
    t.externalId != null && String(t.externalId).trim()
      ? String(t.externalId).trim().slice(0, 256)
      : undefined;
  const url =
    typeof t.url === 'string' && /^https?:\/\//.test(t.url.trim())
      ? t.url.trim().slice(0, 1024)
      : undefined;

  return {
    id,
    title,
    done: Boolean(t.done ?? t.completed ?? false),
    date: isDateKey(t.date) ? t.date : today,
    time: normalizeTime(t.time),
    tags,
    createdAt: normalizeCreatedAt(t.createdAt ?? t.created_at),
    ...(normalizeUpdatedAt(t.updatedAt) ? { updatedAt: normalizeUpdatedAt(t.updatedAt) } : {}),
    ...(source ? { source } : {}),
    ...(externalId ? { externalId } : {}),
    ...(t.priority === 'needs-you' ? { priority: 'needs-you' as const } : {}),
    ...(url ? { url } : {}),
  };
}

/**
 * Normalize a task list, deduping by id and by (source, externalId) — last
 * write wins, first position kept. `invalidIndex` is the first entry with no
 * usable title, or -1.
 */
export function normalizeTasks(
  raw: unknown[],
  today: string,
): { tasks: Task[]; invalidIndex: number } {
  const byKey = new Map<string, Task>();
  const order: string[] = [];
  let invalidIndex = -1;
  raw.forEach((entry, i) => {
    const task = normalizeTask(entry, today);
    if (!task) {
      if (invalidIndex === -1) invalidIndex = i;
      return;
    }
    const keys = [`id:${task.id}`];
    if (task.source && task.externalId) keys.push(`ext:${task.source}:${task.externalId}`);
    const existingKey = keys.find((k) => byKey.has(k));
    if (existingKey) {
      byKey.set(existingKey, task);
      for (const k of keys) byKey.set(k, task);
    } else {
      order.push(keys[0]);
      for (const k of keys) byKey.set(k, task);
    }
  });
  const seen = new Set<Task>();
  const tasks: Task[] = [];
  for (const key of order) {
    const task = byKey.get(key) as Task;
    if (!seen.has(task)) {
      seen.add(task);
      tasks.push(task);
    }
  }
  return { tasks, invalidIndex };
}

export interface MergeCounts {
  imported: number;
  updated: number;
  skipped: number;
  removed: number;
  total: number;
}

/**
 * Merge imported tasks into the existing list, deduped by (source,
 * externalId). Existing tasks keep their id, done state and createdAt;
 * title/date/time/tags follow the source system.
 */
export function mergeImportedTasks(
  existing: Task[],
  imported: Task[],
  opts: { pruneSource?: string } = {},
): { tasks: Task[]; counts: MergeCounts } {
  // pruneSource: the imported set is authoritative for that source —
  // items no longer returned (review done, CI green, issue closed) are
  // removed, so needs-you tasks resolve themselves.
  let removed = 0;
  let base = existing;
  if (opts.pruneSource) {
    const keep = new Set(
      imported
        .filter((t) => t.source === opts.pruneSource && t.externalId)
        .map((t) => t.externalId as string),
    );
    base = existing.filter((t) => {
      const drop =
        t.source === opts.pruneSource &&
        t.externalId != null &&
        !keep.has(t.externalId);
      if (drop) removed += 1;
      return !drop;
    });
  }
  const tasks = [...base];
  const indexByExternal = new Map<string, number>();
  tasks.forEach((t, i) => {
    if (t.source && t.externalId) indexByExternal.set(`${t.source}:${t.externalId}`, i);
  });
  let created = 0;
  let updated = 0;
  let skipped = 0;
  for (const incoming of imported) {
    const key =
      incoming.source && incoming.externalId
        ? `${incoming.source}:${incoming.externalId}`
        : null;
    const idx = key ? indexByExternal.get(key) : undefined;
    if (idx === undefined) {
      if (key) indexByExternal.set(key, tasks.length);
      tasks.push(incoming);
      created += 1;
      continue;
    }
    const current = tasks[idx];
    const changed =
      current.title !== incoming.title ||
      current.date !== incoming.date ||
      // ?? null: stored tasks from before `time` existed.
      (current.time ?? null) !== (incoming.time ?? null) ||
      current.tags.join('\n') !== incoming.tags.join('\n') ||
      (current.priority ?? null) !== (incoming.priority ?? null) ||
      (current.url ?? null) !== (incoming.url ?? null);
    if (!changed) {
      skipped += 1;
      continue;
    }
    const { priority: _p, url: _u, ...rest } = current;
    tasks[idx] = {
      ...rest,
      title: incoming.title,
      date: incoming.date,
      time: incoming.time ?? null,
      tags: incoming.tags,
      ...(incoming.priority ? { priority: incoming.priority } : {}),
      ...(incoming.url ? { url: incoming.url } : {}),
    };
    updated += 1;
  }
  return {
    tasks,
    counts: { imported: created, updated, skipped, removed, total: imported.length },
  };
}
