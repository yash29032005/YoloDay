import { Db, MongoClient } from 'mongodb';

/**
 * MongoDB connection (official driver).
 *
 * Connection string env, in priority order:
 *   MONGO_URL      (same name as CodeTogether)
 *   MONGODB_URI
 *   DATABASE_URL   (only when it starts with mongodb:// or mongodb+srv://)
 *
 * When none is set the API falls back to the JSON file store for local
 * dev / smoke tests (see store.ts) and logs that clearly. When one is
 * set we never silently fall back to JSON — a failed connection is
 * retried in the background and requests fail until Mongo is reachable,
 * so accounts/payments can't split across two stores.
 */

export type DatabaseStatus = 'connected' | 'disconnected' | 'json-fallback';

export function resolveMongoUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const candidates = [env.MONGO_URL, env.MONGODB_URI, env.DATABASE_URL];
  for (const raw of candidates) {
    const value = raw?.trim();
    if (value && /^mongodb(\+srv)?:\/\//.test(value)) return value;
  }
  return null;
}

/** Database name from the connection string path, default "yoloday". */
export function mongoDbName(url: string): string {
  try {
    const name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
    return name || 'yoloday';
  } catch {
    return 'yoloday';
  }
}

let client: MongoClient | null = null;
let db: Db | null = null;
let connectPromise: Promise<Db> | null = null;
let retryTimer: NodeJS.Timeout | null = null;
let status: DatabaseStatus = resolveMongoUrl() ? 'disconnected' : 'json-fallback';

export function databaseStatus(): DatabaseStatus {
  return status;
}

export function mongoConfigured(): boolean {
  return resolveMongoUrl() !== null;
}

async function ensureIndexes(database: Db): Promise<void> {
  await Promise.all([
    // Unique email for real accounts; legacy profiles may have email:null.
    database.collection('users').createIndex(
      { email: 1 },
      {
        unique: true,
        partialFilterExpression: { email: { $type: 'string' } },
        name: 'users_email_unique',
      },
    ),
    database.collection('users').createIndex({ googleId: 1 }, { sparse: true }),
    database.collection('users').createIndex({ githubId: 1 }, { sparse: true }),
    database.collection('tasks').createIndex({ userId: 1 }, { unique: true }),
    database.collection('notes').createIndex({ userId: 1 }, { unique: true }),
    database.collection('countdowns').createIndex({ userId: 1 }, { unique: true }),
    database.collection('tags').createIndex({ userId: 1 }, { unique: true }),
    database.collection('orders').createIndex({ userId: 1 }),
    database
      .collection('orders')
      .createIndex({ paymentId: 1 }, { unique: true, sparse: true }),
    database
      .collection('integrations')
      .createIndex({ userId: 1, provider: 1 }, { unique: true }),
    database
      .collection('slackLinks')
      .createIndex({ teamId: 1, slackUserId: 1 }, { unique: true }),
    database.collection('slackLinks').createIndex({ userId: 1 }),
    database.collection('slackLinkCodes').createIndex({ codeHash: 1 }),
  ]);
}

function scheduleRetry(): void {
  if (retryTimer) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void connectMongo().catch(() => scheduleRetry());
  }, 10_000);
  retryTimer.unref?.();
}

/**
 * Connect (idempotent). Resolves with the Db, rejects if Mongo is
 * configured but unreachable (a background retry is scheduled).
 * Returns null when no Mongo URL is configured (JSON fallback).
 */
export async function connectMongo(): Promise<Db | null> {
  const url = resolveMongoUrl();
  if (!url) {
    status = 'json-fallback';
    return null;
  }
  if (db) return db;
  if (connectPromise) return connectPromise;

  connectPromise = (async () => {
    const mongoClient = new MongoClient(url, {
      serverSelectionTimeoutMS: 8_000,
      heartbeatFrequencyMS: 10_000,
      maxPoolSize: 10,
      retryWrites: true,
    });
    mongoClient.on('topologyClosed', () => {
      if (client === mongoClient) status = 'disconnected';
    });
    mongoClient.on('serverHeartbeatSucceeded', () => {
      if (client === mongoClient && db) status = 'connected';
    });
    mongoClient.on('serverHeartbeatFailed', () => {
      if (client === mongoClient) status = 'disconnected';
    });
    try {
      await mongoClient.connect();
      const database = mongoClient.db(mongoDbName(url));
      await database.command({ ping: 1 });
      await ensureIndexes(database);
      client = mongoClient;
      db = database;
      status = 'connected';
      console.log(`MongoDB connected (database: ${database.databaseName})`);
      return database;
    } catch (err) {
      status = 'disconnected';
      await mongoClient.close().catch(() => undefined);
      console.error(
        'MongoDB connection failed; retrying in background:',
        err instanceof Error ? err.message : err,
      );
      scheduleRetry();
      throw err;
    } finally {
      connectPromise = null;
    }
  })();
  return connectPromise;
}

/** Db handle for store.ts; throws when configured-but-unreachable. */
export async function getDb(): Promise<Db | null> {
  if (!mongoConfigured()) return null;
  if (db) return db;
  return connectMongo();
}

export async function closeMongo(): Promise<void> {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  await client?.close().catch(() => undefined);
  client = null;
  db = null;
  status = mongoConfigured() ? 'disconnected' : 'json-fallback';
}
