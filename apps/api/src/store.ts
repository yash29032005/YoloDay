import { promises as fs } from 'fs';
import path from 'path';

/**
 * JSON-file store (single instance). Files live in DATA_DIR (default
 * apps/api/data, gitignored):
 *   users.json   — accounts (auth identity + profile + entitlement + devices)
 *   tasks.json   — per-user task sync payloads { [userId]: { tasks, updatedAt } }
 *   orders.json  — Razorpay orders / claimed payments
 *
 * Legacy data/profiles.json (pre-auth profile API) is migrated into
 * users.json on first load if users.json does not exist yet; the legacy
 * file is left untouched as a backup. Legacy device platforms are mapped
 * android/ios -> mobile, web -> desktop.
 *
 * Migration path: swap the load/save functions here for Postgres when
 * scaling beyond one instance — route handlers only use this module.
 * Note: on Render's free tier the filesystem is ephemeral, so data
 * resets on redeploy until a persistent disk / Postgres lands.
 */

export type Language = 'en' | 'hi';
export type Theme = 'cream' | 'ink';
export type WeekStartsOn = 'monday' | 'sunday';
export type EntitlementSource = 'razorpay' | 'play' | 'appstore' | 'manual';
/** New device registrations use mobile|desktop (1 of each per account). */
export type DevicePlatform = 'mobile' | 'desktop';

export interface Settings {
  autoUpdateWallpaper: boolean;
  widget: boolean;
  screensaver: boolean;
  morningSummary: boolean;
  taskReminders: boolean;
  /** Local time for the morning summary, "HH:MM" 24-hour. */
  morningSummaryTime: string;
  weekStartsOn: WeekStartsOn;
}

export interface Entitlement {
  /** Pay-once model: true once the ₹99 lifetime unlock is purchased. */
  lifetime: boolean;
  purchasedAt: string | null;
  source: EntitlementSource | null;
}

export interface Device {
  id: string;
  platform: DevicePlatform;
  name: string;
  lastSeenAt: string;
}

export interface User {
  id: string;
  /** Lowercased. Null only for legacy profiles created without email. */
  email: string | null;
  name: string;
  avatarUrl: string | null;
  googleId: string | null;
  githubId: string | null;
  /** scrypt password hash. Null for OAuth / legacy email-code-only
   * accounts (they can set one via the password-reset flow).
   * Never exposed in responses. */
  passwordHash: string | null;
  /** True once the email was proven (signup/reset code, email-code
   * login, or a provider-verified OAuth email). */
  emailVerified: boolean;
  /** SHA-256 hex hash of the outstanding password-reset link token.
   * The raw token is only ever emailed (never stored/returned, except
   * devResetToken in dev with no Brevo key). Null when no reset link
   * is outstanding. Never exposed in responses. */
  passwordResetTokenHash: string | null;
  /** ISO expiry of the outstanding reset link (1 hour after issue). */
  passwordResetExpiresAt: string | null;
  language: Language;
  theme: Theme;
  /** IANA timezone, e.g. "Asia/Kolkata". */
  timezone: string;
  settings: Settings;
  entitlement: Entitlement;
  devices: Device[];
  /** Legacy profile-API token hash. Never exposed in responses. */
  deviceTokenHash?: string;
  /** Legacy plaintext token (pre-hash profiles). Removed on migration. */
  deviceToken?: string;
  createdAt: string;
  updatedAt: string;
  lastSeenAt: string;
}

export interface TaskSyncRecord {
  tasks: unknown[];
  /** ISO timestamp of the client's last write (last-write-wins). */
  updatedAt: string;
}

export interface OrderRecord {
  id: string;
  userId: string;
  amount: number;
  currency: string;
  status: 'created' | 'paid';
  paymentId: string | null;
  createdAt: string;
  paidAt: string | null;
}

export const DEFAULT_SETTINGS: Settings = {
  autoUpdateWallpaper: true,
  widget: true,
  screensaver: false,
  morningSummary: true,
  taskReminders: true,
  morningSummaryTime: '08:00',
  weekStartsOn: 'monday',
};

export const DEFAULT_ENTITLEMENT: Entitlement = {
  lifetime: false,
  purchasedAt: null,
  source: null,
};

export const DEFAULT_TIMEZONE = 'Asia/Kolkata';

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, '..', 'data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const LEGACY_PROFILES_FILE = path.join(DATA_DIR, 'profiles.json');
const TASKS_FILE = path.join(DATA_DIR, 'tasks.json');
const ORDERS_FILE = path.join(DATA_DIR, 'orders.json');

/** Public view — never includes token/password material. */
export function publicUser(u: User) {
  const {
    deviceTokenHash,
    deviceToken,
    passwordHash,
    passwordResetTokenHash,
    passwordResetExpiresAt,
    ...rest
  } = u;
  return { ...rest, hasPassword: Boolean(passwordHash) };
}

function mapLegacyPlatform(platform: unknown): DevicePlatform {
  return platform === 'desktop' || platform === 'web' ? 'desktop' : 'mobile';
}

