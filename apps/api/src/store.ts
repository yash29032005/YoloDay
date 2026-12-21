import { promises as fs } from 'fs';
import path from 'path';
import { getDb, mongoConfigured } from './db';

/**
 * Storage: MongoDB when MONGO_URL / MONGODB_URI / DATABASE_URL
 * (mongodb…) is set — collections `users`, `tasks`, `notes`,
 * `countdowns`, `tags`, `orders` (see db.ts). Otherwise JSON files in
 * DATA_DIR (default apps/api/data, gitignored) for local dev /
 * smoke tests:
 *   users.json   — accounts (auth identity + profile + entitlement + devices)
 *   tasks.json   — per-user task sync payloads { [userId]: { tasks, updatedAt } }
 *   notes.json   — per-user note sync payloads { [userId]: { notes, updatedAt } }
 *   countdowns.json — per-user countdown payloads { [userId]: { countdowns, updatedAt } }
 *   tags.json    — per-user tag-registry payloads { [userId]: { tags, updatedAt } }
 *   orders.json  — Razorpay orders / claimed payments
 *   integrations.json — per-user provider connections (tokens are
 *                       AES-256-GCM encrypted; see integrations.ts)
 *   integration-options.json — per-user provider options (Settings
 *                       toggles; separate from connections so they
 *                       can be set before connecting and survive
 *                       disconnect; see integrationOptions.ts)
 *
 * Route handlers keep the load/save cache API: records are loaded
 * once into memory and every save writes the full set back (upserts +
 * deletes of removed ids), serialized per collection. Single-instance
 * assumption still applies for the in-memory cache.
 *
 * Legacy data/profiles.json (pre-auth profile API) is migrated on
 * first JSON load if users.json does not exist yet; the legacy file
 * is left untouched as a backup. Legacy device platforms are mapped
 * android/ios -> mobile, web -> desktop.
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

/** Per-user last-write-wins sync payload: one list + its version. */
export type SyncRecord<K extends string> = { [P in K]: unknown[] } & {
  /** ISO timestamp of the client's last write (last-write-wins). */
  updatedAt: string;
};

export type TaskSyncRecord = SyncRecord<'tasks'>;
export type NoteSyncRecord = SyncRecord<'notes'>;
export type CountdownSyncRecord = SyncRecord<'countdowns'>;
export type TagSyncRecord = SyncRecord<'tags'>;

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
const NOTES_FILE = path.join(DATA_DIR, 'notes.json');
const COUNTDOWNS_FILE = path.join(DATA_DIR, 'countdowns.json');
const TAGS_FILE = path.join(DATA_DIR, 'tags.json');
const ORDERS_FILE = path.join(DATA_DIR, 'orders.json');
const INTEGRATIONS_FILE = path.join(DATA_DIR, 'integrations.json');
const WEBHOOKS_FILE = path.join(DATA_DIR, 'webhooks.json');
const SLACK_LINKS_FILE = path.join(DATA_DIR, 'slack-links.json');
const SLACK_LINK_CODES_FILE = path.join(DATA_DIR, 'slack-link-codes.json');
const INTEGRATION_OPTIONS_FILE = path.join(DATA_DIR, 'integration-options.json');

/** One provider connection. `encryptedTokens` is AES-256-GCM
 * ciphertext (integrations.ts) — never plaintext, never returned. */
export interface IntegrationRecord {
  /** `${userId}:${provider}` */
  id: string;
  userId: string;
  provider: string;
  encryptedTokens: string;
  accountLabel: string | null;
  connectedAt: string;
  updatedAt: string;
  lastSyncAt: string | null;
  lastSyncError: string | null;
  /** True only after the provider revoked/invalidated the refresh
   * grant (invalid_grant). Transient sync failures never set this;
   * a successful sync or a reconnect clears it. The record (and its
   * encrypted tokens) is kept so status can say needs_reconnect
   * instead of silently looking disconnected. */
  needsReconnect?: boolean;
  /** Provider API calls made by the last sync attempt (token
   * refresh + data pages + retries), for cost estimation. */
  lastSyncApiCalls?: number | null;
  /** Notion only: workspace id + the database (data source) the
   * user picked in Settings. Sync imports nothing until picked;
   * disconnect deletes the record, which stops the hourly job. */
  notionWorkspaceId?: string | null;
  notionDatabaseId?: string | null;
  notionDatabaseName?: string | null;
}

