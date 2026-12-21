// Linux lock-screen / screensaver controls.
//
// The native commands live in src-tauri/src/screensaver.rs. GNOME's lock
// screen shows the YoloDay wallpaper image (the wallpaper command sets
// org.gnome.desktop.screensaver picture-uri), so these controls decide when
// that lock screen appears. KDE controls change kscreenlocker timing; KDE's
// lock screen keeps its own wallpaper.

import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './external';

export interface ScreensaverSettings {
  supported: boolean;
  desktop: string;
  method: string | null;
  lockWhenIdle: boolean | null;
  idleActivationEnabled: boolean | null;
  idleDelaySeconds: number | null;
  message: string | null;
}

export interface OpenScreensaverSettingsResult {
  method: string;
  desktop: string;
  message: string;
}

function nativeError(err: unknown, fallback: string): Error {
  return new Error(typeof err === 'string' && err ? err : fallback);
}

function requireDesktopApp(): void {
  if (!isTauri()) {
    throw new Error('Lock-screen settings need the YoloDay desktop app.');
  }
}

/** Read the current GNOME/KDE lock-screen settings from the system. */
export async function getScreensaverSettings(): Promise<ScreensaverSettings> {
  requireDesktopApp();
  try {
    return await invoke<ScreensaverSettings>('get_screensaver_settings');
  } catch (err) {
    throw nativeError(err, 'Could not read the system screen-lock settings.');
  }
}

/** Turn automatic locking when idle on or off; returns the fresh settings. */
export async function setLockWhenIdle(
  enabled: boolean,
): Promise<ScreensaverSettings> {
  requireDesktopApp();
  try {
    return await invoke<ScreensaverSettings>('set_lock_when_idle', { enabled });
  } catch (err) {
    throw nativeError(err, 'Could not change the system screen-lock setting.');
  }
}

/** Set the idle delay (1, 5, 10, or 15 minutes); returns fresh settings. */
export async function setScreensaverIdleDelay(
  minutes: number,
): Promise<ScreensaverSettings> {
  requireDesktopApp();
  try {
    return await invoke<ScreensaverSettings>('set_screensaver_idle_delay', {
      minutes,
    });
  } catch (err) {
    throw nativeError(err, 'Could not change the idle delay.');
  }
}

/** Open GNOME Privacy > Screen Lock / KDE Screen Locking settings. */
export async function openScreensaverSettings(): Promise<OpenScreensaverSettingsResult> {
  requireDesktopApp();
  try {
    return await invoke<OpenScreensaverSettingsResult>(
      'open_screensaver_settings',
    );
  } catch (err) {
    throw nativeError(err, 'Could not open the system screen-lock settings.');
  }
}
