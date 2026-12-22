import { NativeModules, Platform } from 'react-native';

/**
 * JS bridge to the YoloDay Android native module (wallpaper + widget).
 *
 * Native contract (implemented by the config plugin / native code):
 *   NativeModules.YoloDayNative.setWallpaper(tasksJson, target): Promise<any>
 *   NativeModules.YoloDayNative.updateWidget(tasksJson): Promise<any>
 *   NativeModules.YoloDayNative.openScreensaverSettings(): Promise<any>
 *   NativeModules.YoloDayNative.setSyncConfig(configJson): Promise<any>
 *   NativeModules.YoloDayNative.clearSyncConfig(): Promise<any>
 *   NativeModules.YoloDayNative.requestBackgroundSync(): Promise<any>
 * where target is 'lock' | 'home' | 'both' and tasksJson is
 *   JSON.stringify({ dateLabel, date: 'YYYY-MM-DD',
 *                    tasks: [{ title: string, done: boolean,
 *                              time: 'HH:mm' | null,
 *                              tags: [{ name: string, color: string }] }],
 *                    doneToday: number,
 *                    pinnedNote?: string })
 * Each task carries its tags with registry colour keys so the lock
 * surfaces draw the same coloured chips as the app (never "#tag" text).
 * The Kotlin side also parses the legacy string[] tag form, so a stored
 * payload from an older build still renders until the next sync.
 * pinnedNote is the optional lock-surface extra; absent or blank means
 * the surfaces render exactly as before, with no extra line.
 * with today's tasks, done included (ticked tasks stay visible on the
 * lock surfaces, dimmed with a tick) in day-list order: 'needs-you'
 * first, then timed ascending, then all-day, done last (creation time
 * breaks ties); time is 'HH:mm' 24h local or
 * null = all-day, and the Kotlin side renders it as e.g. '6:00 PM'.
 * Legacy payloads without time still parse there (read as all-day);
 * doneToday is the summary count of today's done tasks.
 * There are no box headings: the lock surfaces show one flat day list.
 * (The Kotlin side still parses the legacy boxes payload so a stored
 * payload from an older build renders — flattened — until the next sync.)
 *
 * The module only exists in a YoloDay dev/production build. In Expo Go
 * (or on iOS/web) every call resolves to { ok: false, code: 'unavailable' }
 * instead of throwing, so callers can show an honest fallback message.
 */

export type WallpaperTarget = 'lock' | 'home' | 'both';

/** The subset of App.tsx's Task shape the native payload needs. */
export interface NativeTask {
  title: string;
  done: boolean;
  /** 'YYYY-MM-DD' the task belongs to. */
  date: string;
  /** 'HH:mm' 24h local, or null/absent = all-day. */
  time?: string | null;
  createdAt: number;
  /** Tag names shown inline beside the title; absent = no tags. */
  tags?: string[];
  /** 'needs-you' sorts first in the day list (after open/done). */
  priority?: string;
}

/** One tag as serialized into the native payload (colour = palette key). */
export interface NativePayloadTag {
  name: string;
  color: string;
}

/** One task as serialized into the native payload. */
export interface NativePayloadTask {
  title: string;
  done: boolean;
  /** 'HH:mm' 24h local, or null = all-day. Always present. */
  time: string | null;
  tags: NativePayloadTag[];
}

export interface NativePayloadOptions {
  /** e.g. "Monday, 21 December". Defaults to today, en-IN. */
  dateLabel?: string;
  /** 'YYYY-MM-DD' the payload is for. Defaults to today (local). */
  date?: string;
  /** Pinned note title (or body), already truncated by the caller. */
  pinnedNote?: string;
  /**
   * Tag registry colours: tag name -> palette colour key. Tags missing
   * here fall back to the native deterministic default (source colours
   * + name hash), matching the app.
   */
  tagColors?: Record<string, string>;
}

export interface NativeResult {
  ok: boolean;
  /** 'unavailable' = no native module (Expo Go / non-Android). */
  code?: 'unavailable' | 'native-error';
  /** Human-readable detail for display; set when ok is false. */
  error?: string;
}

export const NATIVE_UNAVAILABLE_MESSAGE =
  'Needs YoloDay dev/production build — not available in Expo Go';

