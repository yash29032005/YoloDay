# YoloDay Desktop

Proper desktop app (Tauri 2 + React + TypeScript). This is where sync lives:
Calendar, Slack, Confluence, Jira, GitHub, Notion, Teams. The phone app stays
minimal; the website only shows features and downloads.

## Prerequisites

- Node.js 20+
- Rust: https://rustup.rs
- Linux system libraries (Debian/Ubuntu):

```bash
sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
```

macOS: Xcode Command Line Tools. Windows: Microsoft C++ Build Tools + WebView2.

## Run (development)

```bash
cd apps/desktop
npm install
npm run tauri dev
```

Frontend only (browser, no native shell): `npm run dev` → http://localhost:1420

## Build installers

```bash
npm run tauri build
```

Linux output: `.AppImage` and `.deb` under `src-tauri/target/release/bundle/`.
Mac/Windows installers build on those OSes or via GitHub Actions runners.

Icons are the duck-peek on black — see `src-tauri/icons/README.md`.

## Desktop wallpaper

Settings → **Desktop wallpaper**: renders today's open tasks (4 boxes, date,
duck) to a PNG at your screen resolution (capped at 2560×1600) and sets it
as the desktop background. **Keep wallpaper updated** re-renders it
(debounced) whenever tasks change — local edits and realtime updates from
your phone alike — and once when the app opens. **Set wallpaper now** does
a one-off update. Turning the toggle off stops updates; it does not restore
your previous wallpaper. The image is written to the app data directory
(`~/.local/share/com.yoloday.desktop/wallpaper-<hash>.png` on Linux; the
hash in the name stops desktops serving a cached old image).

Linux has no single wallpaper API, so the desktop is detected from
`XDG_CURRENT_DESKTOP` (fallback `XDG_SESSION_DESKTOP`) and each
environment's own tool is used:

| Desktop | Method |
| --- | --- |
| GNOME, Unity, Budgie, Pantheon | `gsettings org.gnome.desktop.background picture-uri` (+ `-dark`, `picture-options zoom`) and `org.gnome.desktop.screensaver picture-uri` (the lock screen image) |
| Cinnamon | `gsettings org.cinnamon.desktop.background picture-uri` (+ `-dark` where the schema has it) |
| MATE | `gsettings org.mate.background picture-filename` |
| KDE Plasma | `plasma-apply-wallpaperimage` |
| XFCE | `xfconf-query` on every `xfce4-desktop` `.../last-image` property found (monitor/workspace names vary by setup, so they are listed, not assumed) |
| sway, Hyprland (wlroots) | `swaybg -m fill`, spawned detached |
| Other X11 desktops | `feh --bg-fill` if installed |
| Other Wayland desktops | `swaybg` if installed (wlroots-based compositors only) |

Limits, honestly:

- **Not every Linux**: desktops with no known tool above (e.g. Deepin,
  COSMIC, LXQt without `feh`) get a clear error naming the detected desktop
  and what was tried, instead of silently doing nothing.
- **sway/Hyprland**: `swaybg` is a process that must keep running to show
  the wallpaper. YoloDay starts it detached (survives the app closing) and
  kills only its own previous `swaybg` on update; it does not persist
  across logout unless your compositor config restarts it, and the app
  re-setting it on next launch covers that only while the toggle is on.
  A `swaybg`/`hyprpaper` you configured yourself will be visually replaced
  while YoloDay's is running.
- **XFCE**: all `last-image` properties that exist are set; a monitor
  plugged in later may keep its old image until the next update.
- **GNOME lock screen**: the screensaver picture is set best-effort; some
  distributions lock that schema.
- macOS (`osascript`) and Windows (`SystemParametersInfo` via PowerShell)
  have basic implementations that are **untested** — Linux is the tested
  target. In browser dev mode (`npm run dev`) the button reports that the
  desktop app is required.

## Lock screen / screensaver (Linux)

Settings → **Lock screen / screensaver** reads the current system values
when Settings opens. On GNOME/Ubuntu there is no separate animated
screensaver to pick: the lock screen shows the YoloDay wallpaper image
(the wallpaper command sets `org.gnome.desktop.screensaver picture-uri`),
and this section controls when it appears:

- **Lock when idle** sets both
  `org.gnome.desktop.screensaver lock-enabled` and
  `idle-activation-enabled`. Turning it on while GNOME screen blank is
  "Never" also sets a 5-minute idle delay so the toggle can trigger.
- **Idle delay** (1/5/10/15 minutes) sets
  `org.gnome.desktop.session idle-delay`. A different current value is
  shown as "(current)" rather than silently replaced.
- **Open GNOME Privacy > Screen Lock settings** launches
  `gnome-control-center privacy screen-lock` (with Privacy/home fallbacks
  for older builds).

KDE Plasma is supported through `kscreenlockerrc`: **Lock when idle** maps
to `[Daemon] Autolock`, **Idle delay** to `[Daemon] Timeout` (minutes),
written with `kwriteconfig6`/`kwriteconfig5` and reloaded best-effort via
`qdbus`; the button opens `systemsettings kcm_screenlocker`. KDE's lock
screen keeps its own wallpaper, so YoloDay only changes lock timing there.
Other Linux desktops and non-Linux OSes show an explicit unsupported
message instead of pretending the setting changed. In browser dev mode the
section reports that the desktop app is required.

## Configuration

Copy `.env.example` to `.env` and set `VITE_API_URL` and `VITE_WEB_URL`.
That's all — no OAuth client IDs or redirect URIs on the desktop side.

## Status

Auth-gated like mobile: login first, then a ₹99 lifetime paywall (opens
`$VITE_WEB_URL/pricing` in the system browser, with refresh + logout) for
accounts without the entitlement.

Sign-in options:

- **Google / GitHub** — `POST /api/auth/session {platform:'desktop'}`
  returns `{sessionId, googleUrl, githubUrl}`; the chosen URL opens in the
  system browser via `@tauri-apps/plugin-opener` (`window.open` fallback in
  plain web dev), and the app polls `GET /api/auth/session/:id` every 2s
  (up to ~5 min, cancellable) until it returns `{status:'complete', token}`.
  The browser callback page tells the user to close the tab.
- **Email** — Sign in / Create account tabs. Create account
  (`POST /api/auth/signup`) emails a 6-digit code verified via
  `/api/auth/signup/verify`; sign-in is `/api/auth/signin`; forgot password
  uses `/api/auth/password/forgot` + `/api/auth/password/reset`. All return
  `{token}` on success.

Token/user/tasks persist in localStorage; `GET /api/me` runs on start and
after every sign-in to confirm entitlement (401 logs out, offline keeps the
cached session). The desktop registers itself via `POST /api/devices`
(platform `desktop`; a 409 prompts to replace the other laptop). Tasks pull
on login and push debounced (`GET`/`PUT /api/tasks`), with localStorage as
the offline fallback. Today (4 boxes), Sync (integrations grid, OAuth coming
soon), Settings (account email, desktop wallpaper, Linux lock
screen/screensaver, logout). The duck-peek logo
(`src/assets/duck-peek3.png`) is used on login, paywall, sidebar, and the
window/bundle icons.
