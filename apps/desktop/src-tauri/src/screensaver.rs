//! Opening the system screen-lock settings (Linux).
//!
//! YoloDay deliberately does NOT duplicate GNOME's "Lock when idle" toggle
//! or blank-delay selector — those already live in GNOME Settings, and the
//! in-app YoloDay screensaver (see overlay.rs) has its own toggle/delay.
//! All that remains here is a shortcut button that opens the right system
//! panel: GNOME Privacy > Screen Lock, or KDE Screen Locking.
//!
//! Note on GNOME: its lock screen heavily blurs/darkens the wallpaper
//! image, so tasks set as the lock-screen picture are not readable there.
//! The readable screensaver is YoloDay's own overlay window; the system
//! lock remains the security boundary.

use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenScreensaverSettingsResult {
    pub method: String,
    pub desktop: String,
    pub message: String,
}

/// Tauri command: open GNOME Privacy > Screen Lock / KDE Screen Locking.
#[tauri::command]
pub fn open_screensaver_settings() -> Result<OpenScreensaverSettingsResult, String> {
    open_screensaver_settings_platform()
}

// ---------------------------------------------------------------------------
// Linux
// ---------------------------------------------------------------------------

#[cfg(target_os = "linux")]
#[derive(Clone, Copy, PartialEq, Eq)]
enum DesktopKind {
    Gnome,
    Kde,
    Unsupported,
}

#[cfg(target_os = "linux")]
struct DetectedDesktop {
    raw: String,
    kind: DesktopKind,
}

#[cfg(target_os = "linux")]
fn detected_desktop() -> DetectedDesktop {
    let raw = std::env::var("XDG_CURRENT_DESKTOP")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .or_else(|| std::env::var("XDG_SESSION_DESKTOP").ok())
        .unwrap_or_default();
    // Values look like "ubuntu:GNOME", "GNOME", "KDE", "X-Cinnamon", "sway".
    let parts: Vec<String> = raw
        .split(':')
        .map(|part| part.trim().to_ascii_lowercase())
        .filter(|part| !part.is_empty())
        .collect();
    let has = |names: &[&str]| parts.iter().any(|part| names.contains(&part.as_str()));

    let kind = if has(&["gnome", "ubuntu"]) {
        DesktopKind::Gnome
    } else if has(&["kde", "plasma"]) {
        DesktopKind::Kde
    } else {
        DesktopKind::Unsupported
    };

    DetectedDesktop { raw, kind }
}

#[cfg(target_os = "linux")]
impl DetectedDesktop {
    fn label(&self) -> String {
        if self.raw.trim().is_empty() {
            "Linux (desktop not detected)".to_string()
        } else {
            self.raw.clone()
        }
    }
}

/// Spawn a GUI settings app without blocking YoloDay. A short wait catches a
/// missing binary or an immediately rejected panel name; a zero exit is also
/// success because single-instance settings apps forward the request to the
/// already-running process and then exit.
#[cfg(target_os = "linux")]
fn spawn_gui(program: &str, args: &[&str]) -> Result<(), String> {
    use std::process::{Command, Stdio};

    let mut command = Command::new(program);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }

    let mut child = command.spawn().map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            format!("{program} is not installed")
        } else {
            format!("could not run {program}: {e}")
        }
    })?;

    std::thread::sleep(std::time::Duration::from_millis(300));
    match child.try_wait() {
        Ok(None) => Ok(()),
        Ok(Some(status)) if status.success() => Ok(()),
        Ok(Some(status)) => Err(format!("{program} exited immediately ({status})")),
        Err(e) => Err(format!("could not check {program}: {e}")),
    }
}

#[cfg(target_os = "linux")]
fn gnome_open_settings(
    desktop: &DetectedDesktop,
) -> Result<OpenScreensaverSettingsResult, String> {
    // Ubuntu/GNOME 42+: Privacy > Screen Lock. Fall back to the Privacy
    // panel, then the Settings home, for older or differently packaged
    // gnome-control-center builds.
    let attempts: [(&[&str], &str); 3] = [
        (
            &["privacy", "screen-lock"],
            "GNOME Settings > Privacy > Screen Lock",
        ),
        (&["privacy"], "GNOME Settings > Privacy"),
        (&[], "GNOME Settings"),
    ];
    let mut errors = Vec::new();
    for (args, label) in attempts {
        match spawn_gui("gnome-control-center", args) {
            Ok(()) => {
                return Ok(OpenScreensaverSettingsResult {
                    method: "gnome-control-center".to_string(),
                    desktop: desktop.label(),
                    message: format!("Opened {label}."),
                });
            }
            Err(reason) => errors.push(reason),
        }
    }
    Err(format!(
        "Could not open GNOME screen-lock settings. Tried gnome-control-center \
         privacy screen-lock, privacy, and the Settings home. {}",
        errors.join("; ")
    ))
}

#[cfg(target_os = "linux")]
fn kde_open_settings(
    desktop: &DetectedDesktop,
) -> Result<OpenScreensaverSettingsResult, String> {
    let mut errors = Vec::new();
    for program in ["systemsettings6", "systemsettings5", "systemsettings"] {
        match spawn_gui(program, &["kcm_screenlocker"]) {
            Ok(()) => {
                return Ok(OpenScreensaverSettingsResult {
                    method: program.to_string(),
                    desktop: desktop.label(),
                    message: "Opened KDE System Settings > Screen Locking.".to_string(),
                });
            }
            Err(reason) => errors.push(reason),
        }
    }
    Err(format!(
        "Could not open KDE Screen Locking settings (kcm_screenlocker). {}",
        errors.join("; ")
    ))
}

#[cfg(target_os = "linux")]
fn open_screensaver_settings_platform() -> Result<OpenScreensaverSettingsResult, String> {
    let desktop = detected_desktop();
    match desktop.kind {
        DesktopKind::Gnome => gnome_open_settings(&desktop),
        DesktopKind::Kde => kde_open_settings(&desktop),
        DesktopKind::Unsupported => Err(format!(
            "Could not open screen-lock settings on this desktop ({}). \
             YoloDay knows the GNOME and KDE Plasma panels; use your \
             desktop's system screen-lock settings.",
            desktop.label()
        )),
    }
}

// Non-Linux -----------------------------------------------------------------

#[cfg(not(target_os = "linux"))]
fn open_screensaver_settings_platform() -> Result<OpenScreensaverSettingsResult, String> {
    Err("Opening screen-lock settings from YoloDay is currently Linux-only.".to_string())
}
