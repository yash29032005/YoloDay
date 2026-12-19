import cors from 'cors';
import express, { NextFunction, Request, Response } from 'express';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'crypto';
import { promises as fs } from 'fs';
import path from 'path';

/**
 * YoloDay API — profile storage (MVP).
 *
 * Storage is a JSON file with atomic writes. Swap `store` for Postgres
 * before scale — route handlers only depend on load/save below.
 *
 * Auth: each profile gets a device token at creation (returned once).
 * Only its SHA-256 hash is stored; clients send the raw token as the
 * `x-device-token` header. Legacy profiles that still carry a plaintext
 * `deviceToken` field are migrated to a hash on first successful auth.
 */

type Language = 'en' | 'hi';
type Theme = 'cream' | 'ink';
type WeekStartsOn = 'monday' | 'sunday';
type EntitlementSource = 'play' | 'appstore' | 'manual';
type DevicePlatform = 'android' | 'ios' | 'desktop' | 'web';

interface Settings {
  autoUpdateWallpaper: boolean;
  widget: boolean;
  screensaver: boolean;
  morningSummary: boolean;
  taskReminders: boolean;
  /** Local time for the morning summary, "HH:MM" 24-hour. */
  morningSummaryTime: string;
  weekStartsOn: WeekStartsOn;
}

interface Entitlement {
  /** Pay-once model: true once the lifetime unlock is purchased. */
  lifetime: boolean;
  purchasedAt: string | null;
  source: EntitlementSource | null;
}

interface Device {
  id: string;
  platform: DevicePlatform;
  name: string;
  lastSeenAt: string;
}

interface Profile {
  id: string;
  name: string;
  email: string | null;
  avatarUrl: string | null;
  language: Language;
  theme: Theme;
  /** IANA timezone, e.g. "Asia/Kolkata". */
  timezone: string;
  settings: Settings;
  entitlement: Entitlement;
  devices: Device[];
  /** SHA-256 hex of the device token. Never exposed in responses. */
  deviceTokenHash: string;
  /** Legacy plaintext token (pre-hash profiles). Removed on migration. */
  deviceToken?: string;
  createdAt: string;
  updatedAt: string;
  lastSeenAt: string;
}

const DEFAULT_SETTINGS: Settings = {
  autoUpdateWallpaper: true,
  widget: true,
  screensaver: false,
  morningSummary: true,
  taskReminders: true,
  morningSummaryTime: '08:00',
  weekStartsOn: 'monday',
};

const DEFAULT_ENTITLEMENT: Entitlement = {
  lifetime: false,
  purchasedAt: null,
  source: null,
};

const DEFAULT_TIMEZONE = 'Asia/Kolkata';

const DATA_DIR = path.join(__dirname, '..', 'data');
const DATA_FILE = path.join(DATA_DIR, 'profiles.json');

// --- JSON file store (atomic write via temp file + rename) ---

let writeQueue: Promise<void> = Promise.resolve();

/** Fill defaults for profiles stored before a field existed. */
function normalizeProfile(raw: any): Profile {
  const now = new Date().toISOString();
  return {
    id: raw.id,
    name: raw.name,
    email: raw.email ?? null,
    avatarUrl: raw.avatarUrl ?? null,
    language: raw.language ?? 'en',
    theme: raw.theme ?? 'cream',
    timezone: raw.timezone ?? DEFAULT_TIMEZONE,
    settings: { ...DEFAULT_SETTINGS, ...(raw.settings ?? {}) },
    entitlement: { ...DEFAULT_ENTITLEMENT, ...(raw.entitlement ?? {}) },
    devices: Array.isArray(raw.devices) ? raw.devices : [],
    deviceTokenHash: raw.deviceTokenHash ?? '',
    ...(raw.deviceToken ? { deviceToken: raw.deviceToken } : {}),
    createdAt: raw.createdAt ?? now,
    updatedAt: raw.updatedAt ?? raw.createdAt ?? now,
    lastSeenAt: raw.lastSeenAt ?? raw.updatedAt ?? raw.createdAt ?? now,
  };
}

