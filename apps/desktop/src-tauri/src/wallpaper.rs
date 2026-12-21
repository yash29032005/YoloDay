//! Desktop wallpaper support.
//!
//! The frontend renders the wallpaper image (canvas -> PNG) and sends the
//! bytes here. We write the PNG into the app data directory
//! (e.g. `~/.local/share/com.yoloday.desktop/` on Linux) and then ask the
//! running desktop environment to use it.
//!
//! Linux has no single wallpaper API, so this detects the desktop from
//! `XDG_CURRENT_DESKTOP` (falling back to `XDG_SESSION_DESKTOP`) and uses
//! each environment's own tool: `gsettings` (GNOME/Unity/Budgie/Pantheon,
//! Cinnamon, MATE), `plasma-apply-wallpaperimage` (KDE Plasma),
//! `xfconf-query` (XFCE), `swaybg` (sway/Hyprland and other wlroots
//! compositors), with `feh` as an X11 fallback. Every attempt is recorded
//! so a failure can tell the user exactly what was tried.
//!
//! macOS (`osascript`) and Windows (PowerShell + `SystemParametersInfo`)
//! paths are basic and untested; Linux is the supported target.

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri::Manager;

#[derive(Serialize)]
pub struct WallpaperResult {
    /// Human-readable name of the method that worked, e.g. "GNOME (gsettings)".
    pub method: String,
    /// Detected desktop (`XDG_CURRENT_DESKTOP` value, or the OS name).
    pub desktop: String,
    /// Absolute path of the PNG that was written.
    pub path: String,
}

/// Tauri command: `invoke('set_wallpaper', { image: number[] })`.
///
/// `image` is the PNG as a byte array. A mostly-black PNG compresses well,
/// so the JSON number-array payload stays small enough for a debounced,
/// on-task-change call.
#[tauri::command]
pub fn set_wallpaper(app: tauri::AppHandle, image: Vec<u8>) -> Result<WallpaperResult, String> {
    if image.is_empty() {
        return Err("No wallpaper image was generated.".to_string());
    }
    // Cheap sanity check so we never point the desktop at a corrupt file.
    const PNG_MAGIC: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
    if image.len() < PNG_MAGIC.len() || image[..PNG_MAGIC.len()] != PNG_MAGIC {
        return Err("Generated wallpaper was not a PNG image.".to_string());
    }

    let dir = app_data_dir(&app)?;
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Could not create {}: {e}", dir.display()))?;

    // Content-hashed filename: several desktops (GNOME especially) cache by
    // URI and would not reload a changed file at the same path. A new hash
    // means a new URI, so the update always shows. Stale files from earlier
    // updates are cleaned up after a successful set.
    let path = dir.join(format!("wallpaper-{:016x}.png", fnv1a(&image)));
    fs::write(&path, &image)
        .map_err(|e| format!("Could not write {}: {e}", path.display()))?;

    let result = set_wallpaper_platform(&path)?;
    cleanup_old_wallpapers(&dir, &path);
    Ok(WallpaperResult {
        method: result.0,
        desktop: result.1,
        path: path.to_string_lossy().into_owned(),
    })
}

fn app_data_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Ok(dir) = app.path().app_data_dir() {
        return Ok(dir);
    }
    // Fallback matching the bundle identifier, in case the path API cannot
    // resolve a data directory (unusual HOME/XDG setup).
    #[cfg(target_os = "linux")]
    {
        if let Ok(data_home) = std::env::var("XDG_DATA_HOME") {
            if !data_home.is_empty() {
                return Ok(PathBuf::from(data_home).join("com.yoloday.desktop"));
            }
        }
        if let Ok(home) = std::env::var("HOME") {
            if !home.is_empty() {
                return Ok(PathBuf::from(home)
                    .join(".local")
                    .join("share")
                    .join("com.yoloday.desktop"));
            }
        }
    }
    Err("Could not find the app data directory.".to_string())
}

