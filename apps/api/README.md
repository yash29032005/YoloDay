# YoloDay API

Production auth / entitlement / payments / sync service, plus
Google Calendar + Jira + Notion + GitHub + GitLab + Confluence sync
integrations, plus Outlook (built, coming soon until its env is set;
Slack slash command, no sync).
Node + TypeScript + Express, no auth/payment SDK dependencies
(JWT HS256, Brevo and Razorpay are plain HTTPS + HMAC via Node crypto).

**Model:** login first (email+password, Google/GitHub OAuth bounce,
or legacy email code) → JWT →
client checks `entitlement.lifetime` via `GET /api/me` → unpaid users
are redirected to the website pricing page → ₹99 lifetime via Razorpay
(account-wise, not per-app; pay-first, no trial) → max **1 mobile +
1 desktop** device per account → tasks/profile sync through this API.


## Code structure

```
src/
  index.ts          entry: DB connect, listen, sync scheduler
  app.ts            Express app composition
  routes/           mount order (raw-body routes before parsers)
  controllers/      HTTP handlers per domain (auth, tasks, integrations, …)
  middleware/       auth (JWT), CORS, 404/error handling
  models/           schemas + normalization + store (Mongo/JSON)
  services/         auth, payments, integrations, sync, webhook, Slack
  config/           env/URLs, Mongo connection
  utils/            validation, HTTP helpers, result page
```

## Run

```bash
npm install
npm run dev     # tsx watch, http://localhost:4000
npm run build && npm start   # production
npm run build && npm run smoke  # dev smoke test (scratch data dir, test secrets)
```