async function loadProfiles(): Promise<Profile[]> {
  try {
    const raw = await fs.readFile(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(normalizeProfile) : [];
  } catch (err: any) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
}

function saveProfiles(profiles: Profile[]): Promise<void> {
  writeQueue = writeQueue.then(async () => {
    await fs.mkdir(DATA_DIR, { recursive: true });
    const tmp = `${DATA_FILE}.tmp-${process.pid}-${Date.now()}`;
    await fs.writeFile(tmp, JSON.stringify(profiles, null, 2), 'utf8');
    await fs.rename(tmp, DATA_FILE);
  });
  return writeQueue;
}

// --- Validation helpers ---

function badRequest(res: Response, message: string) {
  return res.status(400).json({ error: message });
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Returns an error message if the object has keys outside `allowed`. */
function unknownKeys(value: Record<string, unknown>, allowed: string[], label: string): string | null {
  const unknown = Object.keys(value).filter((k) => !allowed.includes(k));
  return unknown.length ? `Unknown ${label} field(s): ${unknown.join(', ')}.` : null;
}

function validateName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  if (name.length < 1 || name.length > 60) return null;
  return name;
}

function validateEmail(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== 'string') return undefined;
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return undefined;
  return email;
}

function validateAvatarUrl(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== 'string' || value.length > 2048) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    return value;
  } catch {
    return undefined;
  }
}

function validateLanguage(value: unknown): Language | null {
  return value === 'en' || value === 'hi' ? value : null;
}

function validateTheme(value: unknown): Theme | null {
  return value === 'cream' || value === 'ink' ? value : null;
}

function validateTimezone(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 64) return null;
  try {
    // Throws RangeError for anything that is not a valid IANA timezone.
    Intl.DateTimeFormat('en-US', { timeZone: value });
    return value;
  } catch {
    return null;
  }
}

const BOOLEAN_SETTINGS = [
  'autoUpdateWallpaper',
  'widget',
  'screensaver',
  'morningSummary',
  'taskReminders',
] as const;

function validateSettings(value: unknown): { patch: Partial<Settings> } | { error: string } {
  if (value === undefined) return { patch: {} };
  if (!isPlainObject(value)) return { error: 'settings must be an object.' };
  const unknown = unknownKeys(value, [...BOOLEAN_SETTINGS, 'morningSummaryTime', 'weekStartsOn'], 'settings');
  if (unknown) return { error: unknown };
  const patch: Partial<Settings> = {};
  for (const key of BOOLEAN_SETTINGS) {
    const v = value[key];
    if (v !== undefined) {
      if (typeof v !== 'boolean') return { error: `settings.${key} must be a boolean.` };
      patch[key] = v;
    }
  }
  if (value.morningSummaryTime !== undefined) {
    const t = value.morningSummaryTime;
    if (typeof t !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) {
      return { error: 'settings.morningSummaryTime must be "HH:MM" (24-hour), e.g. "08:00".' };
    }
    patch.morningSummaryTime = t;
  }
  if (value.weekStartsOn !== undefined) {
    if (value.weekStartsOn !== 'monday' && value.weekStartsOn !== 'sunday') {
      return { error: "settings.weekStartsOn must be 'monday' or 'sunday'." };
    }
    patch.weekStartsOn = value.weekStartsOn;
  }
  return { patch };
}

function validateEntitlement(value: unknown): { patch: Partial<Entitlement> } | { error: string } {
  if (value === undefined) return { patch: {} };
  if (!isPlainObject(value)) return { error: 'entitlement must be an object.' };
  const unknown = unknownKeys(value, ['lifetime', 'purchasedAt', 'source'], 'entitlement');
  if (unknown) return { error: unknown };
  const patch: Partial<Entitlement> = {};
  if (value.lifetime !== undefined) {
    if (typeof value.lifetime !== 'boolean') return { error: 'entitlement.lifetime must be a boolean.' };
    patch.lifetime = value.lifetime;
  }
  if (value.purchasedAt !== undefined) {
    if (value.purchasedAt === null) {
      patch.purchasedAt = null;
    } else if (typeof value.purchasedAt === 'string' && !Number.isNaN(Date.parse(value.purchasedAt))) {
      patch.purchasedAt = new Date(value.purchasedAt).toISOString();
    } else {
      return { error: 'entitlement.purchasedAt must be an ISO date string or null.' };
    }
  }
  if (value.source !== undefined) {
    if (value.source === null) {
      patch.source = null;
    } else if (value.source === 'play' || value.source === 'appstore' || value.source === 'manual') {
      patch.source = value.source;
    } else {
      return { error: "entitlement.source must be 'play', 'appstore', 'manual', or null." };
    }
  }
  return { patch };
}

