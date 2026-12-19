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

## Status

Scaffold: Today (4 boxes), Sync (integrations grid, OAuth coming soon),
Settings. No accounts are linked yet; Connect buttons are honest placeholders.