/// FNV-1a 64-bit: tiny, dependency-free, good enough for a cache-busting
/// filename (not a security hash).
fn fnv1a(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for &byte in bytes {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    hash
}

fn cleanup_old_wallpapers(dir: &Path, keep: &Path) {
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let candidate = entry.path();
            let is_ours = candidate
                .file_name()
                .and_then(|name| name.to_str())
                .map(|name| name.starts_with("wallpaper-") && name.ends_with(".png"))
                .unwrap_or(false);
            if is_ours && candidate.as_path() != keep {
                let _ = fs::remove_file(candidate);
            }
        }
    }
}

/// Run a command to completion; Ok(stdout) on exit 0, Err with a short
/// reason (missing binary, exit status, stderr) otherwise.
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

// ---------------------------------------------------------------------------
// Linux
// ---------------------------------------------------------------------------

#[cfg(target_os = "linux")]
fn set_wallpaper_platform(path: &Path) -> Result<(String, String), String> {
    let desktop_raw = std::env::var("XDG_CURRENT_DESKTOP")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .or_else(|| std::env::var("XDG_SESSION_DESKTOP").ok())
        .unwrap_or_default();
    // Values look like "GNOME", "ubuntu:GNOME", "KDE", "X-Cinnamon", "sway".
    let desktops: Vec<String> = desktop_raw
        .split(':')
        .map(|part| part.trim().to_ascii_lowercase())
        .filter(|part| !part.is_empty())
        .collect();
    let has = |names: &[&str]| desktops.iter().any(|d| names.contains(&d.as_str()));

    let mut tried: Vec<String> = Vec::new();
    // Record an attempt; Some(method) when it succeeded.
    macro_rules! attempt {
        ($label:expr, $result:expr) => {
            match $result {
                Ok(method) => return Ok((method, desktop_label(&desktop_raw))),
                Err(reason) => tried.push(format!("{} ({})", $label, reason)),
            }
        };
    }

    if has(&["gnome", "unity", "budgie", "pantheon"]) {
        attempt!("GNOME gsettings", gnome_wallpaper(path));
    } else if has(&["cinnamon", "x-cinnamon"]) {
        attempt!("Cinnamon gsettings", cinnamon_wallpaper(path));
    } else if has(&["mate"]) {
        attempt!("MATE gsettings", mate_wallpaper(path));
    } else if has(&["kde", "plasma"]) {
        attempt!("KDE plasma-apply-wallpaperimage", kde_wallpaper(path));
    } else if has(&["xfce"]) {
        attempt!("XFCE xfconf-query", xfce_wallpaper(path));
    } else if has(&["sway", "hyprland"]) {
        attempt!("swaybg", swaybg_wallpaper(path));
    }

    // Fallbacks for unknown desktops (and when the native method failed):
    // feh on X11, swaybg on Wayland. Each checks its session variable so we
    // never spawn a tool that cannot possibly work.
    if std::env::var_os("DISPLAY").is_some() {
        attempt!("feh", feh_wallpaper(path));
    }
    if std::env::var_os("WAYLAND_DISPLAY").is_some() && !has(&["sway", "hyprland"]) {
        attempt!("swaybg", swaybg_wallpaper(path));
    }

    let detected = if desktop_raw.trim().is_empty() {
        "unknown (XDG_CURRENT_DESKTOP is not set)".to_string()
    } else {
        desktop_raw.clone()
    };
    Err(format!(
        "Could not set the wallpaper on this desktop ({detected}). Tried: {}. \
         Supported: GNOME, Unity, Budgie, Pantheon, Cinnamon, MATE, KDE Plasma, \
         XFCE, sway, Hyprland, or any X11 desktop with feh installed.",
        if tried.is_empty() {
            "nothing — no known desktop and no fallback available".to_string()
        } else {
            tried.join("; ")
        }
    ))
}

#[cfg(target_os = "linux")]
fn desktop_label(raw: &str) -> String {
    if raw.trim().is_empty() {
        "Linux".to_string()
    } else {
        raw.to_string()
    }
}