Environment: see `.env.example` for the full list
(`PORT`, `NODE_ENV`, `API_PUBLIC_URL`, `JWT_SECRET`, `BREVO_API_KEY`,
`EMAIL_FROM`, `GOOGLE_CLIENT_ID/SECRET`, `GITHUB_CLIENT_ID/SECRET`,
`RAZORPAY_KEY_ID/SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `WEB_URL`,
`INTEGRATION_ENCRYPTION_KEY` + per-provider integration client
id/secret pairs — incl. optional `GITHUB_INTEGRATION_CLIENT_ID` /
`GITHUB_INTEGRATION_CLIENT_SECRET` (unset = GitHub integration reuses
the sign-in app), optional `CONFLUENCE_CLIENT_ID` /
`CONFLUENCE_CLIENT_SECRET` (unset = Confluence reuses the Jira
Atlassian app), `GITLAB_CLIENT_ID` /
`GITLAB_CLIENT_SECRET` (+ optional `GITLAB_BASE_URL` for
self-managed GitLab), `OUTLOOK_CLIENT_ID` / `OUTLOOK_CLIENT_SECRET`
— optional `DATA_DIR`, `JIRA_SLA_FIELD_ID`,
`SYNC_INTERVAL_MINUTES`, `REDIS_URL`).

Dev zero-config: with no `BREVO_API_KEY` and `NODE_ENV != production`,
email-code requests (signup/reset/login) return the code as `devCode`
and password-reset-link requests return the token as `devResetToken`
in the response (and log it) instead of sending email; with no
`JWT_SECRET` an insecure dev fallback secret is used with a startup
warning. Both are hard-disabled in production (never a leaked
code/token).

## Auth

Successful auth returns
`{ token, user, entitlement, devices, isNewUser }` (`user` includes
`emailVerified` and `hasPassword`, never the password hash). Send the
JWT (HS256, 30-day expiry) as `Authorization: Bearer <token>`.

| Method | Path | Body / notes |
| ------ | ---- | ------------ |
| POST | `/api/auth/signup` | `{ name, email, password }` (password 8-128 chars) → `{ ok, email, expiresInSeconds: 600 }` (+ `devCode` in dev only). Stores a pending signup (scrypt-hashed password) and emails a 6-digit verification code via Brevo. Existing verified password account → `409 EMAIL_TAKEN`. An existing passwordless account (legacy code/OAuth) gets the password attached on verify. |
| POST | `/api/auth/signup/verify` | `{ email, code }` → auth response; creates/activates the account with `emailVerified: true`. Errors: `401 INVALID_CODE`, `401 CODE_EXPIRED`, `429 TOO_MANY_ATTEMPTS`. |
| POST | `/api/auth/signin` | `{ email, password }` → auth response. Wrong email/password → generic `401 INVALID_CREDENTIALS`. Account exists but has no password (legacy code/OAuth-only) → `401 PASSWORD_NOT_SET` (use forgot/reset to set one). |
| POST | `/api/auth/password/forgot` | `{ email }` → always `{ ok, expiresInSeconds: 600 }` (no account enumeration; a reset code is emailed only if the account exists). In dev only, `devCode` is returned for existing accounts, so dev responses do reveal existence — never in production. |
| POST | `/api/auth/password/reset` | `{ email, code, password }` → auth response; sets/replaces the password (also how legacy passwordless accounts set their first one). Same code errors as signup verify. |
| POST | `/api/auth/forgot-password` | Reset **link** flow: `{ email }` → always generic `200 { ok, message, expiresInSeconds: 3600 }` (no account enumeration; malformed email → `400 INVALID_EMAIL`, rate limit → `429 RATE_LIMITED`, both identical for known/unknown emails). If the account exists, a Brevo email is sent with link `${WEB_URL}/reset-password?token=…` (`WEB_URL` first origin; default `https://yoloday.onrender.com`). Only the token's SHA-256 hash + 1-hour expiry are stored on the user; a new request replaces the old token. Email send/config failure still returns the generic 200 (logged server-side, token cleared). Dev only (`NODE_ENV != production`, no `BREVO_API_KEY`): response also carries `devResetToken` for existing accounts, so dev responses do reveal existence — never in production. |
| POST | `/api/auth/reset-password` | `{ token, password }` (password 8-128 chars) → `{ ok: true, token, user, entitlement, devices, isNewUser: false }` (auto sign-in; `token` here is the JWT). Single-use: the stored hash is cleared on success (as is any outstanding reset code), and `emailVerified` is set. Invalid/used/missing token → `400 INVALID_RESET_TOKEN`; expired → `400 RESET_TOKEN_EXPIRED` (token cleared); weak password → `400 INVALID_PASSWORD` without burning the link. The website page at `/reset-password?token=…` posts here. |
| POST | `/api/auth/email/request` | Legacy code login: `{ email }` → `{ ok, expiresInSeconds: 600 }` (+ `devCode` in dev only). |
| POST | `/api/auth/email/verify` | Legacy: `{ email, code, name? }` → auth response. Creates the account on first login. |
| GET | `/api/auth/google/start` | OAuth bounce start. Query: `platform=mobile\|desktop` (default `desktop`), `sessionId?`. → `302` to `accounts.google.com` with signed `state` (platform + sessionId + nonce, 10-min expiry). Unconfigured → `503 GOOGLE_NOT_CONFIGURED` (JSON). |
| GET | `/api/auth/github/start` | Same, → `302` to `github.com/login/oauth/authorize` (scope `read:user user:email`). Unconfigured → `503 GITHUB_NOT_CONFIGURED`. |
| GET | `/api/auth/google/callback` | Provider callback (`?code&state` / `?error&state`). Exchanges the code, upserts by Google id then verified email. Mobile → `302 yoloday://auth?token=<jwt>` (error: `yoloday://auth?error=<CODE>`). Desktop/session → completes the auth session and returns a "Signed in — you can close this tab" HTML page. Invalid/expired `state` → `400` HTML error page. |
| GET | `/api/auth/github/callback` | Same; upserts by GitHub id then **verified** email. |
| POST | `/api/auth/session` | `{ platform: "mobile"\|"desktop" }` (default `desktop`) → `{ sessionId, platform, googleUrl, githubUrl, googleConfigured, githubConfigured, expiresInSeconds: 600 }`. Open a start URL in the system browser, then poll. |
| GET | `/api/auth/session/:id` | → `{ status: "pending" }`, `{ status: "complete", token }`, or `{ status: "error", error }`. Complete/error are returned **once**, then the session is consumed; unknown/expired/consumed → `404 SESSION_NOT_FOUND`. |
| POST | `/api/auth/google` | Legacy direct exchange: `{ code, redirectUri }` → auth response (client obtained the code itself). |
| POST | `/api/auth/github` | Legacy direct exchange: `{ code, redirectUri? }` → auth response. |

All 6-digit codes (signup / reset / legacy login, namespaced so they
can't be replayed across purposes) are stored hashed (SHA-256),
expire in 10 minutes, allow 5 verify attempts, and are rate-limited
per email (5/hr) and IP (20/hr) → `429 RATE_LIMITED`; reset-link
requests share those rate limits. Reset-link tokens are 256-bit
random, stored only as a SHA-256 hash + expiry on the user record
(`passwordResetTokenHash` / `passwordResetExpiresAt`, never returned
by the API), expire in 1 hour, and are single-use — completing either
reset flow (link or code) invalidates the other. Passwords are
scrypt-hashed (random salt, params embedded in the stored string).

Unconfigured providers return `503` (`EMAIL_NOT_CONFIGURED`,
`GOOGLE_NOT_CONFIGURED`, `GITHUB_NOT_CONFIGURED`,
`AUTH_NOT_CONFIGURED` when `JWT_SECRET` is missing in production).

### OAuth redirect URIs to register (only these two)

The bounce flow needs exactly **one redirect URI per provider** — the
API callback. No mobile deep link, Expo proxy, or web callback needs
registering; the API routes the result back to the right client
(mobile: `yoloday://auth?token=…` deep link; desktop: auth-session
polling). Set `API_PUBLIC_URL` to this API's public base URL (no
trailing slash) so the callback URIs are stable; if unset they are
derived from the request host/protocol.

- Google Cloud Console → OAuth client → Authorized redirect URIs:
  `https://<api-host>/api/auth/google/callback`
- GitHub OAuth App → Authorization callback URL:
  `https://<api-host>/api/auth/github/callback`

where `<api-host>` is the deployed API host (e.g. the Render service
host), i.e. `${API_PUBLIC_URL}/api/auth/google/callback` and
`${API_PUBLIC_URL}/api/auth/github/callback`.

Desktop flow: `POST /api/auth/session {platform:"desktop"}` → open
`googleUrl`/`githubUrl` in the system browser → poll
`GET /api/auth/session/:id` until `complete` (token returned once).
Mobile flow: open
`${API_PUBLIC_URL}/api/auth/google/start?platform=mobile` (or
`github/start`) in an auth browser session and capture the
`yoloday://auth?token=…` / `?error=…` deep link.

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
| PUT | `/api/tasks` | Bearer | `{ tasks, updatedAt, originDeviceId?, originConnectionId? }` last-write-wins: a write older than the stored `updatedAt` returns the stored copy with `conflict: true` (200, no realtime broadcast); otherwise stores, broadcasts `tasks-updated` to the account's other stream subscribers, and returns `conflict: false`. Tasks use the canonical model `{ id, title, done, date: "YYYY-MM-DD", time: "HH:mm" | null, tags: string[], createdAt: epoch-ms, source?, externalId? }` (`time` is a 24h local start time; `null` = all-day; invalid values normalize to `null`) (max 5000): the API normalizes on read and write — legacy `box` migrates to `tags: [box]` (when tags is empty), missing/invalid `date` becomes today in the user's timezone, ISO `createdAt` becomes epoch ms, unknown fields are dropped, duplicates by `id` or `(source, externalId)` collapse (last wins), and a task without a title is `400 VALIDATION`. Origin ids may also be sent as `x-device-id` / `x-connection-id` headers (body wins); invalid/absent values are ignored, so older clients are unaffected. |
| GET | `/api/notes` | Bearer | `{ notes, updatedAt }` (`updatedAt: null` before first sync) |
| PUT | `/api/notes` | Bearer | `{ notes, updatedAt?, originDeviceId?, originConnectionId? }` — same last-write-wins contract as `PUT /api/tasks` (stale write → stored copy + `conflict: true`, 200, no broadcast; otherwise stores, broadcasts `notes-updated`, returns `conflict: false`). Note model `{ id, title, body, date: "YYYY-MM-DD" \| null, pinned, createdAt: epoch-ms, updatedAt: epoch-ms }` (max 1000): at least one of `title`/`body` must be non-empty (else `400 VALIDATION` naming the index), `title` is trimmed/truncated to 200 chars, `body` truncated to 10000 (otherwise preserved as-is), a missing/invalid `date` normalizes to `null` (never a 400), `pinned` is true only for boolean `true`, ISO timestamps become epoch ms, unknown fields are dropped, duplicates by `id` collapse (last wins). Origin ids/headers as for tasks. |
| GET | `/api/tags` | Bearer | `{ tags, updatedAt }` (`updatedAt: null` before first sync) |
| PUT | `/api/tags` | Bearer | `{ tags, updatedAt?, originDeviceId?, originConnectionId? }` — same last-write-wins contract as `PUT /api/tasks`, broadcasting `tags-updated`. Tag model `{ id, name, color, createdAt: epoch-ms, updatedAt: epoch-ms }` (max 200): `name` is normalized like a task tag (trim, lowercase, strip leading `#`, whitespace → `-`, max 40) and must be non-empty after normalization; `color` must be one of `yellow\|green\|blue\|purple\|pink\|orange\|red\|teal\|gray`; either violation is `400 VALIDATION` naming the index/field (e.g. `tags[1].color …`). ISO timestamps become epoch ms, unknown fields are dropped, duplicates by `id` or by `name` collapse (last wins). **Cascade:** on a successful PUT the previous registry is compared by `id` — a renamed tag (same `id`, new `name`) is renamed on all the account's tasks (deduped on collision), and a deleted tag (`id` gone and the name present under no other `id`) is removed from all tasks; if tasks changed they are persisted with a bumped `updatedAt` and broadcast as `tasks-updated` with this PUT's origin ids. A stale/conflict PUT cascades nothing. Origin ids/headers as for tasks. |
| GET | `/api/tasks/stream` | Bearer **or** `?token=<jwt>` | Realtime SSE channel (see below). Query-token auth exists only here because browser `EventSource` / some React Native SSE clients cannot set headers — prefer the Bearer header where possible, since URLs can be logged. Unauthenticated → `401`; more than 20 open streams per account → `429 TOO_MANY_STREAMS`. |

### Realtime sync (SSE: tasks, notes, tags)

`GET /api/tasks/stream` is the shared realtime channel for tasks,
notes and tags. It keeps the connection open
(`text/event-stream`, `Cache-Control: no-cache`, `X-Accel-Buffering: no`,
`: heartbeat …` comment every 25s). Identify the connection with
`?deviceId=<stable device id>` and optionally
`?connectionId=<per-connection id>` (or the `x-device-id` /
`x-connection-id` headers); if no connection id is given the server
generates one. Events:

```
event: ready
data: {"serverTime":"2026-12-21T07:00:00.000Z","updatedAt":"2026-12-20T10:00:00.000Z","notesUpdatedAt":null,"tagsUpdatedAt":null,"connectionId":"conn-mobile","deviceId":"phone-2"}

event: tasks-updated
data: {"tasks":[…],"updatedAt":"2026-12-20T11:00:00.000Z","originDeviceId":"lap-1","originConnectionId":"conn-desktop"}

event: notes-updated
data: {"notes":[…],"updatedAt":"2026-12-20T17:00:00.000Z","originDeviceId":"lap-1","originConnectionId":"conn-desktop"}

event: tags-updated
data: {"tags":[…],"updatedAt":"2026-12-20T17:30:00.000Z","originDeviceId":"lap-1","originConnectionId":"conn-desktop"}
```

- `ready` is sent on connect; `updatedAt` is the currently stored
  tasks version (`null` before first sync), and `notesUpdatedAt` /
  `tagsUpdatedAt` are the same signal for notes/tags.
  On (re)connect, if one is newer than local state, pull the
  matching `GET` — that covers writes missed while offline. (In a
  connect-time race an update event may arrive just before
  `ready`; compare `updatedAt` either way.)
- `tasks-updated` / `notes-updated` / `tags-updated` are broadcast after every successful non-conflict
  `PUT` of the matching list, to the same account's other
  subscribers. A tags PUT that renames/deletes tags also broadcasts
  the cascaded `tasks-updated` (same origin ids). Each
  carries the full list payload, so clients can apply it directly
  when `updatedAt` is newer than local state (no follow-up GET
  needed; pulling instead is equally valid). `originDeviceId` /
  `originConnectionId` are `null` when the writer didn't send them.
- Echo avoidance: send `originDeviceId` (body) or `x-device-id`
  (header) on every PUT and ignore events whose `originDeviceId` is
  your own device; also send `originConnectionId` / `x-connection-id`
  matching your stream connection and the server skips that exact
  connection entirely.
- Clients should auto-reconnect with backoff on close/error
  (`EventSource` does this natively) and re-check `ready.updatedAt`
  each time. The subscriber registry is in-memory, so realtime
  works on a **single API instance** only (same constraint as email
  codes/auth sessions); scale-out needs a shared pub/sub. No new
  environment variables.

### Tag auto-register

Tasks carry tag names; `GET /api/tags` is the registry that gives
each name a colour. Whenever tasks enter or change server-side —
`PUT /api/tasks`, an integration sync, the Slack `/yoloday` command,
or the generic webhook — any task tag with no registry entry is
auto-registered with a default colour: source tags are fixed
(`calendar` green, `jira` blue, `slack` purple, `notion` gray,
`webhook` orange, `github` teal, `gitlab` orange, `needs-you`
red, `confluence` blue, `outlook` blue), other names get a deterministic colour from the palette by
name hash. Existing entries are never removed or recoloured by
auto-register. When entries are added, the registry `updatedAt` is
bumped and a `tags-updated` event with null origin ids is broadcast
to all of the account's subscribers (it is a server-generated
change, so the writing device applies it too); when nothing is
added, nothing is saved or broadcast. Auto-register never runs as
part of `PUT /api/tags`, so a tag deleted in that request (and
cascaded off tasks) is not resurrected by the same request — it
only comes back if a later task write reintroduces the name.

