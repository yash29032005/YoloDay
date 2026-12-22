# YoloDay Desktop

Proper desktop app (Tauri 2 + React + TypeScript). This is where sync lives:
Google Calendar, Jira, Slack, Notion, Confluence, GitHub, GitLab (Outlook coming soon).
The phone app stays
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

Settings → **Desktop wallpaper**: renders today's tasks, done included (by date, with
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

## YoloDay screensaver (Linux)

Settings → **YoloDay screensaver** is YoloDay's own fullscreen overlay
window: time, date, and today's tasks (done ticked/dimmed), sharp and
readable, updated in realtime when tasks change on this computer or your
phone. Toggle it on and pick an idle delay (1/5/10/15 minutes, default 5);
**Preview screensaver** shows it immediately. Mouse move, key press, or
click dismisses it.

Why not the GNOME lock screen? GNOME heavily blurs and darkens the
wallpaper on its lock screen, so task text set as the lock-screen picture
is unreadable there (verified on Ubuntu). The overlay is the readable
screensaver; it does **not** lock your session — the system lock remains
the security boundary, and YoloDay does not duplicate GNOME's lock toggle
or blank-delay settings. The only system control kept is an **Open GNOME
Screen Lock settings** button (KDE: Screen Locking).

Idle time comes from the system where possible — GNOME Mutter's
IdleMonitor over DBus (`GetIdletime`), else the freedesktop ScreenSaver
interface (KDE) — polled every 2 seconds. When neither answers, YoloDay
falls back to an in-app activity timer that only sees input inside its own
window (Settings says so when this happens).

Limits, honestly:

- Keep the YoloDay delay **shorter than GNOME's blank-screen delay**, or
  GNOME blanks/locks first and the overlay never appears. The overlay
  cannot cover the GNOME lock screen or login screen.
- One monitor: the fullscreen overlay covers the display it opens on;
  other monitors keep showing the desktop. Activity on another monitor
  still dismisses it (idle watcher backup).
- Wayland: fullscreen + always-on-top is best-effort — compositors may
  ignore always-on-top, and the overlay is a normal window, so
  workspace switching / Activities can move away from it. X11 behaves the
  same minus compositor restrictions.
- The app must be running and signed in; there is no system daemon.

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
the offline fallback. Left menu: Today / Calendar / Settings. Tasks are
{id,title,done,date,tags,createdAt,source?,externalId?} (legacy box migrates
to a lowercase tag, missing date to today) with a Day/Week/Month calendar,
drag-between-days in Week/Month, per-date add, and tags edited only in the
task detail modal. Settings holds the profile (pencil edit via PUT /api/me),
integrations (Google Calendar, Jira, Slack, Notion, Confluence, GitHub,
GitLab, Outlook via /api/integrations), desktop wallpaper, and the YoloDay
screensaver overlay. The duck-peek logo
(`src/assets/duck-peek3.png`) is used on login, paywall, sidebar, and the
window/bundle icons.