/// Percent-encode a path into a `file://` URI (spaces etc. in HOME).
#[cfg(target_os = "linux")]
fn file_uri(path: &Path) -> String {
    let raw = path.to_string_lossy();
    let mut uri = String::from("file://");
    for byte in raw.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'/' | b'-' | b'_' | b'.' | b'~' => {
                uri.push(byte as char);
            }
            _ => uri.push_str(&format!("%{byte:02X}")),
        }
    }
    uri
}

#[cfg(target_os = "linux")]
fn gsettings(schema: &str, key: &str, value: &str) -> Result<String, String> {
    run("gsettings", &["set", schema, key, value])
}

#[cfg(target_os = "linux")]
fn gnome_wallpaper(path: &Path) -> Result<String, String> {
    let uri = file_uri(path);
    // Light + dark background; the dark key is ignored on old GNOME.
    gsettings("org.gnome.desktop.background", "picture-uri", &uri)?;
    let _ = gsettings("org.gnome.desktop.background", "picture-uri-dark", &uri);
    let _ = gsettings("org.gnome.desktop.background", "picture-options", "zoom");
    // Lock screen image (GNOME calls it the screensaver picture). Best
    // effort: some builds lock this schema down.
    let _ = gsettings("org.gnome.desktop.screensaver", "picture-uri", &uri);
    Ok("GNOME (gsettings)".to_string())
}

#[cfg(target_os = "linux")]
fn cinnamon_wallpaper(path: &Path) -> Result<String, String> {
    let uri = file_uri(path);
    gsettings("org.cinnamon.desktop.background", "picture-uri", &uri)?;
    // Only newer Cinnamon has a dark variant; ignore failure.
    let _ = gsettings("org.cinnamon.desktop.background", "picture-uri-dark", &uri);
    let _ = gsettings(
        "org.cinnamon.desktop.background",
        "picture-options",
        "zoom",
    );
    Ok("Cinnamon (gsettings)".to_string())
}

#[cfg(target_os = "linux")]
fn mate_wallpaper(path: &Path) -> Result<String, String> {
    // MATE takes a plain path, not a file:// URI.
    let path_str = path.to_string_lossy().into_owned();
    gsettings("org.mate.background", "picture-filename", &path_str)?;
    let _ = gsettings("org.mate.background", "picture-options", "zoom");
    Ok("MATE (gsettings)".to_string())
}

#[cfg(target_os = "linux")]
fn kde_wallpaper(path: &Path) -> Result<String, String> {
    let path_str = path.to_string_lossy().into_owned();
    run("plasma-apply-wallpaperimage", &[path_str.as_str()])?;
    Ok("KDE Plasma (plasma-apply-wallpaperimage)".to_string())
}

#[cfg(target_os = "linux")]
fn xfce_wallpaper(path: &Path) -> Result<String, String> {
    let path_str = path.to_string_lossy().into_owned();
    // The property embeds the monitor/workspace name
    // (/backdrop/screen0/monitor<name>/workspace0/last-image), which varies
    // by setup, so list the real properties and set every last-image one.
    let mut properties: Vec<String> = Vec::new();
    if let Ok(listing) = run("xfconf-query", &["-c", "xfce4-desktop", "-l"]) {
        properties = listing
            .lines()
            .map(|line| line.trim().to_string())
            .filter(|line| line.ends_with("/last-image"))
            .collect();
    }
    if properties.is_empty() {
        properties.push(
            "/backdrop/screen0/monitor0/workspace0/last-image".to_string(),
        );
    }
    let mut last_error = String::new();
    let mut set_any = false;
    for property in &properties {
        match run(
            "xfconf-query",
            &[
                "-c",
                "xfce4-desktop",
                "-p",
                property.as_str(),
                "-s",
                path_str.as_str(),
            ],
        ) {
            Ok(_) => {
                set_any = true;
                // Image style 5 = zoomed; best effort.
                let style_property = property.replace("/last-image", "/image-style");
                let _ = run(
                    "xfconf-query",
                    &[
                        "-c",
                        "xfce4-desktop",
                        "-p",
                        style_property.as_str(),
                        "-s",
                        "5",
                    ],
                );
            }
            Err(reason) => last_error = reason,
        }
    }
    if set_any {
        Ok("XFCE (xfconf-query)".to_string())
    } else {
        Err(last_error)
    }
}