## Sync integrations

Google Calendar, Jira, Notion, GitHub, GitLab and Confluence sync
work today. Outlook sync is fully implemented too but shown as
coming soon until `OUTLOOK_CLIENT_ID` / `OUTLOOK_CLIENT_SECRET` are
configured (GitHub/GitLab/Confluence/Outlook flagged mail:
"needs you" items — see below).
Slack is a multi-user slash-command integration (below); its
`POST .../sync` returns `501 NOT_IMPLEMENTED` by design.
Nothing fakes success — a provider whose env
is missing reports `not_configured`, and connect/sync return
`503 NOT_CONFIGURED` with `missingEnv: [...]` naming exactly what to
set.

| Method | Path | Auth | Body / notes |
| ------ | ---- | ---- | ------------ |
| GET | `/api/integrations` | Bearer | `{ encryptionConfigured, integrations: [{ provider, name, configured, connected, needsReconnect, implemented, status: "connected"\|"needs_reconnect"\|"not_connected"\|"not_configured", missingEnv, accountLabel, connectedAt, lastSyncAt, lastSyncError, lastSyncApiCalls, options }] }` for all 8 providers (`options` fully defaulted — see below). Tokens are never returned. Poll this after opening an `authUrl` until `connected: true`; if `status` is `"needs_reconnect"` (`needsReconnect: true`), prompt the user to reconnect — the provider revoked the refresh grant. Transient sync failures never set that state. |
| POST | `/api/integrations/:provider/connect` | Bearer | → `{ provider, authUrl, redirectUri, expiresInSeconds: 600 }`. Open `authUrl` in a browser. Missing provider env or `INTEGRATION_ENCRYPTION_KEY` → `503 NOT_CONFIGURED` + `missingEnv` (fail closed: tokens are never stored unencrypted). Unknown provider → `404 UNKNOWN_PROVIDER` + supported list. Aliases: `google`/`calendar`, `microsoft-outlook`. Notion entries also carry `notionDatabaseId`/`notionDatabaseName` (the database picked in Settings, null until picked). |
| GET | `/api/integrations/:provider/callback` | signed `state` | Provider redirect target (register this URI — see below). Exchanges the code, stores tokens encrypted, returns a "Connected — you can close this tab" page (or an error page). State is HMAC-signed, binds account+provider, expires in 10 minutes. |
| DELETE | `/api/integrations/:provider` | Bearer | Disconnect (deletes stored tokens; already-imported tasks stay; options are kept). Idempotent. |
| PUT | `/api/integrations/:provider/options` | Bearer | `{ options: {...partial} }` → `{ ok, provider, options, integration }`. Partial merge; unknown keys dropped; bad boolean/enum/type → `400 INVALID_OPTIONS`. Works before connecting; unknown provider → `404`. |
| GET | `/api/integrations/notion/databases` | Bearer | Databases shared with the Notion connection → `{ databases: [{ id, name }], selectedDatabaseId, selectedDatabaseName }`. Not connected → `409 NOT_CONNECTED`. |
| PUT | `/api/integrations/notion/database` | Bearer | `{ databaseId }` → stores the pick (verified against the live database list; name taken from Notion). Not shared → `409 NOTION_NOT_SHARED`. |
| POST | `/api/integrations/:provider/sync` | Bearer | Imports items as tasks, deduped by `(source, externalId)`; existing imports keep `id`/`done`/`createdAt`, title/date/time/tags follow the source. → `{ ok, provider, imported, updated, skipped, removed, total, counts, tasks, updatedAt, lastSyncAt, providerApiCalls }` (`removed` = pruned imports, GitHub/GitLab/Confluence/Outlook — see below) and broadcasts `tasks-updated` over SSE. Not configured → `503 NOT_CONFIGURED`; Slack → `501 NOT_IMPLEMENTED`; not connected → `409 NOT_CONNECTED`; revoked/invalid refresh grant → `401 NEEDS_RECONNECT` (status becomes `needs_reconnect`); transient provider failure after retries → `502 PROVIDER_UNAVAILABLE` / `429 PROVIDER_RATE_LIMITED` (connection kept, `needsReconnect: false`). |

