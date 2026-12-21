//! In-app YoloDay screensaver overlay window + system idle detection.
//!
//! Why an in-app overlay: GNOME's lock screen heavily blurs and darkens the
//! wallpaper image, so task text set as the lock-screen picture is unreadable
//! (verified on Ubuntu by the user). A sharp, readable screensaver therefore
//! has to be YoloDay's own fullscreen window. The frontend decides *when* to
//! show it (idle watcher in App.tsx); this module only creates/shows/hides
//! the window and reports how long the session has been idle.
//!
//! Idle time sources (Linux, in order):
//! * GNOME (Wayland or X11): Mutter's IdleMonitor over the session DBus —
//!   `gdbus call org.gnome.Mutter.IdleMonitor.GetIdletime` returns ms.
//! * KDE / other desktops exposing the freedesktop screensaver interface:
//!   `org.freedesktop.ScreenSaver.GetSessionIdleTime` returns seconds.
//! When neither answers, the command returns `None` and the frontend does
//! not auto-show the screensaver (an in-app timer cannot see activity in
//! other apps, so it would fire while the user is actively working).
//!
//! The overlay is a normal (if fullscreen, always-on-top) window: it does
//! not lock the session and cannot cover the GNOME lock screen, the login
//! screen, or another user's session. If GNOME blanks/locks first, the lock
//! screen wins — the Settings copy tells the user to keep the YoloDay idle
//! delay shorter than GNOME's blank delay.

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

pub const SCREENSAVER_LABEL: &str = "screensaver";

/// Tauri command: show the fullscreen screensaver overlay, creating the
/// window on first use and reusing (un-hiding) it afterwards.
#[tauri::command]
pub fn show_screensaver_window(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(SCREENSAVER_LABEL) {
        // Reuse the single overlay window (never create a second one) and
        // reset every piece of window state a previous show/hide, an
        // unlock, or the window manager may have disturbed — stale
        // decorations/fullscreen/always-on-top state is what made the
        // overlay glitch when revealed after GNOME unlock.
        let _ = window.set_decorations(false);
        let _ = window.set_skip_taskbar(true);
        let _ = window.unminimize();
        window.show().map_err(|e| e.to_string())?;
        let _ = window.set_fullscreen(true);
        let _ = window.set_always_on_top(true);
        let _ = window.set_focus();
        return Ok(());
    }

    WebviewWindowBuilder::new(
        &app,
        SCREENSAVER_LABEL,
        // Hash route (not a query string) so the production asset protocol
        // serves index.html without path lookup surprises. main.tsx renders
        // the overlay instead of the main app when it sees this hash.
        WebviewUrl::App("index.html#/screensaver".into()),
    )
    .title("YoloDay")
    .fullscreen(true)
    .always_on_top(true)
    .decorations(false)
    .skip_taskbar(true)
    .focused(true)
    .visible(true)
    .build()
    .map_err(|e| format!("Could not open the screensaver window: {e}"))?;
    Ok(())
}

/// Tauri command: hide the screensaver overlay. Idempotent — hiding a
/// window that was never created (or already closed) is not an error.
#[tauri::command]
pub fn hide_screensaver_window(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(SCREENSAVER_LABEL) {
        // Hide, never close: the window is reused on the next show.
        // Clear always-on-top/fullscreen first so the hidden window can't
        // resurface in a half-fullscreen state after unlock.
        let _ = window.set_always_on_top(false);
        let _ = window.set_fullscreen(false);
        window.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Tauri command: milliseconds since the last user input in this session,
/// or `None` when no idle source is available (frontend falls back to an
/// in-app activity timer).
#[tauri::command]
pub async fn get_idle_time_ms() -> Option<u64> {
    #[cfg(target_os = "linux")]
    {
        linux_idle_time_ms()
    }
    #[cfg(not(target_os = "linux"))]
    {
        None
    }
}

#[cfg(target_os = "linux")]
fn linux_idle_time_ms() -> Option<u64> {
    // GNOME: Mutter IdleMonitor, returns milliseconds.
    if let Some(ms) = gdbus_idle_call(
        "org.gnome.Mutter.IdleMonitor",
        "/org/gnome/Mutter/IdleMonitor/Core",
        "org.gnome.Mutter.IdleMonitor.GetIdletime",
    ) {
        return Some(ms);
    }
    // KDE Plasma and others: freedesktop ScreenSaver, returns seconds.
    if let Some(seconds) = gdbus_idle_call(
        "org.freedesktop.ScreenSaver",
        "/org/freedesktop/ScreenSaver",
        "org.freedesktop.ScreenSaver.GetSessionIdleTime",
    ) {
        return Some(seconds.saturating_mul(1000));
    }
    None
}

/// Run one `gdbus call` and parse the first integer out of a reply like
/// `(uint64 12345,)` (Mutter) or `(uint32 42,)` (freedesktop). Any failure —
/// no gdbus, no such service, timeout, unparsable reply — is `None`.
#[cfg(target_os = "linux")]
fn gdbus_idle_call(dest: &str, object_path: &str, method: &str) -> Option<u64> {
    use std::process::{Command, Stdio};
    use std::time::Duration;

    let mut child = Command::new("gdbus")
        .args([
            "call",
            "--session",
            "--dest",
            dest,
            "--object-path",
            object_path,
            "--method",
            method,
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;

    // gdbus has no built-in timeout flag on older GLib; poll briefly so a
    // hung session bus can never stall the idle watcher.
    let deadline = std::time::Instant::now() + Duration::from_millis(1500);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() {
                    return None;
                }
                break;
            }
            Ok(None) => {
                if std::time::Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(_) => return None,
        }
    }

    use std::io::Read;
    let mut out = String::new();
    child.stdout.take()?.read_to_string(&mut out).ok()?;
    parse_last_integer(&out)
}

/// First run of ASCII digits in `text` as u64. The type name in gdbus output
/// (`uint64`/`uint32`) contains digits too, so skip a leading type token:
/// digits only count once a non-digit, non-letter separator has been seen
/// after the opening parenthesis — in practice, take the last integer.
#[cfg(target_os = "linux")]
fn parse_last_integer(text: &str) -> Option<u64> {
    let mut last: Option<u64> = None;
    let mut current: Option<u64> = None;
    for ch in text.chars() {
        if let Some(digit) = ch.to_digit(10) {
            current = Some(
                current
                    .unwrap_or(0)
                    .saturating_mul(10)
                    .saturating_add(digit as u64),
            );
        } else if current.is_some() {
            last = current.take();
        }
    }
    current.or(last)
}
