# YoloDay

Your day, on your lock screen.

Android-first day planner for India. Tasks live on your lock screen, widget, and screensaver — with a duck.

**Pricing: ₹99 lifetime, paid once.** Account-wise (not per app install):
1 mobile + 1 laptop per account. Pay-first, no trial, no subscription.
Login first, then entitlement is checked; unpaid accounts are sent to the
website pricing page.

## Architecture

TypeScript everywhere, one monorepo.

```
apps/mobile    React Native + Expo (Android-first; iOS later via EAS cloud build)
               Minimal single Today screen. Native Kotlin only for
               screensaver (DreamService), widgets, wallpaper.
apps/web       Astro + Tailwind. Marketing site + /pricing checkout.
               Currently https://yoloday.onrender.com
apps/desktop   Tauri 2 + React (Linux/macOS/Windows).
               Seven integrations work: Google Calendar, Jira, Slack,
               Notion, Confluence, GitHub and GitLab
               (GitHub/GitLab/Confluence = "needs you" tasks: reviews,
               changes requested, failed CI/pipelines, assigned
               issues/tasks, mentions, watched updates). Outlook sync
               is built but coming soon until its server env is set.
apps/api       Node + TypeScript + Express. Auth, entitlement, payments,
               task/profile sync.
packages/shared  Theme + shared types.
```

Colours (fixed, no theme setting): black `#0A0A0A`, light black `#1C1C1C`,
light yellow `#F7D774`, white `#FFFFFF`. Language: English / Hindi.

### Auth + payment flow

1. User signs in (Google, GitHub, or email 6-digit code via Brevo).
   API issues a JWT.
2. API checks entitlement for the account. If unpaid → redirect to
   `https://yoloday.onrender.com/pricing` (email-code login is inline
   there; a `?token=<jwt>` hand-off from an app is also accepted and
   scrubbed from the URL).
3. Web pricing page creates a Razorpay order, opens Razorpay Checkout,
   then asks the API to verify the signature. The Razorpay webhook is the
   backstop if the browser closes mid-payment.
4. On success the account gets lifetime entitlement, usable on
   1 mobile + 1 laptop. A third device must replace an existing one.

API contract used by the web pricing page:

| Method | Path | Auth | Body → response |
| ------ | ---- | ---- | --------------- |
| POST | `/api/auth/email/request` | — | `{ email }` → sends 6-digit code |
| POST | `/api/auth/email/verify` | — | `{ email, code }` → `{ token, user }` |
| POST | `/api/payments/razorpay/order` | JWT | `{}` → `{ order: { id, amount, currency }, keyId? }` (amount 9900 paise) |
| POST | `/api/payments/razorpay/verify` | JWT | `{ razorpay_order_id, razorpay_payment_id, razorpay_signature }` → grants lifetime |
| POST | `/api/payments/razorpay/webhook` | Razorpay signature | `payment.captured` / `order.paid` events |

## Run locally

```bash
# Website        http://localhost:4321
cd apps/web && npm install && npm run dev

# API            http://localhost:4000
cd apps/api && npm install && npm run dev

# App (Android)
cd apps/mobile && npm install && npx expo start --android

# Desktop        http://localhost:1420 (frontend only)
cd apps/desktop && npm install && npm run tauri dev
```

## Production setup

### Environment variables

Secrets live only on the API. Anything prefixed `PUBLIC_`, `EXPO_PUBLIC_`,
or `VITE_` is shipped to clients — never put a secret there (the Razorpay
*key id* is publishable; the key *secret* is not).

**API — Render web service (`apps/api`)**

| Variable | Purpose |
| -------- | ------- |
| `PORT` | Set automatically by Render. |
| `NODE_ENV` | `production` |
| `JWT_SECRET` | Long random string; signs session JWTs. Rotating it logs everyone out. |
| `DATABASE_URL` | Persistent store for users/entitlement/tasks. Required before taking payments — Render's free filesystem is ephemeral, so entitlement must not live only in a local JSON file. |
| `BREVO_API_KEY` | Brevo HTTPS API key for email login codes. Use the API, not SMTP: Render free services block outbound SMTP ports. |
| `EMAIL_FROM` | Verified Brevo sender, e.g. `YoloDay <you@example.com>`. Must match a sender/domain verified in Brevo or sends fail with "valid sender email required". |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Google OAuth (web application type). |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | GitHub OAuth app (sign-in only). |
| `INTEGRATION_ENCRYPTION_KEY` + per-provider pairs | Sync integrations (Google Calendar/Jira/Slack/Notion/Confluence/GitHub/GitLab work; Outlook built but coming soon until `OUTLOOK_CLIENT_ID` / `OUTLOOK_CLIENT_SECRET` are set). GitHub reuses the sign-in OAuth app unless optional `GITHUB_INTEGRATION_CLIENT_ID` / `GITHUB_INTEGRATION_CLIENT_SECRET` are set for a dedicated app. GitLab: `GITLAB_CLIENT_ID` / `GITLAB_CLIENT_SECRET` (+ optional `GITLAB_BASE_URL` for self-managed). Full provider table + setup: `apps/api/README.md` → Sync integrations. |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` | Razorpay live keys (test keys until launch). Secret stays server-side. |
| `RAZORPAY_WEBHOOK_SECRET` | Secret set on the Razorpay webhook; API verifies webhook signatures with it. |
| `API_BASE_URL` | Public API origin, e.g. `https://yoloday-api.onrender.com` (no trailing slash). Used to build OAuth redirect URIs — must be a full URL, not a port. |
| `WEB_URL` | Public website origin, e.g. `https://yoloday.onrender.com`. Used for post-login/payment redirects and CORS. |