**Per-user options.** Each status object carries `options`, always
fully defaulted: Jira `{ assignedToMeOnly: true, orderBy:
"sla"|"due"|"updated" = "sla", includeDone: false, projectFilter:
"" }` (comma-separated project keys), Notion `{ includeUndated:
false, includeDone: false }`, Google Calendar `{ rangeDays: 1|7 =
1, includeAllDay: true }` (7 = today + next 6 days, events dated
by event day), Slack `{ defaultTag: "slack", defaultDate:
"today"|"tomorrow" = "today" }`, GitHub and GitLab each
`{ includeReviews: true, includeChangesRequested: true,
includeCi: true, includeAssigned: true, includeMentions: true }`,
Confluence `{ includeAssignedTasks: true, includeMentions: true,
includeWatchedUpdates: true }`, Outlook `{ includeCalendar: true,
includeFlaggedEmails: true, includeAllDay: true }`
(all booleans; turning one off drops that kind on the next sync —
pruned like a resolved item).
`PUT .../options` merges a partial object (strings trimmed/
capped, `defaultTag` normalized like a task tag). Options live in
their own `integrationOptions` collection /
`integration-options.json`, separate from the connection: they can
be set before connecting (Slack link-code members have no
integration record) and survive disconnect. Manual and hourly
syncs share one path, so both honour them; the Slack `/yoloday`
command applies `defaultTag` (replacing the plain `slack` tag,
explicit `#tags` added) and `defaultDate` (an explicit
today/tomorrow word wins).

Token storage: AES-256-GCM (`v1.<iv>.<tag>.<ciphertext>`) in the
`integrations` Mongo collection (unique `userId+provider`) or
`integrations.json` in JSON mode, keyed by
`INTEGRATION_ENCRYPTION_KEY` (32 bytes, hex or base64;
`openssl rand -hex 32`). Rotating the key invalidates stored tokens
— sync then returns `500 INTEGRATION_TOKEN_INVALID` and users
reconnect.

**Sessions persist.** Google is connected with
`access_type=offline` + `prompt=consent`, Jira/Confluence/Outlook
with the `offline_access` scope, GitLab returns a refresh token
(rotating on refresh), and Notion returns a refresh token in its
token response (rotating on refresh) — all stored encrypted with
the access token. A Google/Jira/GitLab/Confluence/Outlook connect
that returns no refresh token fails loudly instead of storing a
session that would die in ~1 hour; Notion is exempt because older public
integrations may return only a long-lived access token. GitHub
OAuth App tokens do not expire and have no refresh token: a
`401` from GitHub on sync means the grant was revoked →
`needs_reconnect`. Sync (manual or scheduled) refreshes an
expired/expiring access token automatically and persists a rotated
refresh token (Atlassian and GitLab rotate every refresh; Google usually
omits it and the stored one is kept) before using the new access
token. Failure rules:

- Network errors and provider `408`/`429`/`5xx` are **transient**:
  retried up to 3 attempts with exponential backoff + jitter
  (`Retry-After` honoured, capped at 15s), then reported as
  `PROVIDER_UNAVAILABLE` / `PROVIDER_RATE_LIMITED`. The account
  stays connected and the next scheduled sync tries again.
- Only a **revoked/invalid refresh grant** (`invalid_grant`, e.g.
  the user removed YoloDay in Google/Atlassian/GitLab settings, or
  revoked the GitHub OAuth App) marks the
  account `needs_reconnect` in `GET /api/integrations`
  (`status: "needs_reconnect"`, `needsReconnect: true`, record and
  tokens kept). Server misconfiguration (`invalid_client`) does
  not. The scheduler skips needs-reconnect accounts until the user
  reconnects; a successful sync or reconnect clears the flag.
- A per-account in-process lock serializes manual vs scheduled
  syncs so concurrent refreshes cannot rotate a grant away.

**Hourly background sync.** Every connected Google Calendar, Jira,
Notion, GitHub, GitLab, Confluence and Outlook account (Notion:
once a database is picked) syncs automatically every
`SYNC_INTERVAL_MINUTES`
(default `60`; `0` disables; under 1 clamps to 1). The first run is
~5 minutes after boot (plus up to 60s jitter), then each interval
with jitter; runs never overlap (a tick during a run is skipped),
accounts sync **sequentially** (rate-limit friendly), and one
account's failure never blocks the rest. Each run logs counts only
— `accounts/ok/failed/needsReconnect/skipped/providerApiCalls/
imported/durationMs`, no ids, emails, or tokens — and `GET /health`
exposes the same summary under `integrations.syncScheduler`.
Render free runs a **single instance**, so this in-process
scheduler is the only runner; it only runs while the instance is
awake (free instances sleep when idle — the next request wakes it
and the boot-delayed run syncs then, so "hourly" is best-effort on
free tier). If you ever run multiple instances, set
`SYNC_INTERVAL_MINUTES=0` on all but one.

