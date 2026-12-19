/**
 * Dev smoke test: boots the built server (dist/index.js) on a scratch
 * DATA_DIR with test secrets and exercises auth → entitlement → devices
 * → tasks → Razorpay verify/webhook signatures → legacy profile API.
 * No real Brevo/Razorpay/Google/GitHub calls are made (devCode fallback,
 * locally computed HMACs). Run: npm run build && npm run smoke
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

const env = { ...process.env };
for (const k of [
  'BREVO_API_KEY', 'EMAIL_FROM', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET',
  'GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET', 'RAZORPAY_KEY_ID', 'WEB_URL',
]) delete env[k];
Object.assign(env, {
  PORT: String(PORT),
  NODE_ENV: 'development',
  DATA_DIR: dataDir,
  JWT_SECRET: 'test-jwt-secret',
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

async function call(method, p, { token, body, headers = {}, raw } = {}) {
  const res = await fetch(BASE + p, {
    method,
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
  return { status: res.status, json, text };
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

  // OAuth not-configured guards
  const g = await call('POST', '/api/auth/google', { body: { code: 'x', redirectUri: 'https://example.com/cb' } });
  check('google without env 503', g.status === 503 && g.json.code === 'GOOGLE_NOT_CONFIGURED');
  const gh = await call('POST', '/api/auth/github', { body: { code: 'x' } });
  check('github without env 503', gh.status === 503 && gh.json.code === 'GITHUB_NOT_CONFIGURED');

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
