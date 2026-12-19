/**
 * Dev smoke test: boots the built server (dist/index.js) on a scratch
 * DATA_DIR with test secrets and exercises auth (legacy email code,
 * password signup/signin/reset, OAuth bounce start/callback/session
 * polling) → entitlement → devices → tasks → Razorpay verify/webhook
 * signatures → legacy profile API. A second instance without OAuth
 * env checks the 503 not-configured guards.
 * No real Brevo/Razorpay/Google/GitHub calls are made (devCode fallback,
 * dummy OAuth client ids + provider-error callbacks, locally computed
 * HMACs). Run: npm run build && npm run smoke
 */
import { spawn } from 'child_process';
import { createHmac } from 'crypto';
import { mkdtempSync, rmSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const apiDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
if (!existsSync(path.join(apiDir, 'dist', 'index.js'))) {
  console.error('dist/index.js missing — run `npm run build` first.');
  process.exit(1);
}

const PORT = 4107;
const BASE = `http://127.0.0.1:${PORT}`;
const RZP_SECRET = 'test_razorpay_key_secret';
const WH_SECRET = 'test_razorpay_webhook_secret';
const dataDir = mkdtempSync(path.join(tmpdir(), 'yoloday-api-smoke-'));

const API_PUBLIC_URL = 'https://api.yoloday.example';
const env = { ...process.env };
for (const k of [
  'BREVO_API_KEY', 'EMAIL_FROM', 'RAZORPAY_KEY_ID', 'WEB_URL', 'API_PUBLIC_URL',
]) delete env[k];
Object.assign(env, {
  PORT: String(PORT),
  NODE_ENV: 'development',
  DATA_DIR: dataDir,
  JWT_SECRET: 'test-jwt-secret',
  API_PUBLIC_URL,
  GOOGLE_CLIENT_ID: 'dummy-google-client-id',
  GOOGLE_CLIENT_SECRET: 'dummy-google-client-secret',
  GITHUB_CLIENT_ID: 'dummy-github-client-id',
  GITHUB_CLIENT_SECRET: 'dummy-github-client-secret',
  RAZORPAY_KEY_SECRET: RZP_SECRET,
  RAZORPAY_WEBHOOK_SECRET: WH_SECRET,
});

const server = spawn('node', ['dist/index.js'], { cwd: apiDir, env, stdio: ['ignore', 'pipe', 'pipe'] });
let serverLog = '';
server.stdout.on('data', (d) => (serverLog += d));
server.stderr.on('data', (d) => (serverLog += d));

let passed = 0;
function check(name, cond, extra = '') {
  if (!cond) throw new Error(`FAIL: ${name} ${extra}`);
  passed += 1;
  console.log(`  ok ${name}`);
}

async function call(method, p, { token, body, headers = {}, raw, redirect, base = BASE } = {}) {
  const res = await fetch(base + p, {
    method,
    ...(redirect ? { redirect } : {}),
    headers: {
      ...(raw !== undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* 204 etc. */ }
  return { status: res.status, json, text, headers: res.headers };
}

async function login(email) {
  const req = await call('POST', '/api/auth/email/request', { body: { email } });
  check(`email request devCode for ${email}`, req.status === 200 && /^\d{6}$/.test(req.json.devCode), JSON.stringify(req.json));
  const ver = await call('POST', '/api/auth/email/verify', { body: { email, code: req.json.devCode } });
  check(`email verify JWT for ${email}`, ver.status === 200 && typeof ver.json.token === 'string');
  return ver.json;
}

try {
  for (let i = 0; i < 50; i++) {
    try {
      const h = await call('GET', '/health');
      if (h.json?.ok) break;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  console.log('health up');

  // Email auth + wrong code + entitlement starts false
  const badReq = await call('POST', '/api/auth/email/request', { body: { email: 'a@example.com' } });
  const wrong = await call('POST', '/api/auth/email/verify', {
    body: { email: 'a@example.com', code: badReq.json.devCode === '000000' ? '000001' : '000000' },
  });
  check('wrong code rejected 401 INVALID_CODE', wrong.status === 401 && wrong.json.code === 'INVALID_CODE');
  const a = await call('POST', '/api/auth/email/verify', {
    body: { email: 'a@example.com', code: badReq.json.devCode },
  });
  check('correct code after 1 wrong attempt works', a.status === 200 && a.json.isNewUser === true);
  const tokenA = a.json.token;

  const meA = await call('GET', '/api/me', { token: tokenA });
  check('/api/me entitlement.lifetime=false', meA.status === 200 && meA.json.entitlement.lifetime === false);
  check('/api/me user email', meA.json.user.email === 'a@example.com');
  const noAuth = await call('GET', '/api/me');
  check('/api/me without token 401', noAuth.status === 401);

  // Devices: 1 mobile + 1 desktop, 409, replace
  const d1 = await call('POST', '/api/devices', { token: tokenA, body: { id: 'phone-1', platform: 'mobile', name: 'Pixel' } });
  check('register mobile device 201', d1.status === 201);
  const d2 = await call('POST', '/api/devices', { token: tokenA, body: { id: 'phone-2', platform: 'mobile', name: 'Galaxy' } });
  check('second mobile 409 DEVICE_LIMIT + existing', d2.status === 409 && d2.json.code === 'DEVICE_LIMIT' && d2.json.existing.id === 'phone-1', JSON.stringify(d2.json));
  const d2r = await call('POST', '/api/devices', { token: tokenA, body: { id: 'phone-2', platform: 'mobile', name: 'Galaxy', replace: true } });
  check('replace swaps mobile device', d2r.status === 201 && d2r.json.devices.length === 1 && d2r.json.devices[0].id === 'phone-2');
  const desk = await call('POST', '/api/devices', { token: tokenA, body: { id: 'lap-1', platform: 'desktop', name: 'ThinkPad' } });
  check('desktop device alongside mobile', desk.status === 201 && desk.json.devices.length === 2);
  const refresh = await call('POST', '/api/devices', { token: tokenA, body: { id: 'phone-2', platform: 'mobile', name: 'Galaxy S' } });
  check('same device refresh no conflict', refresh.status === 201 && refresh.json.devices.length === 2);

  // Tasks sync LWW
  const t1 = [{ id: 't1', title: 'Ship YoloDay', done: false }];
  const put1 = await call('PUT', '/api/tasks', { token: tokenA, body: { tasks: t1, updatedAt: '2026-12-20T10:00:00.000Z' } });
  check('tasks PUT accepted', put1.status === 200 && put1.json.conflict === false);
  const get1 = await call('GET', '/api/tasks', { token: tokenA });
  check('tasks GET returns stored', get1.json.tasks.length === 1 && get1.json.updatedAt === '2026-12-20T10:00:00.000Z');
  const stale = await call('PUT', '/api/tasks', { token: tokenA, body: { tasks: [], updatedAt: '2026-12-20T09:00:00.000Z' } });
  check('stale tasks PUT conflict:true keeps stored', stale.json.conflict === true && stale.json.tasks.length === 1);

  // Razorpay: order 503 without keys, verify signature grants lifetime
  const order = await call('POST', '/api/payments/razorpay/order', { token: tokenA, body: {} });
  check('razorpay order without keys 503 PAYMENTS_NOT_CONFIGURED', order.status === 503 && order.json.code === 'PAYMENTS_NOT_CONFIGURED');
  const badSig = await call('POST', '/api/payments/razorpay/verify', {
    token: tokenA,
    body: { razorpay_order_id: 'order_test1', razorpay_payment_id: 'pay_test1', razorpay_signature: 'deadbeef' },
  });
  check('razorpay verify bad signature 400', badSig.status === 400 && badSig.json.code === 'INVALID_SIGNATURE');
  const sig = createHmac('sha256', RZP_SECRET).update('order_test1|pay_test1').digest('hex');
  const verify = await call('POST', '/api/payments/razorpay/verify', {
    token: tokenA,
    body: { razorpay_order_id: 'order_test1', razorpay_payment_id: 'pay_test1', razorpay_signature: sig },
  });
  check('razorpay verify valid signature grants lifetime', verify.status === 200 && verify.json.entitlement.lifetime === true && verify.json.entitlement.source === 'razorpay', JSON.stringify(verify.json));
  const meA2 = await call('GET', '/api/me', { token: tokenA });
  check('/api/me now lifetime=true', meA2.json.entitlement.lifetime === true);

  // Replay: same payment must not unlock a second account
  const b = await login('b@example.com');
  const replay = await call('POST', '/api/payments/razorpay/verify', {
    token: b.token,
    body: { razorpay_order_id: 'order_test1', razorpay_payment_id: 'pay_test1', razorpay_signature: sig },
  });
  check('payment replay on other account blocked', replay.status === 403 || replay.status === 409, `got ${replay.status}`);

  // Webhook: invalid signature, then valid payment.captured for user B
  const payload = JSON.stringify({
    event: 'payment.captured',
    payload: { payment: { entity: { id: 'pay_test2', order_id: 'order_test2', notes: { userId: b.user.id } } } },
  });
  const badHook = await call('POST', '/api/payments/razorpay/webhook', {
    raw: payload,
    headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': 'deadbeef' },
  });
  check('webhook bad signature 400', badHook.status === 400);
  const hookSig = createHmac('sha256', WH_SECRET).update(payload).digest('hex');
  const hook = await call('POST', '/api/payments/razorpay/webhook', {
    raw: payload,
    headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': hookSig },
  });
  check('webhook valid signature grants lifetime', hook.status === 200 && hook.json.entitlement?.lifetime === true, JSON.stringify(hook.json));
  const meB = await call('GET', '/api/me', { token: b.token });
  check('user B lifetime via webhook', meB.json.entitlement.lifetime === true);

  // Password auth: signup → verify → signin (wrong/right) → reset
  const shortPw = await call('POST', '/api/auth/signup', {
    body: { name: 'Pw', email: 'pw@example.com', password: 'short' },
  });
  check('signup short password 400 INVALID_PASSWORD', shortPw.status === 400 && shortPw.json.code === 'INVALID_PASSWORD');
  const signup = await call('POST', '/api/auth/signup', {
    body: { name: 'Pw User', email: 'pw@example.com', password: 'correct-horse-1' },
  });
  check('signup ok + devCode', signup.status === 200 && signup.json.ok === true && signup.json.email === 'pw@example.com' && /^\d{6}$/.test(signup.json.devCode), JSON.stringify(signup.json));
  const signupWrong = await call('POST', '/api/auth/signup/verify', {
    body: { email: 'pw@example.com', code: signup.json.devCode === '000000' ? '000001' : '000000' },
  });
  check('signup verify wrong code 401', signupWrong.status === 401 && signupWrong.json.code === 'INVALID_CODE');
  const signupVerify = await call('POST', '/api/auth/signup/verify', {
    body: { email: 'pw@example.com', code: signup.json.devCode },
  });
  check('signup verify returns token + verified user, no passwordHash leaked',
    signupVerify.status === 200 && typeof signupVerify.json.token === 'string' &&
    signupVerify.json.isNewUser === true && signupVerify.json.user.emailVerified === true &&
    signupVerify.json.user.hasPassword === true && !('passwordHash' in signupVerify.json.user),
    JSON.stringify(signupVerify.json));
  const signupAgain = await call('POST', '/api/auth/signup', {
    body: { name: 'Pw User', email: 'pw@example.com', password: 'correct-horse-1' },
  });
  check('re-signup verified password account 409 EMAIL_TAKEN', signupAgain.status === 409 && signupAgain.json.code === 'EMAIL_TAKEN');
  const signinWrong = await call('POST', '/api/auth/signin', {
    body: { email: 'pw@example.com', password: 'wrong-password' },
  });
  check('signin wrong password 401 INVALID_CREDENTIALS', signinWrong.status === 401 && signinWrong.json.code === 'INVALID_CREDENTIALS');
  const signinUnknown = await call('POST', '/api/auth/signin', {
    body: { email: 'nobody@example.com', password: 'whatever-123' },
  });
  check('signin unknown email generic 401', signinUnknown.status === 401 && signinUnknown.json.code === 'INVALID_CREDENTIALS');
  const signinLegacy = await call('POST', '/api/auth/signin', {
    body: { email: 'a@example.com', password: 'whatever-123' },
  });
  check('signin legacy passwordless account 401 PASSWORD_NOT_SET', signinLegacy.status === 401 && signinLegacy.json.code === 'PASSWORD_NOT_SET', JSON.stringify(signinLegacy.json));
  const signin = await call('POST', '/api/auth/signin', {
    body: { email: 'pw@example.com', password: 'correct-horse-1' },
  });
  check('signin correct password returns token', signin.status === 200 && typeof signin.json.token === 'string' && signin.json.isNewUser === false);
  const mePw = await call('GET', '/api/me', { token: signin.json.token });
  check('password user /api/me works', mePw.status === 200 && mePw.json.user.email === 'pw@example.com');

  // Forgot/reset: no enumeration, wrong code, then new password works
  const forgotUnknown = await call('POST', '/api/auth/password/forgot', { body: { email: 'nobody@example.com' } });
  check('forgot unknown email still ok, no devCode', forgotUnknown.status === 200 && forgotUnknown.json.ok === true && !('devCode' in forgotUnknown.json));
  const forgot = await call('POST', '/api/auth/password/forgot', { body: { email: 'pw@example.com' } });
  check('forgot existing email ok + devCode (dev only)', forgot.status === 200 && /^\d{6}$/.test(forgot.json.devCode));
  const resetWrong = await call('POST', '/api/auth/password/reset', {
    body: { email: 'pw@example.com', code: forgot.json.devCode === '000000' ? '000001' : '000000', password: 'new-password-2' },
  });
  check('reset wrong code 401', resetWrong.status === 401 && resetWrong.json.code === 'INVALID_CODE');
  const reset = await call('POST', '/api/auth/password/reset', {
    body: { email: 'pw@example.com', code: forgot.json.devCode, password: 'new-password-2' },
  });
  check('reset returns token', reset.status === 200 && typeof reset.json.token === 'string');
  const signinOld = await call('POST', '/api/auth/signin', {
    body: { email: 'pw@example.com', password: 'correct-horse-1' },
  });
  check('old password rejected after reset', signinOld.status === 401);
  const signinNew = await call('POST', '/api/auth/signin', {
    body: { email: 'pw@example.com', password: 'new-password-2' },
  });
  check('new password works after reset', signinNew.status === 200 && typeof signinNew.json.token === 'string');

  // Legacy passwordless account sets its first password via reset flow
  const forgotLegacy = await call('POST', '/api/auth/password/forgot', { body: { email: 'a@example.com' } });
  const resetLegacy = await call('POST', '/api/auth/password/reset', {
    body: { email: 'a@example.com', code: forgotLegacy.json.devCode, password: 'legacy-password-1' },
  });
  check('legacy account sets password via reset', resetLegacy.status === 200 && resetLegacy.json.user.hasPassword === true && resetLegacy.json.entitlement.lifetime === true);
  const signinLegacyNow = await call('POST', '/api/auth/signin', {
    body: { email: 'a@example.com', password: 'legacy-password-1' },
  });
  check('legacy account can now sign in with password', signinLegacyNow.status === 200);

  // OAuth bounce: start redirects (dummy client ids, API_PUBLIC_URL)
  const gStart = await call('GET', '/api/auth/google/start?platform=mobile', { redirect: 'manual' });
  const gLoc = new URL(gStart.headers.get('location') ?? 'http://invalid');
  check('google start 302 to accounts.google.com', gStart.status === 302 && gLoc.host === 'accounts.google.com', gStart.headers.get('location'));
  check('google start redirect_uri is API callback', gLoc.searchParams.get('redirect_uri') === `${API_PUBLIC_URL}/api/auth/google/callback`, gLoc.search);
  check('google start has client_id, code response, state',
    gLoc.searchParams.get('client_id') === 'dummy-google-client-id' &&
    gLoc.searchParams.get('response_type') === 'code' && Boolean(gLoc.searchParams.get('state')));
  const ghStart = await call('GET', '/api/auth/github/start?platform=desktop', { redirect: 'manual' });
  const ghLoc = new URL(ghStart.headers.get('location') ?? 'http://invalid');
  check('github start 302 to github.com/login/oauth/authorize', ghStart.status === 302 && ghLoc.host === 'github.com' && ghLoc.pathname === '/login/oauth/authorize', ghStart.headers.get('location'));
  check('github start redirect_uri is API callback + state + user:email scope',
    ghLoc.searchParams.get('redirect_uri') === `${API_PUBLIC_URL}/api/auth/github/callback` &&
    Boolean(ghLoc.searchParams.get('state')) && (ghLoc.searchParams.get('scope') ?? '').includes('user:email'));
  const badPlatform = await call('GET', '/api/auth/google/start?platform=watch', { redirect: 'manual' });
  check('oauth start invalid platform 400', badPlatform.status === 400 && badPlatform.json.code === 'INVALID_PLATFORM');

  // Mobile callback error deep-links back (provider error, no exchange)
  const mobileErr = await call('GET',
    `/api/auth/google/callback?error=access_denied&state=${encodeURIComponent(gLoc.searchParams.get('state'))}`,
    { redirect: 'manual' });
  check('mobile callback error 302 yoloday://auth?error=ACCESS_DENIED',
    mobileErr.status === 302 && mobileErr.headers.get('location') === 'yoloday://auth?error=ACCESS_DENIED',
    mobileErr.headers.get('location'));
  const badState = await call('GET', '/api/auth/google/callback?code=x&state=tampered.state', { redirect: 'manual' });
  check('callback invalid state 400 HTML page', badState.status === 400 && badState.text.includes('Sign-in failed'));

  // Auth session: create → poll pending → provider-error completion
  // (error result returned once, then consumed) → 404. Token-complete
  // shares the same consume-once path; it needs a real provider code
  // exchange, so it is not simulated here (no test backdoor).
  const session = await call('POST', '/api/auth/session', { body: { platform: 'desktop' } });
  check('session create returns id + start urls',
    session.status === 200 && typeof session.json.sessionId === 'string' &&
    session.json.googleUrl === `${API_PUBLIC_URL}/api/auth/google/start?platform=desktop&sessionId=${encodeURIComponent(session.json.sessionId)}` &&
    session.json.githubUrl.startsWith(`${API_PUBLIC_URL}/api/auth/github/start?`),
    JSON.stringify(session.json));
  const pollPending = await call('GET', `/api/auth/session/${session.json.sessionId}`);
  check('session poll pending', pollPending.status === 200 && pollPending.json.status === 'pending');
  const sessionStartPath = new URL(session.json.googleUrl).pathname + new URL(session.json.googleUrl).search;
  const sessionStart = await call('GET', sessionStartPath, { redirect: 'manual' });
  const sessionState = new URL(sessionStart.headers.get('location')).searchParams.get('state');
  check('session start redirects to google with state', sessionStart.status === 302 && Boolean(sessionState));
  const sessionCallback = await call('GET',
    `/api/auth/google/callback?error=access_denied&state=${encodeURIComponent(sessionState)}`,
    { redirect: 'manual' });
  check('desktop callback error returns HTML close-tab page', sessionCallback.status === 401 && sessionCallback.text.includes('close this tab'));
  const pollError = await call('GET', `/api/auth/session/${session.json.sessionId}`);
  check('session poll error once', pollError.status === 200 && pollError.json.status === 'error' && pollError.json.error === 'ACCESS_DENIED', JSON.stringify(pollError.json));
  const pollConsumed = await call('GET', `/api/auth/session/${session.json.sessionId}`);
  check('session consumed after result 404', pollConsumed.status === 404 && pollConsumed.json.code === 'SESSION_NOT_FOUND');
  const pollUnknown = await call('GET', '/api/auth/session/does-not-exist');
  check('session poll unknown 404', pollUnknown.status === 404 && pollUnknown.json.code === 'SESSION_NOT_FOUND');
  const badSessionStart = await call('GET', '/api/auth/google/start?platform=desktop&sessionId=nope', { redirect: 'manual' });
  check('oauth start unknown sessionId 400 INVALID_SESSION', badSessionStart.status === 400 && badSessionStart.json.code === 'INVALID_SESSION');

  // OAuth not-configured guards (second instance, no OAuth env)
  const PORT2 = PORT + 1;
  const BASE2 = `http://127.0.0.1:${PORT2}`;
  const dataDir2 = mkdtempSync(path.join(tmpdir(), 'yoloday-api-smoke2-'));
  const env2 = { ...env, PORT: String(PORT2), DATA_DIR: dataDir2 };
  for (const k of ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET', 'API_PUBLIC_URL']) delete env2[k];
  const server2 = spawn('node', ['dist/index.js'], { cwd: apiDir, env: env2, stdio: ['ignore', 'pipe', 'pipe'] });
  server2.stdout.on('data', (d) => (serverLog += d));
  server2.stderr.on('data', (d) => (serverLog += d));
  try {
    for (let i = 0; i < 50; i++) {
      try {
        const h = await call('GET', '/health', { base: BASE2 });
        if (h.json?.ok) break;
      } catch { /* not up yet */ }
      await new Promise((r) => setTimeout(r, 200));
    }
    const g = await call('POST', '/api/auth/google', { base: BASE2, body: { code: 'x', redirectUri: 'https://example.com/cb' } });
    check('google without env 503', g.status === 503 && g.json.code === 'GOOGLE_NOT_CONFIGURED');
    const gh = await call('POST', '/api/auth/github', { base: BASE2, body: { code: 'x' } });
    check('github without env 503', gh.status === 503 && gh.json.code === 'GITHUB_NOT_CONFIGURED');
    const gStart503 = await call('GET', '/api/auth/google/start?platform=mobile', { base: BASE2, redirect: 'manual' });
    check('google start without env 503 JSON', gStart503.status === 503 && gStart503.json.code === 'GOOGLE_NOT_CONFIGURED');
    const ghStart503 = await call('GET', '/api/auth/github/start?platform=desktop', { base: BASE2, redirect: 'manual' });
    check('github start without env 503 JSON', ghStart503.status === 503 && ghStart503.json.code === 'GITHUB_NOT_CONFIGURED');
  } finally {
    server2.kill('SIGTERM');
    rmSync(dataDir2, { recursive: true, force: true });
  }

  // Legacy profile API still works; entitlement not client-settable
  const prof = await call('POST', '/api/profile', { body: { name: 'Legacy', language: 'hi' } });
  check('legacy profile create 201 + deviceToken', prof.status === 201 && typeof prof.json.deviceToken === 'string');
  const profGet = await call('GET', `/api/profile/${prof.json.profile.id}`, {
    headers: { 'x-device-token': prof.json.deviceToken },
  });
  check('legacy profile get with device token', profGet.status === 200 && profGet.json.profile.name === 'Legacy');
  const selfGrant = await call('PUT', `/api/profile/${prof.json.profile.id}`, {
    headers: { 'x-device-token': prof.json.deviceToken },
    body: { entitlement: { lifetime: true } },
  });
  check('client cannot self-grant entitlement 400', selfGrant.status === 400);

  console.log(`\nSMOKE PASS (${passed} checks)`);
} catch (err) {
  console.error(`\n${err.message}`);
  console.error('--- server log ---\n' + serverLog);
  process.exitCode = 1;
} finally {
  server.kill('SIGTERM');
  rmSync(dataDir, { recursive: true, force: true });
}
