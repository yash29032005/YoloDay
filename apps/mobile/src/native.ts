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
 *   JSON.stringify({ dateLabel, boxes: [{ name, tasks: [string] }] })
 * with open (not done) tasks only.
 *
 * The module only exists in a YoloDay dev/production build. In Expo Go
 * (or on iOS/web) every call resolves to { ok: false, code: 'unavailable' }
 * instead of throwing, so callers can show an honest fallback message.
 */

export type BoxId = 'now' | 'important' | 'later' | 'someday';
export type WallpaperTarget = 'lock' | 'home' | 'both';

/** The subset of App.tsx's Task shape the native payload needs. */
export interface NativeTask {
  title: string;
  box: BoxId;
  done: boolean;
}

export interface NativePayloadOptions {
  /** e.g. "Monday, 21 December". Defaults to today, en-IN. */
  dateLabel?: string;
  /** Localized box names, e.g. STRINGS[lang].boxes. Defaults to English. */
  boxNames?: Record<BoxId, string>;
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

const BOX_IDS: BoxId[] = ['now', 'important', 'later', 'someday'];

const DEFAULT_BOX_NAMES: Record<BoxId, string> = {
  now: 'Now',
  important: 'Important',
  later: 'Later',
  someday: 'Someday',
};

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
 * suspended or killed. Written on login/entitlement/toggle change,
 * cleared on logout. Token stays in app-private native prefs.
 */
export interface BackgroundSyncConfig {
  token: string;
  apiUrl: string;
  deviceId?: string | null;
  wallpaper: boolean;
  widget: boolean;
  screensaver: boolean;
  lang: string;
  boxNames: Record<BoxId, string>;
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
 * Build the contract payload: all four boxes in fixed order, open tasks
 * only, titles in the order given. Empty boxes are kept (tasks: []) so the
 * native side can tell "box empty" from "box missing" and skip rendering it.
 */
export function buildTasksPayload(
  tasks: NativeTask[],
  options: NativePayloadOptions = {},
): { dateLabel: string; boxes: { name: string; tasks: string[] }[] } {
  const names = options.boxNames ?? DEFAULT_BOX_NAMES;
  const dateLabel =
    options.dateLabel ??
    new Date().toLocaleDateString('en-IN', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    });
  return {
    dateLabel,
    boxes: BOX_IDS.map((id) => ({
      name: names[id],
      tasks: tasks
        .filter((task) => task.box === id && !task.done && task.title.trim().length > 0)
        .map((task) => task.title.trim()),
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

/** Refresh the home-screen widget with the current open tasks. */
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
 * periodic + one immediate pull). Resolves unavailable in Expo Go / old
 * builds; foreground SSE sync keeps working either way.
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

/** Logout: drop native credentials and cancel background work. */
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
