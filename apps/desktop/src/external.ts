// Opening URLs outside the app.
//
// In the packaged Tauri app, `window.open` does nothing useful (the webview
// has no browser chrome / new-window handling), which is why Google/GitHub
// sign-in appeared dead. Use the opener plugin there so the URL lands in the
// system browser. Plain `npm run dev` in a real browser falls back to
// `window.open`.

import { openUrl } from '@tauri-apps/plugin-opener';

export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/** Open `url` in the system browser. Throws a user-readable Error on failure. */
export async function openExternal(url: string): Promise<void> {
  if (isTauri()) {
    try {
      await openUrl(url);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Could not open your browser${detail ? ` (${detail})` : ''}. ` +
          'Check that a default browser is set, then try again.',
      );
    }
    return;
  }
  const win = window.open(url, '_blank', 'noopener,noreferrer');
  if (!win) {
    throw new Error('Your browser blocked the sign-in window. Allow pop-ups for this page and try again.');
  }
}
