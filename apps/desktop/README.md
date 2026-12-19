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

Before a release bundle, add icons — see `src-tauri/icons/README.md`.

## Configuration

Copy `.env.example` to `.env` and set `VITE_API_URL`, `VITE_WEB_URL`,
`VITE_GOOGLE_CLIENT_ID`, `VITE_GITHUB_CLIENT_ID`, and
`VITE_OAUTH_REDIRECT_URI` (must match the redirect URI registered with
Google/GitHub; dev default `http://localhost:1420/`).

## Status

Auth-gated like mobile: login first (Google / GitHub via system browser +
`?code` callback exchange, or email 6-digit code), then a ₹99 lifetime
paywall (opens `$VITE_WEB_URL/pricing`, with refresh) for accounts without
the entitlement. Token/user/tasks persist in localStorage; `GET /api/me`
runs on start (401 logs out, offline keeps the cached session). The desktop
registers itself via `POST /api/devices` (platform `desktop`; a 409 prompts
to replace the other laptop). Tasks pull on login and push debounced
(`GET`/`PUT /api/tasks`), with localStorage as the offline fallback.
Today (4 boxes), Sync (integrations grid, OAuth coming soon), Settings
(account email + logout).

Known limitation: in a packaged Tauri build there is no opener/deep-link
plugin yet, so OAuth relies on `window.open` and a reachable
`VITE_OAUTH_REDIRECT_URI` callback (works in dev at localhost:1420). A
production build needs `@tauri-apps/plugin-opener` + a deep-link or hosted
callback page to return the code to the app.
