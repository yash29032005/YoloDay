//! Linux lock-screen / screensaver settings.
//!
//! GNOME does not expose a separate animated-screensaver picker in the
//! modern Settings app. Its lock screen uses the image configured as
//! `org.gnome.desktop.screensaver picture-uri`, which the wallpaper command
//! already sets to the generated YoloDay image. This module exposes the
//! related system controls from YoloDay Settings instead of making the user
//! hunt through GNOME Settings:
//!
//! * `org.gnome.desktop.screensaver lock-enabled`
//! * `org.gnome.desktop.screensaver idle-activation-enabled`
//! * `org.gnome.desktop.session idle-delay` (seconds; 0 means never blank)
//! * a shortcut to `gnome-control-center privacy screen-lock`
//!
//! KDE Plasma is supported through `kscreenlockerrc` (`Autolock` and
//! `Timeout`, in minutes) via `kreadconfig6`/`kwriteconfig6` (or the Plasma 5
//! equivalents), plus a shortcut to the Screen Locking settings module.
//! KDE's lock screen has its own wallpaper setting, so the frontend does not
//! claim that the YoloDay desktop wallpaper appears there.
//!
//! Other desktops return an explicit unsupported result rather than
//! pretending a setting was read or changed.

use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreensaverSettings {
    /// Whether YoloDay can read/change the controls on this desktop.
    pub supported: bool,
    /// Detected desktop (`XDG_CURRENT_DESKTOP`, or the OS name).
    pub desktop: String,
    /// Human-readable implementation, e.g. "GNOME (gsettings)".
    pub method: Option<String>,
    /// Effective automatic-lock state. On GNOME this is true only when both
    /// locking and idle activation are enabled.
    pub lock_when_idle: Option<bool>,
    /// GNOME's separate idle-activation flag. `None` on KDE, where Autolock
    /// is the single control.
    pub idle_activation_enabled: Option<bool>,
    /// Idle delay in seconds. GNOME 0 means the screen never blanks; KDE is
    /// converted from its minute-based Timeout value.
    pub idle_delay_seconds: Option<u32>,
    /// Extra context for the UI, especially unsupported desktops.
    pub message: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenScreensaverSettingsResult {
    pub method: String,
    pub desktop: String,
    pub message: String,
}

const ALLOWED_IDLE_MINUTES: [u32; 4] = [1, 5, 10, 15];

/// Tauri command: read the current system lock-screen settings.
#[tauri::command]
pub fn get_screensaver_settings() -> Result<ScreensaverSettings, String> {
    get_screensaver_settings_platform()
}

/// Tauri command: enable or disable automatic locking when idle.
#[tauri::command]
pub fn set_lock_when_idle(enabled: bool) -> Result<ScreensaverSettings, String> {
    set_lock_when_idle_platform(enabled)
}

/// Tauri command: set the idle delay. The UI intentionally offers only
/// 1/5/10/15 minutes; validate here as well so the native command cannot be
/// used to write arbitrary system values.
#[tauri::command]
pub fn set_screensaver_idle_delay(minutes: u32) -> Result<ScreensaverSettings, String> {
    if !ALLOWED_IDLE_MINUTES.contains(&minutes) {
        return Err("Idle delay must be 1, 5, 10, or 15 minutes.".to_string());
    }
    set_screensaver_idle_delay_platform(minutes)
}

/// Tauri command: open the desktop environment's own screen-lock settings.
#[tauri::command]
pub fn open_screensaver_settings() -> Result<OpenScreensaverSettingsResult, String> {
    open_screensaver_settings_platform()
}

// ---------------------------------------------------------------------------
// Linux
// ---------------------------------------------------------------------------

#[cfg(target_os = "linux")]
use std::process::Command;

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

    fn unsupported_settings(&self) -> ScreensaverSettings {
        ScreensaverSettings {
            supported: false,
            desktop: self.label(),
            method: None,
            lock_when_idle: None,
            idle_activation_enabled: None,
            idle_delay_seconds: None,
            message: Some(format!(
                "YoloDay can change lock-screen settings on GNOME and KDE Plasma. \
                 This desktop ({}) is not supported yet, so use its system \
                 screen-lock settings.",
                self.label()
            )),
        }
    }

    fn unavailable_settings(&self, method: &str, message: String) -> ScreensaverSettings {
        ScreensaverSettings {
            supported: false,
            desktop: self.label(),
            method: Some(method.to_string()),
            lock_when_idle: None,
            idle_activation_enabled: None,
            idle_delay_seconds: None,
            message: Some(message),
        }
    }

    fn unsupported_error(&self, action: &str) -> String {
        format!(
            "Could not {action} on this desktop ({}). YoloDay supports GNOME \
             and KDE Plasma here; use your desktop's system screen-lock settings.",
            self.label()
        )
    }
}