**Redis (optional).** With `REDIS_URL` set (e.g. Upstash or Render
Key Value), the AES-256-GCM-encrypted token payload and a status
copy are cached write-through (token TTL = access-token lifetime),
so another instance can adopt a token refreshed elsewhere instead
of refreshing again. Plaintext tokens are never cached, MongoDB
stays the source of truth, and Redis being unset/unreachable/slow
is non-fatal — the API logs once and continues without the cache.
`GET /health` reports `integrations.redisConfigured`.

**Provider API calls per sync (cost estimation).** Every sync
counts its provider HTTP calls (token refresh + data pages +
retries) and returns them as `providerApiCalls` (also stored as
`lastSyncApiCalls` in the status list; scheduled runs sum them in
the log/health summary):

| Provider | Typical | Worst case (no retries) | Notes |
| -------- | ------- | ----------------------- | ----- |
| Google Calendar | 1 (access token still valid, 1 events page) or 2 (refresh + 1 page) | 5 (refresh + 4 pages of 250 events) | Access tokens last ~1h, so at hourly cadence expect the refresh most runs: ~2 calls/user/hour ≈ 48/user/day. |
| Jira | 1 or 2 (same pattern, 1 search page) | 6 (refresh + 5 pages of 100 issues) | ~2 calls/user/hour ≈ 48/user/day at hourly cadence. |
| Notion | 1 or 2 (1 query page; refresh only after a 401) | 11 (refresh + 10 pages of 100 pages) | ~1 call/user/hour ≈ 24/user/day. Database picker list is 1 search call, user-triggered only. |
| GitHub | ~5 + up to 3 per open PR you authored (reviews + PR detail + check-runs; capped at 30 PRs) | ~103 (user + 4 searches × 3 pages + 30 PRs × 3) | No token refresh. Turning off `includeChangesRequested`/`includeCi` removes the per-PR calls. Search API has its own rate limit (30 req/min authenticated) — sequential hourly sync stays well under it. |
| GitLab | ~5 + up to 2 per open MR you authored (reviewers + pipelines; capped at 30 MRs), +1 when the access token refreshes | ~193 (user + 4 lists × 3 pages + 30 MRs × 2 lists × 3 pages) | Access tokens last ~2h, so expect the refresh roughly every other hourly run. Turning off `includeChangesRequested`/`includeCi` removes the per-MR calls. |
| Confluence | 4–5 (current user + 1 tasks page + 2 CQL searches, +1 refresh most hourly runs) | 9 (refresh + user + 3 task pages of 100 + 2 searches × 2 pages of 50) | Turning off a category removes its calls (assigned tasks also removes the current-user call). |
| Outlook | 2–3 (calendarView + flagged messages, +1 refresh most hourly runs) | 7 (refresh + 4 calendar pages of 100 + 2 message pages of 50) | Turning off `includeCalendar`/`includeFlaggedEmails` removes that call. |

Retries on transient failures add at most 2 extra calls per
request. Connect-time calls (Google userinfo / Atlassian
accessible-resources, 1 each) are not part of sync counts. Google
Calendar API and Jira Cloud REST are not billed per call at these
volumes; the counts exist for quota/rate-limit headroom (Google
Calendar default quota is far above ~50 calls/user/day; Jira
rate-limits per app/site, and sequential syncing keeps bursts low).

**Google Calendar sync** reads today's events from the primary
calendar by default (`rangeDays: 7` reads today + the next 6 days,
each event dated by its start day; `includeAllDay: false` skips
all-day events; user's timezone day bounds, recurring events
expanded, cancelled/declined skipped) → tasks `{ date: <event
day>, time: <start HH:mm in the user's timezone, null for all-day
events>, tags: ["calendar"], source: "google-calendar", externalId:
<event id> }`.

**Jira sync** runs JQL built from the user's options — by default
`assignee = currentUser() AND statusCategory != Done ORDER BY due ASC`
(`assignedToMeOnly: false` drops the assignee clause,
`projectFilter` adds `project IN (...)` with keys sanitized to
`[A-Za-z0-9_-]`, `includeDone: true` drops the Done exclusion and
imports done issues as done tasks, `orderBy: "updated"` orders by
updated DESC; `"sla"`/`"due"` order by due ASC) (max 500 issues) → tasks `{ title: "<KEY>: <summary>", date: duedate or today, time: <due/SLA-breach HH:mm when it falls on that date, else null>, tags: ["jira", <priority lowercased>?], source: "jira", externalId: <issue key> }`.
SLA (Jira Service Management): the SLA custom-field id differs per
instance, so set `JIRA_SLA_FIELD_ID=customfield_xxxxx` to read it
exactly; otherwise sync requests `*all` fields and scans
`customfield_*` values for the SLA shape (`ongoingCycle.remainingTime`)
as a best effort. A found SLA adds a tag: `sla-breached`,
`sla-at-risk` (≤4h remaining), or `sla`.

**Notion sync** imports the one database the user picks after
connecting (`GET /api/integrations/notion/databases` lists databases
shared with the connection; `PUT /api/integrations/notion/database`
`{ databaseId }` stores the pick, verified against that live list).
Manual sync before picking returns `409
NOTION_DATABASE_NOT_SELECTED`; the hourly job skips unpicked
accounts; disconnect deletes the record and stops the job. Pages
need a title property and a due/deadline/date property → tasks
`{ date: due date, time: <HH:mm when the date property carries a
time, else null>, tags: ["notion", <Tags multi-select>?], source:
"notion", externalId: <page id> }` (max 1000 pages). Undated,
archived, and done/completed (checkbox or status) pages are
skipped — unless `includeUndated` (undated pages dated today)
and/or `includeDone` (done pages imported as done tasks) is on;
archived pages are always skipped. API version pinned to
`2025-09-03` (databases are queried as data sources).

**GitHub sync** imports "needs you" items as today tasks
(`date: today` in the user's timezone, `time: null`,
`priority: "needs-you"`, `tags: ["github", "needs-you", <kind>]`,
`source: "github"`, `url` = the PR/issue), one per kind enabled in
options: `review` — open PRs with a review requested from you
(`Review PR <owner/repo>#<n>: <title>`, externalId
`review:<owner/repo>#<n>`); `changes-requested` — your open PRs
where some reviewer's latest non-comment review is
`CHANGES_REQUESTED`; `ci-failed` — your open PRs whose head commit
has a check run concluding `failure`/`timed_out`; `assigned` —
open issues assigned to you; `mention` — open PRs/issues
mentioning you, skipping ones already surfaced as review/assigned.
Search-backed kinds page up to 300 items each; the
changes-requested/CI checks cover your 30 most recently updated
open PRs. Scopes: `repo` (private PRs/issues need it),
`notifications`, `read:user`.