/** Fill defaults for integration records stored before a field existed. */
export function normalizeIntegrationRecord(raw: any): IntegrationRecord {
  return {
    id: raw.id,
    userId: raw.userId,
    provider: raw.provider,
    encryptedTokens: raw.encryptedTokens,
    accountLabel: raw.accountLabel ?? null,
    connectedAt: raw.connectedAt,
    updatedAt: raw.updatedAt ?? raw.connectedAt,
    lastSyncAt: raw.lastSyncAt ?? null,
    lastSyncError: raw.lastSyncError ?? null,
    needsReconnect: raw.needsReconnect === true,
    lastSyncApiCalls:
      typeof raw.lastSyncApiCalls === 'number' ? raw.lastSyncApiCalls : null,
    notionWorkspaceId:
      typeof raw.notionWorkspaceId === 'string' ? raw.notionWorkspaceId : null,
    notionDatabaseId:
      typeof raw.notionDatabaseId === 'string' ? raw.notionDatabaseId : null,
    notionDatabaseName:
      typeof raw.notionDatabaseName === 'string' ? raw.notionDatabaseName : null,
  };
}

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

// --- Collection cache: MongoDB when configured, else JSON file ---

interface CollectionAdapter<T> {
  /** Load from MongoDB documents. */
  fromMongo: () => Promise<T>;
  /** Write the full set back to MongoDB (upserts + removed-id deletes). */
  toMongo: (value: T) => Promise<void>;
}

class CollectionStore<T> {
  private cache: T | null = null;
  private loadPromise: Promise<T> | null = null;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(
    private file: string,
    private fallback: () => Promise<T>,
    private normalize: (parsed: any) => T,
    private mongo: CollectionAdapter<T>,
  ) {}

  load(): Promise<T> {
    if (this.cache !== null) return Promise.resolve(this.cache);
    if (!this.loadPromise) {
      this.loadPromise = (async () => {
        try {
          if (mongoConfigured()) {
            this.cache = await this.mongo.fromMongo();
          } else {
            try {
              const raw = await fs.readFile(this.file, 'utf8');
              this.cache = this.normalize(JSON.parse(raw));
            } catch (err: any) {
              if (err && err.code === 'ENOENT') {
                this.cache = await this.fallback();
              } else {
                throw err;
              }
            }
          }
        } catch (err) {
          this.loadPromise = null;
          throw err;
        }
        return this.cache;
      })();
    }
    return this.loadPromise;
  }

  /** Persist the current cache. Snapshot is taken now; writes are serialized. */
  save(): Promise<void> {
    const snapshot: T = JSON.parse(JSON.stringify(this.cache));
    this.writeQueue = this.writeQueue.then(async () => {
      if (mongoConfigured()) {
        await this.mongo.toMongo(snapshot);
        return;
      }
      await fs.mkdir(DATA_DIR, { recursive: true });
      const tmp = `${this.file}.tmp-${process.pid}-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2)}`;
      await fs.writeFile(tmp, JSON.stringify(snapshot, null, 2), 'utf8');
      await fs.rename(tmp, this.file);
    });
    return this.writeQueue;
  }
}

/** Full-set sync for id-keyed collections (users, orders). */
async function syncIdCollection(
  name: string,
  records: Array<{ id: string }>,
): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error('MongoDB not configured');
  const collection = db.collection(name);
  const ids = records.map((r) => r.id);
  if (records.length) {
    await collection.bulkWrite(
      records.map((record) => ({
        replaceOne: {
          filter: { _id: record.id as any },
          replacement: { _id: record.id as any, ...record },
          upsert: true,
        },
      })),
      { ordered: false },
    );
  }
  await collection.deleteMany({ _id: { $nin: ids as any[] } });
}