const DEVICE_PLATFORMS: DevicePlatform[] = ['android', 'ios', 'desktop', 'web'];

/** Public view — never includes token material. */
function publicProfile(p: Profile) {
  const { deviceTokenHash, deviceToken, ...rest } = p;
  return rest;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function tokenMatches(profile: Profile, token: string): boolean {
  if (profile.deviceTokenHash) {
    const a = Buffer.from(hashToken(token));
    const b = Buffer.from(profile.deviceTokenHash);
    return a.length === b.length && timingSafeEqual(a, b);
  }
  // Legacy profile: plaintext token still on file.
  return Boolean(profile.deviceToken) && token === profile.deviceToken;
}

// --- App ---

const app = express();
app.use(cors());
app.use(express.json({ limit: '64kb' }));

app.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'yoloday-api', version: '0.2.0' });
});

const PROFILE_FIELDS = [
  'name',
  'email',
  'avatarUrl',
  'language',
  'theme',
  'timezone',
  'settings',
  'entitlement',
];

/**
 * Validate the shared create/update profile fields.
 * Returns a patch to apply, or an error message.
 */
function validateProfileFields(
  body: Record<string, unknown>,
  requireName: boolean,
): { patch: Partial<Profile> } | { error: string } {
  const unknown = unknownKeys(body, PROFILE_FIELDS, 'profile');
  if (unknown) return { error: unknown };
  const patch: Partial<Profile> = {};

  if (body.name !== undefined || requireName) {
    const name = validateName(body.name);
    if (!name) return { error: 'name is required (1-60 characters).' };
    patch.name = name;
  }
  if (body.email !== undefined) {
    const email = validateEmail(body.email);
    if (email === undefined) return { error: 'email must be a valid email address or null.' };
    patch.email = email;
  }
  if (body.avatarUrl !== undefined) {
    const avatarUrl = validateAvatarUrl(body.avatarUrl);
    if (avatarUrl === undefined) return { error: 'avatarUrl must be an http(s) URL or null.' };
    patch.avatarUrl = avatarUrl;
  }
  if (body.language !== undefined) {
    const language = validateLanguage(body.language);
    if (!language) return { error: "language must be 'en' or 'hi'." };
    patch.language = language;
  }
  if (body.theme !== undefined) {
    const theme = validateTheme(body.theme);
    if (!theme) return { error: "theme must be 'cream' or 'ink'." };
    patch.theme = theme;
  }
  if (body.timezone !== undefined) {
    const timezone = validateTimezone(body.timezone);
    if (!timezone) return { error: 'timezone must be a valid IANA timezone, e.g. "Asia/Kolkata".' };
    patch.timezone = timezone;
  }
  if (body.settings !== undefined) {
    const result = validateSettings(body.settings);
    if ('error' in result) return result;
    patch.settings = result.patch as Settings; // deep-merged by caller
  }
  if (body.entitlement !== undefined) {
    const result = validateEntitlement(body.entitlement);
    if ('error' in result) return result;
    patch.entitlement = result.patch as Entitlement; // deep-merged by caller
  }
  return { patch };
}

/** Create profile. Returns profile + deviceToken (only time token is shown). */
app.post('/api/profile', async (req, res, next) => {
  try {
    const body = isPlainObject(req.body) ? req.body : {};
    const result = validateProfileFields(body, true);
    if ('error' in result) return badRequest(res, result.error);
    const patch = result.patch;

    const now = new Date().toISOString();
    const deviceToken = randomBytes(32).toString('hex');
    const profile: Profile = {
      id: randomUUID(),
      name: patch.name as string,
      email: patch.email ?? null,
      avatarUrl: patch.avatarUrl ?? null,
      language: patch.language ?? 'en',
      theme: patch.theme ?? 'cream',
      timezone: patch.timezone ?? DEFAULT_TIMEZONE,
      settings: { ...DEFAULT_SETTINGS, ...(patch.settings ?? {}) },
      entitlement: { ...DEFAULT_ENTITLEMENT, ...(patch.entitlement ?? {}) },
      devices: [],
      deviceTokenHash: hashToken(deviceToken),
      createdAt: now,
      updatedAt: now,
      lastSeenAt: now,
    };

    const profiles = await loadProfiles();
    profiles.push(profile);
    await saveProfiles(profiles);

    return res.status(201).json({ profile: publicProfile(profile), deviceToken });
  } catch (err) {
    return next(err);
  }
});

