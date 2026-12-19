# YoloDay API

Production auth / entitlement / payments / sync service.
Node + TypeScript + Express, no auth/payment SDK dependencies
(JWT HS256, Brevo and Razorpay are plain HTTPS + HMAC via Node crypto).

**Model:** login first (email code, Google, or GitHub) → JWT →
client checks `entitlement.lifetime` via `GET /api/me` → unpaid users
are redirected to the website pricing page → ₹99 lifetime via Razorpay
(account-wise, not per-app; pay-first, no trial) → max **1 mobile +
1 desktop** device per account → tasks/profile sync through this API.

## Run

```bash
npm install
npm run dev     # tsx watch, http://localhost:4000
npm run build && npm start   # production
npm run build && npm run smoke  # dev smoke test (scratch data dir, test secrets)
```

Environment: see `.env.example` for the full list
(`PORT`, `NODE_ENV`, `JWT_SECRET`, `BREVO_API_KEY`, `EMAIL_FROM`,
`GOOGLE_CLIENT_ID/SECRET`, `GITHUB_CLIENT_ID/SECRET`,
`RAZORPAY_KEY_ID/SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `WEB_URL`,
optional `DATA_DIR`).

Dev zero-config: with no `BREVO_API_KEY` and `NODE_ENV != production`,
email-code requests return the code as `devCode` in the response (and
log it) instead of sending email; with no `JWT_SECRET` an insecure dev
fallback secret is used with a startup warning. Both are hard-disabled
in production (503s, never a leaked code).

## Auth

All auth endpoints return `{ token, user, entitlement, devices, isNewUser }`.
Send the JWT (HS256, 30-day expiry) as `Authorization: Bearer <token>`.

| Method | Path | Body / notes |
| ------ | ---- | ------------ |
| POST | `/api/auth/email/request` | `{ email }` → `{ ok, expiresInSeconds: 600 }` (+ `devCode` in dev only). 6-digit code emailed via Brevo HTTPS API; stored hashed (SHA-256), 10-min expiry, 5 verify attempts, rate-limited per email (5/hr) and IP (20/hr) → `429 RATE_LIMITED`. |
| POST | `/api/auth/email/verify` | `{ email, code, name? }` → auth response. Errors: `401 INVALID_CODE`, `401 CODE_EXPIRED`, `429 TOO_MANY_ATTEMPTS`. Creates the account on first login. |
| POST | `/api/auth/google` | `{ code, redirectUri }` — server exchanges the code at `oauth2.googleapis.com/token`, reads userinfo, upserts by Google id then verified email. |
| POST | `/api/auth/github` | `{ code, redirectUri? }` — exchanges at `github.com/login/oauth/access_token`, reads `/user` + `/user/emails`, upserts by GitHub id then **verified** email (request `user:email` scope). |

Unconfigured providers return `503` (`EMAIL_NOT_CONFIGURED`,
`GOOGLE_NOT_CONFIGURED`, `GITHUB_NOT_CONFIGURED`,
`AUTH_NOT_CONFIGURED` when `JWT_SECRET` is missing in production).

### OAuth redirect URIs to register

The client runs the OAuth consent flow and passes the resulting
authorization `code` to this API; register every client's redirect URI
with the provider, and pass the exact same `redirectUri` to
`/api/auth/google`:

- Google Cloud Console → OAuth client → Authorized redirect URIs, e.g.
  `https://yoloday.onrender.com/auth/google/callback` (web) and the
  mobile deep link `yoloday://auth/google` (or the Expo auth-session
  proxy URI during development).
- GitHub OAuth App → Authorization callback URL, e.g.
  `https://yoloday.onrender.com/auth/github/callback` (web) /
  `yoloday://auth/github` (mobile). One callback URL per GitHub OAuth
  app — create separate apps for web and mobile if both are needed.

## Account, devices, sync

| Method | Path | Auth | Body / notes |
| ------ | ---- | ---- | ------------ |
| GET | `/health` | — | `{ ok, service, version, auth: {email, google, github}, payments }` |
| GET | `/api/me` | Bearer | `{ user, entitlement, devices }` |
| PUT | `/api/me` | Bearer | Profile sync: `{ name?, avatarUrl?, language?, theme?, timezone?, settings? }`. Email/entitlement are not client-settable. |
| GET | `/api/devices` | Bearer | `{ devices }` |
| POST | `/api/devices` | Bearer | `{ id, platform: "mobile"\|"desktop", name, replace? }` → `201 { device, devices }`. A different device of the same platform → `409 { code: "DEVICE_LIMIT", existing }`; resend with `replace: true` to switch. Same `id` refreshes `lastSeenAt`. |
| DELETE | `/api/devices/:id` | Bearer | → `{ devices }` |
| GET | `/api/tasks` | Bearer | `{ tasks, updatedAt }` (`updatedAt: null` before first sync) |
| PUT | `/api/tasks` | Bearer | `{ tasks, updatedAt }` last-write-wins: a write older than the stored `updatedAt` returns the stored copy with `conflict: true` (200); otherwise stores and returns `conflict: false`. Task objects are client-schema-owned (array of objects, max 5000). |

## Payments (Razorpay, ₹99 lifetime)

| Method | Path | Auth | Body / notes |
| ------ | ---- | ---- | ------------ |
| POST | `/api/payments/razorpay/order` | Bearer | Creates a 9900-paise INR order (amount fixed server-side, `notes.userId` set) → `201 { order: {id, amount, currency, status}, keyId, amount, currency }`. `keyId` is the public key for Razorpay Checkout. Already lifetime → `409 ALREADY_LIFETIME`; keys missing → `503 PAYMENTS_NOT_CONFIGURED` (no mock/fake orders, ever). |
| POST | `/api/payments/razorpay/verify` | Bearer | `{ razorpay_order_id, razorpay_payment_id, razorpay_signature }` — verifies HMAC-SHA256(`order_id\|payment_id`, key secret), marks lifetime (`source: "razorpay"`). Known orders must belong to the caller; a payment already claimed by another account is rejected (replay protection). |
| POST | `/api/payments/razorpay/webhook` | signature | Raw-body `x-razorpay-signature` verified against `RAZORPAY_WEBHOOK_SECRET`. `payment.captured` / `order.paid` credit `notes.userId`. Point the Razorpay dashboard webhook at `https://<api-host>/api/payments/razorpay/webhook` with those two events. |

Signature helpers are exported for tests from `src/razorpay.ts`
(`verifyRazorpayCheckoutSignature`, `verifyRazorpayWebhookSignature`,
re-exported from `src/app.ts`).

## User schema

```jsonc
{
  "id": "uuid",
  "email": "yash@example.com",       // lowercased; null only for legacy profiles
  "name": "Yash",
  "avatarUrl": "https://…/duck.png", // nullable
  "googleId": null, "githubId": null,
  "language": "en",                  // "en" | "hi"
  "theme": "cream",                  // "cream" | "ink" (legacy field)
  "timezone": "Asia/Kolkata",        // IANA timezone
  "settings": {
    "autoUpdateWallpaper": true, "widget": true, "screensaver": false,
    "morningSummary": true, "taskReminders": true,
    "morningSummaryTime": "08:00",   // "HH:MM" 24-hour
    "weekStartsOn": "monday"         // "monday" | "sunday"
  },
  "entitlement": {                   // granted ONLY by verified payment
    "lifetime": false,
    "purchasedAt": null,             // ISO date or null
    "source": null                   // "razorpay" | "play" | "appstore" | "manual" | null
  },
  "devices": [
    { "id": "client-device-id", "platform": "mobile", "name": "Pixel 8", "lastSeenAt": "…" }
    // platform: "mobile" | "desktop" — max one of each
  ],
  "createdAt": "…", "updatedAt": "…", "lastSeenAt": "…"
}
```

Errors are JSON `{ error, code }` with `400` validation, `401`
unauthenticated, `403`, `404`, `409` conflicts (`DEVICE_LIMIT`,
`EMAIL_TAKEN`, `ALREADY_LIFETIME`, `PAYMENT_ALREADY_CLAIMED`), `429`
rate limits, `502` provider failures, `503` not-configured.

Example flow:

```bash
curl -X POST localhost:4000/api/auth/email/request \
  -H 'Content-Type: application/json' -d '{"email":"yash@example.com"}'
# dev only: response includes devCode
curl -X POST localhost:4000/api/auth/email/verify \
  -H 'Content-Type: application/json' \
  -d '{"email":"yash@example.com","code":"123456"}'   # -> { token, ... }
curl localhost:4000/api/me -H 'Authorization: Bearer <token>'
curl -X POST localhost:4000/api/payments/razorpay/order \
  -H 'Authorization: Bearer <token>' -H 'Content-Type: application/json' -d '{}'
```

## Legacy profile API

`POST /api/profile`, `GET|PUT|DELETE /api/profile/:id`,
`POST /api/profile/:id/devices` (auth: `x-device-token`, or a Bearer
JWT for the same account) keep working on the same user store for
existing clients. Changes from the MVP:

- Profiles **are** users now (`data/users.json`); a legacy
  `data/profiles.json` is migrated automatically on first boot
  (device platforms `android`/`ios` → `mobile`, `web` → `desktop`)
  and left on disk as a backup.
- `entitlement` is **no longer client-settable** (400) — it is granted
  only by verified Razorpay payment/webhook.
- Creating/updating a profile with an email that belongs to another
  account → `409 EMAIL_TAKEN` (log in instead).
- The 1-mobile + 1-desktop device limit applies here too
  (`409 DEVICE_LIMIT`, send `replace: true` to switch).

## Storage

JSON files in `data/` (gitignored; override with `DATA_DIR`), atomic
writes (temp file + rename, serialized queue), in-memory cache:

- `users.json` — accounts
- `tasks.json` — `{ [userId]: { tasks, updatedAt } }`
- `orders.json` — Razorpay orders + claimed payments

Email codes and rate limits are in-memory. Fine for early users on
**one instance**. Migration path: swap the load/save functions in
`src/store.ts` for Postgres (Neon/Supabase) and codes/rate-limits for
Redis when scaling or deploying multiple instances — route handlers
don't change. Note: on Render's free tier the filesystem is ephemeral,
so data resets on redeploy until a persistent disk / Postgres lands —
attach a disk and set `DATA_DIR` to it, or move to Postgres before
taking real payments.

## Deploy (Render)

New Web Service → repo → Root Directory `apps/api`,
Build `npm install && npm run build`, Start `npm start`.
Render sets `PORT` automatically. Set every variable from
`.env.example` in the Environment tab, including
`NODE_ENV=production`, a strong `JWT_SECRET`, the Brevo sender,
OAuth credentials, Razorpay keys + webhook secret, and
`WEB_URL=https://yoloday.onrender.com` (restricts browser CORS;
native apps send no Origin and are unaffected).
