import type { Task } from '../types';
import { dateKey, isDateKey } from './date';

export const LEGACY_BOXES = ['now', 'important', 'later', 'someday'];

/**
 * Tag name contract (mobile / desktop / website / API): lowercase, no
 * spaces (spaces become '-'), '#'-stripped, max 40 chars. '' = invalid.
 */
export function normalizeTagName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .replace(/^#+/, '')
    .toLowerCase()
    .replace(/\s+/g, '-')
    .slice(0, 40)
    .replace(/^-+|-+$/g, '');
}

/** Normalized, deduped tags; anything else is dropped. */
export function normalizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const tags: string[] = [];
  for (const entry of raw) {
    const tag = normalizeTagName(entry);
    if (tag && !tags.includes(tag)) tags.push(tag);
    if (tags.length >= 12) break;
  }
  return tags;
}

/** Task time contract: 'HH:mm' 24h local, or null = all-day. */
export function isTaskTime(value: unknown): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/** Valid 'HH:mm' passes through; anything else (incl. missing) is all-day. */
export function normalizeTaskTime(raw: unknown): string | null {
  return isTaskTime(raw) ? raw : null;
}

/** '18:00' -> '6:00 PM', '00:05' -> '12:05 AM'. */
export function formatTaskTime(time: string): string {
  const [hour, minute] = time.split(':').map(Number);
  const period = hour >= 12 ? 'PM' : 'AM';
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${hour12}:${String(minute).padStart(2, '0')} ${period}`;
}

/**
 * Detail-editor time entry: accepts '6', '6:30', '6.30', '6:30 PM', '18:00'
 * (blank = all-day). Returns the canonical 'HH:mm', null for blank, or
 * undefined when the text is not a time.
 */
export function parseTimeInput(raw: string): string | null | undefined {
  const value = raw.trim().toUpperCase();
  if (!value) return null;
  const match = /^(\d{1,2})(?:[:.](\d{1,2}))?(?::[0-5]\d)?\s*([AP]M)?$/.exec(value);
  if (!match) return undefined;
  let hour = Number(match[1]);
  const minute = match[2] ? Number(match[2]) : 0;
  if (minute > 59) return undefined;
  if (match[3]) {
    if (hour < 1 || hour > 12) return undefined;
    if (match[3] === 'PM' && hour !== 12) hour += 12;
    if (match[3] === 'AM' && hour === 12) hour = 0;
  } else if (hour > 23) {
    return undefined;
  }
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/** Within a day: timed tasks first, ascending, then all-day tasks. */
export function compareTaskTime(a: Task, b: Task): number {
  return (
    Number(a.time === null) - Number(b.time === null) ||
    (a.time ?? '').localeCompare(b.time ?? '') ||
    a.createdAt - b.createdAt ||
    a.title.localeCompare(b.title)
  );
}

/**
 * Day-list order: open first (done last), 'needs-you' before everything
 * else, then timed ascending, then all-day.
 */
export function compareDayTasks(a: Task, b: Task): number {
  return (
    Number(a.done) - Number(b.done) ||
    Number(b.priority === 'needs-you') - Number(a.priority === 'needs-you') ||
    compareTaskTime(a, b)
  );
}

/** One day's list, in day-list order. */
export function sortDayTasks(tasks: Task[]): Task[] {
  return [...tasks].sort(compareDayTasks);
}

/** Whole-collection order: by day, then day-list order within the day. */
export function sortAllTasks(tasks: Task[]): Task[] {
  return [...tasks].sort(
    (a, b) => a.date.localeCompare(b.date) || compareDayTasks(a, b),
  );
}

/** Tags for display: 'needs-you' first so its chip is never truncated away. */
export function orderedTaskTags(tags: string[]): string[] {
  return tags.includes('needs-you')
    ? ['needs-you', ...tags.filter((tag) => tag !== 'needs-you')]
    : tags;
}

/** Chip label for a tag ('needs-you' reads as words, the rest verbatim). */
export function taskTagLabel(name: string): string {
  return name === 'needs-you' ? 'Needs you' : name;
}

export const seed: Task[] = [
  { id: '1', title: 'Review pull requests', done: false, date: dateKey(), time: null, tags: ['now'], createdAt: 1, updatedAt: 0 },
  { id: '2', title: 'Team standup — 11:00', done: false, date: dateKey(), time: null, tags: ['important'], createdAt: 2, updatedAt: 0 },
  { id: '3', title: 'Update project docs', done: false, date: dateKey(), time: null, tags: ['later'], createdAt: 3, updatedAt: 0 },
  { id: '4', title: 'Learn a new framework', done: true, date: dateKey(), time: null, tags: ['someday'], createdAt: 4, updatedAt: 0 },
];


export function normalizeTask(raw: unknown): Task | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || typeof obj.title !== 'string') return null;
  let updatedAt = 0;
  if (typeof obj.updatedAt === 'number') updatedAt = obj.updatedAt;
  else if (typeof obj.updatedAt === 'string') updatedAt = Date.parse(obj.updatedAt) || 0;
  let createdAt = 0;
  if (typeof obj.createdAt === 'number') createdAt = obj.createdAt;
  else if (typeof obj.createdAt === 'string') createdAt = Date.parse(obj.createdAt) || 0;
  // Legacy migration: box -> tag, missing date -> today.
  const legacyBox =
    typeof obj.box === 'string' && LEGACY_BOXES.includes(obj.box.toLowerCase())
      ? obj.box.toLowerCase()
      : null;
  const tags = normalizeTags(obj.tags);
  if (tags.length === 0 && legacyBox) tags.push(legacyBox);
  return {
    id: obj.id,
    title: obj.title,
    done: Boolean(obj.done),
    date: isDateKey(obj.date) ? obj.date : dateKey(),
    time: normalizeTaskTime(obj.time),
    tags,
    createdAt: createdAt || updatedAt,
    ...(typeof obj.source === 'string' && obj.source ? { source: obj.source } : {}),
    ...(typeof obj.externalId === 'string' && obj.externalId
      ? { externalId: obj.externalId }
      : {}),
    ...(obj.priority === 'needs-you' ? { priority: 'needs-you' as const } : {}),
    ...(typeof obj.url === 'string' && obj.url.trim() ? { url: obj.url.trim() } : {}),
    updatedAt,
  };
}

/** Union merge, last-write-wins per task id by updatedAt. */
export function mergeTasks(local: Task[], remote: Task[]): Task[] {
  // Untouched seed + real account tasks: drop the seed, keep the account's day.
  const localIsSeed = local.length > 0 && local.every((task) => task.updatedAt === 0);
  if (localIsSeed && remote.length > 0) return remote;
  const byId = new Map<string, Task>();
  for (const task of local) byId.set(task.id, task);
  for (const task of remote) {
    const existing = byId.get(task.id);
    if (!existing || task.updatedAt >= existing.updatedAt) byId.set(task.id, task);
  }
  return sortAllTasks([...byId.values()]);
}

/** Epoch ms from a number-or-ISO-string stamp; 0 when absent/unparseable. */
export function parseStamp(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') return Date.parse(value) || 0;
  return 0;
}

/**
 * Stable fingerprint of the real (non-seed) tasks, order-independent.
 * Used to tell "local edits not yet pushed" from "exactly what the server
 * last confirmed", so remote-applied changes never echo back as a PUT.
 */
export function tasksSignature(tasks: Task[]): string {
  return JSON.stringify(
    tasks
      .filter((task) => task.updatedAt > 0)
      .map((task) => [
        task.id, task.title, task.done, task.date, task.time ?? '',
        task.tags, task.createdAt,
        task.source ?? '', task.externalId ?? '', task.priority ?? '',
        task.url ?? '', task.updatedAt,
      ])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  );
}
