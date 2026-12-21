// YoloDay screensaver (in-app overlay) + system screen-lock shortcut.
//
// GNOME's lock screen heavily blurs/darkens the wallpaper, so tasks set as
// the lock-screen picture are unreadable there. The readable screensaver is
// YoloDay's own fullscreen overlay window (src-tauri/src/overlay.rs,
// src/ScreensaverOverlay.tsx), shown by the idle watcher in App.tsx.
//
// YoloDay deliberately does not duplicate GNOME's "Lock when idle" toggle or
// blank-delay selector — those stay in GNOME Settings. The only system
// control kept here is a button that opens the right settings panel.

import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './external';

export interface OpenScreensaverSettingsResult {
  method: string;
  desktop: string;
  message: string;
}

function nativeError(err: unknown, fallback: string): Error {
  return new Error(typeof err === 'string' && err ? err : fallback);
}

/** Open GNOME Privacy > Screen Lock / KDE Screen Locking settings. */
export async function openScreensaverSettings(): Promise<OpenScreensaverSettingsResult> {
  if (!isTauri()) {
    throw new Error('Opening screen-lock settings needs the YoloDay desktop app.');
  }
  try {
    return await invoke<OpenScreensaverSettingsResult>(
      'open_screensaver_settings',
    );
  } catch (err) {
    throw nativeError(err, 'Could not open the system screen-lock settings.');
  }
}

// --- In-app screensaver overlay -------------------------------------------

export const SCREENSAVER_TASKS_EVENT = 'yoloday://screensaver-tasks';
export const SCREENSAVER_READY_EVENT = 'yoloday://screensaver-ready';
export const SCREENSAVER_DISMISSED_EVENT = 'yoloday://screensaver-dismissed';
export const SCREENSAVER_SHOWN_EVENT = 'yoloday://screensaver-shown';

export const SCREENSAVER_DELAY_OPTIONS = [1, 5, 10, 15] as const;
export type ScreensaverDelayMinutes =
  (typeof SCREENSAVER_DELAY_OPTIONS)[number];

export interface ScreensaverOverlayPrefs {
  on: boolean;
  minutes: ScreensaverDelayMinutes;
}

const OVERLAY_PREFS_KEY = 'yoloday.screensaverOverlay';

export function loadScreensaverOverlayPrefs(): ScreensaverOverlayPrefs {
  try {
    const raw = localStorage.getItem(OVERLAY_PREFS_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<ScreensaverOverlayPrefs>) : {};
    const minutes = SCREENSAVER_DELAY_OPTIONS.includes(
      parsed.minutes as ScreensaverDelayMinutes,
    )
      ? (parsed.minutes as ScreensaverDelayMinutes)
      : 5;
    return { on: parsed.on === true, minutes };
  } catch {
    return { on: false, minutes: 5 };
  }
}

export function saveScreensaverOverlayPrefs(prefs: ScreensaverOverlayPrefs): void {
  localStorage.setItem(OVERLAY_PREFS_KEY, JSON.stringify(prefs));
}

/**
 * Milliseconds since the last user input in this session, from the system
 * (GNOME Mutter IdleMonitor / freedesktop ScreenSaver via Rust). Returns
 * null when no system source answers — the caller must not auto-show the
 * screensaver then, because an in-app timer cannot see activity in other
 * apps and would fire while the user is actively working.
 */
export async function getSystemIdleMs(): Promise<number | null> {
  if (!isTauri()) return null;
  try {
    const value = await invoke<number | null>('get_idle_time_ms');
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

/** Show the fullscreen overlay window (created on first use). */
export async function showScreensaverWindow(): Promise<void> {
  if (!isTauri()) {
    throw new Error('The screensaver overlay needs the YoloDay desktop app.');
  }
  try {
    await invoke('show_screensaver_window');
  } catch (err) {
    throw nativeError(err, 'Could not open the screensaver.');
  }
}

/** Hide the overlay window. Safe to call when it was never shown. */
export async function hideScreensaverWindow(): Promise<void> {
  if (!isTauri()) return;
  try {
    await invoke('hide_screensaver_window');
  } catch {
    // Hiding is best-effort; the overlay also dismisses itself on input.
  }
}
