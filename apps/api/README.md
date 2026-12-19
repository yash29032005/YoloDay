# YoloDay API

Profile storage service. Node + TypeScript + Express.

Stores profile name, language (`en`/`hi`), theme (`cream`/`ink`), and
settings toggles. Each profile gets a device token at creation; the app
sends it as `x-device-token` on every later request. No passwords.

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

Environment: `PORT` (default `4000`).

## API

| Method | Path              | Auth            | Body / notes                                   |
| ------ | ----------------- | --------------- | ---------------------------------------------- |
| GET    | `/health`         | —               | `{ ok: true }`                                 |
| POST   | `/api/profile`    | —               | `{ name, language?, theme?, settings? }` → `201 { profile, deviceToken }` |
| GET    | `/api/profile/:id`| `x-device-token`| → `{ profile }`                                |
| PUT    | `/api/profile/:id`| `x-device-token`| Partial `{ name?, language?, theme?, settings? }` |
| DELETE | `/api/profile/:id`| `x-device-token`| → `204`                                        |

`deviceToken` is returned **only** on create. Store it on the device
(AsyncStorage / secure storage) and send it as the `x-device-token` header.

Settings toggles: `autoUpdateWallpaper`, `widget`, `screensaver`,
`morningSummary`, `taskReminders` (all boolean).

Errors: `400` validation, `401` missing/invalid token, `404` not found —
JSON `{ error: "..." }`.

Example:

```bash
curl -X POST localhost:4000/api/profile \
  -H 'Content-Type: application/json' \
  -d '{"name":"Yash","language":"hi","theme":"ink"}'

curl localhost:4000/api/profile/<id> -H 'x-device-token: <token>'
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