#[cfg(target_os = "linux")]
fn swaybg_wallpaper(path: &Path) -> Result<String, String> {
    // swaybg has no daemon/API: the process itself draws the wallpaper and
    // must keep running. Kill only swaybg processes WE started earlier
    // (matched by our wallpaper file in their command line) so a user's own
    // swaybg setup is left alone — though the newest swaybg wins visually,
    // and ours will be newest.
    let _ = run("pkill", &["-f", "wallpaper-[0-9a-f]*\\.png"]);

    let path_str = path.to_string_lossy().into_owned();
    let mut command = Command::new("swaybg");
    command
        .args(["-i", path_str.as_str(), "-m", "fill"])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    // Own process group so it survives the app closing / terminal signals.
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let mut child = command.spawn().map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            "swaybg is not installed".to_string()
        } else {
            format!("could not run swaybg: {e}")
        }
    })?;
    // Give it a moment to fail (no Wayland display, bad image) instead of
    // reporting success for a process that already exited.
    std::thread::sleep(std::time::Duration::from_millis(300));
    match child.try_wait() {
        Ok(Some(status)) => Err(format!("swaybg exited immediately ({status})")),
        Ok(None) => Ok("swaybg".to_string()),
        Err(e) => Err(format!("could not check swaybg: {e}")),
    }
}

#[cfg(target_os = "linux")]
fn feh_wallpaper(path: &Path) -> Result<String, String> {
    let path_str = path.to_string_lossy().into_owned();
    run("feh", &["--bg-fill", path_str.as_str()])?;
    Ok("feh".to_string())
}

// ---------------------------------------------------------------------------
// macOS / Windows (basic, untested — Linux is the supported target)
// ---------------------------------------------------------------------------

#[cfg(target_os = "macos")]
fn set_wallpaper_platform(path: &Path) -> Result<(String, String), String> {
    let escaped = path
        .to_string_lossy()
        .replace('\\', "\\\\")
        .replace('"', "\\\"");
    let script = format!(
        "tell application \"Finder\" to set desktop picture to POSIX file \"{escaped}\""
    );
    run("osascript", &["-e", &script])
        .map(|_| ("macOS (osascript)".to_string(), "macOS".to_string()))
        .map_err(|reason| format!("Could not set the wallpaper ({reason})."))
}

#[cfg(target_os = "windows")]
fn set_wallpaper_platform(path: &Path) -> Result<(String, String), String> {
    // SystemParametersInfo(SPI_SETDESKWALLPAPER=20, 0, path,
    // SPIF_UPDATEINIFILE | SPIF_SENDCHANGE = 3) via PowerShell P/Invoke.
    let escaped = path.to_string_lossy().replace('\'', "''");
    let script = format!(
        "Add-Type -TypeDefinition 'using System.Runtime.InteropServices; \
         public class YoloDayWallpaper {{ \
         [DllImport(\"user32.dll\", CharSet = CharSet.Auto)] \
         public static extern int SystemParametersInfo(int action, int param, string value, int flags); \
         }}'; \
         [YoloDayWallpaper]::SystemParametersInfo(20, 0, '{escaped}', 3)"
    );
    run(
        "powershell",
        &["-NoProfile", "-NonInteractive", "-Command", &script],
    )
    .map(|_| {
        (
            "Windows (SystemParametersInfo)".to_string(),
            "Windows".to_string(),
        )
    })
    .map_err(|reason| format!("Could not set the wallpaper ({reason})."))
}

#[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
fn set_wallpaper_platform(_path: &Path) -> Result<(String, String), String> {
    Err("Desktop wallpaper is not supported on this operating system.".to_string())
}