/** Task time contract: 'HH:mm' 24h local (null/absent = all-day). */
function isTaskTime(value: string | null | undefined): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/** Local 'YYYY-MM-DD' for a Date (never UTC: the day is the user's day). */
export function localDateKey(d: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

interface YoloDayNativeModule {
  setWallpaper(tasksJson: string, target: WallpaperTarget): Promise<unknown>;
  updateWidget(tasksJson: string): Promise<unknown>;
  /** Absent in builds predating the screensaver flow; checked at call time. */
  openScreensaverSettings?: () => Promise<unknown>;
  /** Absent in builds predating background sync; checked at call time. */
  setSyncConfig?: (configJson: string) => Promise<unknown>;
  clearSyncConfig?: () => Promise<unknown>;
  requestBackgroundSync?: () => Promise<unknown>;
}

/**
 * Credentials + toggles the native WorkManager worker needs to pull tasks
 * and refresh wallpaper/widget/screensaver while the JS process is
 * suspended or killed. Written on login/entitlement/toggle change and
 * re-written on every app start/foreground while signed in (so a config
 * the worker cleared after a 401, or one lost to a reinstall, is restored
 * without waiting for a toggle flip); cleared on logout. Token stays in
 * app-private native prefs.
 */
export interface BackgroundSyncConfig {
  token: string;
  apiUrl: string;
  deviceId?: string | null;
  wallpaper: boolean;
  widget: boolean;
  screensaver: boolean;
  lang: string;
}

function nativeModule(): YoloDayNativeModule | null {
  if (Platform.OS !== 'android') return null;
  const mod = NativeModules.YoloDayNative as Partial<YoloDayNativeModule> | undefined;
  if (!mod || typeof mod.setWallpaper !== 'function' || typeof mod.updateWidget !== 'function') {
    return null;
  }
  return mod as YoloDayNativeModule;
}

/** True only in a dev/production Android build that includes the module. */
export function isNativeAvailable(): boolean {
  return nativeModule() !== null;
}

/**
 * Build the contract payload: one flat list of the given day's tasks
 * (done included, so ticked tasks stay visible) in day-list order:
 * 'needs-you', then timed ascending, then all-day, done last. The
 * `date` stamp lets the native side tell a stale stored
 * payload (yesterday's, read after midnight before the worker runs) from
 * today's, instead of showing yesterday's tasks as today's.
 */
export function buildTasksPayload(
  tasks: NativeTask[],
  options: NativePayloadOptions = {},
): {
  dateLabel: string;
  date: string;
  tasks: NativePayloadTask[];
  doneToday: number;
  pinnedNote?: string;
} {
  const date = options.date ?? localDateKey();
  const dateLabel =
    options.dateLabel ??
    new Date().toLocaleDateString('en-IN', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    });
  const pinnedNote = options.pinnedNote?.trim();
  return {
    dateLabel,
    date,
    // Only present when non-blank, so an older native build (or a payload
    // with nothing to show) keeps the exact previous layout.
    ...(pinnedNote ? { pinnedNote } : {}),
    doneToday: tasks.filter((task) => task.date === date && task.done).length,
    tasks: tasks
      .filter((task) => task.date === date && task.title.trim().length > 0)
      .sort(
        (a, b) =>
          Number(a.done) - Number(b.done) ||
          Number(b.priority === 'needs-you') -
            Number(a.priority === 'needs-you') ||
          Number(!isTaskTime(a.time)) - Number(!isTaskTime(b.time)) ||
          (isTaskTime(a.time) ? a.time : '').localeCompare(
            isTaskTime(b.time) ? b.time : '',
          ) ||
          a.createdAt - b.createdAt ||
          a.title.localeCompare(b.title),
      )
      .map((task) => ({
        title: task.title.trim(),
        done: task.done,
        // Canonical 'HH:mm' or null (all-day); anything malformed from a
        // caller reads as all-day rather than reaching the lock screen.
        time: isTaskTime(task.time) ? task.time : null,
        // Trimmed, deduped, order preserved, with registry colour keys
        // ('' = native deterministic default); always present (possibly
        // empty) so the native side has one shape to read.
        tags: [...new Set((task.tags ?? []).map((tag) => tag.trim()).filter(Boolean))]
          .sort((a, b) => Number(b === 'needs-you') - Number(a === 'needs-you'))
          .map(
          (name) => ({ name, color: options.tagColors?.[name] ?? '' }),
        ),
      })),
  };
}