const usersStore = new CollectionStore<User[]>(
  USERS_FILE,
  async () => {
    // One-time migration from the legacy profile store (JSON mode).
    try {
      const raw = await fs.readFile(LEGACY_PROFILES_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      const migrated = Array.isArray(parsed) ? parsed.map(normalizeUser) : [];
      if (migrated.length) {
        console.log(
          `Migrated ${migrated.length} legacy profile(s) from profiles.json to users.json`,
        );
      }
      return migrated;
    } catch (err: any) {
      if (err && err.code === 'ENOENT') return [];
      throw err;
    }
  },
  (parsed) => (Array.isArray(parsed) ? parsed.map(normalizeUser) : []),
  {
    fromMongo: async () => {
      const db = await getDb();
      if (!db) return [];
      const docs = await db.collection('users').find({}).toArray();
      return docs.map((doc) => {
        const { _id, ...rest } = doc as any;
        return normalizeUser({ id: rest.id ?? String(_id), ...rest });
      });
    },
    toMongo: (users) => syncIdCollection('users', users),
  },
);

/**
 * Per-user sync payload store (tasks/notes/countdowns/tags): JSON file
 * { [userId]: { <field>, updatedAt } }, or a Mongo collection with
 * one document per user { _id: userId, userId, <field>, updatedAt }.
 */
function syncRecordStore<K extends string>(file: string, collection: string, field: K) {
  return new CollectionStore<Record<string, SyncRecord<K>>>(
    file,
    async () => ({}),
    (parsed) =>
      parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {},
    {
      fromMongo: async () => {
        const db = await getDb();
        if (!db) return {};
        const docs = await db.collection(collection).find({}).toArray();
        const out: Record<string, SyncRecord<K>> = {};
        for (const doc of docs as any[]) {
          const userId = doc.userId ?? String(doc._id);
          out[userId] = {
            [field]: doc[field] ?? [],
            updatedAt: doc.updatedAt,
          } as SyncRecord<K>;
        }
        return out;
      },
      toMongo: async (all) => {
        const db = await getDb();
        if (!db) throw new Error('MongoDB not configured');
        const entries = Object.entries(all);
        if (entries.length) {
          await db.collection(collection).bulkWrite(
            entries.map(([userId, record]) => ({
              replaceOne: {
                filter: { _id: userId as any },
                replacement: { _id: userId as any, userId, ...record },
                upsert: true,
              },
            })),
            { ordered: false },
          );
        }
        await db
          .collection(collection)
          .deleteMany({ _id: { $nin: entries.map(([userId]) => userId) as any[] } });
      },
    },
  );
}

const tasksStore = syncRecordStore(TASKS_FILE, 'tasks', 'tasks');
const notesStore = syncRecordStore(NOTES_FILE, 'notes', 'notes');
const countdownsStore = syncRecordStore(COUNTDOWNS_FILE, 'countdowns', 'countdowns');
const tagsStore = syncRecordStore(TAGS_FILE, 'tags', 'tags');

const ordersStore = new CollectionStore<OrderRecord[]>(
  ORDERS_FILE,
  async () => [],
  (parsed) => (Array.isArray(parsed) ? parsed : []),
  {
    fromMongo: async () => {
      const db = await getDb();
      if (!db) return [];
      const docs = await db.collection('orders').find({}).toArray();
      return docs.map((doc) => {
        const { _id, ...rest } = doc as any;
        return { id: rest.id ?? String(_id), ...rest } as OrderRecord;
      });
    },
    toMongo: (orders) => syncIdCollection('orders', orders),
  },
);

const integrationsStore = new CollectionStore<IntegrationRecord[]>(
  INTEGRATIONS_FILE,
  async () => [],
  (parsed) =>
    Array.isArray(parsed) ? parsed.map(normalizeIntegrationRecord) : [],
  {
    fromMongo: async () => {
      const db = await getDb();
      if (!db) return [];
      const docs = await db.collection('integrations').find({}).toArray();
      return docs.map((doc) => {
        const { _id, ...rest } = doc as any;
        return normalizeIntegrationRecord({ id: rest.id ?? String(_id), ...rest });
      });
    },
    toMongo: (records) => syncIdCollection('integrations', records),
  },
);

/** One personal webhook token per user. Only the SHA-256 hash is
 * stored; the raw token is shown once on create/rotate (hooks.ts). */
export interface WebhookRecord {
  /** userId (one webhook per account). */
  id: string;
  userId: string;
  tokenHash: string;
  /** Last 4 chars of the raw token, for display ("…ab12"). */
  tokenHint: string;
  createdAt: string;
  rotatedAt: string | null;
  lastUsedAt: string | null;
}

export function normalizeWebhookRecord(raw: any): WebhookRecord {
  return {
    id: raw.id ?? raw.userId,
    userId: raw.userId,
    tokenHash: raw.tokenHash,
    tokenHint: raw.tokenHint ?? '',
    createdAt: raw.createdAt,
    rotatedAt: raw.rotatedAt ?? null,
    lastUsedAt: raw.lastUsedAt ?? null,
  };
}

const webhooksStore = new CollectionStore<WebhookRecord[]>(
  WEBHOOKS_FILE,
  async () => [],
  (parsed) => (Array.isArray(parsed) ? parsed.map(normalizeWebhookRecord) : []),
  {
    fromMongo: async () => {
      const db = await getDb();
      if (!db) return [];
      const docs = await db.collection('webhooks').find({}).toArray();
      return docs.map((doc) => {
        const { _id, ...rest } = doc as any;
        return normalizeWebhookRecord({ id: rest.id ?? String(_id), ...rest });
      });
    },
    toMongo: (records) => syncIdCollection('webhooks', records),
  },
);

/** One Slack (workspace, member) linked to one YoloDay account.
 * `encryptedBotToken` is the workspace bot token (AES-256-GCM,
 * integrations.ts) copied from the install; null when the member
 * linked by code before any install record was available (slash
 * replies do not need it). Never returned to clients. */
export interface SlackLinkRecord {
  /** `${teamId}:${slackUserId}` */
  id: string;
  teamId: string;
  teamName: string | null;
  slackUserId: string;
  userId: string;
  encryptedBotToken: string | null;
  connectedAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
}

export function normalizeSlackLinkRecord(raw: any): SlackLinkRecord {
  return {
    id: raw.id ?? `${raw.teamId}:${raw.slackUserId}`,
    teamId: raw.teamId,
    teamName: raw.teamName ?? null,
    slackUserId: raw.slackUserId,
    userId: raw.userId,
    encryptedBotToken: raw.encryptedBotToken ?? null,
    connectedAt: raw.connectedAt,
    updatedAt: raw.updatedAt ?? raw.connectedAt,
    lastUsedAt: raw.lastUsedAt ?? null,
  };
}

/** Outstanding one-time link code for an unlinked Slack member.
 * Only the SHA-256 hash is stored (slack.ts); 15-min TTL. */
export interface SlackLinkCodeRecord {
  /** `${teamId}:${slackUserId}` — one outstanding code per member. */
  id: string;
  teamId: string;
  teamName: string | null;
  slackUserId: string;
  codeHash: string;
  expiresAt: string;
  attempts: number;
  createdAt: string;
}

export function normalizeSlackLinkCodeRecord(raw: any): SlackLinkCodeRecord {
  return {
    id: raw.id ?? `${raw.teamId}:${raw.slackUserId}`,
    teamId: raw.teamId,
    teamName: raw.teamName ?? null,
    slackUserId: raw.slackUserId,
    codeHash: raw.codeHash,
    expiresAt: raw.expiresAt,
    attempts: typeof raw.attempts === 'number' ? raw.attempts : 0,
    createdAt: raw.createdAt,
  };
}

/** Full-set store for id-keyed records (Slack links/codes, options). */
function idKeyedCollection<T extends { id: string }>(
  file: string,
  collection: string,
  normalize: (raw: any) => T,
) {
  return new CollectionStore<T[]>(file, async () => [], (parsed) =>
    Array.isArray(parsed) ? parsed.map(normalize) : [], {
    fromMongo: async () => {
      const db = await getDb();
      if (!db) return [];
      const docs = await db.collection(collection).find({}).toArray();
      return docs.map((doc) => {
        const { _id, ...rest } = doc as any;
        return normalize({ id: rest.id ?? String(_id), ...rest });
      });
    },
    toMongo: (records) => syncIdCollection(collection, records),
  });
}

const slackLinksStore = idKeyedCollection(SLACK_LINKS_FILE, 'slackLinks', normalizeSlackLinkRecord);
const slackLinkCodesStore = idKeyedCollection(
  SLACK_LINK_CODES_FILE,
  'slackLinkCodes',
  normalizeSlackLinkCodeRecord,
);

/** Per-user integration options (integrationOptions.ts). Kept in
 * their own collection, keyed `${userId}:${provider}`, independent
 * of the connection record: settable before connecting (Slack
 * link-code members have no integration record) and kept on
 * disconnect (a user preference, not connection state). `options`
 * is stored normalized; reads re-normalize over the defaults. */
export interface IntegrationOptionsRecord {
  /** `${userId}:${provider}` */
  id: string;
  userId: string;
  provider: string;
  options: Record<string, unknown>;
  updatedAt: string;
}

export function normalizeIntegrationOptionsRecord(
  raw: any,
): IntegrationOptionsRecord {
  return {
    id: raw.id ?? `${raw.userId}:${raw.provider}`,
    userId: raw.userId,
    provider: raw.provider,
    options:
      raw.options && typeof raw.options === 'object' && !Array.isArray(raw.options)
        ? raw.options
        : {},
    updatedAt: raw.updatedAt ?? new Date().toISOString(),
  };
}

const integrationOptionsStore = idKeyedCollection(
  INTEGRATION_OPTIONS_FILE,
  'integrationOptions',
  normalizeIntegrationOptionsRecord,
);

export const loadSlackLinks = () => slackLinksStore.load();
export const saveSlackLinks = () => slackLinksStore.save();
export const loadSlackLinkCodes = () => slackLinkCodesStore.load();
export const saveSlackLinkCodes = () => slackLinkCodesStore.save();
export const loadIntegrationOptions = () => integrationOptionsStore.load();
export const saveIntegrationOptions = () => integrationOptionsStore.save();
export const loadWebhooks = () => webhooksStore.load();
export const saveWebhooks = () => webhooksStore.save();
export const loadIntegrations = () => integrationsStore.load();
export const saveIntegrations = () => integrationsStore.save();
export const loadUsers = () => usersStore.load();
export const saveUsers = () => usersStore.save();
export const loadTasks = () => tasksStore.load();
export const saveTasks = () => tasksStore.save();
export const loadNotes = () => notesStore.load();
export const saveNotes = () => notesStore.save();
export const loadCountdowns = () => countdownsStore.load();
export const saveCountdowns = () => countdownsStore.save();
export const loadTags = () => tagsStore.load();
export const saveTags = () => tagsStore.save();
export const loadOrders = () => ordersStore.load();
export const saveOrders = () => ordersStore.save();
