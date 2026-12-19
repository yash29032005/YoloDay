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
soon), Settings (account email + logout). The duck-peek logo
(`src/assets/duck-peek3.png`) is used on login, paywall, sidebar, and the
window/bundle icons.