/** Load profile + verify device token. Sends error response and returns null on failure. */
async function authorize(req: Request, res: Response): Promise<{ profiles: Profile[]; profile: Profile } | null> {
  const profiles = await loadProfiles();
  const profile = profiles.find((p) => p.id === req.params.id);
  if (!profile) {
    res.status(404).json({ error: 'Profile not found.' });
    return null;
  }
  const token = req.header('x-device-token');
  if (!token || !tokenMatches(profile, token)) {
    res.status(401).json({ error: 'Missing or invalid x-device-token header.' });
    return null;
  }
  // Migrate legacy plaintext token to a hash on first successful auth.
  if (!profile.deviceTokenHash && profile.deviceToken) {
    profile.deviceTokenHash = hashToken(profile.deviceToken);
    delete profile.deviceToken;
    await saveProfiles(profiles);
  }
  return { profiles, profile };
}

app.get('/api/profile/:id', async (req, res, next) => {
  try {
    const auth = await authorize(req, res);
    if (!auth) return;
    return res.json({ profile: publicProfile(auth.profile) });
  } catch (err) {
    return next(err);
  }
});

app.put('/api/profile/:id', async (req, res, next) => {
  try {
    const auth = await authorize(req, res);
    if (!auth) return;
    const { profiles, profile } = auth;
    const body = isPlainObject(req.body) ? req.body : {};
    const result = validateProfileFields(body, false);
    if ('error' in result) return badRequest(res, result.error);
    const patch = result.patch;

    if (patch.settings) profile.settings = { ...profile.settings, ...patch.settings };
    if (patch.entitlement) profile.entitlement = { ...profile.entitlement, ...patch.entitlement };
    const { settings, entitlement, ...rest } = patch;
    Object.assign(profile, rest);

    const now = new Date().toISOString();
    profile.updatedAt = now;
    profile.lastSeenAt = now;
    await saveProfiles(profiles);
    return res.json({ profile: publicProfile(profile) });
  } catch (err) {
    return next(err);
  }
});

/**
 * Register or refresh a device on the profile.
 * Body: { id?, platform, name } — pass the returned device id on later
 * calls to update the same device instead of creating duplicates.
 */
app.post('/api/profile/:id/devices', async (req, res, next) => {
  try {
    const auth = await authorize(req, res);
    if (!auth) return;
    const { profiles, profile } = auth;
    const body = isPlainObject(req.body) ? req.body : {};

    const unknown = unknownKeys(body, ['id', 'platform', 'name'], 'device');
    if (unknown) return badRequest(res, unknown);
    if (!DEVICE_PLATFORMS.includes(body.platform as DevicePlatform)) {
      return badRequest(res, `platform must be one of: ${DEVICE_PLATFORMS.join(', ')}.`);
    }
    const name = validateName(body.name);
    if (!name) return badRequest(res, 'name is required (1-60 characters).');
    if (body.id !== undefined && (typeof body.id !== 'string' || body.id.length > 64)) {
      return badRequest(res, 'id must be a string (max 64 characters).');
    }

    const now = new Date().toISOString();
    let device = body.id ? profile.devices.find((d) => d.id === body.id) : undefined;
    if (device) {
      device.platform = body.platform as DevicePlatform;
      device.name = name;
      device.lastSeenAt = now;
    } else {
      device = {
        id: (body.id as string) || randomUUID(),
        platform: body.platform as DevicePlatform,
        name,
        lastSeenAt: now,
      };
      profile.devices.push(device);
    }
    profile.lastSeenAt = now;
    profile.updatedAt = now;
    await saveProfiles(profiles);
    return res.status(201).json({ device, profile: publicProfile(profile) });
  } catch (err) {
    return next(err);
  }
});

app.delete('/api/profile/:id', async (req, res, next) => {
  try {
    const auth = await authorize(req, res);
    if (!auth) return;
    const remaining = auth.profiles.filter((p) => p.id !== auth.profile.id);
    await saveProfiles(remaining);
    return res.status(204).send();
  } catch (err) {
    return next(err);
  }
});

app.use((_req, res) => res.status(404).json({ error: 'Not found.' }));

// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error.' });
});

const port = Number(process.env.PORT) || 4000;
app.listen(port, () => {
  console.log(`yoloday-api listening on http://localhost:${port}`);
});