function unavailable(): NativeResult {
  return { ok: false, code: 'unavailable', error: NATIVE_UNAVAILABLE_MESSAGE };
}

/** Normalize whatever the native side resolves/rejects with. */
async function callNative(run: (mod: YoloDayNativeModule) => Promise<unknown>): Promise<NativeResult> {
  const mod = nativeModule();
  if (!mod) return unavailable();
  try {
    const result: unknown = await run(mod);
    if (result === false) return { ok: false, code: 'native-error' };
    if (result && typeof result === 'object' && (result as { ok?: unknown }).ok === false) {
      const detail = result as { error?: unknown; message?: unknown };
      const error =
        typeof detail.error === 'string'
          ? detail.error
          : typeof detail.message === 'string'
            ? detail.message
            : undefined;
      return { ok: false, code: 'native-error', error };
    }
    return { ok: true };
  } catch (err) {
    const error = err instanceof Error ? err.message : typeof err === 'string' ? err : undefined;
    return { ok: false, code: 'native-error', error };
  }
}

/** Set the generated day wallpaper on lock, home, or both screens. */
export function setWallpaper(
  tasks: NativeTask[],
  target: WallpaperTarget,
  options: NativePayloadOptions = {},
): Promise<NativeResult> {
  const tasksJson = JSON.stringify(buildTasksPayload(tasks, options));
  return callNative((mod) => mod.setWallpaper(tasksJson, target));
}

/** Convenience wrapper for the common lock-screen case. */
export function setLockScreenWallpaper(
  tasks: NativeTask[],
  options: NativePayloadOptions = {},
): Promise<NativeResult> {
  return setWallpaper(tasks, 'lock', options);
}

/** Refresh the home-screen widget with today's tasks (done included). */
export function updateWidget(
  tasks: NativeTask[],
  options: NativePayloadOptions = {},
): Promise<NativeResult> {
  const tasksJson = JSON.stringify(buildTasksPayload(tasks, options));
  return callNative((mod) => mod.updateWidget(tasksJson));
}

/**
 * Open Android's screen saver settings so the user can select YoloDay.
 * Android has no API for an app to enable its own screensaver, so this only
 * navigates; the caller tells the user to pick YoloDay there. Resolves
 * { ok: false, code: 'unavailable' } in Expo Go and in older builds whose
 * native module predates this method.
 */
export function openScreensaverSettings(): Promise<NativeResult> {
  const mod = nativeModule();
  if (!mod || typeof mod.openScreensaverSettings !== 'function') {
    return Promise.resolve(unavailable());
  }
  return callNative((m) => m.openScreensaverSettings!());
}

/**
 * Store background-sync config natively and arm WorkManager (15-min
 * periodic + one immediate pull when the config actually changed).
 * Resolves unavailable in Expo Go / old builds; foreground SSE sync keeps
 * working either way.
 */
export function setBackgroundSyncConfig(
  config: BackgroundSyncConfig,
): Promise<NativeResult> {
  const mod = nativeModule();
  if (!mod || typeof mod.setSyncConfig !== 'function') {
    return Promise.resolve(unavailable());
  }
  return callNative((m) => m.setSyncConfig!(JSON.stringify(config)));
}

/** Logout: drop native credentials/tasks and cancel background work. */
export function clearBackgroundSyncConfig(): Promise<NativeResult> {
  const mod = nativeModule();
  if (!mod || typeof mod.clearSyncConfig !== 'function') {
    return Promise.resolve(unavailable());
  }
  return callNative((m) => m.clearSyncConfig!());
}

/** Enqueue a one-time background pull (called when the app backgrounds). */
export function requestBackgroundSync(): Promise<NativeResult> {
  const mod = nativeModule();
  if (!mod || typeof mod.requestBackgroundSync !== 'function') {
    return Promise.resolve(unavailable());
  }
  return callNative((m) => m.requestBackgroundSync!());
}