**GitLab sync** is the same shape (`tags: ["gitlab", "needs-you",
<kind>]`, `source: "gitlab"`, MRs shown as `<group/project>!<iid>`,
issues as `<group/project>#<iid>`): `review` — open MRs where you
are a reviewer; `changes-requested` — your open MRs with a
reviewer in `changes_requested` state (reviewer-states endpoint,
GitLab 15+; older instances 404 and that kind is skipped, never
failing the sync); `ci-failed` — your open MRs whose latest
pipeline `failed` (titled `Pipeline failed …`); `assigned` — open
issues assigned to you; `mention` — your pending to-dos with
action `mentioned` (externalId `mention:<todo id>`; marking the
to-do done in GitLab clears it), skipping MRs already surfaced as
review. Lists page up to 300 items each; changes-requested/CI
cover the first 30 open MRs returned. Scope: `read_api`
(read-only). Self-managed instances: set `GITLAB_BASE_URL` (see
setup below) and every authorize/token/API URL derives from it.

**Confluence sync** imports, per options: `assigned` — incomplete
inline tasks assigned to you (v2 tasks API, `status=incomplete` +
`assigned-to=<your accountId>`; title = task text, date = due date
or today, past due dates clamp to today; max 300); `mention` —
pages/blog posts mentioning you, modified in the last 30 days
(CQL `mention = currentUser()`, max 100); `watched` — pages/blog
posts you watch, modified in the last 7 days (CQL
`watcher = currentUser()`, max 100; a page both mentioned and
watched appears once, as the mention). Assigned/mention tasks are
`priority: "needs-you"`, `tags: ["confluence", "needs-you",
<kind>]`; watched updates are FYI (`tags: ["confluence",
"watched"]`, no priority). `source: "confluence"`, externalId
`task:<id>` / `mention:<contentId>` / `watched:<contentId>`, `url`
back to the page. The cloud id is required (recorded at connect
from accessible-resources, preferring the confluence-scoped site
when one Atlassian app serves Jira + Confluence); a connection
without one syncs as `409 INTEGRATION_INCOMPLETE` — reconnect.
Known limit: the v2 tasks API can return a null task body, in
which case the title falls back to `Assigned Confluence task`
(the page link still opens the real task).

**Outlook sync** imports, per options: `calendar` — today's
events from the default calendar (`GET /me/calendarView` over the
user's timezone day, recurring expanded, cancelled/declined
skipped; timed events carry their start `HH:mm` in the user's
timezone, all-day events `time: null` and are skipped when
`includeAllDay: false`; max 400) with `tags: ["outlook",
"calendar"]`; `flagged` — emails flagged for follow-up
(`flag/flagStatus eq 'flagged'`, drafts skipped; max 100) as
`Flagged: <subject>` needs-you tasks (`tags: ["outlook",
"needs-you", "flagged"]`, date = flag due date when set in the
future, else today). `source: "outlook"`, `url` = the Graph
`webLink`. Graph ids are long and share prefixes, so externalId
is a stable hash (`event:<sha256…>` / `flagged:<sha256…>`) that
fits the task model. Scopes: `offline_access`, `User.Read`
(account label from Graph `/me` at connect), `Calendars.Read`,
`Mail.Read` (flagged mail only — nothing else is read).

**Prune (GitHub/GitLab/Confluence/Outlook).** The imported set is
authoritative for that source: on every successful sync,
previously imported tasks of that source whose item is no longer
returned — review done, PR/MR merged or closed, changes
addressed, CI/pipeline green, issue closed/unassigned,
mention/to-do cleared, Confluence task completed/unassigned,
mention/watched page aged out of its window, Outlook event
deleted/declined/moved off today, email unflagged, or the kind
turned off in options — are **removed** (counted in `removed`),
so needs-you tasks resolve themselves. Manual tasks and other
sources are never pruned. Surviving imports keep
`id`/`done`/`createdAt`; title/date/tags/priority/url follow the
source (undated items re-stamp to today, so an unresolved item
stays on today). Any fetch failure throws before the merge, so a
partial list never prunes real tasks; the previous set stays
until a sync succeeds. Disconnecting deletes tokens but keeps
already-imported tasks (they then stop updating/pruning).

### Provider app creation (one-time, per provider)

Every redirect URI is `${API_PUBLIC_URL}/api/integrations/<provider>/callback`
— set `API_PUBLIC_URL` in production first, then register exactly:

| Provider | Create the app | Redirect URI to register | Env to set |
| -------- | -------------- | ------------------------ | ---------- |
| Google Calendar | Google Cloud Console → enable **Google Calendar API** → OAuth consent screen (add scope `.../auth/calendar.readonly`) → Credentials → OAuth client (Web). Or reuse the sign-in client: add this redirect URI + calendar scope to it and leave the calendar env unset — the API falls back to `GOOGLE_CLIENT_ID/SECRET`. | `${API_PUBLIC_URL}/api/integrations/google-calendar/callback` | `GOOGLE_CALENDAR_CLIENT_ID/SECRET` (optional; fallback `GOOGLE_CLIENT_ID/SECRET`) |
| Jira | developer.atlassian.com → Create → **OAuth 2.0 integration** → Permissions → Jira API: `read:jira-work`, `read:jira-user` → Authorization: callback URL. | `${API_PUBLIC_URL}/api/integrations/jira/callback` | `JIRA_CLIENT_ID/SECRET` (+ optional `JIRA_SLA_FIELD_ID`) |
| Slack | See **Slack app setup** below. | `${API_PUBLIC_URL}/api/integrations/slack/callback` | `SLACK_CLIENT_ID/SECRET` + `SLACK_SIGNING_SECRET` |
| Confluence | **Reuses the Jira Atlassian OAuth app by default** — leave the confluence env unset, but add the Confluence scopes + this callback URL to that app (see step-by-step below). Optional dedicated app: developer.atlassian.com → OAuth 2.0 integration. Scopes: `read:confluence-content.all`, `read:confluence-space.summary`, `search:confluence`, `read:confluence-user`, `read:task:confluence`, `read:inlinetask:confluence`, `offline_access`. | `${API_PUBLIC_URL}/api/integrations/confluence/callback` (add to the Jira app, or the dedicated app) | optional `CONFLUENCE_CLIENT_ID/SECRET` (fallback `JIRA_CLIENT_ID/SECRET`) |
| Notion | notion.so/my-integrations → New integration, type **Public** → Capabilities: **Read content** → Redirect URI; OAuth client id/secret on its page. Users select which pages/databases to share during Connect, then pick one database in YoloDay Settings. | `${API_PUBLIC_URL}/api/integrations/notion/callback` | `NOTION_CLIENT_ID/SECRET` |
| GitHub | **Reuses the sign-in OAuth app by default** — leave the integration env unset and connect runs through the sign-in callback (integration-marked state), so no second app/redirect URI. Optional dedicated app: github.com/settings/developers → New OAuth App. Scopes are requested at connect (`repo`, `notifications`, `read:user`), not set on the app. | sign-in app: `${API_PUBLIC_URL}/api/auth/github/callback` (already registered); dedicated app: `${API_PUBLIC_URL}/api/integrations/github/callback` | optional `GITHUB_INTEGRATION_CLIENT_ID` / `GITHUB_INTEGRATION_CLIENT_SECRET` (fallback `GITHUB_CLIENT_ID/SECRET`) |
| GitLab | gitlab.com → User settings → Applications → Add new application (self-managed: same screen on your instance, or Admin → Applications for an instance-wide app). Scope: `read_api` only; leave "Confidential" on. | `${API_PUBLIC_URL}/api/integrations/gitlab/callback` | `GITLAB_CLIENT_ID` / `GITLAB_CLIENT_SECRET` (+ optional `GITLAB_BASE_URL`, e.g. `https://gitlab.example.com`, for self-managed; unset = gitlab.com) |
| Outlook | Azure App registration (portal.azure.com → Microsoft Entra ID → App registrations → New registration, account types: any org directory + personal Microsoft accounts); Graph delegated `offline_access`, `User.Read`, `Calendars.Read`, `Mail.Read`. | `${API_PUBLIC_URL}/api/integrations/outlook/callback` | `OUTLOOK_CLIENT_ID/SECRET` |