**Web — Render static site (`apps/web`, build-time)**

| Variable | Purpose |
| -------- | ------- |
| `PUBLIC_API_URL` | API origin, e.g. `https://yoloday-api.onrender.com`. Without it `/pricing` shows "checkout isn't live yet" and takes no payment. |
| `PUBLIC_RAZORPAY_KEY_ID` | Publishable Razorpay key id (`rzp_live_…`). If unset, the pricing page falls back to a `keyId` returned by the order endpoint. |

**Mobile — Expo / EAS (`apps/mobile`, build-time)**

| Variable | Purpose |
| -------- | ------- |
| `EXPO_PUBLIC_API_URL` | API origin baked into the build. Set per EAS environment/profile; a localhost value only works on a dev machine. |

**Desktop — Tauri/Vite (`apps/desktop`, build-time)**

| Variable | Purpose |
| -------- | ------- |
| `VITE_API_URL` | API origin baked into the desktop build. |

### OAuth redirect URIs to register

Register the exact URIs the clients use (Google is strict about matching):

| Client | Redirect URI |
| ------ | ------------ |
| API (Google + GitHub consoles) | `https://<api-host>/api/auth/google/callback` and `https://<api-host>/api/auth/github/callback` |
| API integrations (per provider app) | `https://<api-host>/api/integrations/<provider>/callback` — e.g. `…/github/callback`, `…/gitlab/callback` (see `apps/api/README.md`) |
| Mobile (Expo scheme `yoloday`) | `yoloday://auth/callback` — plus the `exp://…` URI Expo prints during development, if testing OAuth in Expo Go |
| Desktop (Tauri dev / loopback) | `http://localhost:1420/auth/callback` |
| Web pricing | `https://yoloday.onrender.com/pricing` (add `http://localhost:4321/pricing` for local web dev) |

### Razorpay

- Webhook URL: `https://<api-host>/api/payments/razorpay/webhook`
  Subscribe to `payment.captured` (and `order.paid` if used); set the
  webhook secret to `RAZORPAY_WEBHOOK_SECRET`. Verify the
  `x-razorpay-signature` header server-side before granting entitlement.
- Checkout is loaded from `https://checkout.razorpay.com/v1/checkout.js`
  on `/pricing`; order amount is created server-side (₹99 = 9900 paise),
  never trusted from the client.
- Test end-to-end with Razorpay test keys + test UPI/card before swapping
  in live keys on both the API (`RAZORPAY_KEY_ID`) and web
  (`PUBLIC_RAZORPAY_KEY_ID`) — they must be the same key id.

### Brevo

- Verify the sender address (or domain with DKIM) in Brevo first;
  `EMAIL_FROM` must use that exact verified sender.
- Same Brevo account as CodeTogether is fine; use a YoloDay sender name.
- Email codes are 6 digits, short-lived, and rate-limited per email/IP.

### Deploy order

1. **API first** (Render web service, root `apps/api`,
   build `npm install && npm run build`, start `npm start`).
   Set all API env vars; confirm `GET /health` is green.
2. **Register callbacks** using the real API host: Google/GitHub OAuth
   redirect URIs and the Razorpay webhook (above).
3. **Web** (Render static site, root `apps/web`,
   build `npm install && npm run build`, publish `dist`).
   Set `PUBLIC_API_URL` + `PUBLIC_RAZORPAY_KEY_ID` *before* building —
   Astro inlines them at build time, so changing them needs a redeploy.
4. **Mobile** via EAS: set `EXPO_PUBLIC_API_URL` for the profile, then
   `eas build --profile preview` (APK for testing) /
   `--profile production` (AAB for Play). iOS later: same code, EAS cloud
   build + Apple Developer account ($99/yr) + TestFlight.
5. **Desktop** via Tauri: `npm run tauri build` per OS (or CI runners for
   macOS/Windows installers), with `VITE_API_URL` set at build time.
6. **Smoke test the money path**: email-code login on `/pricing` →
   Razorpay test payment → "Lifetime unlocked — open app" → sign in on
   mobile + laptop → confirm a third device is refused/replaces one.

## Pricing

₹99 lifetime, once, per account. 1 mobile + 1 laptop. Pay-first, no trial.
