# YoloDay Mobile

Expo SDK 58 / React Native app (Android-first). Bottom tabs
(Today / Calendar / Notes / Settings), each with a native stack, live in
`src/navigation/RootNavigator.tsx`; Tags, Profile, Language, lock preview,
privacy/help and integration detail are under the Settings stack. Theme
tokens (colour, type, spacing, radii) live in `src/theme.ts`. The Android
native bridge lives in `src/native.ts`. Adding native libraries
(navigation, gesture-handler, reanimated, haptics, bottom-sheet) requires
an EAS rebuild + reinstall; JS-only changes reload via Metro.

Tasks use the shared model `{id, title, done, date:'YYYY-MM-DD', tags,
createdAt, source?, externalId?}` (legacy `box` tasks migrate to
`tags:[box]`, `date=today`). The main screen is a calendar: Day view by
default, with Week/Month views, add-to-selected-date, tap-to-edit (tags
live in the task detail, never on the day list), and long-press to move a
task to another day via date chips. Sync integrations (Google Calendar,
Jira, Slack, Notion, Confluence, GitHub, GitLab; Outlook coming soon) live in
Settings and call `/api/integrations`.

## Wallpaper, widget & screensaver need a real build

The lock-screen wallpaper, home-screen widget, and screensaver are native
Android features (`NativeModules.YoloDayNative`). They are **not available
in Expo Go** — in Expo Go the Settings buttons are disabled and the app
shows "Needs YoloDay dev/production build — not available in Expo Go".
Everything else (tasks, login, sync) works in Expo Go as usual.

Build a development client once, then iterate against it:

```bash
cd apps/mobile
npm install
npx expo install expo-dev-client   # required by the development profile
eas build --profile development --platform android
```

Install the resulting APK on the phone, then start the dev server and open
the YoloDay dev build (not Expo Go):

```bash
npx expo start --dev-client
```

The `preview` (internal APK) and `production` (app bundle) EAS profiles
also include the native module; only Expo Go lacks it. Rebuild the dev
client whenever native code or `app.json` plugins change — JS-only changes
reload over the dev server.

## Enabling each surface

Sign in and unlock Lifetime first; wallpaper/widget updates only run for a
signed-in Lifetime account.

- **Lock-screen wallpaper** — In the app: Settings > Lock screen >
  "Set lock screen wallpaper now" (or "Set home + lock wallpaper" for
  both). With "Auto-update wallpaper" on, the lock wallpaper regenerates
  automatically (debounced) whenever tasks change. The wallpaper is an
  image, so tasks can't be ticked on it — use the app, widget, or
  screensaver.
- **Widget** — Long-press the home screen > Widgets > YoloDay, then place
  it. With the Widget toggle on in Settings, it refreshes whenever tasks
  change. Turning the toggle off blanks a placed widget's task list
  (it does not remove the widget itself; remove it from the home screen
  manually).
- **Screensaver** — One toggle in Settings > Lock screen. Turning it on
  opens Android's screen saver settings: select YoloDay there (and set
  it to start while charging; menu names vary by phone brand). Turning
  it off opens the same settings: turn the screen saver off or select
  None. Whenever Android has YoloDay selected, the screensaver shows
  your day — there is no separate in-app gate.

## Background sync (app suspended / killed)

Foreground updates are realtime (SSE). When Android suspends or kills the
app, JS stops running, so a native WorkManager worker takes over: JS
stores the session token + lock-screen toggles in app-private native
prefs on login, app start, and every foreground while signed in (so a
config cleared after a rejected token, or lost to a reinstall, heals
itself; cleared with the stored tasks on logout), and the worker pulls
`GET /api/tasks`, then refreshes the widget/screensaver data and
regenerates the lock wallpaper if those toggles are on.

Honest latency:

- **App foreground/background-alive:** ~0.5–2s (SSE).
- **App suspended/killed:** WorkManager periodic work has a **15-minute
  floor** and is batched further by Doze/app standby and OEM battery
  rules, so expect minutes, not seconds. A one-time pull is also queued
  when the app backgrounds and when toggles change.
- **Instant while killed** needs FCM push (server data message on task
  change → app enqueues the same one-time worker). That is the planned
  next step; it is not implemented yet, and no foreground service is
  used (Play-policy safe).

## OEM battery / autostart notes

Aggressive battery management on some brands can delay widget refreshes or
stop the screensaver from starting. If updates look stale:

- Allow YoloDay to run unrestricted: phone Settings > Apps > YoloDay >
  Battery > Unrestricted (wording varies).
- Xiaomi / Redmi / Poco (MIUI/HyperOS): also enable Autostart for YoloDay
  and set Battery saver to "No restrictions".
- Samsung: Settings > Battery > Background usage limits — make sure
  YoloDay is not in "Sleeping apps" / "Deep sleeping apps".
- Oppo / Realme / Vivo: allow Auto-launch / background running for
  YoloDay in the battery or app-management settings.
- If a widget still looks stale, remove and re-add it once after changing
  these settings.

## Native contract (JS side)

`src/native.ts` wraps the native module and never throws:

- `isNativeAvailable()` — true only in a dev/production Android build.
- `setLockScreenWallpaper(tasks, options?)` / `setWallpaper(tasks, target, options?)`
  with `target: 'lock' | 'home' | 'both'`.
- `updateWidget(tasks, options?)`.
- `setBackgroundSyncConfig(config)` / `clearBackgroundSyncConfig()` /
  `requestBackgroundSync()` — WorkManager background pull (see above).
- All return `Promise<{ ok: boolean; code?: 'unavailable' | 'native-error'; error?: string }>`.

Payload sent to native is
`JSON.stringify({ dateLabel, date: 'YYYY-MM-DD', tasks: [string] })` —
today's tasks (done included, ticked and dimmed), one flat list with
no box/tag headings and coloured tag chips like the app. The
Kotlin side still parses the legacy boxes payload (flattened) and the
server task-object shape, filtering to today by `date`.
