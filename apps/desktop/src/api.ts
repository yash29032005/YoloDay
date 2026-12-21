// YoloDay API client (desktop).
// Config comes from Vite env — see .env.example. When unset (or empty), both
// URLs fall back to production so a packaged build works with no .env.

export const API_URL = (import.meta.env.VITE_API_URL || 'https://yoloday-api.onrender.com').replace(/\/$/, '');
export const WEB_URL = (import.meta.env.VITE_WEB_URL || 'https://yoloday.onrender.com').replace(/\/$/, '');
// No OAuth client IDs / redirect URIs here: Google/GitHub sign-in runs
// through a backend auth session (see createAuthSession below), so the
// provider secrets and callback live server-side only.

export type Provider = 'google' | 'github';

/**
 * Shared task model (all surfaces). `date` is a local YYYY-MM-DD day;
 * `time` is a local 24h "HH:mm" start time, or null for all-day.
 */
export interface Task {
  id: string;
  title: string;
  done: boolean;
  date: string;
  time: string | null;
  tags: string[];
  createdAt: number;
  source?: string;
  externalId?: string;
}

// --- Local date helpers (YYYY-MM-DD keys, local timezone) -------------------
export function dateKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export const todayKey = (): string => dateKey(new Date());
export function isDateKey(v: unknown): v is string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00`));
}
export function parseDateKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
}
export function addDaysKey(key: string, days: number): string {
  const d = parseDateKey(key);
  d.setDate(d.getDate() + days);
  return dateKey(d);
}

// --- Task time ("HH:mm" 24h local, null = all-day) --------------------------
/**
 * Canonical task time, or null (all-day) for anything unusable. Accepts
 * "H:mm" / "HH:mm" and a trailing ":ss" (dropped) so payloads from other
 * surfaces/integrations survive; always returns zero-padded "HH:mm".
 */
export function normalizeTaskTime(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const match = /^(\d{1,2}):([0-5]\d)(?::[0-5]\d)?$/.exec(raw.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  if (hour > 23) return null;
  return `${String(hour).padStart(2, '0')}:${match[2]}`;
}

/** "18:00" -> "6:00 PM"; all-day/invalid -> ''. */
export function formatTaskTime(time: string | null | undefined): string {
  const normalized = normalizeTaskTime(time);
  if (!normalized) return '';
  const hour = Number(normalized.slice(0, 2));
  const suffix = hour < 12 ? 'AM' : 'PM';
  return `${hour % 12 || 12}:${normalized.slice(3)} ${suffix}`;
}

/**
 * Within-day time order only: timed tasks first, ascending by time, then
 * all-day tasks. Callers chain their existing secondary order (done /
 * creation) after this.
 */
export function compareTasksByTime(
  a: Pick<Task, 'time'>,
  b: Pick<Task, 'time'>,
): number {
  const aTime = normalizeTaskTime(a.time);
  const bTime = normalizeTaskTime(b.time);
  if (aTime && bTime) return aTime.localeCompare(bTime);
  if (aTime) return -1;
  if (bTime) return 1;
  return 0;
}

/** Note (all surfaces). `date` is an optional local YYYY-MM-DD day. */
export interface Note {
  id: string;
  title: string;
  body: string;
  date: string | null;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
}

/** Tag colour keys (all surfaces). Hexes are the shared palette. */
export type TagColor =
  | 'yellow' | 'green' | 'blue' | 'purple' | 'pink'
  | 'orange' | 'red' | 'teal' | 'gray';

export const TAG_COLORS: Record<TagColor, string> = {
  yellow: '#F7D774',
  green: '#8FCB9B',
  blue: '#7FB3D5',
  purple: '#B39DDB',
  pink: '#F2A7C3',
  orange: '#F2B880',
  red: '#F28B82',
  teal: '#7FC8BC',
  gray: '#B8B8B8',
};

export const TAG_COLOR_KEYS = Object.keys(TAG_COLORS) as TagColor[];

/** A registered tag: name + colour, synced as a whole list like notes. */
export interface TagDef {
  id: string;
  name: string;
  color: TagColor;
  createdAt: number;
  updatedAt: number;
}

/**
 * Canonical tag name: lowercase, no leading '#', spaces become '-',
 * max 40 chars. Empty string when nothing usable remains.
 */
export function normalizeTagName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .toLowerCase()
    .replace(/^#+/, '')
    .replace(/\s+/g, '-')
    .slice(0, 40)
    .replace(/^-+|-+$/g, '');
}

const SOURCE_TAG_COLORS: Record<string, TagColor> = {
  jira: 'blue',
  slack: 'purple',
  notion: 'gray',
  calendar: 'green',
  webhook: 'orange',
};

/**
 * Colour for a tag with no registry entry (or a new one): fixed colours
 * for integration source tags, otherwise a stable hash into the palette
 * so every device renders the same colour before registration syncs.
 */
export function defaultTagColor(name: string): TagColor {
  const source = SOURCE_TAG_COLORS[name];
  if (source) return source;
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return TAG_COLOR_KEYS[hash % TAG_COLOR_KEYS.length];
}

/** Countdown to a local YYYY-MM-DD day. */
export interface Countdown {
  id: string;
  title: string;
  targetDate: string;
  createdAt: number;
  updatedAt: number;
}

/** Whole days from today until `key` (negative when past). */
export function daysUntil(key: string): number {
  const ms = parseDateKey(key).getTime() - parseDateKey(todayKey()).getTime();
  return Math.round(ms / 86_400_000);
}

/** "Today" / "Tomorrow" / "N days left" / "N days ago" for a countdown. */
export function countdownLabel(key: string): string {
  const days = daysUntil(key);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days > 1) return `${days} days left`;
  if (days === -1) return '1 day ago';
  return `${-days} days ago`;
}

/** Pinned first, then most recently updated. */
export function sortNotes(notes: Note[]): Note[] {
  return [...notes].sort(
    (a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt,
  );
}

/** Nearest first: upcoming (today onward) ascending, then past, newest first. */
export function sortCountdowns(countdowns: Countdown[]): Countdown[] {
  const today = todayKey();
  return [...countdowns].sort((a, b) => {
    const aPast = a.targetDate < today;
    const bPast = b.targetDate < today;
    if (aPast !== bPast) return aPast ? 1 : -1;
    return aPast
      ? b.targetDate.localeCompare(a.targetDate)
      : a.targetDate.localeCompare(b.targetDate);
  });
}

/** Nearest countdown today or later, for lock surfaces. Null when none. */
export function nearestCountdown(countdowns: Countdown[]): Countdown | null {
  const today = todayKey();
  const upcoming = countdowns
    .filter((c) => c.targetDate >= today)
    .sort((a, b) => a.targetDate.localeCompare(b.targetDate));
  return upcoming[0] ?? null;
}

/** Most recently updated pinned note, for lock surfaces. Null when none. */
export function pinnedNote(notes: Note[]): Note | null {
  return sortNotes(notes.filter((n) => n.pinned))[0] ?? null;
}

export interface User {
  id?: string;
  email?: string;
  name?: string;
  avatarUrl?: string;
  // Entitlement may arrive in any of these shapes from the backend.
  lifetime?: boolean;
  plan?: string;
  entitlement?: string | { lifetime?: boolean; type?: string; plan?: string; status?: string };
  [key: string]: unknown;
}

/** A connected device (GET /api/devices): 1 mobile + 1 desktop max. */
export interface Device {
  id: string;
  /** 'mobile' | 'desktop' from the API; kept open for future platforms. */
  platform: string;
  name: string;
  lastSeenAt?: string;
}

function parseDevices(body: unknown): Device[] {
  const list = Array.isArray(body)
    ? body
    : Array.isArray((body as { devices?: unknown })?.devices)
      ? (body as { devices: unknown[] }).devices
      : [];
  return list.flatMap((raw) => {
    if (!raw || typeof raw !== 'object') return [];
    const d = raw as Record<string, unknown>;
    if (typeof d.id !== 'string' || !d.id) return [];
    return [{
      id: d.id,
      platform: typeof d.platform === 'string' ? d.platform : '',
      name: typeof d.name === 'string' && d.name ? d.name : 'Device',
      lastSeenAt: typeof d.lastSeenAt === 'string' ? d.lastSeenAt : undefined,
    }];
  });
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const TOKEN_KEY = 'yoloday.token';
const USER_KEY = 'yoloday.user';
const TASKS_KEY = 'yoloday.tasks';
const TASKS_UPDATED_AT_KEY = 'yoloday.tasksUpdatedAt';
export const NOTES_KEY = 'yoloday.notes';
const NOTES_UPDATED_AT_KEY = 'yoloday.notesUpdatedAt';
export const COUNTDOWNS_KEY = 'yoloday.countdowns';
const COUNTDOWNS_UPDATED_AT_KEY = 'yoloday.countdownsUpdatedAt';
export const TAGS_KEY = 'yoloday.tags';
const TAGS_UPDATED_AT_KEY = 'yoloday.tagsUpdatedAt';
const DEVICE_KEY = 'yoloday.deviceId';

// Per-session id sent with notes/countdowns pushes; the realtime echo
// carries it back as originConnectionId so this window can ignore itself
// even when another window shares the same device id.
let connectionId: string | null = null;
export function getConnectionId(): string {
  if (!connectionId) {
    connectionId =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `desktop-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
  return connectionId;
}

