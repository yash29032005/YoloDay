/**
 * Dev smoke test: boots dist/index.js on a scratch DATA_DIR and exercises
 * auth, entitlement, devices, sync + SSE, integrations, Razorpay signatures
 * and the legacy profile API. No real provider calls. Run: npm run build &&
 * npm run smoke
 */
import { spawn } from 'child_process';
import { createHash, createHmac } from 'crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'fs';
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
const INTEGRATION_ENV = [
  'INTEGRATION_ENCRYPTION_KEY', 'GOOGLE_CALENDAR_CLIENT_ID', 'GOOGLE_CALENDAR_CLIENT_SECRET',
  'JIRA_CLIENT_ID', 'JIRA_CLIENT_SECRET', 'JIRA_SLA_FIELD_ID',
  'SLACK_CLIENT_ID', 'SLACK_CLIENT_SECRET', 'SLACK_SIGNING_SECRET',
  'CONFLUENCE_CLIENT_ID', 'CONFLUENCE_CLIENT_SECRET', 'NOTION_CLIENT_ID', 'NOTION_CLIENT_SECRET',
  'GITHUB_INTEGRATION_CLIENT_ID', 'GITHUB_INTEGRATION_CLIENT_SECRET',
  'GITLAB_CLIENT_ID', 'GITLAB_CLIENT_SECRET', 'GITLAB_BASE_URL',
  'OUTLOOK_CLIENT_ID', 'OUTLOOK_CLIENT_SECRET',
];
for (const k of [
  'BREVO_API_KEY', 'EMAIL_FROM', 'RAZORPAY_KEY_ID', 'WEB_URL', 'API_PUBLIC_URL',
  'MONGO_URL', 'MONGODB_URI', 'DATABASE_URL', // smoke always uses JSON fallback
  'REDIS_URL', // smoke proves everything works without Redis
  ...INTEGRATION_ENV,
]) delete env[k];
delete process.env.REDIS_URL; // unit imports below see no Redis either
env.SYNC_INTERVAL_MINUTES = '0'; // scheduler unit-tested below, not by timer
const INT_KEY_HEX = '0123456789abcdef'.repeat(4); // 32 bytes hex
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
  // Integrations: Google Calendar + Jira + Slack + Notion configured
  // (dummy ids, no real provider calls); others deliberately unset.
  INTEGRATION_ENCRYPTION_KEY: INT_KEY_HEX,
  GOOGLE_CALENDAR_CLIENT_ID: 'dummy-gcal-client-id',
  GOOGLE_CALENDAR_CLIENT_SECRET: 'dummy-gcal-client-secret',
  JIRA_CLIENT_ID: 'dummy-jira-client-id',
  SLACK_CLIENT_ID: 'dummy-slack-client-id',
  SLACK_CLIENT_SECRET: 'dummy-slack-client-secret',
  SLACK_SIGNING_SECRET: 'dummy-slack-signing-secret',
  NOTION_CLIENT_ID: 'dummy-notion-client-id',
  NOTION_CLIENT_SECRET: 'dummy-notion-client-secret',
  JIRA_CLIENT_SECRET: 'dummy-jira-client-secret',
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

/**
 * Open an SSE stream and collect parsed events. waitFor(pred) resolves with
 * the first match or throws after timeoutMs; close() aborts.
 */
async function openSse(p, { headers = {} } = {}) {
  const controller = new AbortController();
  const res = await fetch(BASE + p, { headers, signal: controller.signal });
  const events = [];
  let buffer = '';
  const decoder = new TextDecoder();
  const reader = res.body?.getReader();
  const reading = (async () => {
    if (!reader) return;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          let event = 'message';
          const dataLines = [];
          for (const line of block.split('\n')) {
            if (line.startsWith(':')) continue; // heartbeat comment
            if (line.startsWith('event:')) event = line.slice(6).trim();
            else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
          }
          if (!dataLines.length) continue;
          let data = dataLines.join('\n');
          try { data = JSON.parse(data); } catch { /* keep raw */ }
          events.push({ event, data });
        }
      }
    } catch { /* aborted by close() */ }
  })();
  return {
    status: res.status,
    headers: res.headers,
    events,
    async waitFor(pred, what, timeoutMs = 5000) {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const found = events.find(pred);
        if (found) return found;
        if (Date.now() > deadline) {
          throw new Error(`FAIL: timed out waiting for SSE ${what}; got ${JSON.stringify(events)}`);
        }
        await new Promise((r) => setTimeout(r, 20));
      }
    },
    async close() {
      controller.abort();
      await reading;
    },
  };
}

async function login(email) {
  const req = await call('POST', '/api/auth/email/request', { body: { email } });
  check(`email request devCode for ${email}`, req.status === 200 && /^\d{6}$/.test(req.json.devCode), JSON.stringify(req.json));
  const ver = await call('POST', '/api/auth/email/verify', { body: { email, code: req.json.devCode } });
  check(`email verify JWT for ${email}`, ver.status === 200 && typeof ver.json.token === 'string');
  return ver.json;
}

