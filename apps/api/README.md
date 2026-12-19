# YoloDay API

Profile storage service. Node + TypeScript + Express.

Each profile gets a device token at creation; only its SHA-256 hash is
stored, and the app sends the raw token as `x-device-token` on every
later request. No passwords.

## Profile schema

```jsonc
{
  "id": "uuid",
  "name": "Yash",                    // 1-60 chars, required
  "email": "yash@example.com",       // optional, validated, nullable
  "avatarUrl": "https://…/duck.png", // optional http(s) URL, nullable
  "language": "en",                  // "en" | "hi"
  "theme": "cream",                  // "cream" | "ink"
  "timezone": "Asia/Kolkata",        // IANA timezone
  "settings": {
    "autoUpdateWallpaper": true,
    "widget": true,
    "screensaver": false,
    "morningSummary": true,
    "taskReminders": true,
    "morningSummaryTime": "08:00",   // "HH:MM" 24-hour
    "weekStartsOn": "monday"         // "monday" | "sunday"
  },
  "entitlement": {                   // pay-once lifetime unlock
    "lifetime": false,
    "purchasedAt": null,             // ISO date or null
    "source": null                   // "play" | "appstore" | "manual" | null
  },
  "devices": [
    { "id": "uuid", "platform": "android", "name": "Pixel 8", "lastSeenAt": "…" }
    // platform: "android" | "ios" | "desktop" | "web"
  ],
  "createdAt": "…", "updatedAt": "…", "lastSeenAt": "…"
}
```

Defaults on create: `language: "en"`, `theme: "cream"`,
`timezone: "Asia/Kolkata"`, settings as above, `entitlement.lifetime: false`,
empty `devices`. Profiles stored before a field existed are filled with
defaults on read (backward compatible).

> **Entitlement note:** `entitlement` is currently updatable via `PUT`
> for development. Before launch, restrict it to a server-side purchase
> verification flow (Play/App Store receipt check) so clients cannot
> grant themselves lifetime access.

## Run

```bash
npm install
npm run dev     # tsx watch, http://localhost:4000
```

Production:

```bash
npm run build
npm start
```

Environment: `PORT` (default `4000`). See `.env.example`.

## API

| Method | Path                        | Auth             | Body / notes |
| ------ | --------------------------- | ---------------- | ------------ |
| GET    | `/health`                   | —                | `{ ok: true }` |
| POST   | `/api/profile`              | —                | `{ name, email?, avatarUrl?, language?, theme?, timezone?, settings?, entitlement? }` → `201 { profile, deviceToken }` |
| GET    | `/api/profile/:id`          | `x-device-token` | → `{ profile }` |
| PUT    | `/api/profile/:id`          | `x-device-token` | Partial update; `settings`/`entitlement` deep-merged |
| POST   | `/api/profile/:id/devices`  | `x-device-token` | `{ id?, platform, name }` register/refresh device → `201 { device, profile }` |
| DELETE | `/api/profile/:id`          | `x-device-token` | → `204` |

`deviceToken` is returned **only** on create. Store it on the device
(AsyncStorage / secure storage) and send it as the `x-device-token`
header. Token material is never included in profile responses.

Register a device once, keep the returned `device.id`, and send it on
later calls to refresh `lastSeenAt` instead of creating duplicates.

Errors: `400` validation (bad email/timezone/time/enum/unknown field),
`401` missing/invalid token, `404` not found — JSON `{ error: "..." }`.

Example:

```bash
curl -X POST localhost:4000/api/profile \
  -H 'Content-Type: application/json' \
  -d '{"name":"Yash","language":"hi","theme":"ink","timezone":"Asia/Kolkata"}'

curl localhost:4000/api/profile/<id> -H 'x-device-token: <token>'

curl -X POST localhost:4000/api/profile/<id>/devices \
  -H 'Content-Type: application/json' -H 'x-device-token: <token>' \
  -d '{"platform":"android","name":"Pixel 8"}'
```

## Storage

MVP: JSON file at `data/profiles.json` (gitignored), atomic writes
(temp file + rename, serialized queue). Fine for early users on one
instance. **Migration path:** swap the load/save functions in
`src/index.ts` for Postgres (Neon/Supabase) when scaling or deploying
multiple instances — route handlers don't change. Note: on Render's
free tier the filesystem is ephemeral, so profiles reset on redeploy
until Postgres lands.

## Deploy (Render)

New Web Service → repo → Root Directory `apps/api`,
Build `npm install && npm run build`, Start `npm start`.
Render sets `PORT` automatically.
