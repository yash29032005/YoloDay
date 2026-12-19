import cors from 'cors';
import express, { NextFunction, Request, Response } from 'express';
import { randomBytes, randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import path from 'path';

/**
 * YoloDay API — profile storage (MVP).
 *
 * Storage is a JSON file with atomic writes. This is intentionally simple
 * for the MVP; swap `store` for Postgres (e.g. Neon/Supabase) before scale —
 * the route handlers only depend on load/save below.
 */

type Language = 'en' | 'hi';
type Theme = 'cream' | 'ink';

interface Settings {
  autoUpdateWallpaper: boolean;
  widget: boolean;
  screensaver: boolean;
  morningSummary: boolean;
  taskReminders: boolean;
}

interface Profile {
  id: string;
  name: string;
  language: Language;
  theme: Theme;
  settings: Settings;
  deviceToken: string;
  createdAt: string;
  updatedAt: string;
}

const DEFAULT_SETTINGS: Settings = {
  autoUpdateWallpaper: true,
  widget: true,
  screensaver: false,
  morningSummary: true,
  taskReminders: true,
};

const DATA_DIR = path.join(__dirname, '..', 'data');
const DATA_FILE = path.join(DATA_DIR, 'profiles.json');

// --- JSON file store (atomic write via temp file + rename) ---

let writeQueue: Promise<void> = Promise.resolve();

async function loadProfiles(): Promise<Profile[]> {
  try {
    const raw = await fs.readFile(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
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

function validateName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  if (name.length < 1 || name.length > 60) return null;
  return name;
}

function validateLanguage(value: unknown): Language | null {
  return value === 'en' || value === 'hi' ? value : null;
}

function validateTheme(value: unknown): Theme | null {
  return value === 'cream' || value === 'ink' ? value : null;
}

function validateSettings(value: unknown): Partial<Settings> | null {
  if (value === undefined) return {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const out: Partial<Settings> = {};
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
    const v = (value as Record<string, unknown>)[key];
    if (v !== undefined) {
      if (typeof v !== 'boolean') return null;
      out[key] = v;
    }
  }
  return out;
}

/** Public view — never includes deviceToken. */
function publicProfile(p: Profile) {
  const { deviceToken, ...rest } = p;
  return rest;
}

// --- App ---

const app = express();
app.use(cors());
app.use(express.json({ limit: '64kb' }));

app.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'yoloday-api', version: '0.1.0' });
});

/** Create profile. Returns profile + deviceToken (only time token is shown). */
app.post('/api/profile', async (req, res, next) => {
  try {
    const body = req.body ?? {};
    const name = validateName(body.name);
    if (!name) return badRequest(res, 'name is required (1-60 characters).');
    const language = body.language === undefined ? 'en' : validateLanguage(body.language);
    if (!language) return badRequest(res, "language must be 'en' or 'hi'.");
    const theme = body.theme === undefined ? 'cream' : validateTheme(body.theme);
    if (!theme) return badRequest(res, "theme must be 'cream' or 'ink'.");
    const settingsPatch = validateSettings(body.settings);
    if (!settingsPatch) return badRequest(res, 'settings values must be booleans.');

    const now = new Date().toISOString();
    const profile: Profile = {
      id: randomUUID(),
      name,
      language,
      theme,
      settings: { ...DEFAULT_SETTINGS, ...settingsPatch },
      deviceToken: randomBytes(32).toString('hex'),
      createdAt: now,
      updatedAt: now,
    };

    const profiles = await loadProfiles();
    profiles.push(profile);
    await saveProfiles(profiles);

    return res.status(201).json({ profile: publicProfile(profile), deviceToken: profile.deviceToken });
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
  if (!token || token !== profile.deviceToken) {
    res.status(401).json({ error: 'Missing or invalid x-device-token header.' });
    return null;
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
    const body = req.body ?? {};

    if (body.name !== undefined) {
      const name = validateName(body.name);
      if (!name) return badRequest(res, 'name must be 1-60 characters.');
      profile.name = name;
    }
    if (body.language !== undefined) {
      const language = validateLanguage(body.language);
      if (!language) return badRequest(res, "language must be 'en' or 'hi'.");
      profile.language = language;
    }
    if (body.theme !== undefined) {
      const theme = validateTheme(body.theme);
      if (!theme) return badRequest(res, "theme must be 'cream' or 'ink'.");
      profile.theme = theme;
    }
    if (body.settings !== undefined) {
      const patch = validateSettings(body.settings);
      if (!patch) return badRequest(res, 'settings values must be booleans.');
      profile.settings = { ...profile.settings, ...patch };
    }

    profile.updatedAt = new Date().toISOString();
    await saveProfiles(profiles);
    return res.json({ profile: publicProfile(profile) });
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