function readUpdatedAt(key: string): number | null {
  const raw = localStorage.getItem(key);
  const value = raw == null ? NaN : Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}
function writeUpdatedAt(key: string, updatedAt: number | null) {
  if (updatedAt == null) localStorage.removeItem(key);
  else localStorage.setItem(key, String(updatedAt));
}

export const storage = {
  getToken: () => localStorage.getItem(TOKEN_KEY),
  getUser: (): User | null => {
    try {
      const raw = localStorage.getItem(USER_KEY);
      return raw ? (JSON.parse(raw) as User) : null;
    } catch {
      return null;
    }
  },
  setSession: (token: string, user: User | null) => {
    localStorage.setItem(TOKEN_KEY, token);
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
  },
  setUser: (user: User) => localStorage.setItem(USER_KEY, JSON.stringify(user)),
  clearSession: () => {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(TASKS_UPDATED_AT_KEY);
    // Notes/countdowns cache goes too: the next account on this install
    // (and the lock surfaces reading localStorage) must never see them.
    localStorage.removeItem(NOTES_KEY);
    localStorage.removeItem(NOTES_UPDATED_AT_KEY);
    localStorage.removeItem(COUNTDOWNS_KEY);
    localStorage.removeItem(COUNTDOWNS_UPDATED_AT_KEY);
    localStorage.removeItem(TAGS_KEY);
    localStorage.removeItem(TAGS_UPDATED_AT_KEY);
  },
  getTasks: (): Task[] => {
    try {
      const raw = localStorage.getItem(TASKS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.map(normalizeTask).filter(Boolean) as Task[] : [];
    } catch {
      return [];
    }
  },
  setTasks: (tasks: Task[]) => localStorage.setItem(TASKS_KEY, JSON.stringify(tasks)),
  // Server timestamp (epoch ms) of the last task state we applied or pushed.
  // Lets realtime/poll updates ignore stale or echoed states (last-write-wins)
  // across restarts. Cleared on logout so another account never inherits it.
  getTasksUpdatedAt: (): number | null => {
    const raw = localStorage.getItem(TASKS_UPDATED_AT_KEY);
    const value = raw == null ? NaN : Number(raw);
    return Number.isFinite(value) && value > 0 ? value : null;
  },
  setTasksUpdatedAt: (updatedAt: number | null) => {
    if (updatedAt == null) localStorage.removeItem(TASKS_UPDATED_AT_KEY);
    else localStorage.setItem(TASKS_UPDATED_AT_KEY, String(updatedAt));
  },
  getNotes: (): Note[] => {
    try {
      const raw = localStorage.getItem(NOTES_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? (parsed.map(normalizeNote).filter(Boolean) as Note[]) : [];
    } catch {
      return [];
    }
  },
  setNotes: (notes: Note[]) => localStorage.setItem(NOTES_KEY, JSON.stringify(notes)),
  getNotesUpdatedAt: (): number | null => readUpdatedAt(NOTES_UPDATED_AT_KEY),
  setNotesUpdatedAt: (updatedAt: number | null) => writeUpdatedAt(NOTES_UPDATED_AT_KEY, updatedAt),
  getCountdowns: (): Countdown[] => {
    try {
      const raw = localStorage.getItem(COUNTDOWNS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed)
        ? (parsed.map(normalizeCountdown).filter(Boolean) as Countdown[])
        : [];
    } catch {
      return [];
    }
  },
  setCountdowns: (countdowns: Countdown[]) =>
    localStorage.setItem(COUNTDOWNS_KEY, JSON.stringify(countdowns)),
  getCountdownsUpdatedAt: (): number | null => readUpdatedAt(COUNTDOWNS_UPDATED_AT_KEY),
  setCountdownsUpdatedAt: (updatedAt: number | null) =>
    writeUpdatedAt(COUNTDOWNS_UPDATED_AT_KEY, updatedAt),
  getTags: (): TagDef[] => {
    try {
      const raw = localStorage.getItem(TAGS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed)
        ? dedupeTagDefs(parsed.map(normalizeTagDef).filter(Boolean) as TagDef[])
        : [];
    } catch {
      return [];
    }
  },
  setTags: (tags: TagDef[]) => localStorage.setItem(TAGS_KEY, JSON.stringify(tags)),
  getTagsUpdatedAt: (): number | null => readUpdatedAt(TAGS_UPDATED_AT_KEY),
  setTagsUpdatedAt: (updatedAt: number | null) =>
    writeUpdatedAt(TAGS_UPDATED_AT_KEY, updatedAt),
  getDeviceId: (): string => {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id =
        typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID()
          : `desktop-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  },
};

export function isLifetime(user: User | null): boolean {
  if (!user) return false;
  if (user.lifetime === true) return true;
  if (user.plan === 'lifetime') return true;
  const e = user.entitlement;
  if (e === 'lifetime') return true;
  if (e && typeof e === 'object') {
    if (e.lifetime === true || e.type === 'lifetime' || e.plan === 'lifetime') return true;
  }
  return false;
}

export function normalizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const v of raw) {
    const tag = normalizeTagName(v);
    if (tag && !out.includes(tag)) out.push(tag);
  }
  return out;
}

export function normalizeTagDef(raw: unknown): TagDef | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as Record<string, unknown>;
  const name = normalizeTagName(t.name);
  if (!name) return null;
  // Colour arrives as a palette key; accept a palette hex too, and fall
  // back to the deterministic default for anything unrecognised.
  const rawColor = typeof t.color === 'string' ? t.color.trim().toLowerCase() : '';
  const color: TagColor =
    rawColor in TAG_COLORS
      ? (rawColor as TagColor)
      : (TAG_COLOR_KEYS.find((key) => TAG_COLORS[key].toLowerCase() === rawColor) ??
        defaultTagColor(name));
  const createdAt = parseTimestamp(t.createdAt);
  return {
    // Name-based fallback id keeps re-parsing a payload without ids stable.
    id: String(t.id ?? t._id ?? `tag-${name}`),
    name,
    color,
    createdAt,
    updatedAt: parseTimestamp(t.updatedAt) || createdAt,
  };
}

/** One def per name (first wins), sorted by name for a stable registry. */
export function dedupeTagDefs(tags: TagDef[]): TagDef[] {
  const byName = new Map<string, TagDef>();
  for (const tag of tags) {
    if (!byName.has(tag.name)) byName.set(tag.name, tag);
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function normalizeTask(raw: unknown): Task | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as Record<string, unknown>;
  const title = typeof t.title === 'string' ? t.title : typeof t.text === 'string' ? t.text : '';
  if (!title) return null;
  const id = String(t.id ?? t._id ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);
  // Legacy migration: box/category -> tags:[lowercase box]; missing date -> today.
  let tags = normalizeTags(t.tags);
  const legacyBox = typeof t.box === 'string' ? t.box : typeof t.category === 'string' ? t.category : '';
  if (tags.length === 0 && legacyBox.trim()) {
    const legacy = normalizeTagName(legacyBox);
    if (legacy) tags = [legacy];
  }
  const createdRaw = t.createdAt ?? t.created_at;
  let createdAt = 0;
  if (typeof createdRaw === 'number' && Number.isFinite(createdRaw)) createdAt = createdRaw;
  else if (typeof createdRaw === 'string' && createdRaw) createdAt = Date.parse(createdRaw) || 0;
  if (!createdAt) {
    const fromId = Number(id.split('-')[0]);
    if (Number.isFinite(fromId) && fromId > 1e11) createdAt = fromId;
  }
  return {
    id,
    title,
    done: Boolean(t.done ?? t.completed ?? false),
    date: isDateKey(t.date) ? t.date : todayKey(),
    // Missing/invalid (older payloads, all-day) -> null; a valid time is
    // kept verbatim-canonical so it survives cache, sync and realtime.
    time: normalizeTaskTime(t.time),
    tags,
    createdAt,
    ...(typeof t.source === 'string' && t.source ? { source: t.source } : {}),
    ...(t.externalId != null && String(t.externalId) ? { externalId: String(t.externalId) } : {}),
  };
}

/** A task list plus the server timestamp of that state, when provided. */
export interface TasksSnapshot {
  tasks: Task[];
  /** Epoch ms, or null when the backend did not send a timestamp. */
  updatedAt: number | null;
  /** Device that produced this state, when the backend reports it. */
  originDeviceId?: string;
  /** False for metadata-only payloads (e.g. a push ack): tasks is then []. */
  tasksIncluded: boolean;
}

/** Parse an updatedAt value (ISO string, epoch ms, or epoch seconds). */
export function parseUpdatedAt(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    // Values below ~2001 in ms are really epoch seconds.
    return raw < 1e11 ? Math.round(raw * 1000) : Math.round(raw);
  }
  if (typeof raw === 'string' && raw) {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
    const numeric = Number(raw);
    if (Number.isFinite(numeric) && numeric > 0) return parseUpdatedAt(numeric);
  }
  return null;
}

/**
 * Normalize any tasks payload shape into a snapshot: a bare array, or
 * { tasks, updatedAt?, originDeviceId? }. Returns null when there is no
 * task list at all (e.g. a push acknowledgement without tasks), so callers
 * can fall back to the list they already have.
 */
export function parseTasksSnapshot(body: unknown): TasksSnapshot | null {
  if (Array.isArray(body)) {
    return {
      tasks: body.map(normalizeTask).filter(Boolean) as Task[],
      updatedAt: null,
      tasksIncluded: true,
    };
  }
  if (!body || typeof body !== 'object') return null;
  const obj = body as Record<string, unknown>;
  const updatedAt = parseUpdatedAt(obj.updatedAt ?? obj.tasksUpdatedAt ?? obj.updated_at);
  const originDeviceId =
    typeof obj.originDeviceId === 'string' && obj.originDeviceId
      ? obj.originDeviceId
      : undefined;
  if (!Array.isArray(obj.tasks)) {
    return updatedAt != null || originDeviceId
      ? { tasks: [], updatedAt, originDeviceId, tasksIncluded: false }
      : null;
  }
  return {
    tasks: obj.tasks.map(normalizeTask).filter(Boolean) as Task[],
    updatedAt,
    originDeviceId,
    tasksIncluded: true,
  };
}

function parseTimestamp(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw < 1e11 ? Math.round(raw * 1000) : Math.round(raw);
  }
  if (typeof raw === 'string' && raw) return Date.parse(raw) || 0;
  return 0;
}

export function normalizeNote(raw: unknown): Note | null {
  if (!raw || typeof raw !== 'object') return null;
  const n = raw as Record<string, unknown>;
  const title = typeof n.title === 'string' ? n.title : '';
  const body = typeof n.body === 'string' ? n.body : '';
  if (!title && !body) return null;
  const createdAt = parseTimestamp(n.createdAt);
  return {
    id: String(n.id ?? n._id ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`),
    title,
    body,
    date: isDateKey(n.date) ? n.date : null,
    pinned: n.pinned === true,
    createdAt,
    updatedAt: parseTimestamp(n.updatedAt) || createdAt,
  };
}

export function normalizeCountdown(raw: unknown): Countdown | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Record<string, unknown>;
  const title = typeof c.title === 'string' ? c.title : '';
  if (!title || !isDateKey(c.targetDate)) return null;
  const createdAt = parseTimestamp(c.createdAt);
  return {
    id: String(c.id ?? c._id ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`),
    title,
    targetDate: c.targetDate,
    createdAt,
    updatedAt: parseTimestamp(c.updatedAt) || createdAt,
  };
}

/** A notes/countdowns/tags list plus its server timestamp and origin. */
export interface CollectionSnapshot<T> {
  items: T[];
  updatedAt: number | null;
  /** Push only: the server state was newer than our base; adopt `items`. */
  conflict: boolean;
  originDeviceId?: string;
  originConnectionId?: string;
  /** False for metadata-only payloads: items is then []. */
  itemsIncluded: boolean;
}

function parseCollectionSnapshot<T>(
  body: unknown,
  key: string,
  normalize: (raw: unknown) => T | null,
): CollectionSnapshot<T> | null {
  if (Array.isArray(body)) {
    return {
      items: body.map(normalize).filter(Boolean) as T[],
      updatedAt: null,
      conflict: false,
      itemsIncluded: true,
    };
  }
  if (!body || typeof body !== 'object') return null;
  const obj = body as Record<string, unknown>;
  const updatedAt = parseUpdatedAt(obj.updatedAt ?? obj[`${key}UpdatedAt`] ?? obj.updated_at);
  const originDeviceId =
    typeof obj.originDeviceId === 'string' && obj.originDeviceId ? obj.originDeviceId : undefined;
  const originConnectionId =
    typeof obj.originConnectionId === 'string' && obj.originConnectionId
      ? obj.originConnectionId
      : undefined;
  const conflict = obj.conflict === true;
  if (!Array.isArray(obj[key])) {
    return updatedAt != null || originDeviceId || originConnectionId || conflict
      ? { items: [], updatedAt, conflict, originDeviceId, originConnectionId, itemsIncluded: false }
      : null;
  }
  return {
    items: obj[key].map(normalize).filter(Boolean) as T[],
    updatedAt,
    conflict,
    originDeviceId,
    originConnectionId,
    itemsIncluded: true,
  };
}

export type NotesSnapshot = CollectionSnapshot<Note>;
export type CountdownsSnapshot = CollectionSnapshot<Countdown>;
export type TagsSnapshot = CollectionSnapshot<TagDef>;

export const parseNotesSnapshot = (body: unknown): NotesSnapshot | null =>
  parseCollectionSnapshot(body, 'notes', normalizeNote);
export const parseCountdownsSnapshot = (body: unknown): CountdownsSnapshot | null =>
  parseCollectionSnapshot(body, 'countdowns', normalizeCountdown);
export const parseTagsSnapshot = (body: unknown): TagsSnapshot | null => {
  const snapshot = parseCollectionSnapshot(body, 'tags', normalizeTagDef);
  return snapshot ? { ...snapshot, items: dedupeTagDefs(snapshot.items) } : null;
};

function normalizeUser(raw: unknown): User | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const inner = (obj.user && typeof obj.user === 'object' ? obj.user : obj) as Record<string, unknown>;
  return {
    ...inner,
    id: inner.id != null ? String(inner.id) : inner._id != null ? String(inner._id) : undefined,
    email: typeof inner.email === 'string' ? inner.email : undefined,
    name: typeof inner.name === 'string' ? inner.name : undefined,
    avatarUrl: [inner.avatarUrl, inner.avatar, inner.picture, inner.photoURL, inner.image]
      .find((v): v is string => typeof v === 'string' && v.length > 0),
  } as User;
}

async function request<T>(path: string, init: RequestInit = {}, token?: string | null): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init.headers || {}),
      },
    });
  } catch {
    throw new ApiError(
      0,
      `Could not reach the YoloDay server (${API_URL}). Check your connection.`,
    );
  }
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | unknown[] | null;
  if (!res.ok) {
    const msg =
      body && !Array.isArray(body) && typeof (body.error ?? body.message) === 'string'
        ? String(body.error ?? body.message)
        : `Request failed (${res.status}).`;
    throw new ApiError(res.status, msg);
  }
  return body as T;
}

interface AuthResult {
  token: string;
  user: User | null;
}

function parseAuth(body: unknown): AuthResult {
  const obj = (body ?? {}) as Record<string, unknown>;
  const token = obj.token ?? obj.accessToken ?? obj.jwt;
  if (typeof token !== 'string' || !token) {
    throw new ApiError(0, 'The server did not return a session token.');
  }
  return { token, user: normalizeUser(body) };
}

export interface AuthSession {
  sessionId: string;
  googleUrl: string;
  githubUrl: string;
}

export type AuthSessionStatus =
  | { status: 'pending' }
  | { status: 'complete'; token: string; user: User | null }
  | { status: 'error'; error: string };

/**
 * Per-integration options (Settings detail page). One flat shape; each
 * provider uses only its own fields. The server returns them fully
 * defaulted, and parseIntegrations fills the same defaults when an older
 * API omits them.
 */
export interface IntegrationOptions {
  // Jira
  assignedToMeOnly?: boolean;
  orderBy?: 'sla' | 'due' | 'updated';
  includeDone?: boolean;
  projectFilter?: string;
  // Notion
  includeUndated?: boolean;
  // Google Calendar
  rangeDays?: 1 | 7;
  includeAllDay?: boolean;
  // Slack
  defaultTag?: string;
  defaultDate?: 'today' | 'tomorrow';
}

export function defaultIntegrationOptions(provider: string): IntegrationOptions {
  switch (provider) {
    case 'jira':
      return { assignedToMeOnly: true, orderBy: 'sla', includeDone: false, projectFilter: '' };
    case 'notion':
      return { includeUndated: false, includeDone: false };
    case 'google-calendar':
      return { rangeDays: 1, includeAllDay: true };
    case 'slack':
      return { defaultTag: 'slack', defaultDate: 'today' };
    default:
      return {};
  }
}

/** Defaults overlaid with whatever valid values the server sent. */
export function normalizeIntegrationOptions(
  provider: string,
  raw: unknown,
): IntegrationOptions {
  const out = defaultIntegrationOptions(provider);
  if (!raw || typeof raw !== 'object') return out;
  const o = raw as Record<string, unknown>;
  if (typeof o.assignedToMeOnly === 'boolean') out.assignedToMeOnly = o.assignedToMeOnly;
  if (o.orderBy === 'sla' || o.orderBy === 'due' || o.orderBy === 'updated') out.orderBy = o.orderBy;
  if (typeof o.includeDone === 'boolean') out.includeDone = o.includeDone;
  if (typeof o.projectFilter === 'string') out.projectFilter = o.projectFilter;
  if (typeof o.includeUndated === 'boolean') out.includeUndated = o.includeUndated;
  if (o.rangeDays === 1 || o.rangeDays === 7) out.rangeDays = o.rangeDays;
  if (typeof o.includeAllDay === 'boolean') out.includeAllDay = o.includeAllDay;
  if (typeof o.defaultTag === 'string') out.defaultTag = o.defaultTag;
  if (o.defaultDate === 'today' || o.defaultDate === 'tomorrow') out.defaultDate = o.defaultDate;
  return out;
}

export interface Integration {
  provider: string;
  name?: string;
  connected: boolean;
  /** False when the server has no OAuth credentials for this provider. */
  configured?: boolean;
  account?: string;
  status?: string;
  lastSyncAt?: string;
  message?: string;
  /** Last sync/connect error reported by the server, when any. */
  lastError?: string;
  /** Env var names the server still needs (not-configured providers). */
  missingEnv?: string[];
  /** Always present, fully defaulted (see normalizeIntegrationOptions). */
  options: IntegrationOptions;
  /** Notion only: database picked in Settings. */
  notionDatabaseId?: string;
  notionDatabaseName?: string;
}

export interface NotionDatabase {
  id: string;
  name: string;
}

const PROVIDER_ALIASES: Record<string, string> = {
  google: 'google-calendar',
  google_calendar: 'google-calendar',
  gcal: 'google-calendar',
  outlook_calendar: 'outlook',
  'outlook-calendar': 'outlook',
  microsoft: 'outlook',
};
export const normalizeProviderId = (raw: string): string => {
  const id = raw.trim().toLowerCase();
  return PROVIDER_ALIASES[id] ?? id;
};

/** Accept [], {integrations:[]}, {providers:[]}, or a single integration. */
export function parseIntegrations(body: unknown): Integration[] {
  let list: unknown[] = [];
  if (Array.isArray(body)) list = body;
  else if (body && typeof body === 'object') {
    const o = body as Record<string, unknown>;
    if (Array.isArray(o.integrations)) list = o.integrations;
    else if (Array.isArray(o.providers)) list = o.providers;
    else if (o.integration && typeof o.integration === 'object') list = [o.integration];
    else if (typeof o.provider === 'string' || typeof o.id === 'string') list = [o];
  }
  const out: Integration[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const o = raw as Record<string, unknown>;
    const providerRaw = typeof o.provider === 'string' ? o.provider : typeof o.id === 'string' ? o.id : '';
    if (!providerRaw) continue;
    const status = typeof o.status === 'string' ? o.status : undefined;
    const configured =
      typeof o.configured === 'boolean' ? o.configured
      : status === 'not_configured' || status === 'not-configured' ? false
      : undefined;
    const provider = normalizeProviderId(providerRaw);
    // Missing-env names arrive under a few possible keys; accept an
    // array of names or a comma/space separated string.
    const missingRaw = o.missingEnv ?? o.missing_env ?? o.missingConfig ?? o.missing;
    const missingEnv = Array.isArray(missingRaw)
      ? missingRaw.filter((v): v is string => typeof v === 'string' && v.length > 0)
      : typeof missingRaw === 'string' && missingRaw.trim()
        ? missingRaw.split(/[\s,]+/).filter(Boolean)
        : undefined;
    out.push({
      provider,
      name: typeof o.name === 'string' ? o.name : typeof o.label === 'string' ? o.label : undefined,
      connected: o.connected === true || status === 'connected' || status === 'active',
      configured,
      account: [o.accountLabel, o.account, o.accountEmail, o.email, o.username, o.workspace]
        .find((v): v is string => typeof v === 'string' && v.length > 0),
      status,
      lastSyncAt: typeof o.lastSyncAt === 'string' ? o.lastSyncAt
        : typeof o.lastSyncedAt === 'string' ? o.lastSyncedAt : undefined,
      message: typeof o.message === 'string' ? o.message
        : typeof o.error === 'string' ? o.error : undefined,
      lastError: typeof o.lastError === 'string' && o.lastError ? o.lastError
        : typeof o.last_error === 'string' && o.last_error ? o.last_error
        : typeof o.error === 'string' && o.error ? o.error
        : undefined,
      missingEnv: missingEnv && missingEnv.length > 0 ? missingEnv : undefined,
      options: normalizeIntegrationOptions(provider, o.options),
      notionDatabaseId: typeof o.notionDatabaseId === 'string' ? o.notionDatabaseId : undefined,
      notionDatabaseName: typeof o.notionDatabaseName === 'string' ? o.notionDatabaseName : undefined,
    });
  }
  return out;
}

export interface WebhookStatus {
  enabled: boolean;
  tokenHint: string | null;
  lastUsedAt: string | null;
}

function parseWebhookStatus(body: unknown): WebhookStatus {
  const o = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const w = (o.webhook && typeof o.webhook === 'object' ? o.webhook : o) as Record<string, unknown>;
  return {
    enabled: w.enabled === true,
    tokenHint: typeof w.tokenHint === 'string' ? w.tokenHint : null,
    lastUsedAt: typeof w.lastUsedAt === 'string' ? w.lastUsedAt : null,
  };
}

export const api = {
  // --- Browser (Google / GitHub) sign-in -----------------------------------
  // 1. Create a session, 2. open googleUrl/githubUrl in the system browser,
  // 3. poll until the backend callback completes the session with a token.
  createAuthSession: async (): Promise<AuthSession> => {
    const body = await request<Record<string, unknown>>('/api/auth/session', {
      method: 'POST',
      body: JSON.stringify({ platform: 'desktop' }),
    });
    const sessionId = body?.sessionId ?? body?.id;
    const googleUrl = body?.googleUrl;
    const githubUrl = body?.githubUrl;
    if (
      typeof sessionId !== 'string' ||
      typeof googleUrl !== 'string' ||
      typeof githubUrl !== 'string'
    ) {
      throw new ApiError(0, 'The server did not return a sign-in session. Try again.');
    }
    return { sessionId, googleUrl, githubUrl };
  },

  pollAuthSession: async (sessionId: string): Promise<AuthSessionStatus> => {
    const body = await request<Record<string, unknown>>(
      `/api/auth/session/${encodeURIComponent(sessionId)}`,
      { method: 'GET' },
    );
    if (body?.status === 'complete') {
      const { token, user } = parseAuth(body);
      return { status: 'complete', token, user };
    }
    if (body?.status === 'error') {
      return { status: 'error', error: typeof body.error === 'string' ? body.error : 'OAUTH_FAILED' };
    }
    return { status: 'pending' };
  },

  // --- Email + password ------------------------------------------------------
  signup: (name: string, email: string, password: string) =>
    request('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ name, email, password }),
    }),

  verifySignup: async (email: string, code: string): Promise<AuthResult> =>
    parseAuth(
      await request('/api/auth/signup/verify', {
        method: 'POST',
        body: JSON.stringify({ email, code }),
      }),
    ),

  signin: async (email: string, password: string): Promise<AuthResult> =>
    parseAuth(
      await request('/api/auth/signin', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      }),
    ),

  // Emails a password-reset link. The backend answers with a generic success
  // whether or not the account exists, so callers just show the sent message.
  forgotPassword: (email: string) =>
    request('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),

  me: async (token: string): Promise<User | null> =>
    normalizeUser(await request('/api/me', { method: 'GET' }, token)),

  registerDevice: (token: string, replace = false) =>
    request(
      '/api/devices',
      {
        method: 'POST',
        body: JSON.stringify({
          id: storage.getDeviceId(),
          platform: 'desktop',
          name: 'YoloDay Desktop',
          ...(replace ? { replace: true, force: true } : {}),
        }),
      },
      token,
    ),

  listDevices: async (token: string): Promise<Device[]> =>
    parseDevices(await request<unknown>('/api/devices', { method: 'GET' }, token)),

  disconnectDevice: async (token: string, id: string): Promise<Device[]> =>
    parseDevices(
      await request<unknown>(
        `/api/devices/${encodeURIComponent(id)}`,
        { method: 'DELETE' },
        token,
      ),
    ),

  pullTasksSnapshot: async (token: string): Promise<TasksSnapshot> => {
    const body = await request<unknown>('/api/tasks', { method: 'GET' }, token);
    return parseTasksSnapshot(body) ?? { tasks: [], updatedAt: null, tasksIncluded: false };
  },

  pullTasks: async (token: string): Promise<Task[]> =>
    (await api.pullTasksSnapshot(token)).tasks,

  // originDeviceId lets the backend tag the realtime event so this device
  // can ignore its own echo. It is the same stable per-install id used for
  // device registration. The response snapshot carries the server
  // updatedAt when provided; tasks fall back to what was pushed.
  pushTasks: async (token: string, tasks: Task[]): Promise<TasksSnapshot> => {
    const body = await request<unknown>(
      '/api/tasks',
      {
        method: 'PUT',
        body: JSON.stringify({ tasks, originDeviceId: storage.getDeviceId() }),
      },
      token,
    );
    const snapshot = parseTasksSnapshot(body);
    if (!snapshot) return { tasks, updatedAt: null, tasksIncluded: true };
    return snapshot.tasksIncluded ? snapshot : { ...snapshot, tasks, tasksIncluded: true };
  },

  // --- Notes + countdowns ----------------------------------------------------
  // Same whole-list last-write-wins sync as tasks: the push carries the
  // client edit timestamp (ISO) as updatedAt; a newer stored state
  // answers conflict:true with the canonical list to adopt.
  pullNotes: async (token: string): Promise<NotesSnapshot> => {
    const body = await request<unknown>('/api/notes', { method: 'GET' }, token);
    return (
      parseNotesSnapshot(body) ?? {
        items: [], updatedAt: null, conflict: false, itemsIncluded: false,
      }
    );
  },

  pushNotes: async (
    token: string,
    notes: Note[],
    updatedAtMs: number,
  ): Promise<NotesSnapshot> => {
    const body = await request<unknown>(
      '/api/notes',
      {
        method: 'PUT',
        body: JSON.stringify({
          notes,
          updatedAt: new Date(updatedAtMs).toISOString(),
          originDeviceId: storage.getDeviceId(),
          originConnectionId: getConnectionId(),
        }),
      },
      token,
    );
    const snapshot = parseNotesSnapshot(body);
    if (!snapshot) {
      return { items: notes, updatedAt: null, conflict: false, itemsIncluded: true };
    }
    return snapshot.itemsIncluded || snapshot.conflict
      ? snapshot
      : { ...snapshot, items: notes, itemsIncluded: true };
  },

  pullCountdowns: async (token: string): Promise<CountdownsSnapshot> => {
    const body = await request<unknown>('/api/countdowns', { method: 'GET' }, token);
    return (
      parseCountdownsSnapshot(body) ?? {
        items: [], updatedAt: null, conflict: false, itemsIncluded: false,
      }
    );
  },

  pushCountdowns: async (
    token: string,
    countdowns: Countdown[],
    updatedAtMs: number,
  ): Promise<CountdownsSnapshot> => {
    const body = await request<unknown>(
      '/api/countdowns',
      {
        method: 'PUT',
        body: JSON.stringify({
          countdowns,
          updatedAt: new Date(updatedAtMs).toISOString(),
          originDeviceId: storage.getDeviceId(),
          originConnectionId: getConnectionId(),
        }),
      },
      token,
    );
    const snapshot = parseCountdownsSnapshot(body);
    if (!snapshot) {
      return { items: countdowns, updatedAt: null, conflict: false, itemsIncluded: true };
    }
    return snapshot.itemsIncluded || snapshot.conflict
      ? snapshot
      : { ...snapshot, items: countdowns, itemsIncluded: true };
  },

  // --- Tags ------------------------------------------------------------------
  // Same whole-list sync as notes/countdowns. The server cascades
  // rename/delete into tasks and auto-registers tags seen on tasks.
  pullTags: async (token: string): Promise<TagsSnapshot> => {
    const body = await request<unknown>('/api/tags', { method: 'GET' }, token);
    return (
      parseTagsSnapshot(body) ?? {
        items: [], updatedAt: null, conflict: false, itemsIncluded: false,
      }
    );
  },

  pushTags: async (
    token: string,
    tags: TagDef[],
    updatedAtMs: number,
  ): Promise<TagsSnapshot> => {
    const body = await request<unknown>(
      '/api/tags',
      {
        method: 'PUT',
        body: JSON.stringify({
          tags,
          updatedAt: new Date(updatedAtMs).toISOString(),
          originDeviceId: storage.getDeviceId(),
          originConnectionId: getConnectionId(),
        }),
      },
      token,
    );
    const snapshot = parseTagsSnapshot(body);
    if (!snapshot) {
      return { items: tags, updatedAt: null, conflict: false, itemsIncluded: true };
    }
    return snapshot.itemsIncluded || snapshot.conflict
      ? snapshot
      : { ...snapshot, items: tags, itemsIncluded: true };
  },

  updateMe: async (
    token: string,
    patch: { name?: string; avatarUrl?: string },
  ): Promise<User | null> =>
    normalizeUser(
      await request('/api/me', { method: 'PUT', body: JSON.stringify(patch) }, token),
    ),

  // --- Integrations (Settings) ---------------------------------------------
  listIntegrations: async (token: string): Promise<Integration[]> =>
    parseIntegrations(await request<unknown>('/api/integrations', { method: 'GET' }, token)),

  connectIntegration: async (
    token: string,
    provider: string,
  ): Promise<{ authUrl?: string; integration?: Integration }> => {
    const body = await request<Record<string, unknown>>(
      `/api/integrations/${encodeURIComponent(provider)}/connect`,
      { method: 'POST', body: JSON.stringify({}) },
      token,
    );
    const authUrl = [body?.authUrl, body?.url, body?.authorizationUrl, body?.redirectUrl]
      .find((v): v is string => typeof v === 'string' && /^https?:\/\//.test(v));
    const list = parseIntegrations(body);
    return { authUrl, integration: list.find((i) => i.provider === provider) ?? list[0] };
  },

  // --- Generic webhook / API token (Settings) ------------------------------
  webhookStatus: async (token: string): Promise<WebhookStatus> => {
    const body = await request<Record<string, unknown>>('/api/webhook', { method: 'GET' }, token);
    return parseWebhookStatus(body);
  },

  // Create or rotate; the raw token + URL come back only in this response.
  createWebhook: async (token: string): Promise<{ url: string; webhook: WebhookStatus }> => {
    const body = await request<Record<string, unknown>>(
      '/api/webhook', { method: 'POST', body: JSON.stringify({}) }, token);
    const url = typeof body?.url === 'string' ? body.url : '';
    if (!url) throw new ApiError(0, 'The server did not return a webhook URL.');
    return { url, webhook: parseWebhookStatus(body) };
  },

  revokeWebhook: async (token: string): Promise<WebhookStatus> =>
    parseWebhookStatus(await request<Record<string, unknown>>('/api/webhook', { method: 'DELETE' }, token)),

  // Redeem a Slack link code from /yoloday (unlinked workspace member).
  linkSlack: (token: string, code: string) =>
    request('/api/slack/link', { method: 'POST', body: JSON.stringify({ code }) }, token),

  // Notion database picker (Settings, after Connect).
  listNotionDatabases: async (token: string): Promise<NotionDatabase[]> => {
    const body = await request<Record<string, unknown>>(
      '/api/integrations/notion/databases', { method: 'GET' }, token);
    const list = Array.isArray(body?.databases) ? body.databases : [];
    return list
      .filter((d): d is Record<string, unknown> => Boolean(d) && typeof d === 'object')
      .map((d) => ({
        id: typeof d.id === 'string' ? d.id : '',
        name: typeof d.name === 'string' && d.name ? d.name : 'Untitled database',
      }))
      .filter((d) => d.id);
  },

  selectNotionDatabase: (token: string, databaseId: string) =>
    request('/api/integrations/notion/database', {
      method: 'PUT', body: JSON.stringify({ databaseId }),
    }, token),

  disconnectIntegration: (token: string, provider: string) =>
    request(`/api/integrations/${encodeURIComponent(provider)}`, { method: 'DELETE' }, token),

  syncIntegration: async (
    token: string,
    provider: string,
  ): Promise<{ message?: string; imported?: number }> => {
    const body = await request<Record<string, unknown>>(
      `/api/integrations/${encodeURIComponent(provider)}/sync`,
      { method: 'POST', body: JSON.stringify({}) },
      token,
    );
    const imported = [body?.imported, body?.count, body?.synced, body?.tasksImported]
      .find((v): v is number => typeof v === 'number');
    return {
      imported,
      message: typeof body?.message === 'string' ? body.message : undefined,
    };
  },

  // Save a partial options patch; the server persists it per user and
  // answers { ok, options (fully defaulted), integration }.
  updateIntegrationOptions: async (
    token: string,
    provider: string,
    options: IntegrationOptions,
  ): Promise<{ options: IntegrationOptions; integration?: Integration }> => {
    const body = await request<Record<string, unknown>>(
      `/api/integrations/${encodeURIComponent(provider)}/options`,
      { method: 'PUT', body: JSON.stringify({ options }) },
      token,
    );
    const list = parseIntegrations(body);
    const integration = list.find((i) => i.provider === provider) ?? list[0];
    return {
      options: body?.options != null
        ? normalizeIntegrationOptions(provider, body.options)
        : integration?.options ?? normalizeIntegrationOptions(provider, options),
      integration,
    };
  },

  // Server-sent events endpoint. EventSource cannot set an Authorization
  // header, so the JWT goes in the query string (backend also accepts
  // Bearer for non-browser clients).
  // deviceId/connectionId let the server skip this connection when
  // broadcasting our own pushes back (tasks, notes, countdowns, tags).
  tasksStreamUrl: (token: string): string =>
    `${API_URL}/api/tasks/stream?token=${encodeURIComponent(token)}` +
    `&deviceId=${encodeURIComponent(storage.getDeviceId())}` +
    `&connectionId=${encodeURIComponent(getConnectionId())}`,
};