Plus `INTEGRATION_ENCRYPTION_KEY` for all of them.

**GitHub + GitLab + Confluence + Outlook setup, step by step:**

1. Set `API_PUBLIC_URL` (production API origin) and
   `INTEGRATION_ENCRYPTION_KEY` first — connect fails closed
   without them.
2. GitHub: nothing extra if sign-in already works — leave
   `GITHUB_INTEGRATION_CLIENT_ID/SECRET` unset and the integration
   reuses the sign-in app + its registered callback. (Dedicated app
   instead: github.com/settings/developers → **New OAuth App** →
   Authorization callback URL
   `${API_PUBLIC_URL}/api/integrations/github/callback` → set
   `GITHUB_INTEGRATION_CLIENT_ID` /
   `GITHUB_INTEGRATION_CLIENT_SECRET`.) Users approve scopes
   `repo` + `notifications` + `read:user` at connect; orgs with
   OAuth App restrictions may need an org owner to approve the
   app before private-repo items appear.
3. GitLab: gitlab.com → User settings → Applications → **Add new
   application** → Redirect URI
   `${API_PUBLIC_URL}/api/integrations/gitlab/callback`, scope
   `read_api` → copy Application ID + Secret into
   `GITLAB_CLIENT_ID` / `GITLAB_CLIENT_SECRET`. Self-managed:
   create the application on that instance instead and also set
   `GITLAB_BASE_URL=https://<your-gitlab-host>` (https, no path);
   the redirect URI registered there is still
   `${API_PUBLIC_URL}/api/integrations/gitlab/callback`.
4. Confluence: reuse the Jira Atlassian app — in
   developer.atlassian.com → your app → **Permissions**, add the
   Confluence API scopes `read:confluence-content.all`,
   `read:confluence-space.summary`, `search:confluence`,
   `read:confluence-user`, `read:task:confluence`,
   `read:inlinetask:confluence`; in **Authorization**, add the
   callback URL
   `${API_PUBLIC_URL}/api/integrations/confluence/callback`
   alongside the Jira one; leave `CONFLUENCE_CLIENT_ID/SECRET`
   unset (the API falls back to `JIRA_CLIENT_ID/SECRET`). A
   dedicated Confluence app instead: create a second OAuth 2.0
   integration with the same scopes + callback and set
   `CONFLUENCE_CLIENT_ID` / `CONFLUENCE_CLIENT_SECRET`. Anyone who
   connected Confluence before these scopes existed must
   disconnect/reconnect to grant them.
5. Outlook: portal.azure.com → **Microsoft Entra ID** → **App
   registrations** → **New registration** → supported account
   types "any organizational directory + personal Microsoft
   accounts", Redirect URI (Web)
   `${API_PUBLIC_URL}/api/integrations/outlook/callback` →
   **Certificates & secrets** → new client secret (copy the
   **value**, shown once) → **API permissions** → Microsoft Graph
   → Delegated: `offline_access`, `User.Read`, `Calendars.Read`,
   `Mail.Read` → set `OUTLOOK_CLIENT_ID` (Application/client ID)
   and `OUTLOOK_CLIENT_SECRET` (secret value). Work/school
   tenants may require an admin to grant consent (especially
   `Mail.Read`) before users can connect.
6. Redeploy/restart the API, then in YoloDay Settings →
   Integrations, GitHub/GitLab/Confluence/Outlook show Connect
   (not `not_configured`); connect, approve, and Sync now —
   needs-you items land as today tasks, and the hourly job keeps
   them current after that.

### Slack app setup (multi-user `/yoloday`)

One Slack app serves every workspace — users never create their own
app or paste a personal URL (the generic webhook below remains a
fallback for other tools). Exact config at api.slack.com/apps →
your app:

1. **Basic Information** → App Credentials: Client ID, Client
   Secret, **Signing Secret** → Render env `SLACK_CLIENT_ID`,
   `SLACK_CLIENT_SECRET`, `SLACK_SIGNING_SECRET` (plus
   `INTEGRATION_ENCRYPTION_KEY`, `API_PUBLIC_URL`). Connect stays
   disabled until all are set.
2. **OAuth & Permissions** → Redirect URL exactly
   `${API_PUBLIC_URL}/api/integrations/slack/callback`
   (e.g. `https://yoloday-api.onrender.com/api/integrations/slack/callback`).
   Bot Token Scopes: `commands`, `chat:write`. No message-reading
   scopes — tasks come only from what a user types.
3. **Slash Commands** → Create `/yoloday`, Request URL exactly
   `${API_PUBLIC_URL}/api/slack/command` (fixed for all workspaces,
   **not** a webhook/token URL), short description
   `Add task to YoloDay`, usage hint `[task] [today|tomorrow] [#tag]`.
4. **Socket Mode: OFF** (Settings → Socket Mode). With it on, Slack
   never calls the Request URL and `/yoloday` fails with "app did
   not respond".
5. **Manage Distribution** → enable public distribution so other
   workspaces can install; then **Submit to Slack Marketplace**
   (Prepare & Submit): listing, privacy policy URL, support email,
   screenshots. Until Marketplace approval, share the install link
   from Manage Distribution — workspaces can still install, with an
   "unverified app" notice.