/// Run a command to completion; Ok(stdout) on exit 0, Err with a short reason
/// otherwise. Kept local to this module so it does not depend on wallpaper
/// internals.
#[cfg(target_os = "linux")]
fn run(program: &str, args: &[&str]) -> Result<String, String> {
    match Command::new(program).args(args).output() {
        Ok(output) if output.status.success() => {
            Ok(String::from_utf8_lossy(&output.stdout).into_owned())
        }
        Ok(output) => {
            let stderr = String::from_utf8_lossy(&output.stderr);
            let stderr = stderr.trim();
            if stderr.is_empty() {
                Err(format!("{program} exited with {}", output.status))
            } else {
                Err(format!("{program}: {stderr}"))
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            Err(format!("{program} is not installed"))
        }
        Err(e) => Err(format!("could not run {program}: {e}")),
    }
}

/// Spawn a GUI settings app without blocking YoloDay. A short wait catches a
/// missing binary or an immediately rejected panel name; a zero exit is also
/// success because single-instance settings apps forward the request to the
/// already-running process and then exit.
#[cfg(target_os = "linux")]
fn spawn_gui(program: &str, args: &[&str]) -> Result<(), String> {
    let mut command = Command::new(program);
    command
        .args(args)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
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
fn parse_bool(value: &str, label: &str) -> Result<bool, String> {
    match value.trim().to_ascii_lowercase().as_str() {
        "true" | "1" | "yes" | "on" => Ok(true),
        "false" | "0" | "no" | "off" => Ok(false),
        other => Err(format!("Could not parse {label} value '{other}'.")),
    }
}

#[cfg(target_os = "linux")]
fn parse_u32(value: &str, label: &str) -> Result<u32, String> {
    // gsettings prints e.g. "uint32 300"; kreadconfig prints just "5".
    value
        .split_whitespace()
        .last()
        .and_then(|part| part.parse::<u32>().ok())
        .ok_or_else(|| format!("Could not parse {label} value '{}'.", value.trim()))
}

// GNOME ---------------------------------------------------------------------

#[cfg(target_os = "linux")]
fn gsettings_get(schema: &str, key: &str) -> Result<String, String> {
    run("gsettings", &["get", schema, key])
}

#[cfg(target_os = "linux")]
fn gsettings_set(schema: &str, key: &str, value: &str) -> Result<(), String> {
    run("gsettings", &["set", schema, key, value]).map(|_| ())
}

#[cfg(target_os = "linux")]
fn gnome_settings(desktop: &DetectedDesktop) -> Result<ScreensaverSettings, String> {
    let lock_enabled = parse_bool(
        &gsettings_get("org.gnome.desktop.screensaver", "lock-enabled")?,
        "GNOME lock-enabled",
    )?;
    let idle_activation_enabled = parse_bool(
        &gsettings_get("org.gnome.desktop.screensaver", "idle-activation-enabled")?,
        "GNOME idle-activation-enabled",
    )?;
    let idle_delay_seconds = parse_u32(
        &gsettings_get("org.gnome.desktop.session", "idle-delay")?,
        "GNOME idle-delay",
    )?;

    let message = if lock_enabled != idle_activation_enabled {
        Some(
            "GNOME's lock and idle-activation switches currently differ. \
             Turning “Lock when idle” on or off here sets both together."
                .to_string(),
        )
    } else if idle_delay_seconds == 0 {
        Some(
            "GNOME screen blank is set to Never, so automatic locking will \
             not start from idle time until a delay is chosen."
                .to_string(),
        )
    } else {
        None
    };

    Ok(ScreensaverSettings {
        supported: true,
        desktop: desktop.label(),
        method: Some("GNOME (gsettings)".to_string()),
        lock_when_idle: Some(lock_enabled && idle_activation_enabled),
        idle_activation_enabled: Some(idle_activation_enabled),
        idle_delay_seconds: Some(idle_delay_seconds),
        message,
    })
}

#[cfg(target_os = "linux")]
fn gnome_set_lock_when_idle(
    desktop: &DetectedDesktop,
    enabled: bool,
) -> Result<ScreensaverSettings, String> {
    let value = if enabled { "true" } else { "false" };

    // Order matters if the second write fails: when enabling, activate idle
    // handling before requiring a lock; when disabling, stop requiring the
    // lock first. Roll the first write back on failure so the pair does not
    // silently end up half-changed because of this command.
    let (first_key, second_key) = if enabled {
        ("idle-activation-enabled", "lock-enabled")
    } else {
        ("lock-enabled", "idle-activation-enabled")
    };
    let previous = gnome_settings(desktop)?;
    // Read the exact first key for rollback: lock_when_idle is the AND of the
    // pair, which is not necessarily lock-enabled's own previous value.
    let previous_first = parse_bool(
        &gsettings_get("org.gnome.desktop.screensaver", first_key)?,
        "GNOME screen-lock setting",
    )?;

    gsettings_set("org.gnome.desktop.screensaver", first_key, value)?;
    if let Err(reason) = gsettings_set("org.gnome.desktop.screensaver", second_key, value) {
        let _ = gsettings_set(
            "org.gnome.desktop.screensaver",
            first_key,
            if previous_first { "true" } else { "false" },
        );
        return Err(format!(
            "Could not update GNOME screen-lock settings ({reason})."
        ));
    }

    // Enabling automatic lock while GNOME blanking is "Never" would leave a
    // toggle that can never trigger from idle time. Choose the middle
    // default offered by the UI; the user can immediately change it below.
    if enabled && previous.idle_delay_seconds == Some(0) {
        gsettings_set("org.gnome.desktop.session", "idle-delay", "300")?;
    }

    gnome_settings(desktop)
}

#[cfg(target_os = "linux")]
fn gnome_set_idle_delay(
    desktop: &DetectedDesktop,
    minutes: u32,
) -> Result<ScreensaverSettings, String> {
    let seconds = minutes * 60;
    gsettings_set(
        "org.gnome.desktop.session",
        "idle-delay",
        &seconds.to_string(),
    )?;
    gnome_settings(desktop)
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

// KDE Plasma ----------------------------------------------------------------

#[cfg(target_os = "linux")]
struct KdeTools {
    read: &'static str,
    write: &'static str,
    qdbus: &'static str,
    system_settings: &'static str,
}

#[cfg(target_os = "linux")]
fn kde_tools() -> Option<KdeTools> {
    // Prefer Plasma 6 tools, then Plasma 5. Presence is probed with a
    // harmless --version run of the read tool.
    let candidates = [
        KdeTools {
            read: "kreadconfig6",
            write: "kwriteconfig6",
            qdbus: "qdbus6",
            system_settings: "systemsettings6",
        },
        KdeTools {
            read: "kreadconfig5",
            write: "kwriteconfig5",
            qdbus: "qdbus",
            system_settings: "systemsettings5",
        },
        KdeTools {
            read: "kreadconfig",
            write: "kwriteconfig",
            qdbus: "qdbus",
            system_settings: "systemsettings",
        },
    ];
    candidates
        .into_iter()
        .find(|tools| run(tools.read, &["--version"]).is_ok())
}

#[cfg(target_os = "linux")]
fn kde_read(tools: &KdeTools, key: &str, default: &str) -> Result<String, String> {
    run(
        tools.read,
        &[
            "--file",
            "kscreenlockerrc",
            "--group",
            "Daemon",
            "--key",
            key,
            "--default",
            default,
        ],
    )
}

#[cfg(target_os = "linux")]
fn kde_write(tools: &KdeTools, key: &str, value: &str) -> Result<(), String> {
    run(
        tools.write,
        &[
            "--file",
            "kscreenlockerrc",
            "--group",
            "Daemon",
            "--key",
            key,
            value,
        ],
    )
    .map(|_| ())
}

#[cfg(target_os = "linux")]
fn kde_reconfigure(tools: &KdeTools) {
    // Best effort: ask the running locker to reload kscreenlockerrc. Older
    // Plasma versions expose the same configure() method under the
    // freedesktop name; if neither answers, the config still applies at the
    // next login / locker restart, which the returned message notes.
    let _ = run(
        tools.qdbus,
        &["org.kde.screensaver", "/ScreenSaver", "configure"],
    )
    .or_else(|_| {
        run(
            tools.qdbus,
            &["org.freedesktop.ScreenSaver", "/ScreenSaver", "configure"],
        )
    });
}

#[cfg(target_os = "linux")]
fn kde_settings(desktop: &DetectedDesktop) -> Result<ScreensaverSettings, String> {
    let Some(tools) = kde_tools() else {
        return Ok(desktop.unavailable_settings(
            "KDE Plasma (kscreenlockerrc)",
            "KDE Plasma was detected, but kreadconfig6/kreadconfig5 is not \
             installed, so YoloDay cannot read kscreenlockerrc. You can still \
             open KDE Screen Locking settings below."
                .to_string(),
        ));
    };
    // Plasma defaults when the user has never opened Screen Locking settings.
    let autolock = parse_bool(&kde_read(&tools, "Autolock", "true")?, "KDE Autolock")?;
    let timeout_minutes = parse_u32(&kde_read(&tools, "Timeout", "5")?, "KDE Timeout")?;

    Ok(ScreensaverSettings {
        supported: true,
        desktop: desktop.label(),
        method: Some("KDE Plasma (kscreenlockerrc)".to_string()),
        lock_when_idle: Some(autolock),
        idle_activation_enabled: None,
        idle_delay_seconds: Some(timeout_minutes.saturating_mul(60)),
        message: Some(
            "KDE's lock screen uses its own wallpaper. These controls change \
             when it locks; they do not put the YoloDay desktop wallpaper on \
             the KDE lock screen."
                .to_string(),
        ),
    })
}

#[cfg(target_os = "linux")]
fn kde_set_lock_when_idle(
    desktop: &DetectedDesktop,
    enabled: bool,
) -> Result<ScreensaverSettings, String> {
    let tools = kde_tools().ok_or_else(|| {
        "KDE Plasma was detected, but kwriteconfig6/kwriteconfig5 is not installed."
            .to_string()
    })?;
    let previous = kde_settings(desktop)?;

    kde_write(&tools, "Autolock", if enabled { "true" } else { "false" })?;
    // Timeout=0 means "never" in KDE. If the user turns Autolock back on
    // while Timeout is still 0, restore the UI's middle default so the
    // toggle actually has an idle trigger.
    if enabled && previous.idle_delay_seconds == Some(0) {
        kde_write(&tools, "Timeout", "5")?;
    }
    kde_reconfigure(&tools);
    kde_settings(desktop)
}

#[cfg(target_os = "linux")]
fn kde_set_idle_delay(
    desktop: &DetectedDesktop,
    minutes: u32,
) -> Result<ScreensaverSettings, String> {
    let tools = kde_tools().ok_or_else(|| {
        "KDE Plasma was detected, but kwriteconfig6/kwriteconfig5 is not installed."
            .to_string()
    })?;
    kde_write(&tools, "Timeout", &minutes.to_string())?;
    kde_reconfigure(&tools);
    kde_settings(desktop)
}

#[cfg(target_os = "linux")]
fn kde_open_settings(
    desktop: &DetectedDesktop,
) -> Result<OpenScreensaverSettingsResult, String> {
    let mut programs: Vec<&str> = Vec::new();
    if let Some(tools) = kde_tools() {
        programs.push(tools.system_settings);
    }
    for program in ["systemsettings6", "systemsettings5", "systemsettings"] {
        if !programs.contains(&program) {
            programs.push(program);
        }
    }

    let mut errors = Vec::new();
    for program in programs {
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

// Platform dispatch ---------------------------------------------------------

#[cfg(target_os = "linux")]
fn get_screensaver_settings_platform() -> Result<ScreensaverSettings, String> {
    let desktop = detected_desktop();
    match desktop.kind {
        DesktopKind::Gnome => Ok(gnome_settings(&desktop).unwrap_or_else(|reason| {
            desktop.unavailable_settings(
                "GNOME (gsettings)",
                format!(
                    "Could not read GNOME screen-lock settings ({reason}). \
                     You can still open GNOME Privacy > Screen Lock below."
                ),
            )
        })),
        DesktopKind::Kde => Ok(kde_settings(&desktop).unwrap_or_else(|reason| {
            desktop.unavailable_settings(
                "KDE Plasma (kscreenlockerrc)",
                format!(
                    "Could not read KDE screen-lock settings ({reason}). \
                     You can still open KDE Screen Locking settings below."
                ),
            )
        })),
        DesktopKind::Unsupported => Ok(desktop.unsupported_settings()),
    }
}

#[cfg(target_os = "linux")]
fn set_lock_when_idle_platform(enabled: bool) -> Result<ScreensaverSettings, String> {
    let desktop = detected_desktop();
    match desktop.kind {
        DesktopKind::Gnome => gnome_set_lock_when_idle(&desktop, enabled),
        DesktopKind::Kde => kde_set_lock_when_idle(&desktop, enabled),
        DesktopKind::Unsupported => Err(desktop.unsupported_error("change lock-when-idle")),
    }
}

#[cfg(target_os = "linux")]
fn set_screensaver_idle_delay_platform(minutes: u32) -> Result<ScreensaverSettings, String> {
    let desktop = detected_desktop();
    match desktop.kind {
        DesktopKind::Gnome => gnome_set_idle_delay(&desktop, minutes),
        DesktopKind::Kde => kde_set_idle_delay(&desktop, minutes),
        DesktopKind::Unsupported => Err(desktop.unsupported_error("change the idle delay")),
    }
}

#[cfg(target_os = "linux")]
fn open_screensaver_settings_platform() -> Result<OpenScreensaverSettingsResult, String> {
    let desktop = detected_desktop();
    match desktop.kind {
        DesktopKind::Gnome => gnome_open_settings(&desktop),
        DesktopKind::Kde => kde_open_settings(&desktop),
        DesktopKind::Unsupported => Err(desktop.unsupported_error("open screen-lock settings")),
    }
}

// Non-Linux -----------------------------------------------------------------

#[cfg(not(target_os = "linux"))]
fn unsupported_settings() -> ScreensaverSettings {
    ScreensaverSettings {
        supported: false,
        desktop: std::env::consts::OS.to_string(),
        method: None,
        lock_when_idle: None,
        idle_activation_enabled: None,
        idle_delay_seconds: None,
        message: Some(
            "Lock-screen controls in YoloDay are currently Linux-only \
             (GNOME and KDE Plasma). Use your operating system's screen-lock \
             settings."
                .to_string(),
        ),
    }
}

#[cfg(not(target_os = "linux"))]
fn get_screensaver_settings_platform() -> Result<ScreensaverSettings, String> {
    Ok(unsupported_settings())
}

#[cfg(not(target_os = "linux"))]
fn set_lock_when_idle_platform(_enabled: bool) -> Result<ScreensaverSettings, String> {
    Err("Lock-screen controls in YoloDay are currently Linux-only.".to_string())
}

#[cfg(not(target_os = "linux"))]
fn set_screensaver_idle_delay_platform(_minutes: u32) -> Result<ScreensaverSettings, String> {
    Err("Lock-screen controls in YoloDay are currently Linux-only.".to_string())
}

#[cfg(not(target_os = "linux"))]
fn open_screensaver_settings_platform() -> Result<OpenScreensaverSettingsResult, String> {
    Err("Lock-screen controls in YoloDay are currently Linux-only.".to_string())
}