/** Fill defaults for records stored before a field existed. */
export function normalizeUser(raw: any): User {
  const now = new Date().toISOString();
  return {
    id: raw.id,
    email: typeof raw.email === 'string' ? raw.email.toLowerCase() : null,
    name: raw.name ?? 'YoloDay user',
    avatarUrl: raw.avatarUrl ?? null,
    googleId: raw.googleId ?? null,
    githubId: raw.githubId ?? null,
    passwordHash: typeof raw.passwordHash === 'string' ? raw.passwordHash : null,
    emailVerified: raw.emailVerified === true,
    passwordResetTokenHash:
      typeof raw.passwordResetTokenHash === 'string' && raw.passwordResetTokenHash
        ? raw.passwordResetTokenHash
        : null,
    passwordResetExpiresAt:
      typeof raw.passwordResetExpiresAt === 'string' &&
      !Number.isNaN(Date.parse(raw.passwordResetExpiresAt))
        ? raw.passwordResetExpiresAt
        : null,
    language: raw.language ?? 'en',
    theme: raw.theme ?? 'cream',
    timezone: raw.timezone ?? DEFAULT_TIMEZONE,
    settings: { ...DEFAULT_SETTINGS, ...(raw.settings ?? {}) },
    entitlement: { ...DEFAULT_ENTITLEMENT, ...(raw.entitlement ?? {}) },
    devices: Array.isArray(raw.devices)
      ? raw.devices.map((d: any) => ({
          id: d.id,
          platform: mapLegacyPlatform(d.platform),
          name: d.name ?? 'Device',
          lastSeenAt: d.lastSeenAt ?? now,
        }))
      : [],
    ...(raw.deviceTokenHash ? { deviceTokenHash: raw.deviceTokenHash } : {}),
    ...(raw.deviceToken ? { deviceToken: raw.deviceToken } : {}),
    createdAt: raw.createdAt ?? now,
    updatedAt: raw.updatedAt ?? raw.createdAt ?? now,
    lastSeenAt: raw.lastSeenAt ?? raw.updatedAt ?? raw.createdAt ?? now,
  };
}

// --- Generic JSON file cache with atomic, serialized writes ---

class JsonFile<T> {
  private cache: T | null = null;
  private loadPromise: Promise<T> | null = null;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(
    private file: string,
    private fallback: () => Promise<T>,
    private normalize: (parsed: any) => T,
  ) {}

  load(): Promise<T> {
    if (this.cache !== null) return Promise.resolve(this.cache);
    if (!this.loadPromise) {
      this.loadPromise = (async () => {
        try {
          const raw = await fs.readFile(this.file, 'utf8');
          this.cache = this.normalize(JSON.parse(raw));
        } catch (err: any) {
          if (err && err.code === 'ENOENT') {
            this.cache = await this.fallback();
          } else {
            this.loadPromise = null;
            throw err;
          }
        }
        return this.cache;
      })();
    }
    return this.loadPromise;
  }

  /** Persist the current cache. Snapshot is taken now; writes are serialized. */
  save(): Promise<void> {
    const snapshot = JSON.stringify(this.cache, null, 2);
    this.writeQueue = this.writeQueue.then(async () => {
      await fs.mkdir(DATA_DIR, { recursive: true });
      const tmp = `${this.file}.tmp-${process.pid}-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2)}`;
      await fs.writeFile(tmp, snapshot, 'utf8');
      await fs.rename(tmp, this.file);
    });
    return this.writeQueue;
  }
}

const usersFile = new JsonFile<User[]>(
  USERS_FILE,
  async () => {
    // One-time migration from the legacy profile store.
    try {
      const raw = await fs.readFile(LEGACY_PROFILES_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      const migrated = Array.isArray(parsed) ? parsed.map(normalizeUser) : [];
      if (migrated.length) {
        console.log(
          `Migrated ${migrated.length} legacy profile(s) from profiles.json to users.json`,
        );
      }
      // users.json is written on the first mutation; until then this
      // migration simply re-runs on each boot (idempotent).
      return migrated;
    } catch (err: any) {
      if (err && err.code === 'ENOENT') return [];
      throw err;
    }
  },
  (parsed) => (Array.isArray(parsed) ? parsed.map(normalizeUser) : []),
);

const tasksFile = new JsonFile<Record<string, TaskSyncRecord>>(
  TASKS_FILE,
  async () => ({}),
  (parsed) =>
    parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {},
);

const ordersFile = new JsonFile<OrderRecord[]>(
  ORDERS_FILE,
  async () => [],
  (parsed) => (Array.isArray(parsed) ? parsed : []),
);

export const loadUsers = () => usersFile.load();
export const saveUsers = () => usersFile.save();
export const loadTasks = () => tasksFile.load();
export const saveTasks = () => tasksFile.save();
export const loadOrders = () => ordersFile.load();
export const saveOrders = () => ordersFile.save();