try {
  // Unit: encryption roundtrip, task migration, provider mappers,
  // dedupe merge, result page — via the built modules.
  const integrationsMod = await import('../dist/services/integrations.js');
  const tasksMod = await import('../dist/models/tasks.js');
  const notesMod = await import('../dist/models/notes.js');
  const tagsMod = await import('../dist/models/tags.js');
  const pageMod = await import('../dist/utils/resultPage.js');
  const hooksMod = await import('../dist/services/hooks.js');
  const sampleTokens = {
    accessToken: 'access-123', refreshToken: 'refresh-456',
    expiresAt: null, scope: 'x', accountLabel: 'a@example.com',
  };
  const encrypted = integrationsMod.encryptTokens(sampleTokens, INT_KEY_HEX);
  check('encryption ciphertext is v1 format, no plaintext token',
    encrypted.startsWith('v1.') && !encrypted.includes('access-123'));
  check('encryption roundtrip (hex key)',
    integrationsMod.decryptTokens(encrypted, INT_KEY_HEX).accessToken === 'access-123');
  const b64Key = Buffer.alloc(32, 7).toString('base64');
  check('encryption roundtrip (base64 key)',
    integrationsMod.decryptTokens(
      integrationsMod.encryptTokens(sampleTokens, b64Key), b64Key,
    ).refreshToken === 'refresh-456');
  let wrongKeyThrew = false;
  try { integrationsMod.decryptTokens(encrypted, Buffer.alloc(32, 9).toString('hex')); }
  catch { wrongKeyThrew = true; }
  check('decrypt with wrong key throws (GCM auth)', wrongKeyThrew);
  check('missing/short encryption key rejected',
    integrationsMod.parseEncryptionKey(undefined) === null &&
    integrationsMod.parseEncryptionKey('abcd') === null &&
    integrationsMod.parseEncryptionKey(INT_KEY_HEX)?.length === 32);
  const legacy = tasksMod.normalizeTask(
    { id: 'l1', title: 'Old task', box: 'important', done: false, updatedAt: 0 },
    '2026-12-21',
  );
  check('legacy box migrates to tags:[box], date defaults, no box field',
    legacy.tags.length === 1 && legacy.tags[0] === 'important' &&
    legacy.date === '2026-12-21' && !('box' in legacy) &&
    typeof legacy.createdAt === 'number');
  const merged = tasksMod.mergeImportedTasks(
    [{ id: 'jira:ABC-1', title: 'ABC-1: Old', done: true, date: '2026-12-21', tags: ['jira'], createdAt: 111, source: 'jira', externalId: 'ABC-1' }],
    [
      { id: 'jira:ABC-1', title: 'ABC-1: New', done: false, date: '2026-12-22', tags: ['jira', 'high'], createdAt: 222, source: 'jira', externalId: 'ABC-1' },
      { id: 'jira:ABC-2', title: 'ABC-2: Fresh', done: false, date: '2026-12-21', tags: ['jira'], createdAt: 222, source: 'jira', externalId: 'ABC-2' },
    ],
  );
  check('merge dedupes by source+externalId, keeps done/createdAt',
    merged.counts.imported === 1 && merged.counts.updated === 1 && merged.counts.total === 2 &&
    merged.tasks.length === 2 && merged.tasks[0].done === true &&
    merged.tasks[0].createdAt === 111 && merged.tasks[0].title === 'ABC-1: New');
  // Task time contract: HH:mm 24h local, null = all-day.
  {
    check('isTimeKey/normalizeTime: HH:mm kept, invalid -> null',
      tasksMod.isTimeKey('00:00') && tasksMod.isTimeKey('23:59') &&
      !tasksMod.isTimeKey('24:00') && !tasksMod.isTimeKey('6:30') &&
      !tasksMod.isTimeKey('18:60') && !tasksMod.isTimeKey(null) &&
      tasksMod.normalizeTime(' 18:30 ') === '18:30' &&
      tasksMod.normalizeTime('6pm') === null &&
      tasksMod.normalizeTime(undefined) === null &&
      tasksMod.normalizeTime(1830) === null);
    check('normalizeTask: time kept, invalid/absent -> null',
      tasksMod.normalizeTask({ title: 'Gym', date: '2026-12-21', time: '18:30' }, '2026-12-21').time === '18:30' &&
      tasksMod.normalizeTask({ title: 'Gym', time: '25:00' }, '2026-12-21').time === null &&
      tasksMod.normalizeTask({ title: 'Gym' }, '2026-12-21').time === null &&
      legacy.time === null);
    const base = { id: 'jira:ABC-1', title: 'ABC-1: Same', done: true, date: '2026-12-21', time: '09:00', tags: ['jira'], createdAt: 111, source: 'jira', externalId: 'ABC-1' };
    const timeOnly = tasksMod.mergeImportedTasks([base], [{ ...base, done: false, time: '10:30', createdAt: 222 }]);
    const timeCleared = tasksMod.mergeImportedTasks(timeOnly.tasks, [{ ...base, time: null }]);
    const unchanged = tasksMod.mergeImportedTasks(timeCleared.tasks, [{ ...base, time: null }]);
    check('merge: time follows source, time-only change updates, identical skips',
      timeOnly.counts.updated === 1 && timeOnly.tasks[0].time === '10:30' &&
      timeOnly.tasks[0].done === true && timeOnly.tasks[0].createdAt === 111 &&
      timeCleared.counts.updated === 1 && timeCleared.tasks[0].time === null &&
      unchanged.counts.skipped === 1 && unchanged.counts.updated === 0);
    const gTimed = integrationsMod.googleEventToTask(
      { id: 'gt1', summary: 'Call', start: { dateTime: '2026-12-23T04:30:00Z' } },
      '2026-12-21', { timezone: 'Asia/Kolkata' });
    const gAsWritten = integrationsMod.googleEventToTask(
      { id: 'gt2', summary: 'Call', start: { dateTime: '2026-12-23T10:00:00+05:30' } },
      '2026-12-21');
    check('google timed event -> time in user timezone (as written without one)',
      gTimed.date === '2026-12-23' && gTimed.time === '10:00' &&
      gAsWritten.date === '2026-12-23' && gAsWritten.time === '10:00');
    check('google all-day / no-start / ongoing multi-day -> time null',
      integrationsMod.googleEventToTask(
        { id: 'gt3', summary: 'Holiday', start: { date: '2026-12-25' } }, '2026-12-21',
      ).time === null &&
      integrationsMod.googleEventToTask({ id: 'gt4', summary: 'No start' }, '2026-12-21').time === null &&
      integrationsMod.googleEventToTask(
        { id: 'gt5', summary: 'Long', start: { dateTime: '2026-12-20T10:00:00+05:30' } },
        '2026-12-21', { timezone: 'Asia/Kolkata' },
      ).time === null);
    const jiraDueTime = integrationsMod.jiraIssueToTask(
      { key: 'ABC-20', fields: { summary: 'Due', duedate: '2026-12-25T09:30:00.000Z' } },
      '2026-12-21', { timezone: 'Asia/Kolkata' });
    const jiraSla = (breachTime, duedate = '2026-12-25') => integrationsMod.jiraIssueToTask(
      { key: 'ABC-21', fields: { summary: 'SLA', duedate,
        customfield_10010: { ongoingCycle: { breachTime, remainingTime: { millis: 1000 } } } } },
      '2026-12-21', { timezone: 'Asia/Kolkata' });
    check('jira: datetime duedate converted, date-only null, SLA breach same-day only',
      jiraDueTime.date === '2026-12-25' && jiraDueTime.time === '15:00' &&
      integrationsMod.jiraIssueToTask(
        { key: 'ABC-22', fields: { summary: 'Date only', duedate: '2026-12-25' } },
        '2026-12-21', { timezone: 'Asia/Kolkata' }).time === null &&
      jiraSla('2026-12-25T15:00:00.000+05:30').time === '15:00' &&
      jiraSla('2026-12-26T15:00:00.000+05:30').time === null &&
      jiraSla('2026-12-21T15:00:00.000+05:30', null).time === '15:00');
    const notionPage = (start) => ({ id: 'np-time', properties: {
      Name: { type: 'title', title: [{ plain_text: 'Timed' }] },
      Due: { type: 'date', date: start === null ? null : { start } },
    } });
    const notionConverted = integrationsMod.notionPageToTask(
      notionPage('2026-12-25T20:00:00.000Z'), { timezone: 'Asia/Kolkata' });
    check('notion: offset start converted (date rolls), naive as written, date-only null',
      notionConverted.date === '2026-12-26' && notionConverted.time === '01:30' &&
      integrationsMod.notionPageToTask(
        notionPage('2026-12-25T15:00:00'), { timezone: 'Asia/Kolkata' }).time === '15:00' &&
      integrationsMod.notionPageToTask(notionPage('2026-12-25')).time === null &&
      integrationsMod.notionPageToTask(notionPage(null),
        { options: { includeUndated: true }, today: '2026-12-21' }).time === null);
    const hookToday = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date());
    const [hy, hm, hd] = hookToday.split('-').map(Number);
    const hookTomorrow = new Date(Date.UTC(hy, hm - 1, hd + 1)).toISOString().slice(0, 10);
    const hook = (body) => hooksMod.parseHookPayload(body, 'Asia/Kolkata');
    check('hook free text: 6pm / at 6:30pm / 18:30 / 12am / 12pm stripped to time',
      hook('gym 6pm').title === 'gym' && hook('gym 6pm').time === '18:00' &&
      hook('gym at 6:30pm').title === 'gym' && hook('gym at 6:30pm').time === '18:30' &&
      hook('gym 18:30').time === '18:30' && hook('gym 6:30').time === '06:30' &&
      hook('gym 12am').time === '00:00' && hook('gym 12pm').time === '12:00' &&
      hook('gym').time === null);
    check('hook free text: tomorrow/#tags combine with time in any order',
      hook('gym tomorrow 6pm #home').date === hookTomorrow &&
      hook('gym tomorrow 6pm #home').time === '18:00' &&
      hook('gym tomorrow 6pm #home').title === 'gym' &&
      hook('gym tomorrow 6pm #home').tags.includes('home') &&
      hook('gym 6pm tomorrow').date === hookTomorrow &&
      hook('gym 6pm tomorrow').time === '18:00' &&
      hook('gym #home at 6:30 pm tomorrow').time === '18:30' &&
      hook('gym #home at 6:30 pm tomorrow').date === hookTomorrow &&
      hook({ command: '/yoloday', text: 'gym tomorrow 6pm', trigger_id: 'tr-time' }).time === '18:00');
    check('hook free text: titles with numbers / invalid times not mangled',
      hook('read chapter 6').title === 'read chapter 6' && hook('read chapter 6').time === null &&
      hook('buy 2 tickets').title === 'buy 2 tickets' && hook('buy 2 tickets').time === null &&
      hook('meet at 6').title === 'meet at 6' && hook('meet at 6').time === null &&
      hook('gym 25:00').title === 'gym 25:00' && hook('gym 25:00').time === null &&
      hook('gym 13pm').title === 'gym 13pm' && hook('gym 13pm').time === null &&
      hook('flight 6:30am departure').title === 'flight 6:30am departure' &&
      hook('flight 6:30am departure').time === null &&
      hook("call tomorrow's client").time === null);
    check('hook JSON time: valid wins, invalid falls back to parsed/null; task carries it',
      hook({ title: 'gym', time: '07:15' }).time === '07:15' &&
      hook({ title: 'gym 6pm', time: '07:15' }).time === '07:15' &&
      hook({ title: 'gym 6pm', time: 'bad' }).time === '18:00' &&
      hook({ title: 'gym', time: '6pm' }).time === null &&
      hooksMod.hookInputToTask(hook('gym 6pm'), 'hook-1').time === '18:00' &&
      hooksMod.hookInputToTask(hook('gym'), 'hook-2').time === null);
  }
  const normNotes = notesMod.normalizeNotes([
    { id: 'n1', title: '  Trip  ', body: 'Pack', date: '2026-12-25', pinned: true, createdAt: 1766000000000, updatedAt: 1766000001000, extra: 'drop' },
    { id: 'n2', title: '', body: 'Body only', date: '2026-02-30', pinned: 'yes' },
    { id: 'n1', title: 'Trip updated', body: 'Pack light', date: null, pinned: false, createdAt: 1766000000000, updatedAt: 1766000002000 },
  ], 1766000003000);
  check('notes normalize: dedupe last-write, invalid date -> null, pin strict, unknown dropped',
    normNotes.invalidIndex === -1 && normNotes.notes.length === 2 &&
    normNotes.notes[0].title === 'Trip updated' && normNotes.notes[0].pinned === false &&
    normNotes.notes[0].date === null && !('extra' in normNotes.notes[0]) &&
    normNotes.notes[1].body === 'Body only' && normNotes.notes[1].date === null &&
    normNotes.notes[1].pinned === false &&
    normNotes.notes[1].createdAt === 1766000003000 &&
    normNotes.notes[1].updatedAt === 1766000003000,
    JSON.stringify(normNotes));
  check('note with empty title+body invalid; title/body truncated to 200/10000',
    notesMod.normalizeNotes([{ id: 'x', title: ' ', body: '  ' }]).invalidIndex === 0 &&
    notesMod.normalizeNote({ id: 'big', title: 't'.repeat(250), body: 'b'.repeat(10050) }).title.length === 200 &&
    notesMod.normalizeNote({ id: 'big', title: 't', body: 'b'.repeat(10050) }).body.length === 10000);
  const normTags = tagsMod.normalizeTagDefs([
    { id: 'tag1', name: ' #Deep Work ', color: 'BLUE', createdAt: 1766000000000, updatedAt: 1766000001000, extra: 'drop' },
    { id: 'tag2', name: 'home', color: 'pink' },
    { id: 'tag1', name: 'focus', color: 'teal', createdAt: 1766000000000, updatedAt: 1766000002000 },
    { id: 'tag3', name: '#HOME', color: 'red', createdAt: 1766000000000 },
  ], 1766000003000);
  check('tags normalize: name like task tags, dedupe by id+name keep last, unknown dropped',
    normTags.invalidIndex === -1 && normTags.tags.length === 2 &&
    normTags.tags[0].id === 'tag1' && normTags.tags[0].name === 'focus' &&
    normTags.tags[0].color === 'teal' && !('extra' in normTags.tags[0]) &&
    normTags.tags[1].id === 'tag3' && normTags.tags[1].name === 'home' &&
    normTags.tags[1].color === 'red' && normTags.tags[1].updatedAt === 1766000000000,
    JSON.stringify(normTags));
  check('tag invalid name/color -> invalidIndex + field',
    tagsMod.normalizeTagDefs([{ id: 'x', name: ' # ', color: 'blue' }]).invalidField === 'name' &&
    tagsMod.normalizeTagDefs([{ id: 'x', name: 'ok', color: 'magenta' }]).invalidIndex === 0 &&
    tagsMod.normalizeTagDefs([{ id: 'x', name: 'ok', color: 'magenta' }]).invalidField === 'color' &&
    tagsMod.normalizeTagName('  #My  Tag ') === 'my-tag' &&
    tagsMod.normalizeTagName('x'.repeat(50)).length === 40);
  check('tag default colours: source fixed, others deterministic from palette',
    tagsMod.defaultColorForTag('calendar') === 'green' &&
    tagsMod.defaultColorForTag('jira') === 'blue' &&
    tagsMod.defaultColorForTag('slack') === 'purple' &&
    tagsMod.defaultColorForTag('notion') === 'gray' &&
    tagsMod.defaultColorForTag('webhook') === 'orange' &&
    tagsMod.defaultColorForTag('github') === 'teal' &&
    tagsMod.defaultColorForTag('confluence') === 'blue' &&
    tagsMod.defaultColorForTag('outlook') === 'blue' &&
    tagsMod.TAG_COLORS.includes(tagsMod.defaultColorForTag('deep-work')) &&
    tagsMod.defaultColorForTag('deep-work') === tagsMod.defaultColorForTag('#Deep Work'));
  const ensured = tagsMod.ensureTagDefs(
    [{ id: 'keep', name: 'jira', color: 'pink', createdAt: 1, updatedAt: 2 }],
    ['jira', '#Slack', 'slack', '  ', 'home'],
    1766000003000,
  );
  check('ensureTagDefs adds missing with defaults, never removes/recolours',
    ensured.changed === true && ensured.tags.length === 3 &&
    ensured.tags[0].color === 'pink' &&
    ensured.tags[1].name === 'slack' && ensured.tags[1].color === 'purple' &&
    ensured.tags[1].createdAt === 1766000003000 &&
    ensured.tags[2].name === 'home' &&
    tagsMod.ensureTagDefs(ensured.tags, ['jira', 'home']).changed === false,
    JSON.stringify(ensured));
  const cascadeTasks = [
    { id: 'a', tags: ['work', 'office', 'gone', 'kept'] },
    { id: 'b', tags: ['home'] },
  ];
  const cascaded = tagsMod.cascadeTagDefsToTasks(cascadeTasks,
    [
      { id: '1', name: 'work', color: 'blue', createdAt: 1, updatedAt: 1 },
      { id: '2', name: 'home', color: 'pink', createdAt: 1, updatedAt: 1 },
      { id: '3', name: 'gone', color: 'gray', createdAt: 1, updatedAt: 1 },
      { id: '4', name: 'kept', color: 'gray', createdAt: 1, updatedAt: 1 },
    ],
    [
      { id: '1', name: 'office', color: 'blue', createdAt: 1, updatedAt: 2 },
      { id: '2', name: 'work', color: 'pink', createdAt: 1, updatedAt: 2 },
      { id: '9', name: 'kept', color: 'teal', createdAt: 2, updatedAt: 2 },
    ]);
  check('tag cascade: rename+swap simultaneous, collision dedupes, delete removes, name under new id kept',
    cascaded.changed === true &&
    cascaded.tasks[0].tags.join(',') === 'office,kept' &&
    cascaded.tasks[1].tags.join(',') === 'work',
    JSON.stringify(cascaded));
  const calTask = integrationsMod.googleEventToTask(
    { id: 'ev1', summary: 'Standup', status: 'confirmed' }, '2026-12-21',
  );
  check('google event -> calendar task today',
    calTask.date === '2026-12-21' && calTask.tags[0] === 'calendar' &&
    calTask.source === 'google-calendar' && calTask.externalId === 'ev1');
  check('declined/cancelled google events skipped',
    integrationsMod.googleEventToTask({ id: 'e2', status: 'cancelled' }, '2026-12-21') === null &&
    integrationsMod.googleEventToTask(
      { id: 'e3', summary: 'X', attendees: [{ self: true, responseStatus: 'declined' }] },
      '2026-12-21',
    ) === null);
  check('google 403 reasons mapped to plain fixes',
    integrationsMod.googleCalendarErrorMessage(403, {
      error: { status: 'PERMISSION_DENIED', message: 'Google Calendar API has not been used in project 123 before or it is disabled.' },
    }).includes('not enabled') &&
    integrationsMod.googleCalendarErrorMessage(403, {
      error: { status: 'PERMISSION_DENIED', message: 'Request had insufficient authentication scopes.' },
    }).includes('Disconnect') &&
    integrationsMod.googleCalendarErrorMessage(500, {}).includes('(500)'));
  const jiraTask = integrationsMod.jiraIssueToTask(
    {
      key: 'ABC-9',
      fields: {
        summary: 'Fix login', duedate: '2026-12-25',
        priority: { name: 'High' },
        customfield_10010: { ongoingCycle: { remainingTime: { millis: -1000 } } },
      },
    },
    '2026-12-21',
  );
  check('jira issue -> task with due date, priority + sla-breached tags',
    jiraTask.title === 'ABC-9: Fix login' && jiraTask.date === '2026-12-25' &&
    jiraTask.tags.includes('jira') && jiraTask.tags.includes('high') &&
    jiraTask.tags.includes('sla-breached') && jiraTask.externalId === 'ABC-9');
  const jiraNoDue = integrationsMod.jiraIssueToTask(
    { key: 'ABC-10', fields: { summary: 'No due', duedate: null } }, '2026-12-21',
  );
  check('jira issue without due date -> today', jiraNoDue.date === '2026-12-21');
  // Token refresh persistence: classification, retry, counting. Stub fetchImpl
  // — no real provider calls. Credentials come from process env
  // (providerCredentials reads it at call time).
  process.env.GOOGLE_CALENDAR_CLIENT_ID = 'dummy-gcal-client-id';
  process.env.GOOGLE_CALENDAR_CLIENT_SECRET = 'dummy-gcal-client-secret';
  process.env.JIRA_CLIENT_ID = 'dummy-jira-client-id';
  process.env.JIRA_CLIENT_SECRET = 'dummy-jira-client-secret';
  process.env.INTEGRATION_ENCRYPTION_KEY = INT_KEY_HEX;
  const gcal = integrationsMod.resolveProvider('google-calendar');
  const jira = integrationsMod.resolveProvider('jira');
  const noSleep = async () => {};
  const jsonRes = (status, body, headers = {}) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    json: async () => body,
  });
  const expiredTokens = {
    accessToken: 'old-access', refreshToken: 'refresh-1',
    expiresAt: new Date(Date.now() - 1000).toISOString(),
    scope: null, accountLabel: 'a@example.com', cloudId: 'cloud-1', siteUrl: null,
  };
  check('revoked-grant classification: invalid_grant yes, invalid_client no',
    integrationsMod.isRevokedGrantError({ error: 'invalid_grant' }) === true &&
    integrationsMod.isRevokedGrantError({ error: 'invalid_client' }) === false &&
    integrationsMod.isRevokedGrantError({ error: 'unauthorized_client' }) === false &&
    integrationsMod.isTransientProviderStatus(429) === true &&
    integrationsMod.isTransientProviderStatus(503) === true &&
    integrationsMod.isTransientProviderStatus(403) === false);
  check('backoff honours Retry-After but caps it',
    integrationsMod.providerBackoffMs(0, 2000) === 2000 &&
    integrationsMod.providerBackoffMs(0, 600000) === 15000 &&
    integrationsMod.providerBackoffMs(10) <= 15000);
  {
    // Expired access token refreshes; Google omits refresh_token, so
    // the stored one is kept. Exactly 1 provider call.
    const counter = { count: 0 };
    const fresh = await integrationsMod.ensureFreshTokens(gcal, expiredTokens, false, {
      counter, sleep: noSleep,
      fetchImpl: async () => jsonRes(200, { access_token: 'new-access', expires_in: 3600 }),
    });
    check('expired google token refreshes, refresh token kept, 1 api call',
      fresh.changed === true && fresh.tokens.accessToken === 'new-access' &&
      fresh.tokens.refreshToken === 'refresh-1' && counter.count === 1);
    // Unexpired token: no call at all.
    const counter2 = { count: 0 };
    const still = await integrationsMod.ensureFreshTokens(gcal, fresh.tokens, false, {
      counter: counter2, sleep: noSleep,
      fetchImpl: async () => { throw new Error('must not be called'); },
    });
    check('unexpired token is not refreshed (0 api calls)',
      still.changed === false && counter2.count === 0);
  }
  {
    // Jira rotates the refresh token: the new one replaces the old.
    const fresh = await integrationsMod.ensureFreshTokens(jira, expiredTokens, false, {
      sleep: noSleep,
      fetchImpl: async () => jsonRes(200, {
        access_token: 'jira-access', refresh_token: 'refresh-2', expires_in: 3600,
      }),
    });
    check('jira refresh-token rotation is stored',
      fresh.tokens.refreshToken === 'refresh-2' && fresh.tokens.cloudId === 'cloud-1');
  }
  {
    // Transient 500s retry with backoff, then succeed: 3 calls, no
    // needs-reconnect.
    const counter = { count: 0 };
    let calls = 0;
    const fresh = await integrationsMod.ensureFreshTokens(gcal, expiredTokens, false, {
      counter, sleep: noSleep,
      fetchImpl: async () => (++calls < 3
        ? jsonRes(500, { error: 'backend' })
        : jsonRes(200, { access_token: 'recovered', expires_in: 3600 })),
    });
    check('transient refresh failures retry and recover (3 api calls)',
      fresh.tokens.accessToken === 'recovered' && counter.count === 3);
  }
  {
    // invalid_grant: no retry, NEEDS_RECONNECT — the only
    // disconnect-marking outcome.
    const counter = { count: 0 };
    let err = null;
    try {
      await integrationsMod.ensureFreshTokens(gcal, expiredTokens, false, {
        counter, sleep: noSleep,
        fetchImpl: async () => jsonRes(400, { error: 'invalid_grant' }),
      });
    } catch (e) { err = e; }
    check('invalid_grant -> NEEDS_RECONNECT, no retry (1 api call)',
      err?.code === 'NEEDS_RECONNECT' && err?.needsReconnect === true &&
      err?.status === 401 && counter.count === 1, String(err));
  }
  {
    // Persistent 429: retries exhaust as transient, never
    // needs-reconnect.
    const counter = { count: 0 };
    let err = null;
    try {
      await integrationsMod.ensureFreshTokens(jira, expiredTokens, false, {
        counter, sleep: noSleep,
        fetchImpl: async () => jsonRes(429, {}, { 'retry-after': '1' }),
      });
    } catch (e) { err = e; }
    check('persistent 429 -> PROVIDER_RATE_LIMITED transient, connection kept',
      err?.code === 'PROVIDER_RATE_LIMITED' && err?.transient === true &&
      err?.needsReconnect === false && counter.count === 3, String(err));
  }
  {
    // Expired with no refresh token stored -> needs reconnect.
    let err = null;
    try {
      await integrationsMod.ensureFreshTokens(
        gcal, { ...expiredTokens, refreshToken: null }, false, { sleep: noSleep },
      );
    } catch (e) { err = e; }
    check('expired token without refresh token -> NEEDS_RECONNECT',
      err?.code === 'NEEDS_RECONNECT' && err?.needsReconnect === true);
  }
  {
    // Calendar fetch: 429 then 200, one page, calls counted; 403
    // keeps the plain-language fix and is not retried.
    const counter = { count: 0 };
    let calls = 0;
    const tasks = await integrationsMod.fetchGoogleCalendarTasks('tok', 'Asia/Kolkata', {
      counter, sleep: noSleep,
      fetchImpl: async () => (++calls === 1
        ? jsonRes(429, {}, { 'retry-after': '1' })
        : jsonRes(200, { items: [{ id: 'ev9', summary: 'Sync me', status: 'confirmed' }] })),
    });
    check('calendar fetch retries 429, imports event, counts 2 api calls',
      tasks.length === 1 && tasks[0].externalId === 'ev9' && counter.count === 2);
    const counter403 = { count: 0 };
    let err = null;
    try {
      await integrationsMod.fetchGoogleCalendarTasks('tok', 'Asia/Kolkata', {
        counter: counter403, sleep: noSleep,
        fetchImpl: async () => jsonRes(403, {
          error: { status: 'PERMISSION_DENIED', message: 'Google Calendar API has not been used in project 1 before or it is disabled.' },
        }),
      });
    } catch (e) { err = e; }
    check('calendar 403 not retried, plain fix, not needs-reconnect',
      err?.message.includes('not enabled') && err?.needsReconnect === false &&
      counter403.count === 1, String(err));
  }
  {
    // Jira fetch: two pages = 2 api calls.
    const counter = { count: 0 };
    let calls = 0;
    const tasks = await integrationsMod.fetchJiraTasks('tok', 'cloud-1', 'Asia/Kolkata', {
      counter, sleep: noSleep,
      fetchImpl: async () => (++calls === 1
        ? jsonRes(200, { issues: [{ key: 'ABC-1', fields: { summary: 'One' } }], nextPageToken: 'p2', isLast: false })
        : jsonRes(200, { issues: [{ key: 'ABC-2', fields: { summary: 'Two' } }], isLast: true })),
    });
    check('jira fetch paginates, counts 2 api calls',
      tasks.length === 2 && counter.count === 2);
  }
  {
    // Notion: page mapping (title + due date, tags; undated/done skipped),
    // database list + query pagination, refresh rotation via Basic+JSON.
    const notionTask = integrationsMod.notionPageToTask({
      id: 'page-1',
      properties: {
        Name: { type: 'title', title: [{ plain_text: 'Ship it' }] },
        'Due date': { type: 'date', date: { start: '2026-12-25' } },
        Tags: { type: 'multi_select', multi_select: [{ name: 'Work' }] },
        Status: { type: 'status', status: { name: 'In progress' } },
      },
    });
    check('notion page -> task with due date + notion/work tags',
      notionTask.title === 'Ship it' && notionTask.date === '2026-12-25' &&
      notionTask.source === 'notion' && notionTask.externalId === 'page-1' &&
      notionTask.tags.includes('notion') && notionTask.tags.includes('work'));
    check('notion undated/done/archived pages skipped',
      integrationsMod.notionPageToTask({ id: 'p2', properties: {
        Name: { type: 'title', title: [{ plain_text: 'Backlog' }] },
        Due: { type: 'date', date: null },
      } }) === null &&
      integrationsMod.notionPageToTask({ id: 'p3', properties: {
        Name: { type: 'title', title: [{ plain_text: 'Done thing' }] },
        Due: { type: 'date', date: { start: '2026-12-25' } },
        Status: { type: 'status', status: { name: 'Done' } },
      } }) === null &&
      integrationsMod.notionPageToTask({ id: 'p4', archived: true, properties: {
        Name: { type: 'title', title: [{ plain_text: 'Old' }] },
        Due: { type: 'date', date: { start: '2026-12-25' } },
      } }) === null);
    const counter = { count: 0 };
    const seen = [];
    const databases = await integrationsMod.listNotionDatabases('tok', {
      counter, sleep: noSleep,
      fetchImpl: async (url, init) => {
        seen.push({ url, headers: init.headers, body: JSON.parse(init.body) });
        return jsonRes(200, { results: [
          { id: 'db-1', object: 'data_source', title: [{ plain_text: 'Tasks' }] },
          { id: 'db-2', object: 'data_source', title: [] },
        ], has_more: false });
      },
    });
    check('notion database list: search data_sources, version header, names',
      databases.length === 2 && databases[0].name === 'Tasks' &&
      databases[1].name === 'Untitled database' && counter.count === 1 &&
      seen[0].url.endsWith('/v1/search') &&
      seen[0].headers['Notion-Version'] === '2025-09-03' &&
      seen[0].body.filter.value === 'data_source');
    const qCounter = { count: 0 };
    let qCalls = 0;
    const qTasks = await integrationsMod.fetchNotionTasks('tok', 'db-1', {
      counter: qCounter, sleep: noSleep,
      fetchImpl: async (url) => {
        qCalls += 1;
        if (!url.includes('/v1/data_sources/db-1/query')) throw new Error(url);
        return qCalls === 1
          ? jsonRes(200, { results: [{ id: 'pg1', properties: {
              Name: { type: 'title', title: [{ plain_text: 'One' }] },
              Due: { type: 'date', date: { start: '2026-12-26' } },
            } }], has_more: true, next_cursor: 'c2' })
          : jsonRes(200, { results: [], has_more: false });
      },
    });
    check('notion query paginates data source, counts 2 api calls',
      qTasks.length === 1 && qTasks[0].externalId === 'pg1' && qCounter.count === 2);
    let noDbErr = null;
    try { await integrationsMod.fetchNotionTasks('tok', null, { sleep: noSleep }); }
    catch (e) { noDbErr = e; }
    check('notion sync without picked database -> 409 choose-database',
      noDbErr?.status === 409 && noDbErr?.code === 'NOTION_DATABASE_NOT_SELECTED');
    process.env.NOTION_CLIENT_ID = 'dummy-notion-client-id';
    process.env.NOTION_CLIENT_SECRET = 'dummy-notion-client-secret';
    const notion = integrationsMod.resolveProvider('notion');
    let refreshInit = null;
    const refreshed = await integrationsMod.ensureFreshTokens(
      notion, { ...expiredTokens, expiresAt: null }, true, {
        sleep: noSleep,
        fetchImpl: async (url, init) => {
          refreshInit = init;
          return jsonRes(200, { access_token: 'notion-new', refresh_token: 'notion-refresh-2' });
        },
      });
    check('notion refresh rotates pair, Basic auth + JSON body',
      refreshed.tokens.accessToken === 'notion-new' &&
      refreshed.tokens.refreshToken === 'notion-refresh-2' &&
      refreshInit.headers.Authorization.startsWith('Basic ') &&
      JSON.parse(refreshInit.body).grant_type === 'refresh_token');
    check('teams provider removed',
      integrationsMod.resolveProvider('teams') === null &&
      integrationsMod.resolveProvider('microsoft-teams') === null &&
      !integrationsMod.INTEGRATION_PROVIDERS.some((p) => p.id === 'teams'));
  }
  // GitHub/GitLab needs-you sync: stubbed fetch, mapping + prune.
  {
    const devSync = await import('../dist/services/devSync.js');
    check('github/gitlab providers sync-implemented, scopes set',
      integrationsMod.resolveProvider('github').syncImplemented === true &&
      integrationsMod.resolveProvider('gitlab').syncImplemented === true &&
      integrationsMod.resolveProvider('github').scopes.includes('repo') &&
      integrationsMod.resolveProvider('gitlab').scopes.includes('read_api'));
    check('github dedicated pair wins over sign-in fallback; half-set pair falls back whole',
      integrationsMod.githubIntegrationUsesLoginApp(
        { GITHUB_CLIENT_ID: 'login-id', GITHUB_CLIENT_SECRET: 'login-secret' }) === true &&
      integrationsMod.githubIntegrationUsesLoginApp(
        { GITHUB_CLIENT_ID: 'login-id', GITHUB_CLIENT_SECRET: 'login-secret',
          GITHUB_INTEGRATION_CLIENT_ID: 'int-id', GITHUB_INTEGRATION_CLIENT_SECRET: 'int-secret' }) === false &&
      integrationsMod.githubIntegrationUsesLoginApp(
        { GITHUB_CLIENT_ID: 'login-id', GITHUB_CLIENT_SECRET: 'login-secret',
          GITHUB_INTEGRATION_CLIENT_ID: 'int-id' }) === true &&
      integrationsMod.githubIntegrationUsesLoginApp({}) === false &&
      integrationsMod.missingEnvFor(integrationsMod.resolveProvider('github'),
        { GITHUB_CLIENT_ID: 'login-id', GITHUB_CLIENT_SECRET: 'login-secret',
          INTEGRATION_ENCRYPTION_KEY: INT_KEY_HEX }).length === 0 &&
      integrationsMod.missingEnvFor(integrationsMod.resolveProvider('github'),
        { INTEGRATION_ENCRYPTION_KEY: INT_KEY_HEX })
        .includes('GITHUB_INTEGRATION_CLIENT_ID'));
    check('github changes-requested: latest review per reviewer wins',
      devSync.githubChangesRequested([
        { user: { login: 'a' }, state: 'CHANGES_REQUESTED' },
        { user: { login: 'a' }, state: 'APPROVED' },
      ]) === false &&
      devSync.githubChangesRequested([
        { user: { login: 'a' }, state: 'APPROVED' },
        { user: { login: 'b' }, state: 'CHANGES_REQUESTED' },
        { user: { login: 'b' }, state: 'COMMENTED' },
      ]) === true);
    const ghItem = (number, title) => ({
      number, title,
      repository_url: 'https://api.github.com/repos/acme/app',
      html_url: `https://github.com/acme/app/pull/${number}`,
    });
    const ghFetch = async (url) => {
      const u = String(url);
      if (u.endsWith('/user')) return jsonRes(200, { login: 'yash' });
      if (u.includes('review-requested')) return jsonRes(200, { items: [ghItem(1, 'Review me')] });
      if (u.includes('assignee')) return jsonRes(200, { items: [ghItem(2, 'Fix bug')] });
      if (u.includes('mentions')) return jsonRes(200, { items: [ghItem(1, 'Review me'), ghItem(3, 'Ping')] });
      if (u.includes('author')) return jsonRes(200, { items: [ghItem(4, 'My PR')] });
      if (u.includes('/reviews')) return jsonRes(200, [{ user: { login: 'a' }, state: 'CHANGES_REQUESTED' }]);
      if (u.includes('/check-runs')) return jsonRes(200, { check_runs: [{ conclusion: 'failure' }] });
      if (u.includes('/pulls/4')) return jsonRes(200, { head: { sha: 'abc' } });
      return jsonRes(404, {});
    };
    const ghTasks = await devSync.fetchGitHubTasks('tok', '2026-12-22',
      { fetchImpl: ghFetch, sleep: noSleep });
    check('github sync: review+assigned+mention deduped+changes+ci needs-you tasks',
      ghTasks.length === 5 &&
      ghTasks.every((x) => x.priority === 'needs-you' && x.date === '2026-12-22' &&
        x.tags.includes('github') && x.tags.includes('needs-you') && x.url) &&
      ghTasks.some((x) => x.externalId === 'ci:acme/app#4') &&
      ghTasks.filter((x) => x.externalId.endsWith('#1')).length === 1,
      JSON.stringify(ghTasks.map((x) => x.externalId)));
    const ghNoMentions = await devSync.fetchGitHubTasks('tok', '2026-12-22',
      { fetchImpl: ghFetch, sleep: noSleep, options: { includeMentions: false, includeCi: false } });
    check('github sync options toggle categories off',
      ghNoMentions.length === 3 &&
      !ghNoMentions.some((x) => x.externalId.startsWith('mention:') || x.externalId.startsWith('ci:')));
    const glFetch = async (url) => {
      const u = String(url);
      if (u.endsWith('/user')) return jsonRes(200, { username: 'yash' });
      if (u.includes('reviewer_username')) return jsonRes(200, [
        { iid: 1, project_id: 9, title: 'Review MR', web_url: 'https://gitlab.com/a/b/-/merge_requests/1', references: { full: 'a/b!1' } }]);
      if (u.includes('/issues?')) return jsonRes(200, [
        { iid: 2, project_id: 9, title: 'Bug', web_url: 'https://gitlab.com/a/b/-/issues/2', references: { full: 'a/b#2' } }]);
      if (u.includes('/todos?')) return jsonRes(200, [
        { id: 77, target_url: 'https://gitlab.com/a/b/-/merge_requests/3', project: { id: 9 },
          target: { iid: 3, title: 'Ping', references: { full: 'a/b!3' } } }]);
      if (u.includes('created_by_me')) return jsonRes(200, [
        { iid: 4, project_id: 9, title: 'My MR', web_url: 'https://gitlab.com/a/b/-/merge_requests/4', references: { full: 'a/b!4' } }]);
      if (u.includes('/reviewers')) return jsonRes(200, [{ state: 'changes_requested' }]);
      if (u.includes('/pipelines')) return jsonRes(200, [{ status: 'failed' }]);
      return jsonRes(404, {});
    };
    const glTasks = await devSync.fetchGitLabTasks('tok', '2026-12-22',
      { fetchImpl: glFetch, sleep: noSleep });
    check('gitlab sync: review+assigned+mention+changes+pipeline needs-you tasks',
      glTasks.length === 5 &&
      glTasks.every((x) => x.priority === 'needs-you' && x.source === 'gitlab' &&
        x.tags.includes('gitlab') && x.url) &&
      glTasks.some((x) => x.title.startsWith('Pipeline failed a/b!4')),
      JSON.stringify(glTasks.map((x) => x.externalId)));
    const pruned = tasksMod.mergeImportedTasks(
      [...ghTasks, { id: 'mine', title: 'Mine', done: false, date: '2026-12-22', time: null, tags: [], createdAt: 1 }],
      ghTasks.slice(0, 1), { pruneSource: 'github' });
    check('merge pruneSource removes resolved dev tasks, keeps manual',
      pruned.counts.removed === 4 && pruned.tasks.length === 2 &&
      pruned.tasks.some((x) => x.id === 'mine'));
  }

  // Confluence/Outlook sync: stubbed fetch, mapping + prune.
  {
    const workSync = await import('../dist/services/workSync.js');
    const confluence = integrationsMod.resolveProvider('confluence');
    const outlook = integrationsMod.resolveProvider('outlook');
    check('confluence/outlook sync-implemented, refresh required, scopes set',
      confluence.syncImplemented === true && outlook.syncImplemented === true &&
      confluence.refreshTokenRequired === true && outlook.refreshTokenRequired === true &&
      confluence.scopes.includes('search:confluence') &&
      confluence.scopes.includes('read:task:confluence') &&
      confluence.scopes.includes('offline_access') &&
      outlook.scopes.join(' ') === 'offline_access User.Read Calendars.Read Mail.Read');
    check('confluence falls back to Jira Atlassian app pair whole',
      integrationsMod.missingEnvFor(confluence,
        { JIRA_CLIENT_ID: 'jira-id', JIRA_CLIENT_SECRET: 'jira-secret',
          INTEGRATION_ENCRYPTION_KEY: INT_KEY_HEX }).length === 0 &&
      integrationsMod.missingEnvFor(confluence,
        { JIRA_CLIENT_ID: 'jira-id', JIRA_CLIENT_SECRET: 'jira-secret',
          CONFLUENCE_CLIENT_ID: 'half-set',
          INTEGRATION_ENCRYPTION_KEY: INT_KEY_HEX }).length === 0 &&
      integrationsMod.missingEnvFor(confluence,
        { INTEGRATION_ENCRYPTION_KEY: INT_KEY_HEX })
        .includes('CONFLUENCE_CLIENT_ID'));
    check('confluence task body storage -> plain text',
      workSync.confluenceTaskText(
        { storage: { value: '<p>Ship <strong>docs</strong> &amp; review&nbsp;now</p>' } },
      ) === 'Ship docs & review now' &&
      workSync.confluenceTaskText(null) === '');
    const confUrls = [];
    let confTaskCalls = 0;
    const confFetch = async (url) => {
      const u = String(url);
      confUrls.push(u);
      if (u.includes('/rest/api/user/current')) {
        return jsonRes(200, { accountId: 'acc-1', displayName: 'Yash' });
      }
      if (u.includes('/api/v2/tasks')) {
        confTaskCalls += 1;
        return confTaskCalls === 1
          ? jsonRes(200, { results: [
              { id: 11, pageId: '101', status: 'incomplete', dueAt: '2026-12-25T00:00:00.000Z',
                body: { storage: { value: '<p>Ship <strong>docs</strong></p>' } } },
              { id: 12, pageId: '102', status: 'incomplete', dueAt: '2026-12-01T00:00:00.000Z', body: null },
              { id: 13, pageId: '102', status: 'complete', body: { storage: { value: 'Done thing' } } },
            ], _links: { next: '/wiki/api/v2/tasks?cursor=c2' } })
          : jsonRes(200, { results: [
              { id: 14, pageId: '103', status: 'incomplete',
                body: { storage: { value: 'Review RFC' } } },
            ] });
      }
      if (u.includes('/rest/api/content/search')) {
        const cql = new URL(u).searchParams.get('cql');
        if (cql.includes('mention')) {
          return jsonRes(200, { results: [
            { id: '101', title: 'Launch plan', _links: { webui: '/spaces/ENG/pages/101' } },
            { id: '102', title: 'Retro notes', _links: { webui: '/spaces/ENG/pages/102' } },
          ] });
        }
        return jsonRes(200, { results: [
          { id: '101', title: 'Launch plan', _links: { webui: '/spaces/ENG/pages/101' } },
          { id: '103', title: 'Roadmap', _links: { webui: '/spaces/ENG/pages/103' } },
        ] });
      }
      return jsonRes(404, {});
    };
    const confCounter = { count: 0 };
    const confTasks = await workSync.fetchConfluenceTasks(
      'tok', 'cloud-9', '2026-12-22',
      { fetchImpl: confFetch, sleep: noSleep, counter: confCounter,
        siteUrl: 'https://acme.atlassian.net' });
    const confByExt = Object.fromEntries(confTasks.map((x) => [x.externalId, x]));
    check('confluence sync: assigned (paginated, due dates) + mentions + watched deduped',
      confTasks.length === 6 &&
      confByExt['task:11'].title === 'Ship docs' &&
      confByExt['task:11'].date === '2026-12-25' &&
      confByExt['task:11'].priority === 'needs-you' &&
      confByExt['task:11'].tags.join(',') === 'confluence,needs-you,assigned' &&
      confByExt['task:11'].url === 'https://acme.atlassian.net/wiki/pages/viewpage.action?pageId=101' &&
      confByExt['task:12'].title === 'Assigned Confluence task' &&
      confByExt['task:12'].date === '2026-12-22' &&
      !confByExt['task:13'] && Boolean(confByExt['task:14']) &&
      confByExt['mention:101'].title === 'Mention: Launch plan' &&
      confByExt['mention:101'].url === 'https://acme.atlassian.net/wiki/spaces/ENG/pages/101' &&
      !confByExt['watched:101'] &&
      confByExt['watched:103'].title === 'Updated: Roadmap' &&
      confByExt['watched:103'].priority === undefined &&
      confByExt['watched:103'].tags.join(',') === 'confluence,watched' &&
      confTasks.every((x) => x.source === 'confluence'),
      JSON.stringify(confTasks.map((x) => [x.externalId, x.title, x.date])));
    check('confluence sync: accountId filter, CQL windows, api calls counted',
      confUrls.some((u) => u.includes('/ex/confluence/cloud-9/wiki/api/v2/tasks') &&
        u.includes('assigned-to=acc-1') && u.includes('status=incomplete')) &&
      confUrls.some((u) => decodeURIComponent(u.replace(/\+/g, ' ')).includes('mention = currentUser()') &&
        decodeURIComponent(u).includes('now("-30d")')) &&
      confUrls.some((u) => decodeURIComponent(u.replace(/\+/g, ' ')).includes('watcher = currentUser()') &&
        decodeURIComponent(u).includes('now("-7d")')) &&
      confCounter.count === 5, confUrls.join(' '));
    confUrls.length = 0;
    confTaskCalls = 0;
    const confAssignedOnly = await workSync.fetchConfluenceTasks(
      'tok', 'cloud-9', '2026-12-22',
      { fetchImpl: confFetch, sleep: noSleep,
        options: { includeMentions: false, includeWatchedUpdates: false } });
    check('confluence options toggle mentions/watched off (no search calls)',
      confAssignedOnly.length === 3 &&
      !confUrls.some((u) => u.includes('/content/search')));
    let confNoCloud = null;
    try {
      await workSync.fetchConfluenceTasks('tok', null, '2026-12-22', { sleep: noSleep });
    } catch (e) { confNoCloud = e; }
    check('confluence sync without cloudId -> 409 reconnect',
      confNoCloud?.status === 409 && confNoCloud?.code === 'INTEGRATION_INCOMPLETE');
    let confFail = null;
    try {
      await workSync.fetchConfluenceTasks('tok', 'cloud-9', '2026-12-22', {
        sleep: noSleep,
        fetchImpl: async (url) => String(url).includes('/user/current')
          ? jsonRes(200, { accountId: 'acc-1' })
          : jsonRes(500, {}),
      });
    } catch (e) { confFail = e; }
    check('confluence fetch failure throws (never a partial prune set)',
      confFail?.code === 'PROVIDER_UNAVAILABLE' && confFail?.transient === true);
    const confPruned = tasksMod.mergeImportedTasks(
      [...confTasks, { id: 'mine', title: 'Mine', done: false, date: '2026-12-22', time: null, tags: [], createdAt: 1 }],
      confTasks.slice(0, 2), { pruneSource: 'confluence' });
    check('merge pruneSource removes resolved confluence tasks, keeps manual',
      confPruned.counts.removed === 4 && confPruned.tasks.length === 3 &&
      confPruned.tasks.some((x) => x.id === 'mine'));

    // Outlook: calendarView today (IST) + flagged mail.
    const todayKey = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date());
    const [oy, om, od] = todayKey.split('-').map(Number);
    const tomorrowKey = new Date(Date.UTC(oy, om - 1, od + 1)).toISOString().slice(0, 10);
    const outUrls = [];
    let outPrefer = null;
    const longId = 'AAMkAGI2' + 'x'.repeat(180);
    const outFetch = async (url, init) => {
      const u = String(url);
      outUrls.push(u);
      if (u.includes('skiptoken=p2')) {
        return jsonRes(200, { value: [
          { id: 'ev-page2', subject: 'Design review', isAllDay: false,
            start: { dateTime: `${todayKey}T09:00:00.0000000`, timeZone: 'UTC' } },
        ] });
      }
      if (u.includes('/me/calendarView')) {
        outPrefer = init.headers.Prefer;
        return jsonRes(200, { value: [
          { id: longId, subject: 'Standup', isAllDay: false,
            start: { dateTime: `${todayKey}T04:30:00.0000000`, timeZone: 'UTC' },
            webLink: 'https://outlook.office.com/calendar/item/1' },
          { id: 'ev-allday', subject: 'Holiday', isAllDay: true,
            start: { dateTime: `${todayKey}T00:00:00.0000000`, timeZone: 'UTC' } },
          { id: 'ev-declined', subject: 'Skip me', isAllDay: false,
            responseStatus: { response: 'declined' },
            start: { dateTime: `${todayKey}T06:00:00.0000000`, timeZone: 'UTC' } },
          { id: 'ev-cancelled', subject: 'Gone', isCancelled: true,
            start: { dateTime: `${todayKey}T07:00:00.0000000`, timeZone: 'UTC' } },
        ], '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/calendarView?$skiptoken=p2' });
      }
      if (u.includes('/me/messages')) {
        return jsonRes(200, { value: [
          { id: 'msg-1', subject: 'Contract to sign', isDraft: false,
            flag: { flagStatus: 'flagged', dueDateTime: { dateTime: `${tomorrowKey}T00:00:00.0000000`, timeZone: 'UTC' } },
            webLink: 'https://outlook.office.com/mail/msg-1' },
          { id: 'msg-2', subject: 'FYI only', flag: { flagStatus: 'notFlagged' } },
          { id: 'msg-3', subject: 'Draft flag', isDraft: true, flag: { flagStatus: 'flagged' } },
        ] });
      }
      return jsonRes(404, {});
    };
    const outCounter = { count: 0 };
    const outTasks = await workSync.fetchOutlookTasks('tok', 'Asia/Kolkata',
      { fetchImpl: outFetch, sleep: noSleep, counter: outCounter });
    const outByTitle = Object.fromEntries(outTasks.map((x) => [x.title, x]));
    check('outlook sync: timed (tz-converted) + all-day + paginated events, declined/cancelled skipped',
      outTasks.length === 4 &&
      outByTitle.Standup.date === todayKey && outByTitle.Standup.time === '10:00' &&
      outByTitle.Standup.tags.join(',') === 'outlook,calendar' &&
      outByTitle.Holiday.date === todayKey && outByTitle.Holiday.time === null &&
      outByTitle['Design review'].time === '14:30' &&
      !outByTitle['Skip me'] && !outByTitle.Gone &&
      outTasks.every((x) => x.source === 'outlook' && x.externalId.length <= 64),
      JSON.stringify(outTasks));
    check('outlook sync: flagged email needs-you with flag due date, others skipped',
      outByTitle['Flagged: Contract to sign'].date === tomorrowKey &&
      outByTitle['Flagged: Contract to sign'].priority === 'needs-you' &&
      outByTitle['Flagged: Contract to sign'].tags.join(',') === 'outlook,needs-you,flagged' &&
      !outByTitle['Flagged: FYI only'] && !outByTitle['Flagged: Draft flag']);
    check('outlook sync: calendarView day bounds + UTC Prefer, flag filter without orderby',
      outPrefer === 'outlook.timezone="UTC"' &&
      outUrls.some((u) => u.includes('/me/calendarView') &&
        u.includes('startDateTime=') && u.includes('endDateTime=')) &&
      outUrls.some((u) => u.includes('/me/messages') &&
        decodeURIComponent(u.replace(/\+/g, ' ')).includes("flag/flagStatus eq 'flagged'") &&
        !u.includes('orderby')) &&
      outCounter.count === 3, outUrls.join(' '));
    const outNoAllDay = await workSync.fetchOutlookTasks('tok', 'Asia/Kolkata',
      { fetchImpl: outFetch, sleep: noSleep,
        options: { includeAllDay: false, includeFlaggedEmails: false } });
    check('outlook options toggle all-day + flagged off',
      outNoAllDay.length === 2 && !outNoAllDay.some((x) => x.title === 'Holiday'));
    check('outlook externalId is a stable hash of the Graph id',
      workSync.outlookExternalId('event', longId) ===
        outByTitle.Standup.externalId &&
      workSync.outlookExternalId('event', longId) !==
        workSync.outlookExternalId('flagged', longId));
    let out401 = null;
    try {
      await workSync.fetchOutlookTasks('tok', 'Asia/Kolkata',
        { sleep: noSleep, fetchImpl: async () => jsonRes(401, {}) });
    } catch (e) { out401 = e; }
    check('outlook 401 -> INTEGRATION_EXPIRED (sync refreshes once)',
      out401?.status === 401 && out401?.code === 'INTEGRATION_EXPIRED');
    const outPruned = tasksMod.mergeImportedTasks(
      [...outTasks, { id: 'mine', title: 'Mine', done: false, date: todayKey, time: null, tags: [], createdAt: 1 }],
      [], { pruneSource: 'outlook' });
    check('merge pruneSource removes all resolved outlook tasks, keeps manual',
      outPruned.counts.removed === 4 && outPruned.tasks.length === 1);

    // Connect-time exchange: Confluence picks the confluence-scoped
    // site from the shared Atlassian app; Outlook labels via Graph /me.
    const confExchange = await integrationsMod.exchangeIntegrationCode(
      confluence, 'code-1', 'https://api.example/api/integrations/confluence/callback', {
        sleep: noSleep,
        fetchImpl: async (url, init) => {
          const u = String(url);
          if (u.includes('auth.atlassian.com/oauth/token')) {
            const body = JSON.parse(init.body);
            if (body.client_id !== 'dummy-jira-client-id') throw new Error('fallback creds not used');
            return jsonRes(200, { access_token: 'conf-access', refresh_token: 'conf-refresh', expires_in: 3600 });
          }
          if (u.includes('accessible-resources')) {
            return jsonRes(200, [
              { id: 'cloud-jira', name: 'Acme', url: 'https://acme.atlassian.net', scopes: ['read:jira-work'] },
              { id: 'cloud-conf', name: 'Acme Wiki', url: 'https://acme.atlassian.net', scopes: ['read:confluence-content.all'] },
            ]);
          }
          return jsonRes(404, {});
        },
      });
    check('confluence connect: Jira-app fallback creds, confluence site picked, refresh kept',
      confExchange.cloudId === 'cloud-conf' &&
      confExchange.siteUrl === 'https://acme.atlassian.net' &&
      confExchange.accountLabel === 'Acme Wiki' &&
      confExchange.refreshToken === 'conf-refresh');
    let confNoRefresh = null;
    try {
      await integrationsMod.exchangeIntegrationCode(
        confluence, 'code-2', 'https://api.example/cb', {
          sleep: noSleep,
          fetchImpl: async () => jsonRes(200, { access_token: 'only-access' }),
        });
    } catch (e) { confNoRefresh = e; }
    check('confluence connect without refresh token fails loudly',
      confNoRefresh?.code === 'PROVIDER_ERROR' &&
      confNoRefresh.message.includes('refresh token'));
    process.env.OUTLOOK_CLIENT_ID = 'dummy-outlook-client-id';
    process.env.OUTLOOK_CLIENT_SECRET = 'dummy-outlook-client-secret';
    let outlookTokenBody = null;
    const outlookExchange = await integrationsMod.exchangeIntegrationCode(
      outlook, 'code-3', 'https://api.example/api/integrations/outlook/callback', {
        sleep: noSleep,
        fetchImpl: async (url, init) => {
          const u = String(url);
          if (u.includes('login.microsoftonline.com')) {
            outlookTokenBody = String(init.body);
            return jsonRes(200, { access_token: 'out-access', refresh_token: 'out-refresh', expires_in: 3600 });
          }
          if (u.includes('graph.microsoft.com/v1.0/me')) {
            return jsonRes(200, { displayName: 'Yash', mail: 'yash@acme.example', userPrincipalName: 'yash@acme.example' });
          }
          return jsonRes(404, {});
        },
      });
    check('outlook connect: Mail.Read scope in token request, /me label, refresh kept',
      decodeURIComponent(outlookTokenBody).includes('Mail.Read') &&
      outlookExchange.accountLabel === 'yash@acme.example' &&
      outlookExchange.refreshToken === 'out-refresh');
  }
  // Integration options: defaults, normalize/validate, JQL builder,
  // calendar/notion mapping + fetch honouring options, Slack defaults.
  {
    const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    check('options defaults fully defaulted per provider',
      eq(integrationsMod.normalizeIntegrationOptions('jira'),
        { assignedToMeOnly: true, orderBy: 'sla', includeDone: false, projectFilter: '' }) &&
      eq(integrationsMod.normalizeIntegrationOptions('notion'),
        { includeUndated: false, includeDone: false }) &&
      eq(integrationsMod.normalizeIntegrationOptions('google-calendar'),
        { rangeDays: 1, includeAllDay: true }) &&
      eq(integrationsMod.normalizeIntegrationOptions('slack'),
        { defaultTag: 'slack', defaultDate: 'today' }) &&
      eq(integrationsMod.normalizeIntegrationOptions('github'),
        { includeReviews: true, includeChangesRequested: true, includeCi: true, includeAssigned: true, includeMentions: true }) &&
      eq(integrationsMod.normalizeIntegrationOptions('gitlab'),
        integrationsMod.normalizeIntegrationOptions('github')) &&
      eq(integrationsMod.defaultIntegrationOptions('confluence'),
        { includeAssignedTasks: true, includeMentions: true, includeWatchedUpdates: true }) &&
      eq(integrationsMod.defaultIntegrationOptions('outlook'),
        { includeCalendar: true, includeFlaggedEmails: true, includeAllDay: true }));
    check('options normalize: unknown dropped, bad values fall back, tag/projectFilter cleaned',
      eq(integrationsMod.normalizeIntegrationOptions('jira',
        { assignedToMeOnly: 'yes', orderBy: 'bogus', nope: 1, projectFilter: '  ABC, DEF  ' }),
        { assignedToMeOnly: true, orderBy: 'sla', includeDone: false, projectFilter: 'ABC, DEF' }) &&
      integrationsMod.normalizeIntegrationOptions('slack', { defaultTag: '  #My Tag ' }).defaultTag === 'my-tag' &&
      integrationsMod.normalizeIntegrationOptions('slack', { defaultTag: '   ' }).defaultTag === 'slack' &&
      integrationsMod.normalizeIntegrationOptions('google-calendar', { rangeDays: '7' }).rangeDays === 7 &&
      integrationsMod.normalizeIntegrationOptions('google-calendar', { rangeDays: 3 }).rangeDays === 1);
    const merged = integrationsMod.validateIntegrationOptions('jira',
      { includeDone: true, unknownKey: 'x' },
      { assignedToMeOnly: false, orderBy: 'updated', includeDone: false, projectFilter: 'ABC' });
    check('options validate: partial merges over current, unknown dropped',
      merged.error === null && eq(merged.options,
        { assignedToMeOnly: false, orderBy: 'updated', includeDone: true, projectFilter: 'ABC' }));
    check('options validate: bad boolean/enum/range/type -> error naming field',
      integrationsMod.validateIntegrationOptions('jira', { includeDone: 'yes' }, {}).error.includes('includeDone') &&
      integrationsMod.validateIntegrationOptions('jira', { orderBy: 'priority' }, {}).error.includes('orderBy') &&
      integrationsMod.validateIntegrationOptions('google-calendar', { rangeDays: 30 }, {}).error.includes('rangeDays') &&
      integrationsMod.validateIntegrationOptions('slack', { defaultDate: 'next-week' }, {}).error.includes('defaultDate') &&
      integrationsMod.validateIntegrationOptions('slack', { defaultTag: 42 }, {}).error.includes('defaultTag') &&
      integrationsMod.validateIntegrationOptions('notion', 'nope', {}).error !== null &&
      integrationsMod.validateIntegrationOptions('outlook', { includeCalendar: 'yes' }, {}).error.includes('includeCalendar') &&
      integrationsMod.validateIntegrationOptions('confluence', { includeMentions: 'yes' }, {}).error.includes('includeMentions') &&
      eq(integrationsMod.validateIntegrationOptions('outlook', { anything: 1 }, {}).options,
        { includeCalendar: true, includeFlaggedEmails: true, includeAllDay: true }));
    check('jira JQL: defaults reproduce original query exactly',
      integrationsMod.buildJiraJql() === integrationsMod.JIRA_JQL &&
      integrationsMod.JIRA_JQL ===
        'assignee = currentUser() AND statusCategory != Done ORDER BY due ASC');
    check('jira JQL: options shape clauses, project keys sanitized+quoted, updated order',
      integrationsMod.buildJiraJql({
        assignedToMeOnly: false, includeDone: true, orderBy: 'updated',
        projectFilter: 'ABC, de f!, ABC, x"; DROP',
      }) === 'project IN ("ABC", "def", "xDROP") ORDER BY updated DESC' &&
      integrationsMod.buildJiraJql({ orderBy: 'due', projectFilter: 'OPS-1' }) ===
        'assignee = currentUser() AND project IN ("OPS-1") AND statusCategory != Done ORDER BY due ASC' &&
      integrationsMod.buildJiraJql({ assignedToMeOnly: false, includeDone: true }) ===
        'ORDER BY due ASC');
    // Calendar mapping with options: all-day skip/date, timed event
    // dated by its own day, multi-day event clamped to today.
    check('calendar mapping: all-day dated by event day, skipped when includeAllDay=false',
      integrationsMod.googleEventToTask(
        { id: 'ad1', summary: 'Holiday', start: { date: '2026-12-25' } }, '2026-12-21',
      ).date === '2026-12-25' &&
      integrationsMod.googleEventToTask(
        { id: 'ad1', summary: 'Holiday', start: { date: '2026-12-25' } }, '2026-12-21',
        { includeAllDay: false },
      ) === null);
    check('calendar mapping: timed event dated by event day in timezone, past start clamped',
      integrationsMod.googleEventToTask(
        { id: 't1', summary: 'Later', start: { dateTime: '2026-12-23T10:00:00+05:30' } },
        '2026-12-21', { timezone: 'Asia/Kolkata' },
      ).date === '2026-12-23' &&
      integrationsMod.googleEventToTask(
        { id: 't2', summary: 'Ongoing', start: { dateTime: '2026-12-20T10:00:00+05:30' } },
        '2026-12-21', { timezone: 'Asia/Kolkata' },
      ).date === '2026-12-21');
    {
      // rangeDays=7: timeMax is exactly 7 day-bounds after timeMin,
      // future events keep their day, all-day skipped when opted out.
      const todayKey = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
      }).format(new Date());
      const addDays = (key, n) => {
        const [y, m, d] = key.split('-').map(Number);
        return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
      };
      let seenUrl = '';
      const tasks = await integrationsMod.fetchGoogleCalendarTasks('tok', 'Asia/Kolkata', {
        sleep: noSleep,
        options: { rangeDays: 7, includeAllDay: false },
        fetchImpl: async (url) => {
          seenUrl = url;
          return jsonRes(200, { items: [
            { id: 'f1', summary: 'Future', start: { dateTime: `${addDays(todayKey, 3)}T10:00:00+05:30` } },
            { id: 'f2', summary: 'All day', start: { date: addDays(todayKey, 2) } },
          ] });
        },
      });
      const params = new URL(seenUrl).searchParams;
      const spanDays = (Date.parse(params.get('timeMax')) - Date.parse(params.get('timeMin'))) / 86400000;
      check('calendar fetch rangeDays=7 + includeAllDay=false honoured',
        spanDays === 7 && tasks.length === 1 &&
        tasks[0].externalId === 'f1' && tasks[0].date === addDays(todayKey, 3),
        `${seenUrl} ${JSON.stringify(tasks)}`);
    }
    {
      // Jira fetch sends the options-built JQL; done issue -> done task.
      let seenBody = null;
      const tasks = await integrationsMod.fetchJiraTasks('tok', 'cloud-1', 'Asia/Kolkata', {
        sleep: noSleep,
        options: { assignedToMeOnly: false, includeDone: true, orderBy: 'updated', projectFilter: 'ABC' },
        fetchImpl: async (_url, init) => {
          seenBody = JSON.parse(init.body);
          return jsonRes(200, { isLast: true, issues: [
            { key: 'ABC-7', fields: { summary: 'Shipped', status: { statusCategory: { key: 'done', name: 'Done' } } } },
          ] });
        },
      });
      check('jira fetch uses options JQL, includeDone imports done task',
        seenBody.jql === 'project IN ("ABC") ORDER BY updated DESC' &&
        tasks.length === 1 && tasks[0].done === true, JSON.stringify(seenBody));
    }
    // Notion mapping with options.
    const undatedPage = { id: 'np1', properties: {
      Name: { type: 'title', title: [{ plain_text: 'Backlog' }] },
      Due: { type: 'date', date: null },
    } };
    const donePage = { id: 'np2', properties: {
      Name: { type: 'title', title: [{ plain_text: 'Finished' }] },
      Due: { type: 'date', date: { start: '2026-12-25' } },
      Status: { type: 'status', status: { name: 'Completed' } },
    } };
    check('notion mapping: includeUndated dates today, includeDone imports done:true',
      integrationsMod.notionPageToTask(undatedPage) === null &&
      integrationsMod.notionPageToTask(undatedPage,
        { options: { includeUndated: true }, today: '2026-12-21' }).date === '2026-12-21' &&
      integrationsMod.notionPageToTask(donePage) === null &&
      integrationsMod.notionPageToTask(donePage,
        { options: { includeDone: true } }).done === true &&
      integrationsMod.notionPageToTask({ ...donePage, archived: true },
        { options: { includeDone: true, includeUndated: true }, today: '2026-12-21' }) === null);
    {
      const tasks = await integrationsMod.fetchNotionTasks('tok', 'db-1', {
        sleep: noSleep, today: '2026-12-21',
        options: { includeUndated: true, includeDone: true },
        fetchImpl: async () => jsonRes(200, {
          results: [undatedPage, donePage], has_more: false,
        }),
      });
      check('notion fetch honours includeUndated/includeDone options',
        tasks.length === 2 && tasks[0].date === '2026-12-21' && tasks[1].done === true,
        JSON.stringify(tasks));
    }
    // Slack /yoloday defaults: defaultTag replaces 'slack', #tags
    // added+deduped, defaultDate applies only without explicit word.
    const slackForm = (text) => ({ command: '/yoloday', text, trigger_id: 'tr1' });
    const withDefaults = hooksMod.parseHookPayload(
      slackForm('buy milk #home'), 'Asia/Kolkata', null,
      { defaultTag: 'work', defaultDate: 'tomorrow' });
    const explicit = hooksMod.parseHookPayload(
      slackForm('buy milk today #work'), 'Asia/Kolkata', null,
      { defaultTag: 'work', defaultDate: 'tomorrow' });
    const plain = hooksMod.parseHookPayload(slackForm('buy milk'), 'Asia/Kolkata', null);
    const todayKey = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date());
    const [ty, tm, td] = todayKey.split('-').map(Number);
    const tomorrowKey = new Date(Date.UTC(ty, tm - 1, td + 1)).toISOString().slice(0, 10);
    check('slack options: defaultTag+defaultDate applied, explicit date wins, defaults unchanged',
      withDefaults.tags.join(',') === 'work,home' && withDefaults.date === tomorrowKey &&
      explicit.tags.join(',') === 'work' && explicit.date === todayKey &&
      plain.tags.join(',') === 'slack' && plain.date === todayKey,
      JSON.stringify({ withDefaults, explicit, plain }));
  }
  // Scheduler: interval parsing, per-user isolation, no overlap,
  // needs-reconnect accounts skipped, counts-only summary.
  const syncMod = await import('../dist/services/integrationSync.js');
  const redisMod = await import('../dist/services/redisCache.js');
  check('sync interval parsing: default 60, 0 disables, clamp, invalid->60',
    syncMod.parseSyncIntervalMinutes({}) === 60 &&
    syncMod.parseSyncIntervalMinutes({ SYNC_INTERVAL_MINUTES: '0' }) === 0 &&
    syncMod.parseSyncIntervalMinutes({ SYNC_INTERVAL_MINUTES: '15' }) === 15 &&
    syncMod.parseSyncIntervalMinutes({ SYNC_INTERVAL_MINUTES: '0.1' }) === 1 &&
    syncMod.parseSyncIntervalMinutes({ SYNC_INTERVAL_MINUTES: 'soon' }) === 60);
  check('redis cache is a no-op without REDIS_URL',
    redisMod.redisConfigured({}) === false &&
    (await redisMod.cacheGet('yoloday:integration:x:jira')) === null &&
    (await redisMod.cacheSet('k', 'v', 60)) === undefined);
  {
    const mkRecord = (userId, provider, extra = {}) => ({
      id: `${userId}:${provider}`, userId, provider,
      encryptedTokens: 'v1.x.y.z', accountLabel: null,
      connectedAt: '2026-12-21T00:00:00.000Z', updatedAt: '2026-12-21T00:00:00.000Z',
      lastSyncAt: null, lastSyncError: null, needsReconnect: false,
      lastSyncApiCalls: null, ...extra,
    });
    const records = [
      mkRecord('u1', 'google-calendar'),
      mkRecord('u2', 'jira'),
      mkRecord('u3', 'jira', { needsReconnect: true }),
      mkRecord('u4', 'slack'),
      mkRecord('u5', 'confluence'),
      mkRecord('u6', 'outlook'),
    ];
    const users = ['u1', 'u2', 'u3', 'u4', 'u5', 'u6'].map((id) => ({ id, timezone: 'Asia/Kolkata' }));
    const logs = [];
    const summary = await syncMod.runScheduledSync({
      loadRecords: async () => records,
      loadAllUsers: async () => users,
      logger: { log: (line) => logs.push(line) },
      syncOne: async ({ record }) => {
        if (record.userId === 'u2') {
          record.lastSyncApiCalls = 1;
          throw new integrationsMod.IntegrationError(
            401, 'NEEDS_RECONNECT', 'revoked', { needsReconnect: true },
          );
        }
        return { providerApiCalls: 2, imported: 3 };
      },
    });
    check('scheduled sync: isolation, needs-reconnect skipped, confluence/outlook included, counts',
      summary.accounts === 4 && summary.ok === 3 && summary.failed === 1 &&
      summary.needsReconnect === 2 && summary.skipped === 2 &&
      summary.providerApiCalls === 7 && summary.imported === 9,
      JSON.stringify(summary));
    check('scheduled sync log has counts only (no user ids)',
      logs.length === 1 && logs[0].includes('accounts=4') &&
      !logs[0].includes('u1') && !logs[0].includes('u2'), logs[0]);
    // Overlap: a second run while one is in flight is skipped.
    let release;
    const gate = new Promise((r) => { release = r; });
    const first = syncMod.runScheduledSync({
      loadRecords: async () => [mkRecord('u1', 'jira')],
      loadAllUsers: async () => users,
      logger: { log: () => {} },
      syncOne: async () => { await gate; return { providerApiCalls: 1, imported: 0 }; },
    });
    await new Promise((r) => setTimeout(r, 20));
    const second = await syncMod.runScheduledSync({
      loadRecords: async () => [],
      loadAllUsers: async () => [],
      logger: { log: () => {} },
    });
    release();
    const firstSummary = await first;
    check('scheduled sync never overlaps (second run skipped)',
      second.skippedRun === true && firstSummary.ok === 1);
  }
  const successPage = pageMod.resultPageHtml('Signed in', 'Signed in — you can close this tab.');
  check('result page: YoloDay wordmark, theme colours, exact copy, no emoji',
    successPage.includes('Yolo') && successPage.includes('#0A0A0A') &&
    successPage.includes('#1C1C1C') && successPage.includes('#F7D774') &&
    successPage.includes('Signed in — you can close this tab') &&
    !successPage.includes('🦆'));

  for (let i = 0; i < 50; i++) {
    try {
      const h = await call('GET', '/health');
      if (h.json?.ok) break;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  const health = await call('GET', '/health');
  check('health reports json-fallback database', health.json?.database === 'json-fallback', JSON.stringify(health.json));
  check('health: redis not configured, sync scheduler disabled by env',
    health.json?.integrations?.redisConfigured === false &&
    health.json?.integrations?.syncScheduler?.enabled === false &&
    health.json?.integrations?.syncScheduler?.intervalMinutes === 0,
    JSON.stringify(health.json?.integrations));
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
  const rename = await call('PUT', '/api/me', { token: tokenA, body: { name: '  Yash A  ' } });
  check('PUT /api/me name updates (trimmed)',
    rename.status === 200 && rename.json.user.name === 'Yash A', JSON.stringify(rename.json));
  const meRenamed = await call('GET', '/api/me', { token: tokenA });
  check('GET /api/me shows updated name', meRenamed.json.user.name === 'Yash A');
  const renameBad = await call('PUT', '/api/me', { token: tokenA, body: { name: '   ' } });
  check('PUT /api/me blank name 400', renameBad.status === 400 && renameBad.json.code === 'VALIDATION');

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
  // Shipped desktop builds sent { replace: true, force: true }; the legacy
  // `force` alias must not 400 (that left the replace popup stuck).
  const desk2 = await call('POST', '/api/devices', { token: tokenA, body: { id: 'lap-2', platform: 'desktop', name: 'YoloDay Desktop', replace: true, force: true } });
  check('legacy force alias swaps desktop device', desk2.status === 201 && desk2.json.devices.length === 2 && desk2.json.devices.some((d) => d.id === 'lap-2') && !desk2.json.devices.some((d) => d.id === 'lap-1'), JSON.stringify(desk2.json));

  // Tasks sync LWW
  const t1 = [{ id: 't1', title: 'Ship YoloDay', done: false, time: '18:30' }];
  const put1 = await call('PUT', '/api/tasks', { token: tokenA, body: { tasks: t1, updatedAt: '2026-12-20T10:00:00.000Z' } });
  check('tasks PUT accepted', put1.status === 200 && put1.json.conflict === false);
  const get1 = await call('GET', '/api/tasks', { token: tokenA });
  check('tasks GET returns stored (time round-trips)', get1.json.tasks.length === 1 && get1.json.tasks[0].time === '18:30' && get1.json.updatedAt === '2026-12-20T10:00:00.000Z');
  const stale = await call('PUT', '/api/tasks', { token: tokenA, body: { tasks: [], updatedAt: '2026-12-20T09:00:00.000Z' } });
  check('stale tasks PUT conflict:true keeps stored', stale.json.conflict === true && stale.json.tasks.length === 1);

  // Realtime SSE: unauthenticated rejected, ?token= stream gets ready +
  // tasks-updated on another device's PUT, origin connection is not echoed,
  // Bearer-header stream works, close is clean.
  const streamNoAuth = await call('GET', '/api/tasks/stream');
  check('tasks stream without token 401', streamNoAuth.status === 401 && streamNoAuth.json.code === 'UNAUTHORIZED', JSON.stringify(streamNoAuth.json));
  const streamBadToken = await call('GET', '/api/tasks/stream?token=not-a-jwt');
  check('tasks stream with invalid ?token= 401', streamBadToken.status === 401);
  const mobileStream = await openSse(
    `/api/tasks/stream?token=${encodeURIComponent(tokenA)}&deviceId=phone-2&connectionId=conn-mobile`,
  );
  const bearerStream = await openSse('/api/tasks/stream?deviceId=lap-1', {
    headers: { Authorization: `Bearer ${tokenA}`, 'x-connection-id': 'conn-desktop' },
  });
  try {
    check('tasks stream ?token= 200 event-stream, no buffering',
      mobileStream.status === 200 &&
      (mobileStream.headers.get('content-type') ?? '').includes('text/event-stream') &&
      mobileStream.headers.get('x-accel-buffering') === 'no' &&
      (mobileStream.headers.get('cache-control') ?? '').includes('no-cache'),
      JSON.stringify(Object.fromEntries(mobileStream.headers)));
    const ready = await mobileStream.waitFor((e) => e.event === 'ready', 'ready');
    check('stream ready has serverTime, current updatedAt, connectionId',
      typeof ready.data.serverTime === 'string' &&
      ready.data.updatedAt === '2026-12-20T10:00:00.000Z' &&
      ready.data.connectionId === 'conn-mobile' && ready.data.deviceId === 'phone-2' &&
      ready.data.tagsUpdatedAt === null,
      JSON.stringify(ready.data));
    const bearerReady = await bearerStream.waitFor((e) => e.event === 'ready', 'bearer ready');
    check('tasks stream Bearer header auth + x-connection-id',
      bearerStream.status === 200 && bearerReady.data.connectionId === 'conn-desktop',
      JSON.stringify(bearerReady.data));

    // Desktop ticks the task -> mobile stream receives it live.
    const ticked = [{ id: 't1', title: 'Ship YoloDay', done: true }];
    const putTick = await call('PUT', '/api/tasks', {
      token: tokenA,
      headers: { 'x-connection-id': 'conn-desktop' },
      body: { tasks: ticked, updatedAt: '2026-12-20T11:00:00.000Z', originDeviceId: 'lap-1' },
    });
    check('desktop tick PUT accepted', putTick.status === 200 && putTick.json.conflict === false);
    const pushed = await mobileStream.waitFor(
      (e) => e.event === 'tasks-updated' && e.data.updatedAt === '2026-12-20T11:00:00.000Z',
      'tasks-updated 11:00',
    );
    check('mobile stream got tasks-updated with tasks + originDeviceId',
      pushed.data.originDeviceId === 'lap-1' &&
      pushed.data.originConnectionId === 'conn-desktop' &&
      pushed.data.tasks.length === 1 && pushed.data.tasks[0].done === true,
      JSON.stringify(pushed.data));

    // Echo exclusion: a PUT identifying the mobile connection must not be
    // pushed back to it. The next desktop PUT (13:00) is the next event mobile
    // sees — stream order proves 12:00 was skipped.
    const putOwn = await call('PUT', '/api/tasks', {
      token: tokenA,
      body: {
        tasks: ticked,
        updatedAt: '2026-12-20T12:00:00.000Z',
        originDeviceId: 'phone-2',
        originConnectionId: 'conn-mobile',
      },
    });
    check('mobile own PUT accepted', putOwn.status === 200 && putOwn.json.conflict === false);
    const putNext = await call('PUT', '/api/tasks', {
      token: tokenA,
      headers: { 'x-device-id': 'lap-1' },
      body: { tasks: ticked, updatedAt: '2026-12-20T13:00:00.000Z' },
    });
    check('desktop PUT with x-device-id header accepted', putNext.status === 200 && putNext.json.conflict === false);
    const pushedNext = await mobileStream.waitFor(
      (e) => e.event === 'tasks-updated' && e.data.updatedAt === '2026-12-20T13:00:00.000Z',
      'tasks-updated 13:00',
    );
    check('origin connection not echoed (12:00 skipped, 13:00 via header origin)',
      pushedNext.data.originDeviceId === 'lap-1' &&
      !mobileStream.events.some(
        (e) => e.event === 'tasks-updated' && e.data.updatedAt === '2026-12-20T12:00:00.000Z',
      ),
      JSON.stringify(mobileStream.events));
    // Per-user isolation: another account's stream sees none of this.
    const other = await login('sse-other@example.com');
    const otherStream = await openSse(`/api/tasks/stream?token=${encodeURIComponent(other.token)}`);
    try {
      await otherStream.waitFor((e) => e.event === 'ready', 'other ready');
      const putIsolated = await call('PUT', '/api/tasks', {
        token: tokenA,
        body: { tasks: ticked, updatedAt: '2026-12-20T13:30:00.000Z', originDeviceId: 'lap-1' },
      });
      check('PUT for isolation check accepted', putIsolated.status === 200 && putIsolated.json.conflict === false);
      await mobileStream.waitFor(
        (e) => e.event === 'tasks-updated' && e.data.updatedAt === '2026-12-20T13:30:00.000Z',
        'tasks-updated 13:30',
      );
      await new Promise((r) => setTimeout(r, 300));
      check('other user stream receives no tasks-updated',
        !otherStream.events.some((e) => e.event === 'tasks-updated'),
        JSON.stringify(otherStream.events));
    } finally {
      await otherStream.close();
    }

    // Desktop stream meanwhile received mobile's 12:00 write.
    const pushedToDesktop = await bearerStream.waitFor(
      (e) => e.event === 'tasks-updated' && e.data.updatedAt === '2026-12-20T12:00:00.000Z',
      'desktop tasks-updated 12:00',
    );
    check('desktop stream got mobile write with originDeviceId phone-2',
      pushedToDesktop.data.originDeviceId === 'phone-2', JSON.stringify(pushedToDesktop.data));
  } finally {
    await mobileStream.close();
    await bearerStream.close();
  }
  // Broadcast after subscribers disconnect must not break PUT.
  const putAfterClose = await call('PUT', '/api/tasks', {
    token: tokenA,
    body: { tasks: [{ id: 't1', title: 'Ship YoloDay', done: true }], updatedAt: '2026-12-20T14:00:00.000Z', originDeviceId: 'lap-1' },
  });
  check('tasks PUT after stream close still ok', putAfterClose.status === 200 && putAfterClose.json.conflict === false);

  // Canonical task model: legacy box migration + new-model roundtrip
  const migPut = await call('PUT', '/api/tasks', {
    token: tokenA,
    body: {
      updatedAt: '2026-12-20T15:00:00.000Z',
      tasks: [
        { id: 'legacy-1', title: 'Legacy box task', box: 'important', done: false, updatedAt: 0 },
        { id: 'jira:ABC-1', title: 'ABC-1: Imported', done: false, date: '2026-12-25', tags: ['Jira', '#High'], createdAt: '2026-12-20T09:00:00.000Z', source: 'jira', externalId: 'ABC-1' },
      ],
    },
  });
  check('legacy + new-model tasks PUT accepted', migPut.status === 200 && migPut.json.conflict === false, JSON.stringify(migPut.json));
  const migGet = await call('GET', '/api/tasks', { token: tokenA });
  const migLegacy = migGet.json.tasks.find((t) => t.id === 'legacy-1');
  const migJira = migGet.json.tasks.find((t) => t.id === 'jira:ABC-1');
  check('stored legacy task migrated: tags:[important], date, createdAt number, no box',
    migLegacy.tags.length === 1 && migLegacy.tags[0] === 'important' &&
    /^\d{4}-\d{2}-\d{2}$/.test(migLegacy.date) &&
    typeof migLegacy.createdAt === 'number' && !('box' in migLegacy),
    JSON.stringify(migLegacy));
  check('new-model task preserved: date/tags normalized/source/externalId',
    migJira.date === '2026-12-25' && migJira.tags.join(',') === 'jira,high' &&
    migJira.source === 'jira' && migJira.externalId === 'ABC-1' &&
    migJira.createdAt === Date.parse('2026-12-20T09:00:00.000Z'),
    JSON.stringify(migJira));
  const badTask = await call('PUT', '/api/tasks', {
    token: tokenA,
    body: { updatedAt: '2026-12-20T16:00:00.000Z', tasks: [{ id: 'x', done: false }] },
  });
  check('task without title 400 VALIDATION', badTask.status === 400 && badTask.json.code === 'VALIDATION');


  // Notes sync: same LWW contract as tasks, shared SSE.
  const notesNoAuth = await call('GET', '/api/notes');
  check('notes without token 401', notesNoAuth.status === 401);
  const notesEmpty = await call('GET', '/api/notes', { token: tokenA });
  check('notes GET before first sync: [] + updatedAt null',
    notesEmpty.json.notes.length === 0 && notesEmpty.json.updatedAt === null,
    JSON.stringify(notesEmpty.json));

  const notesStream = await openSse(
    `/api/tasks/stream?token=${encodeURIComponent(tokenA)}&deviceId=phone-2&connectionId=conn-notes`,
  );
  try {
    const ready2 = await notesStream.waitFor((e) => e.event === 'ready', 'ready (notes)');
    check('stream ready carries notes/tags UpdatedAt (tags auto-registered by tasks PUT)',
      ready2.data.notesUpdatedAt === null &&
      typeof ready2.data.tagsUpdatedAt === 'string' &&
      typeof ready2.data.updatedAt === 'string',
      JSON.stringify(ready2.data));

    const putNotes = await call('PUT', '/api/notes', {
      token: tokenA,
      body: {
        updatedAt: '2026-12-20T17:00:00.000Z',
        originDeviceId: 'lap-1',
        originConnectionId: 'conn-desktop',
        notes: [
          { id: 'n1', title: '  Trip  ', body: 'Pack\nbag', date: '2026-12-25', pinned: true, createdAt: 1766000000000, updatedAt: 1766000001000, extra: 'drop' },
          { id: 'n2', title: '', body: 'Body only', date: '2026-02-30', pinned: false, createdAt: 1766000000000, updatedAt: 1766000001000 },
          { id: 'n1', title: 'Trip updated', body: 'Pack light', date: null, pinned: false, createdAt: 1766000000000, updatedAt: 1766000002000 },
        ],
      },
    });
    check('notes PUT accepted, deduped last-write, normalized (pin/date/body, unknown dropped)',
      putNotes.status === 200 && putNotes.json.conflict === false &&
      putNotes.json.notes.length === 2 &&
      putNotes.json.notes[0].title === 'Trip updated' &&
      putNotes.json.notes[0].body === 'Pack light' &&
      putNotes.json.notes[0].pinned === false && putNotes.json.notes[0].date === null &&
      !('extra' in putNotes.json.notes[0]) &&
      putNotes.json.notes[1].body === 'Body only' && putNotes.json.notes[1].date === null,
      JSON.stringify(putNotes.json));
    const getNotes = await call('GET', '/api/notes', { token: tokenA });
    check('notes GET roundtrip',
      getNotes.json.updatedAt === '2026-12-20T17:00:00.000Z' &&
      JSON.stringify(getNotes.json.notes) === JSON.stringify(putNotes.json.notes));
    const pushedNotes = await notesStream.waitFor(
      (e) => e.event === 'notes-updated' && e.data.updatedAt === '2026-12-20T17:00:00.000Z',
      'notes-updated 17:00',
    );
    check('stream got notes-updated with notes + origin ids',
      pushedNotes.data.originDeviceId === 'lap-1' &&
      pushedNotes.data.originConnectionId === 'conn-desktop' &&
      pushedNotes.data.notes.length === 2,
      JSON.stringify(pushedNotes.data));

    const staleNotes = await call('PUT', '/api/notes', {
      token: tokenA,
      body: { notes: [], updatedAt: '2026-12-20T16:30:00.000Z', originDeviceId: 'lap-1' },
    });
    check('stale notes PUT conflict:true keeps stored',
      staleNotes.json.conflict === true && staleNotes.json.notes.length === 2 &&
      staleNotes.json.updatedAt === '2026-12-20T17:00:00.000Z',
      JSON.stringify(staleNotes.json));
    const badNote = await call('PUT', '/api/notes', {
      token: tokenA,
      body: { updatedAt: '2026-12-20T17:05:00.000Z', notes: [{ id: 'x', title: ' ', body: '' }] },
    });
    check('note with empty title+body 400 VALIDATION with index',
      badNote.status === 400 && badNote.json.code === 'VALIDATION' &&
      badNote.json.error.includes('notes[0]'), JSON.stringify(badNote.json));

    // Notes PUT from this stream's own connection must not echo; the next
    // (other-origin) PUT is the first notes event at that version, which also
    // proves the stale notes write above never broadcast. Pinned note rides
    // along and must survive normalization + roundtrip.
    const pinnedNotes = [
      ...putNotes.json.notes,
      { id: 'n3', title: 'Passport', body: 'Top drawer', date: null, pinned: true, createdAt: 1766000000000, updatedAt: 1766000001000, extra: 'drop' },
    ];
    const putNotesOwn = await call('PUT', '/api/notes', {
      token: tokenA,
      body: {
        updatedAt: '2026-12-20T17:10:00.000Z',
        originDeviceId: 'phone-2',
        originConnectionId: 'conn-notes',
        notes: pinnedNotes,
      },
    });
    check('notes PUT with pinned note accepted, pin kept, unknown dropped',
      putNotesOwn.status === 200 && putNotesOwn.json.conflict === false &&
      putNotesOwn.json.notes.length === 3 &&
      putNotesOwn.json.notes[2].title === 'Passport' &&
      putNotesOwn.json.notes[2].pinned === true &&
      !('extra' in putNotesOwn.json.notes[2]),
      JSON.stringify(putNotesOwn.json));
    const getPinnedNotes = await call('GET', '/api/notes', { token: tokenA });
    check('notes GET roundtrip keeps pinned note',
      getPinnedNotes.json.updatedAt === '2026-12-20T17:10:00.000Z' &&
      JSON.stringify(getPinnedNotes.json.notes) === JSON.stringify(putNotesOwn.json.notes));

    const putNotesNext = await call('PUT', '/api/notes', {
      token: tokenA,
      body: {
        updatedAt: '2026-12-20T17:20:00.000Z',
        originDeviceId: 'lap-1',
        originConnectionId: 'conn-desktop',
        notes: putNotesOwn.json.notes,
      },
    });
    check('notes second PUT accepted', putNotesNext.status === 200 && putNotesNext.json.conflict === false);
    const pushedNotesNext = await notesStream.waitFor(
      (e) => e.event === 'notes-updated' && e.data.updatedAt === '2026-12-20T17:20:00.000Z',
      'notes-updated 17:20',
    );
    check('stream got notes-updated with pinned note; origin echo + stale broadcast skipped',
      pushedNotesNext.data.originDeviceId === 'lap-1' &&
      pushedNotesNext.data.notes.length === 3 &&
      pushedNotesNext.data.notes[2].pinned === true &&
      !notesStream.events.some(
        (e) => e.event === 'notes-updated' && e.data.updatedAt === '2026-12-20T17:10:00.000Z',
      ) &&
      !notesStream.events.some(
        (e) => e.event === 'notes-updated' && e.data.updatedAt === '2026-12-20T16:30:00.000Z',
      ),
      JSON.stringify(notesStream.events));

    const staleNotesNext = await call('PUT', '/api/notes', {
      token: tokenA,
      body: { notes: [], updatedAt: '2026-12-20T17:15:00.000Z' },
    });
    check('stale notes PUT conflict:true keeps stored pinned note',
      staleNotesNext.json.conflict === true && staleNotesNext.json.notes.length === 3 &&
      staleNotesNext.json.notes[2].pinned === true);
    const tooManyNotes = await call('PUT', '/api/notes', {
      token: tokenA,
      body: { notes: Array.from({ length: 1001 }, (_, i) => ({ id: `n${i}`, title: 'x' })) },
    });
    check('notes max 1000 enforced (400)', tooManyNotes.status === 400,
      JSON.stringify(tooManyNotes.json));
  } finally {
    await notesStream.close();
  }

  // Tags registry sync: same LWW contract, rename/delete cascade onto tasks,
  // auto-register from task writes. Fresh account so the registry starts
  // empty.
  const tagsNoAuthGet = await call('GET', '/api/tags');
  const tagsNoAuthPut = await call('PUT', '/api/tags', { body: { tags: [] } });
  check('tags without token 401',
    tagsNoAuthGet.status === 401 && tagsNoAuthPut.status === 401);
  const tagsUser = await login('tags@example.com');
  const tokenTags = tagsUser.token;
  const tagsEmpty = await call('GET', '/api/tags', { token: tokenTags });
  check('tags GET before first sync: [] + updatedAt null',
    tagsEmpty.json.tags.length === 0 && tagsEmpty.json.updatedAt === null,
    JSON.stringify(tagsEmpty.json));

  const tagsStream = await openSse(
    `/api/tasks/stream?token=${encodeURIComponent(tokenTags)}&deviceId=phone-9&connectionId=conn-tags`,
  );
  try {
    const tagsReady = await tagsStream.waitFor((e) => e.event === 'ready', 'ready (tags)');
    check('stream ready carries tagsUpdatedAt (null before sync)',
      tagsReady.data.tagsUpdatedAt === null, JSON.stringify(tagsReady.data));

    // Auto-register: a tasks PUT introduces jira (source tag), deep-work and
    // home; the registry gains entries with default colours and the stream
    // gets tags-updated (null origin).
    const tagsTasksPut = await call('PUT', '/api/tasks', {
      token: tokenTags,
      body: {
        updatedAt: '2027-01-01T10:00:00.000Z',
        originDeviceId: 'phone-9',
        originConnectionId: 'conn-tags',
        tasks: [
          { id: 'tt1', title: 'Imported', done: false, date: '2027-01-02', tags: ['jira', '#Deep Work'], source: 'jira', externalId: 'ABC-9' },
          { id: 'tt2', title: 'At home', done: false, date: '2027-01-02', tags: ['home', 'deep-work'] },
        ],
      },
    });
    check('tasks PUT with source tag accepted, tag name normalized',
      tagsTasksPut.status === 200 && tagsTasksPut.json.conflict === false &&
      tagsTasksPut.json.tasks[0].tags.join(',') === 'jira,deep-work',
      JSON.stringify(tagsTasksPut.json));
    const autoTags = await call('GET', '/api/tags', { token: tokenTags });
    const autoByName = Object.fromEntries(autoTags.json.tags.map((t) => [t.name, t]));
    check('auto-register created registry entries (jira blue, defaults for others)',
      autoTags.json.tags.length === 3 && typeof autoTags.json.updatedAt === 'string' &&
      autoByName.jira.color === 'blue' &&
      typeof autoByName['deep-work'].id === 'string' &&
      typeof autoByName.home.color === 'string',
      JSON.stringify(autoTags.json));
    const pushedAutoTags = await tagsStream.waitFor(
      (e) => e.event === 'tags-updated' && e.data.tags.some((t) => t.name === 'jira'),
      'tags-updated (auto-register)',
    );
    check('stream got auto-register tags-updated with null origin',
      pushedAutoTags.data.originDeviceId === null &&
      pushedAutoTags.data.originConnectionId === null &&
      pushedAutoTags.data.tags.length === 3,
      JSON.stringify(pushedAutoTags.data));

    // Rename deep-work -> focus (same id), recolour via duplicate name (keep
    // last: home gets the dup entry's id/colour, so the old home id is gone
    // but the name survives -> not deleted).
    const putTags = await call('PUT', '/api/tags', {
      token: tokenTags,
      body: {
        updatedAt: '2027-01-01T11:00:00.000Z',
        originDeviceId: 'lap-9',
        originConnectionId: 'conn-desktop-9',
        tags: [
          { ...autoByName.jira, color: 'BLUE', extra: 'drop' },
          { ...autoByName['deep-work'], name: ' #Focus ' },
          autoByName.home,
          { id: 'dup-home', name: '#HOME', color: 'red', createdAt: 1766000000000, updatedAt: 1766000000000 },
        ],
      },
    });
    check('tags PUT accepted: normalized, duplicate name deduped keep-last',
      putTags.status === 200 && putTags.json.conflict === false &&
      putTags.json.tags.length === 3 &&
      putTags.json.tags.find((t) => t.name === 'focus')?.id === autoByName['deep-work'].id &&
      putTags.json.tags.find((t) => t.name === 'home')?.id === 'dup-home' &&
      putTags.json.tags.find((t) => t.name === 'home')?.color === 'red' &&
      putTags.json.tags.find((t) => t.name === 'jira')?.color === 'blue' &&
      !('extra' in putTags.json.tags[0]),
      JSON.stringify(putTags.json));
    const getTags = await call('GET', '/api/tags', { token: tokenTags });
    check('tags GET roundtrip',
      getTags.json.updatedAt === '2027-01-01T11:00:00.000Z' &&
      JSON.stringify(getTags.json.tags) === JSON.stringify(putTags.json.tags));
    const pushedTags = await tagsStream.waitFor(
      (e) => e.event === 'tags-updated' && e.data.updatedAt === '2027-01-01T11:00:00.000Z',
      'tags-updated 11:00',
    );
    check('stream got tags-updated with tags + origin ids',
      pushedTags.data.originDeviceId === 'lap-9' &&
      pushedTags.data.originConnectionId === 'conn-desktop-9' &&
      pushedTags.data.tags.length === 3,
      JSON.stringify(pushedTags.data));
    const pushedCascade = await tagsStream.waitFor(
      (e) => e.event === 'tasks-updated' &&
        e.data.tasks.some((t) => t.id === 'tt1' && t.tags.includes('focus')),
      'tasks-updated (rename cascade)',
    );
    check('rename cascaded: stream tasks-updated has focus, home kept, origin ids from tags PUT',
      pushedCascade.data.originDeviceId === 'lap-9' &&
      pushedCascade.data.originConnectionId === 'conn-desktop-9' &&
      pushedCascade.data.tasks.find((t) => t.id === 'tt1').tags.join(',') === 'jira,focus' &&
      pushedCascade.data.tasks.find((t) => t.id === 'tt2').tags.join(',') === 'home,focus',
      JSON.stringify(pushedCascade.data));
    const tasksAfterRename = await call('GET', '/api/tasks', { token: tokenTags });
    check('rename cascade persisted on tasks with bumped updatedAt',
      tasksAfterRename.json.tasks.find((t) => t.id === 'tt1').tags.join(',') === 'jira,focus' &&
      Date.parse(tasksAfterRename.json.updatedAt) > Date.parse('2027-01-01T10:00:00.000Z'),
      JSON.stringify(tasksAfterRename.json));

    const staleTags = await call('PUT', '/api/tags', {
      token: tokenTags,
      body: { tags: [], updatedAt: '2027-01-01T10:30:00.000Z', originDeviceId: 'lap-9' },
    });
    const tasksAfterStale = await call('GET', '/api/tasks', { token: tokenTags });
    check('stale tags PUT conflict:true keeps stored, cascades nothing',
      staleTags.json.conflict === true && staleTags.json.tags.length === 3 &&
      staleTags.json.updatedAt === '2027-01-01T11:00:00.000Z' &&
      tasksAfterStale.json.tasks.find((t) => t.id === 'tt2').tags.includes('home'),
      JSON.stringify(staleTags.json));
    const badTagColor = await call('PUT', '/api/tags', {
      token: tokenTags,
      body: {
        updatedAt: '2027-01-01T11:05:00.000Z',
        tags: [
          { id: 'ok', name: 'ok', color: 'blue' },
          { id: 'bad', name: 'bad', color: 'magenta' },
        ],
      },
    });
    check('tag invalid color 400 VALIDATION naming tags[1].color',
      badTagColor.status === 400 && badTagColor.json.code === 'VALIDATION' &&
      badTagColor.json.error.includes('tags[1].color'),
      JSON.stringify(badTagColor.json));
    const badTagName = await call('PUT', '/api/tags', {
      token: tokenTags,
      body: {
        updatedAt: '2027-01-01T11:06:00.000Z',
        tags: [{ id: 'bad', name: ' # ', color: 'blue' }],
      },
    });
    check('tag empty name 400 VALIDATION naming tags[0].name',
      badTagName.status === 400 && badTagName.json.code === 'VALIDATION' &&
      badTagName.json.error.includes('tags[0].name'),
      JSON.stringify(badTagName.json));

    // Delete home from this stream's own connection: cascade removes it from
    // tasks, auto-register does not resurrect it, and the origin connection is
    // not echoed.
    const remainingTags = putTags.json.tags.filter((t) => t.name !== 'home');
    const deleteTags = await call('PUT', '/api/tags', {
      token: tokenTags,
      body: {
        updatedAt: '2027-01-01T12:00:00.000Z',
        originDeviceId: 'phone-9',
        originConnectionId: 'conn-tags',
        tags: remainingTags,
      },
    });
    const tasksAfterDelete = await call('GET', '/api/tasks', { token: tokenTags });
    const tagsAfterDelete = await call('GET', '/api/tags', { token: tokenTags });
    check('delete cascades to tasks and is not resurrected by auto-register',
      deleteTags.status === 200 && deleteTags.json.conflict === false &&
      tasksAfterDelete.json.tasks.find((t) => t.id === 'tt2').tags.join(',') === 'focus' &&
      !tagsAfterDelete.json.tags.some((t) => t.name === 'home'),
      JSON.stringify([tasksAfterDelete.json, tagsAfterDelete.json]));
    const putTagsNext = await call('PUT', '/api/tags', {
      token: tokenTags,
      body: {
        updatedAt: '2027-01-01T12:10:00.000Z',
        originDeviceId: 'lap-9',
        originConnectionId: 'conn-desktop-9',
        tags: remainingTags,
      },
    });
    check('tags second PUT accepted', putTagsNext.status === 200 && putTagsNext.json.conflict === false);
    await tagsStream.waitFor(
      (e) => e.event === 'tags-updated' && e.data.updatedAt === '2027-01-01T12:10:00.000Z',
      'tags-updated 12:10',
    );
    check('origin connection not echoed; stale tags write never broadcast',
      !tagsStream.events.some(
        (e) => e.event === 'tags-updated' && e.data.updatedAt === '2027-01-01T12:00:00.000Z',
      ) &&
      !tagsStream.events.some(
        (e) => e.event === 'tags-updated' && e.data.updatedAt === '2027-01-01T10:30:00.000Z',
      ),
      JSON.stringify(tagsStream.events));
    const tooManyTags = await call('PUT', '/api/tags', {
      token: tokenTags,
      body: { tags: Array.from({ length: 201 }, (_, i) => ({ id: `tag${i}`, name: `t${i}`, color: 'blue' })) },
    });
    check('tags max 200 enforced (400)', tooManyTags.status === 400, JSON.stringify(tooManyTags.json));
  } finally {
    await tagsStream.close();
  }

  // Integrations: status list, connect URLs, not-configured honesty
  const intNoAuth = await call('GET', '/api/integrations');
  check('integrations without token 401', intNoAuth.status === 401);
  const intList = await call('GET', '/api/integrations', { token: tokenA });
  const byProvider = Object.fromEntries(intList.json.integrations.map((i) => [i.provider, i]));
  check('integrations list has all 8 providers (no Teams) + encryptionConfigured',
    intList.status === 200 && intList.json.integrations.length === 8 &&
    byProvider.github.implemented === true && byProvider.gitlab.implemented === true &&
    !byProvider.teams &&
    intList.json.encryptionConfigured === true, JSON.stringify(intList.json));
  check('google-calendar configured, implemented, not_connected',
    byProvider['google-calendar'].configured === true &&
    byProvider['google-calendar'].implemented === true &&
    byProvider['google-calendar'].status === 'not_connected' &&
    byProvider['google-calendar'].connected === false &&
    byProvider['google-calendar'].needsReconnect === false &&
    byProvider['google-calendar'].lastSyncApiCalls === null);
  check('jira + notion configured + implemented; github/confluence configured via fallback apps, gitlab/outlook not_configured but implemented',
    byProvider.jira.configured === true && byProvider.jira.implemented === true &&
    byProvider.notion.configured === true && byProvider.notion.implemented === true &&
    byProvider.notion.status === 'not_connected' &&
    byProvider.notion.notionDatabaseId === null &&
    byProvider.github.configured === true && byProvider.github.implemented === true &&
    byProvider.github.status === 'not_connected' &&
    byProvider.github.missingEnv.length === 0 &&
    byProvider.gitlab.status === 'not_configured' && byProvider.gitlab.implemented === true &&
    byProvider.confluence.configured === true &&
    byProvider.confluence.implemented === true &&
    byProvider.confluence.status === 'not_connected' &&
    byProvider.confluence.missingEnv.length === 0 &&
    byProvider.outlook.status === 'not_configured' &&
    byProvider.outlook.implemented === true &&
    byProvider.outlook.missingEnv.includes('OUTLOOK_CLIENT_ID'));
  check('slack configured (client pair + signing secret), not_connected, no sync',
    byProvider.slack.configured === true && byProvider.slack.status === 'not_connected' &&
    byProvider.slack.implemented === false && byProvider.slack.missingEnv.length === 0,
    JSON.stringify(byProvider.slack));
  check('integrations status carries fully-defaulted options for every provider',
    JSON.stringify(byProvider.jira.options) === JSON.stringify(
      { assignedToMeOnly: true, orderBy: 'sla', includeDone: false, projectFilter: '' }) &&
    JSON.stringify(byProvider.notion.options) === JSON.stringify(
      { includeUndated: false, includeDone: false }) &&
    JSON.stringify(byProvider['google-calendar'].options) === JSON.stringify(
      { rangeDays: 1, includeAllDay: true }) &&
    JSON.stringify(byProvider.slack.options) === JSON.stringify(
      { defaultTag: 'slack', defaultDate: 'today' }) &&
    JSON.stringify(byProvider.confluence.options) === JSON.stringify(
      { includeAssignedTasks: true, includeMentions: true, includeWatchedUpdates: true }) &&
    JSON.stringify(byProvider.outlook.options) === JSON.stringify(
      { includeCalendar: true, includeFlaggedEmails: true, includeAllDay: true }) &&
    ['github', 'gitlab'].every(
      (id) => byProvider[id].options.includeReviews === true &&
        byProvider[id].options.includeMentions === true),
    JSON.stringify(intList.json.integrations.map((i) => [i.provider, i.options])));
  const gcalConnect = await call('POST', '/api/integrations/google-calendar/connect', { token: tokenA, body: {} });
  const gcalUrl = new URL(gcalConnect.json.authUrl ?? 'http://invalid');
  check('google-calendar connect returns authUrl + redirectUri',
    gcalConnect.status === 200 && gcalUrl.host === 'accounts.google.com' &&
    gcalConnect.json.redirectUri === `${API_PUBLIC_URL}/api/integrations/google-calendar/callback` &&
    gcalUrl.searchParams.get('redirect_uri') === gcalConnect.json.redirectUri &&
    (gcalUrl.searchParams.get('scope') ?? '').includes('calendar.readonly') &&
    gcalUrl.searchParams.get('access_type') === 'offline' &&
    Boolean(gcalUrl.searchParams.get('state')),
    JSON.stringify(gcalConnect.json));
  const jiraConnect = await call('POST', '/api/integrations/jira/connect', { token: tokenA, body: {} });
  const jiraUrl = new URL(jiraConnect.json.authUrl ?? 'http://invalid');
  check('jira connect returns Atlassian authUrl with audience + scopes',
    jiraConnect.status === 200 && jiraUrl.host === 'auth.atlassian.com' &&
    jiraUrl.searchParams.get('audience') === 'api.atlassian.com' &&
    (jiraUrl.searchParams.get('scope') ?? '').includes('read:jira-work') &&
    jiraConnect.json.redirectUri === `${API_PUBLIC_URL}/api/integrations/jira/callback`,
    JSON.stringify(jiraConnect.json));
  const slackConnect = await call('POST', '/api/integrations/slack/connect', { token: tokenA, body: {} });
  const slackUrl = new URL(slackConnect.json.authUrl ?? 'http://invalid');
  check('slack connect returns install authUrl with commands+chat:write bot scopes',
    slackConnect.status === 200 && slackUrl.host === 'slack.com' &&
    (slackUrl.searchParams.get('scope') ?? '').includes('commands') &&
    (slackUrl.searchParams.get('scope') ?? '').includes('chat:write') &&
    slackConnect.json.redirectUri === `${API_PUBLIC_URL}/api/integrations/slack/callback`,
    JSON.stringify(slackConnect.json));
  const notionConnect = await call('POST', '/api/integrations/notion/connect', { token: tokenA, body: {} });
  const notionUrl = new URL(notionConnect.json.authUrl ?? 'http://invalid');
  check('notion connect returns authUrl owner=user + redirectUri',
    notionConnect.status === 200 && notionUrl.host === 'api.notion.com' &&
    notionUrl.searchParams.get('owner') === 'user' &&
    notionConnect.json.redirectUri === `${API_PUBLIC_URL}/api/integrations/notion/callback`,
    JSON.stringify(notionConnect.json));
  // GitHub integration env unset: reuses sign-in app + login callback.
  const githubConnect = await call('POST', '/api/integrations/github/connect', { token: tokenA, body: {} });
  const githubUrl = new URL(githubConnect.json.authUrl ?? 'http://invalid');
  const githubState = JSON.parse(Buffer.from(
    (githubUrl.searchParams.get('state') ?? '').split('.')[0], 'base64url').toString('utf8'));
  check('github connect reuses sign-in client + login callback, integration-marked state',
    githubConnect.status === 200 && githubUrl.host === 'github.com' &&
    githubUrl.searchParams.get('client_id') === 'dummy-github-client-id' &&
    githubConnect.json.redirectUri === `${API_PUBLIC_URL}/api/auth/github/callback` &&
    githubUrl.searchParams.get('redirect_uri') === githubConnect.json.redirectUri &&
    (githubUrl.searchParams.get('scope') ?? '').includes('repo') &&
    githubState.purpose === 'integration' && githubState.provider === 'github' &&
    Boolean(githubState.userId),
    JSON.stringify(githubConnect.json));
  const githubDenied = await call('GET',
    `/api/auth/github/callback?error=access_denied&state=${encodeURIComponent(githubUrl.searchParams.get('state'))}`,
    { redirect: 'manual' });
  check('login callback routes integration state to connect completion (denied 401)',
    githubDenied.status === 401 && githubDenied.text.includes('Connection failed') &&
    githubDenied.text.includes('close this tab'), githubDenied.text.slice(0, 200));
  const notionSync = await call('POST', '/api/integrations/notion/sync', { token: tokenA, body: {} });
  check('notion sync before connect 409 NOT_CONNECTED',
    notionSync.status === 409 && notionSync.json.code === 'NOT_CONNECTED');
  const confConnect = await call('POST', '/api/integrations/confluence/connect', { token: tokenA, body: {} });
  const confUrl = new URL(confConnect.json.authUrl ?? 'http://invalid');
  check('confluence connect reuses Jira Atlassian app, confluence callback + scopes',
    confConnect.status === 200 && confUrl.host === 'auth.atlassian.com' &&
    confUrl.searchParams.get('client_id') === 'dummy-jira-client-id' &&
    confConnect.json.redirectUri === `${API_PUBLIC_URL}/api/integrations/confluence/callback` &&
    (confUrl.searchParams.get('scope') ?? '').includes('search:confluence') &&
    (confUrl.searchParams.get('scope') ?? '').includes('read:task:confluence') &&
    (confUrl.searchParams.get('scope') ?? '').includes('offline_access'),
    JSON.stringify(confConnect.json));
  const confSync = await call('POST', '/api/integrations/confluence/sync', { token: tokenA, body: {} });
  check('confluence sync before connect 409 NOT_CONNECTED (not 501)',
    confSync.status === 409 && confSync.json.code === 'NOT_CONNECTED',
    JSON.stringify(confSync.json));
  const outlookConnect = await call('POST', '/api/integrations/outlook/connect', { token: tokenA, body: {} });
  const outlookSync = await call('POST', '/api/integrations/outlook/sync', { token: tokenA, body: {} });
  check('outlook connect/sync without env 503 NOT_CONFIGURED + missingEnv',
    outlookConnect.status === 503 && outlookConnect.json.code === 'NOT_CONFIGURED' &&
    outlookConnect.json.missingEnv.includes('OUTLOOK_CLIENT_ID') &&
    outlookSync.status === 503 && outlookSync.json.code === 'NOT_CONFIGURED',
    JSON.stringify([outlookConnect.json, outlookSync.json]));
  const notionDbs = await call('GET', '/api/integrations/notion/databases', { token: tokenA });
  check('notion databases before connect 409 NOT_CONNECTED',
    notionDbs.status === 409 && notionDbs.json.code === 'NOT_CONNECTED');
  const teamsConnect = await call('POST', '/api/integrations/teams/connect', { token: tokenA, body: {} });
  check('teams connect 404 UNKNOWN_PROVIDER (removed)',
    teamsConnect.status === 404 && teamsConnect.json.code === 'UNKNOWN_PROVIDER' &&
    !teamsConnect.json.providers.includes('teams'));
  const slackSync = await call('POST', '/api/integrations/slack/sync', { token: tokenA, body: {} });
  check('slack sync 501 pointing at /yoloday',
    slackSync.status === 501 && slackSync.json.code === 'NOT_IMPLEMENTED' &&
    slackSync.json.error.includes('/yoloday'), JSON.stringify(slackSync.json));
  const gcalSync = await call('POST', '/api/integrations/google-calendar/sync', { token: tokenA, body: {} });
  check('google-calendar sync before connect 409 NOT_CONNECTED',
    gcalSync.status === 409 && gcalSync.json.code === 'NOT_CONNECTED', JSON.stringify(gcalSync.json));
  const unknownInt = await call('POST', '/api/integrations/myspace/connect', { token: tokenA, body: {} });
  check('unknown provider 404 UNKNOWN_PROVIDER + list',
    unknownInt.status === 404 && unknownInt.json.code === 'UNKNOWN_PROVIDER' &&
    unknownInt.json.providers.includes('jira'));
  const disconnect = await call('DELETE', '/api/integrations/google-calendar', { token: tokenA });
  check('disconnect not-connected is idempotent ok',
    disconnect.status === 200 && disconnect.json.ok === true &&
    disconnect.json.integration.connected === false);
  // Integration options PUT: persist before connect, partial merge,
  // normalization, invalid handling, kept on disconnect.
  const optNoAuth = await call('PUT', '/api/integrations/jira/options',
    { body: { options: { includeDone: true } } });
  check('options PUT without token 401', optNoAuth.status === 401);
  const jiraOpt = await call('PUT', '/api/integrations/jira/options',
    { token: tokenA, body: { options: {
      assignedToMeOnly: false, orderBy: 'UPDATED', projectFilter: '  ABC, DEF  ',
      unknownKey: 'dropped',
    } } });
  check('options PUT jira before connect: normalized, unknown dropped, status returned',
    jiraOpt.status === 200 && jiraOpt.json.ok === true &&
    JSON.stringify(jiraOpt.json.options) === JSON.stringify(
      { assignedToMeOnly: false, orderBy: 'updated', includeDone: false, projectFilter: 'ABC, DEF' }) &&
    jiraOpt.json.integration.provider === 'jira' &&
    jiraOpt.json.integration.connected === false &&
    JSON.stringify(jiraOpt.json.integration.options) === JSON.stringify(jiraOpt.json.options),
    JSON.stringify(jiraOpt.json));
  const jiraOpt2 = await call('PUT', '/api/integrations/jira/options',
    { token: tokenA, body: { options: { includeDone: true } } });
  check('options PUT partial merge keeps earlier values',
    jiraOpt2.json.options.includeDone === true &&
    jiraOpt2.json.options.assignedToMeOnly === false &&
    jiraOpt2.json.options.projectFilter === 'ABC, DEF');
  const jiraOptBad = await call('PUT', '/api/integrations/jira/options',
    { token: tokenA, body: { options: { orderBy: 'priority' } } });
  const jiraOptBadBool = await call('PUT', '/api/integrations/jira/options',
    { token: tokenA, body: { options: { includeDone: 'yes' } } });
  const optNoBody = await call('PUT', '/api/integrations/jira/options',
    { token: tokenA, body: {} });
  check('options PUT invalid enum/boolean/missing options 400 INVALID_OPTIONS',
    jiraOptBad.status === 400 && jiraOptBad.json.code === 'INVALID_OPTIONS' &&
    jiraOptBad.json.error.includes('orderBy') &&
    jiraOptBadBool.status === 400 && jiraOptBadBool.json.code === 'INVALID_OPTIONS' &&
    optNoBody.status === 400 && optNoBody.json.code === 'INVALID_OPTIONS',
    JSON.stringify([jiraOptBad.json, jiraOptBadBool.json, optNoBody.json]));
  const slackOpt = await call('PUT', '/api/integrations/slack/options',
    { token: tokenA, body: { options: { defaultTag: '  #My Tag ', defaultDate: 'tomorrow' } } });
  check('options PUT slack (no integration record): tag normalized, date stored',
    slackOpt.status === 200 &&
    JSON.stringify(slackOpt.json.options) === JSON.stringify(
      { defaultTag: 'my-tag', defaultDate: 'tomorrow' }) &&
    slackOpt.json.integration.connected === false, JSON.stringify(slackOpt.json));
  const calOpt = await call('PUT', '/api/integrations/google-calendar/options',
    { token: tokenA, body: { options: { rangeDays: 7, includeAllDay: false } } });
  const calOptBad = await call('PUT', '/api/integrations/google-calendar/options',
    { token: tokenA, body: { options: { rangeDays: 30 } } });
  const notionOpt = await call('PUT', '/api/integrations/notion/options',
    { token: tokenA, body: { options: { includeUndated: true } } });
  check('options PUT calendar rangeDays/all-day + notion partial; bad range 400',
    calOpt.status === 200 && calOpt.json.options.rangeDays === 7 &&
    calOpt.json.options.includeAllDay === false &&
    calOptBad.status === 400 && calOptBad.json.code === 'INVALID_OPTIONS' &&
    notionOpt.json.options.includeUndated === true &&
    notionOpt.json.options.includeDone === false,
    JSON.stringify([calOpt.json, calOptBad.json, notionOpt.json]));
  const githubOpt = await call('PUT', '/api/integrations/github/options',
    { token: tokenA, body: { options: { includeMentions: false, whatever: true } } });
  const gitlabOptBad = await call('PUT', '/api/integrations/gitlab/options',
    { token: tokenA, body: { options: { includeCi: 'yes' } } });
  const unknownOpt = await call('PUT', '/api/integrations/myspace/options',
    { token: tokenA, body: { options: {} } });
  check('options PUT github dev toggles stored; gitlab bad boolean 400; unknown 404',
    githubOpt.status === 200 && githubOpt.json.options.includeMentions === false &&
    githubOpt.json.options.includeReviews === true &&
    gitlabOptBad.status === 400 && gitlabOptBad.json.code === 'INVALID_OPTIONS' &&
    unknownOpt.status === 404 && unknownOpt.json.code === 'UNKNOWN_PROVIDER',
    JSON.stringify([githubOpt.json, unknownOpt.json]));
  const confOpt = await call('PUT', '/api/integrations/confluence/options',
    { token: tokenA, body: { options: { includeWatchedUpdates: false } } });
  const outlookOpt = await call('PUT', '/api/integrations/outlook/options',
    { token: tokenA, body: { options: { includeAllDay: false, nope: 1 } } });
  const outlookOptBad = await call('PUT', '/api/integrations/outlook/options',
    { token: tokenA, body: { options: { includeFlaggedEmails: 'yes' } } });
  check('options PUT confluence/outlook toggles stored; bad boolean 400',
    confOpt.status === 200 && confOpt.json.options.includeWatchedUpdates === false &&
    confOpt.json.options.includeAssignedTasks === true &&
    outlookOpt.json.options.includeAllDay === false &&
    outlookOpt.json.options.includeCalendar === true &&
    outlookOptBad.status === 400 && outlookOptBad.json.code === 'INVALID_OPTIONS',
    JSON.stringify([confOpt.json, outlookOpt.json, outlookOptBad.json]));
  const jiraDisconnect = await call('DELETE', '/api/integrations/jira', { token: tokenA });
  const intListOpt = await call('GET', '/api/integrations', { token: tokenA });
  const byProviderOpt = Object.fromEntries(
    intListOpt.json.integrations.map((i) => [i.provider, i]));
  check('options persist in status list and survive disconnect',
    jiraDisconnect.json.integration.options.includeDone === true &&
    byProviderOpt.jira.options.projectFilter === 'ABC, DEF' &&
    byProviderOpt.slack.options.defaultTag === 'my-tag' &&
    byProviderOpt['google-calendar'].options.rangeDays === 7 &&
    byProviderOpt.notion.options.includeUndated === true &&
    byProviderOpt.confluence.options.includeWatchedUpdates === false &&
    byProviderOpt.outlook.options.includeAllDay === false,
    JSON.stringify(intListOpt.json.integrations.map((i) => [i.provider, i.options])));
  const intBadState = await call('GET', '/api/integrations/jira/callback?code=x&state=tampered.state', { redirect: 'manual' });
  check('integration callback invalid state 400 branded HTML page',
    intBadState.status === 400 && intBadState.text.includes('Connection failed') &&
    intBadState.text.includes('Yolo') && intBadState.text.includes('close this tab') &&
    (intBadState.headers.get('content-type') ?? '').includes('text/html'));
  const intDenied = await call('GET',
    `/api/integrations/google-calendar/callback?error=access_denied&state=${encodeURIComponent(gcalUrl.searchParams.get('state'))}`,
    { redirect: 'manual' });
  check('integration callback provider-denied 401 close-tab page',
    intDenied.status === 401 && intDenied.text.includes('close this tab'));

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

  // Password reset LINK flow: generic response, devResetToken (dev only),
  // hash-only storage, invalid/short/reused/expired tokens, then signin with
  // the new password.
  const forgotLinkBadEmail = await call('POST', '/api/auth/forgot-password', { body: { email: 'not-an-email' } });
  check('forgot-password malformed email 400 INVALID_EMAIL', forgotLinkBadEmail.status === 400 && forgotLinkBadEmail.json.code === 'INVALID_EMAIL');
  const forgotLinkUnknown = await call('POST', '/api/auth/forgot-password', { body: { email: 'nobody@example.com' } });
  check('forgot-password unknown email generic 200, no devResetToken',
    forgotLinkUnknown.status === 200 && forgotLinkUnknown.json.ok === true &&
    typeof forgotLinkUnknown.json.message === 'string' &&
    forgotLinkUnknown.json.expiresInSeconds === 3600 &&
    !('devResetToken' in forgotLinkUnknown.json),
    JSON.stringify(forgotLinkUnknown.json));
  const forgotLink = await call('POST', '/api/auth/forgot-password', { body: { email: 'pw@example.com' } });
  check('forgot-password existing email same generic message + devResetToken (dev only)',
    forgotLink.status === 200 && forgotLink.json.ok === true &&
    forgotLink.json.message === forgotLinkUnknown.json.message &&
    forgotLink.json.expiresInSeconds === 3600 &&
    typeof forgotLink.json.devResetToken === 'string' && forgotLink.json.devResetToken.length >= 32,
    JSON.stringify(forgotLink.json));
  const resetToken = forgotLink.json.devResetToken;
  // WEB_URL is unset in this smoke env → link uses the production
  // website default (visible in the dev log line).
  for (let i = 0; i < 20 && !serverLog.includes('/reset-password?token='); i++) {
    await new Promise((r) => setTimeout(r, 50));
  }
  check('dev reset link is ${WEB_URL default}/reset-password?token=…',
    serverLog.includes(`https://yoloday.onrender.com/reset-password?token=${resetToken}`));
  // Only the SHA-256 hash + ~1h expiry are persisted; raw token is not.
  const storedUsers = JSON.parse(readFileSync(path.join(dataDir, 'users.json'), 'utf8'));
  const storedPw = storedUsers.find((u) => u.email === 'pw@example.com');
  const expectedHash = createHash('sha256').update(resetToken).digest('hex');
  const expiryMs = Date.parse(storedPw.passwordResetExpiresAt);
  check('reset token stored as SHA-256 hash only, expiry ~1h',
    storedPw.passwordResetTokenHash === expectedHash &&
    storedPw.passwordResetTokenHash !== resetToken &&
    expiryMs > Date.now() + 50 * 60 * 1000 && expiryMs < Date.now() + 70 * 60 * 1000,
    JSON.stringify({ hash: storedPw.passwordResetTokenHash, expiresAt: storedPw.passwordResetExpiresAt }));
  const meNoLeak = await call('GET', '/api/me', { token: signinNew.json.token });
  check('/api/me never exposes reset token hash/expiry',
    meNoLeak.status === 200 && !('passwordResetTokenHash' in meNoLeak.json.user) &&
    !('passwordResetExpiresAt' in meNoLeak.json.user) && !('passwordHash' in meNoLeak.json.user));
  const resetLinkInvalid = await call('POST', '/api/auth/reset-password', {
    body: { token: 'not-a-real-token-0000000000000000000000', password: 'link-password-3' },
  });
  check('reset-password invalid token 400 INVALID_RESET_TOKEN',
    resetLinkInvalid.status === 400 && resetLinkInvalid.json.code === 'INVALID_RESET_TOKEN',
    JSON.stringify(resetLinkInvalid.json));
  const resetLinkMissing = await call('POST', '/api/auth/reset-password', { body: { password: 'link-password-3' } });
  check('reset-password missing token 400 INVALID_RESET_TOKEN',
    resetLinkMissing.status === 400 && resetLinkMissing.json.code === 'INVALID_RESET_TOKEN');
  const resetLinkShort = await call('POST', '/api/auth/reset-password', {
    body: { token: resetToken, password: 'short' },
  });
  check('reset-password short password 400 INVALID_PASSWORD (token not burned)',
    resetLinkShort.status === 400 && resetLinkShort.json.code === 'INVALID_PASSWORD');
  const resetLink = await call('POST', '/api/auth/reset-password', {
    body: { token: resetToken, password: 'link-password-3' },
  });
  check('reset-password valid token auto sign-in (ok + JWT + user, no hash leaked)',
    resetLink.status === 200 && resetLink.json.ok === true &&
    typeof resetLink.json.token === 'string' &&
    resetLink.json.user.email === 'pw@example.com' &&
    resetLink.json.user.hasPassword === true &&
    !('passwordHash' in resetLink.json.user) &&
    !('passwordResetTokenHash' in resetLink.json.user),
    JSON.stringify(resetLink.json));
  const resetLinkReuse = await call('POST', '/api/auth/reset-password', {
    body: { token: resetToken, password: 'link-password-4' },
  });
  check('reset-password token is single-use 400 on reuse',
    resetLinkReuse.status === 400 && resetLinkReuse.json.code === 'INVALID_RESET_TOKEN');
  const signinBeforeLink = await call('POST', '/api/auth/signin', {
    body: { email: 'pw@example.com', password: 'new-password-2' },
  });
  check('old password rejected after link reset', signinBeforeLink.status === 401);
  const signinAfterLink = await call('POST', '/api/auth/signin', {
    body: { email: 'pw@example.com', password: 'link-password-3' },
  });
  check('signin with link-reset password works', signinAfterLink.status === 200 && typeof signinAfterLink.json.token === 'string');

  // Expired token: issue a fresh link, backdate its stored expiry in
  // users.json, and redeem it against a second instance sharing the scratch
  // DATA_DIR.
  const forgotLink2 = await call('POST', '/api/auth/forgot-password', { body: { email: 'pw@example.com' } });
  check('forgot-password again issues a fresh devResetToken',
    forgotLink2.status === 200 && typeof forgotLink2.json.devResetToken === 'string' &&
    forgotLink2.json.devResetToken !== resetToken);
  const usersForExpiry = JSON.parse(readFileSync(path.join(dataDir, 'users.json'), 'utf8'));
  const pwForExpiry = usersForExpiry.find((u) => u.email === 'pw@example.com');
  pwForExpiry.passwordResetExpiresAt = new Date(Date.now() - 60 * 1000).toISOString();
  writeFileSync(path.join(dataDir, 'users.json'), JSON.stringify(usersForExpiry, null, 2));
  const PORT3 = PORT + 2;
  const BASE3 = `http://127.0.0.1:${PORT3}`;
  const server3 = spawn('node', ['dist/index.js'], {
    cwd: apiDir,
    env: { ...env, PORT: String(PORT3) }, // same DATA_DIR on purpose
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server3.stdout.on('data', (d) => (serverLog += d));
  server3.stderr.on('data', (d) => (serverLog += d));
  try {
    for (let i = 0; i < 50; i++) {
      try {
        const h = await call('GET', '/health', { base: BASE3 });
        if (h.json?.ok) break;
      } catch { /* not up yet */ }
      await new Promise((r) => setTimeout(r, 200));
    }
    const resetExpired = await call('POST', '/api/auth/reset-password', {
      base: BASE3,
      body: { token: forgotLink2.json.devResetToken, password: 'link-password-5' },
    });
    check('reset-password expired token 400 RESET_TOKEN_EXPIRED',
      resetExpired.status === 400 && resetExpired.json.code === 'RESET_TOKEN_EXPIRED',
      JSON.stringify(resetExpired.json));
    const signinUnchanged = await call('POST', '/api/auth/signin', {
      base: BASE3,
      body: { email: 'pw@example.com', password: 'link-password-3' },
    });
    check('password unchanged after expired-token attempt', signinUnchanged.status === 200);
  } finally {
    server3.kill('SIGTERM');
  }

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

  // Auth session: create → poll pending → provider-error completion (error
  // result returned once, then consumed) → 404.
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
  for (const k of ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET', 'API_PUBLIC_URL', ...INTEGRATION_ENV]) delete env2[k];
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
    // Integrations with NO env at all: everything not_configured,
    // connect/sync fail closed naming the missing vars incl. the key.
    const req2 = await call('POST', '/api/auth/email/request', { base: BASE2, body: { email: 'int@example.com' } });
    const ver2 = await call('POST', '/api/auth/email/verify', { base: BASE2, body: { email: 'int@example.com', code: req2.json.devCode } });
    const intList2 = await call('GET', '/api/integrations', { base: BASE2, token: ver2.json.token });
    check('no-env integrations all not_configured, encryptionConfigured=false',
      intList2.json.encryptionConfigured === false &&
      intList2.json.integrations.every((i) => i.status === 'not_configured' && i.configured === false),
      JSON.stringify(intList2.json));
    const gcal503 = await call('POST', '/api/integrations/google-calendar/connect', { base: BASE2, token: ver2.json.token, body: {} });
    check('google-calendar connect no-env 503 + missingEnv incl. encryption key',
      gcal503.status === 503 && gcal503.json.code === 'NOT_CONFIGURED' &&
      gcal503.json.missingEnv.includes('GOOGLE_CALENDAR_CLIENT_ID') &&
      gcal503.json.missingEnv.includes('GOOGLE_CALENDAR_CLIENT_SECRET') &&
      gcal503.json.missingEnv.includes('INTEGRATION_ENCRYPTION_KEY'),
      JSON.stringify(gcal503.json));
    const jiraSync503 = await call('POST', '/api/integrations/jira/sync', { base: BASE2, token: ver2.json.token, body: {} });
    check('jira sync no-env 503 NOT_CONFIGURED + missingEnv',
      jiraSync503.status === 503 && jiraSync503.json.code === 'NOT_CONFIGURED' &&
      jiraSync503.json.missingEnv.includes('JIRA_CLIENT_ID'));
  } finally {
    server2.kill('SIGTERM');
    rmSync(dataDir2, { recursive: true, force: true });
  }



  // Slack multi-user: signed /yoloday, link code, linked task, disconnect
  const slackSign = (raw) => {
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = 'v0=' + createHmac('sha256', 'dummy-slack-signing-secret')
      .update(`v0:${ts}:${raw}`).digest('hex');
    return { 'Content-Type': 'application/x-www-form-urlencoded',
      'x-slack-request-timestamp': ts, 'x-slack-signature': sig };
  };
  const slackCmd = (fields) => {
    const raw = new URLSearchParams({ command: '/yoloday', team_id: 'T1',
      team_domain: 'acme', user_id: 'U1', user_name: 'yash', ...fields }).toString();
    return call('POST', '/api/slack/command', { raw, headers: slackSign(raw) });
  };
  const slackBadRaw = new URLSearchParams({ command: '/yoloday', text: 'x', team_id: 'T1', user_id: 'U1' }).toString();
  const slackBadSig = await call('POST', '/api/slack/command', { raw: slackBadRaw,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded',
      'x-slack-request-timestamp': String(Math.floor(Date.now() / 1000)),
      'x-slack-signature': 'v0=deadbeef' } });
  check('slack command bad signature 401', slackBadSig.status === 401);
  const slackUnlinked = await slackCmd({ text: 'Ship it tomorrow #work', trigger_id: 'slack-trg-0' });
  const linkCode = /code ([A-Z2-9]{4}-[A-Z2-9]{4})/.exec(slackUnlinked.json.text ?? '')?.[1];
  check('slack unlinked member gets link code (ephemeral)',
    slackUnlinked.status === 200 && slackUnlinked.json.response_type === 'ephemeral' && Boolean(linkCode),
    JSON.stringify(slackUnlinked.json));
  const slackLinkBad = await call('POST', '/api/slack/link', { token: tokenA, body: { code: 'ZZZZ-9999' } });
  check('slack link wrong code 400', slackLinkBad.status === 400);
  const slackLink = await call('POST', '/api/slack/link', { token: tokenA, body: { code: linkCode.toLowerCase() } });
  check('slack link code redeems -> connected workspace',
    slackLink.status === 200 && slackLink.json.integration.connected === true &&
    slackLink.json.integration.accountLabel === 'acme', JSON.stringify(slackLink.json));
  const slackLinkReuse = await call('POST', '/api/slack/link', { token: tokenA, body: { code: linkCode } });
  check('slack link code single-use', slackLinkReuse.status === 400);
  const slackAdded = await slackCmd({ text: 'Ship it tomorrow #work', trigger_id: 'slack-trg-1' });
  check('slack linked /yoloday adds task ephemeral',
    slackAdded.status === 200 && slackAdded.json.text.includes('Added to YoloDay: Ship it'),
    JSON.stringify(slackAdded.json));
  const slackDupe = await slackCmd({ text: 'Ship it tomorrow #work', trigger_id: 'slack-trg-1' });
  check('slack retry deduped by trigger_id', slackDupe.json.text.includes('Already in YoloDay'));
  const slackUsage = await slackCmd({ text: '', trigger_id: 'slack-trg-2' });
  check('slack empty command usage reply', slackUsage.json.text.includes('Usage: /yoloday'));
  // Slack options set earlier (defaultTag my-tag, defaultDate
  // tomorrow, before any link existed) apply to /yoloday end to end.
  const slackOptAdded = await slackCmd({ text: 'Water plants #home', trigger_id: 'slack-trg-opt' });
  const tasksAfterSlackOpt = await call('GET', '/api/tasks', { token: tokenA });
  const optTask = tasksAfterSlackOpt.json.tasks.find((t) => t.title === 'Water plants');
  const kolkataToday = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  const [ky, km, kd] = kolkataToday.split('-').map(Number);
  const kolkataTomorrow = new Date(Date.UTC(ky, km - 1, kd + 1)).toISOString().slice(0, 10);
  check('slack /yoloday honours stored defaultTag/defaultDate end to end',
    slackOptAdded.json.text.includes('Added to YoloDay: Water plants') &&
    optTask?.date === kolkataTomorrow &&
    optTask?.tags.join(',') === 'my-tag,home',
    JSON.stringify({ slackOptAdded: slackOptAdded.json, optTask }));
  const slackStatus = await call('GET', '/api/integrations', { token: tokenA });
  const slackEntry = slackStatus.json.integrations.find((i) => i.provider === 'slack');
  check('slack status connected via link + workspace label',
    slackEntry.connected === true && slackEntry.status === 'connected' && slackEntry.accountLabel === 'acme' &&
    slackEntry.options.defaultTag === 'my-tag' && slackEntry.options.defaultDate === 'tomorrow');
  const slackDisconnect = await call('DELETE', '/api/integrations/slack', { token: tokenA });
  const slackAfter = await slackCmd({ text: 'Again', trigger_id: 'slack-trg-3' });
  check('slack disconnect removes linking (code issued again)',
    slackDisconnect.status === 200 && /code [A-Z2-9]{4}-[A-Z2-9]{4}/.test(slackAfter.json.text ?? ''));

  // Generic webhook + API token
  const hookStatus0 = await call('GET', '/api/webhook', { token: tokenA });
  check('webhook initially disabled', hookStatus0.json.webhook.enabled === false);
  const hookCreate = await call('POST', '/api/webhook', { token: tokenA, body: {} });
  const hookToken = hookCreate.json.token;
  check('webhook create returns token+url once',
    hookCreate.status === 200 && hookToken.startsWith('ydwh_') &&
    hookCreate.json.url === `${API_PUBLIC_URL}/api/hooks/${hookToken}`);
  const hookStatus1 = await call('GET', '/api/webhook', { token: tokenA });
  check('webhook status hides raw token',
    hookStatus1.json.webhook.enabled === true &&
    !JSON.stringify(hookStatus1.json).includes(hookToken));
  const hookJson = await call('POST', `/api/hooks/${hookToken}`, {
    body: { title: 'From webhook', time: '09:15', tags: 'work, urgent', source: 'github', externalId: 'gh-1' },
  });
  check('hook JSON creates task with source+tags',
    hookJson.status === 201 && hookJson.json.task.title === 'From webhook' &&
    hookJson.json.task.source === 'github' && hookJson.json.task.time === '09:15' && hookJson.json.task.tags.includes('urgent'));
  const hookDupe = await call('POST', `/api/hooks/${hookToken}`, {
    body: { title: 'From webhook', source: 'github', externalId: 'gh-1' },
  });
  check('hook retry deduped by externalId', hookDupe.status === 200 && hookDupe.json.deduped === true);
  const hookSlack = await call('POST', `/api/hooks/${hookToken}`, {
    raw: new URLSearchParams({ command: '/yoloday', text: 'Buy milk tomorrow 6pm #home', trigger_id: 'trg-1', user_name: 'yash' }).toString(),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  check('hook Slack slash form adds task + ephemeral reply',
    hookSlack.status === 200 && hookSlack.json.response_type === 'ephemeral' &&
    hookSlack.json.text.includes('Buy milk') && hookSlack.json.text.includes('18:00'));
  const hookText = await call('POST', `/api/hooks/${hookToken}`, {
    raw: 'Plain text task', headers: { 'Content-Type': 'text/plain' },
  });
  check('hook text/plain creates task', hookText.status === 201 && hookText.json.task.title === 'Plain text task');
  const hookTags = await call('GET', '/api/tags', { token: tokenA });
  const hookTagByName = Object.fromEntries(hookTags.json.tags.map((t) => [t.name, t]));
  check('webhook/slack tasks auto-registered source tags with fixed colours',
    hookTagByName.github?.color === 'teal' &&
    hookTagByName.slack?.color === 'purple' &&
    hookTagByName.webhook?.color === 'orange' &&
    Boolean(hookTagByName.work) && Boolean(hookTagByName.urgent),
    JSON.stringify(hookTags.json));
  const hookBad = await call('POST', '/api/hooks/ydwh_invalidinvalidinvalidinvalidinvalid1', { body: { title: 'x' } });
  check('hook invalid token 401', hookBad.status === 401);
  const hookRotate = await call('POST', '/api/webhook', { token: tokenA, body: {} });
  check('webhook rotate issues new token', hookRotate.json.rotated === true && hookRotate.json.token !== hookToken);
  const hookOld = await call('POST', `/api/hooks/${hookToken}`, { body: { title: 'old' } });
  check('rotated-out token rejected', hookOld.status === 401);
  const hookRevoke = await call('DELETE', '/api/webhook', { token: tokenA });
  const hookGone = await call('POST', `/api/hooks/${hookRotate.json.token}`, { body: { title: 'gone' } });
  check('webhook revoke disables hook', hookRevoke.json.webhook.enabled === false && hookGone.status === 401);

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