User flow: Settings → Integrations → Slack **Connect** installs
YoloDay into their workspace and links the installer automatically.
Any workspace member runs `/yoloday buy milk tomorrow 6pm #home` (trailing `today`/`tomorrow`, a clock time like `6pm`/`18:30`, and `#tags` are parsed):
linked members get an ephemeral "Added to YoloDay" reply and the
task syncs realtime; unlinked members get a one-time link code
(15 min, hashed at rest, single-use, attempt-capped) to enter in
YoloDay Settings → Integrations → Slack. Commands are verified
with the signing secret (HMAC `v0`, 5-minute replay window) over
the raw body; bot tokens are stored AES-256-GCM encrypted per
workspace link. Disconnect in Settings removes that account's
linking (other members keep theirs; uninstalling from Slack is
separate). `POST /api/integrations/slack/sync` returns `501` —
Slack has no item sync, by design.
 Until a
provider's pair (+ the key) is set, it honestly reports
`not_configured` in `GET /api/integrations`.


## Generic webhook / API token

Any tool can add a task with one personal URL — no per-app OAuth.
Settings (desktop/mobile) → Webhook & API token → Create. The token
is shown once (only its SHA-256 hash is stored); rotate/revoke anytime.

```
POST /api/hooks/<token>
{"title":"Buy milk","date":"2026-12-22","time":"18:00","tags":["home"],"source":"github","externalId":"gh-1"}
```

Also accepted: Slack slash-command form posts (`command` + `text`,
replies in Slack's ephemeral format) as a single-user fallback —
the proper multi-user path is the Slack app above with Request URL
`/api/slack/command` — and `text/plain` bodies (body = title). Trailing
`today`/`tomorrow`, a clock time (`6pm`, `at 6:30pm`, `18:30`) and
`#tags` in free text are parsed; an explicit JSON `time` (`"HH:mm"`)
wins over a parsed one. Retries are
safe: `(source, externalId)`, `Idempotency-Key` header, or Slack
`trigger_id` dedupe instead of duplicating. Rate limit 60/min per
token and per IP. New tasks broadcast realtime (SSE) like any edit.

Management (Bearer auth): `GET /api/webhook` status (never returns
the token), `POST /api/webhook` create/rotate (returns token + URL
once), `DELETE /api/webhook` revoke.

## Payments (Razorpay, ₹99 lifetime)

| Method | Path | Auth | Body / notes |
| ------ | ---- | ---- | ------------ |
| POST | `/api/payments/razorpay/order` | Bearer | Creates a 9900-paise INR order (amount fixed server-side, `notes.userId` set) → `201 { order: {id, amount, currency, status}, keyId, amount, currency }`. `keyId` is the public key for Razorpay Checkout. Already lifetime → `409 ALREADY_LIFETIME`; keys missing → `503 PAYMENTS_NOT_CONFIGURED` (no mock/fake orders, ever). |
| POST | `/api/payments/razorpay/verify` | Bearer | `{ razorpay_order_id, razorpay_payment_id, razorpay_signature }` — verifies HMAC-SHA256(`order_id\|payment_id`, key secret), marks lifetime (`source: "razorpay"`). Known orders must belong to the caller; a payment already claimed by another account is rejected (replay protection). |
| POST | `/api/payments/razorpay/webhook` | signature | Raw-body `x-razorpay-signature` verified against `RAZORPAY_WEBHOOK_SECRET`. `payment.captured` / `order.paid` credit `notes.userId`. Point the Razorpay dashboard webhook at `https://<api-host>/api/payments/razorpay/webhook` with those two events. |

Signature helpers are exported for tests from `src/services/razorpay.ts`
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
  "emailVerified": true,             // email proven (code/OAuth)
  "hasPassword": true,               // scrypt hash stored server-side, never returned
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

**MongoDB** when `MONGO_URL` is set (also accepts `MONGODB_URI` or a
`mongodb…` `DATABASE_URL`) — official `mongodb` driver, collections
`users` (unique email index), `tasks` / `notes` / `tags`
(each unique `userId`, one sync record per account), `orders`,
`integrations` (unique `userId+provider`, encrypted tokens),
`integrationOptions` (per-user provider options),
created with indexes on startup. `GET /health` reports
`database: "connected" | "disconnected" | "json-fallback"`.
A configured-but-unreachable Mongo is retried in the background and
requests fail until it connects — never a silent JSON fallback.

Atlas setup: create/use a cluster → Database Access: add a user →
Network Access: allow `0.0.0.0/0` (Render IPs change) → Connect →
Drivers → copy the connection string, put database `yoloday` in the
path (`mongodb+srv://<user>:<password>@<cluster>/yoloday?retryWrites=true&w=majority`)
→ set it as `MONGO_URL` on the Render API service (Environment tab)
and redeploy. Verify `/health` shows `"database":"connected"`.

Without `MONGO_URL` the API falls back to JSON files in `data/`
(`users.json`, `tasks.json`, `notes.json`, `tags.json`,
`orders.json`, …; gitignored, override with `DATA_DIR`), atomic
writes, for local dev
and smoke tests only — on Render's ephemeral filesystem that data
resets on redeploy, so production must set `MONGO_URL`.

Email codes, rate limits, pending signups, and auth sessions are
in-memory (all 10-minute TTLs); password-reset link token hashes
(1-hour TTL) are persisted on the user record, so a reset link
survives an API restart. Fine for early users on **one instance**
(in-memory cache); move codes/rate-limits to Redis before scaling
to multiple instances. (Integration tokens/status optionally cache
in Redis via `REDIS_URL` — see Sync integrations — but that cache
is never authoritative.)

## Deploy (Render)

New Web Service → repo → Root Directory `apps/api`,
Build `npm install && npm run build`, Start `npm start`.
Render sets `PORT` automatically. Set every variable from
`.env.example` in the Environment tab, including
`NODE_ENV=production`, a strong `JWT_SECRET`, the Brevo sender,
OAuth credentials, Razorpay keys + webhook secret,
`INTEGRATION_ENCRYPTION_KEY` + any integration provider pairs you
enable (registering each provider's
`${API_PUBLIC_URL}/api/integrations/<provider>/callback` redirect
URI — see Sync integrations),
`API_PUBLIC_URL=https://<api-host>` (this service's own public URL;
the Google/GitHub redirect URIs registered with the providers must be
`${API_PUBLIC_URL}/api/auth/google/callback` and
`${API_PUBLIC_URL}/api/auth/github/callback` — only those two), and
`WEB_URL=https://yoloday.onrender.com` (restricts browser CORS and is
the base for emailed password-reset links
`${WEB_URL}/reset-password?token=…`; native apps send no Origin and
are unaffected). If `WEB_URL` is unset, reset links default to
`https://yoloday.onrender.com`.
