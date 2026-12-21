import { createClient } from 'redis';

/**
 * Optional Redis cache (REDIS_URL). MongoDB / the JSON store remains
 * the source of truth for integration records; Redis only caches the
 * AES-256-GCM-encrypted token payload (same ciphertext as stored —
 * never a plaintext access token) and a write-through copy of the
 * integration status, so a second API instance can reuse a token
 * another instance just refreshed instead of refreshing again.
 *
 * Everything here is best-effort and non-fatal: unset REDIS_URL, an
 * unreachable server, or a slow command all degrade to "no cache"
 * and the API works exactly as without Redis. The client connects
 * lazily on first use; failures back off for a cooldown instead of
 * retrying on every request.
 */

const COMMAND_TIMEOUT_MS = 2_000;
const FAILURE_COOLDOWN_MS = 30_000;

type RedisClient = ReturnType<typeof createClient>;

let client: RedisClient | null = null;
let connecting: Promise<RedisClient | null> | null = null;
let unavailableUntil = 0;
let warned = false;

export function redisConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.REDIS_URL?.trim());
}

function noteUnavailable(): void {
  unavailableUntil = Date.now() + FAILURE_COOLDOWN_MS;
  if (!warned) {
    warned = true;
    // Never log the URL — it can contain a password.
    console.warn('Redis cache unavailable; continuing without it (store stays authoritative).');
  }
}

async function getClient(): Promise<RedisClient | null> {
  if (!redisConfigured()) return null;
  if (client?.isReady) return client;
  if (Date.now() < unavailableUntil) return null;
  if (!connecting) {
    connecting = (async () => {
      try {
        const created = createClient({
          url: process.env.REDIS_URL?.trim(),
          socket: {
            connectTimeout: COMMAND_TIMEOUT_MS,
            // No reconnect loop: a dead Redis must not churn in the
            // background. The next cache use after the cooldown
            // tries a fresh connection.
            reconnectStrategy: () => false,
          },
        });
        created.on('error', () => {
          if (client === created) client = null;
          noteUnavailable();
        });
        await created.connect();
        client = created;
        warned = false;
        return created;
      } catch {
        client = null;
        noteUnavailable();
        return null;
      } finally {
        connecting = null;
      }
    })();
  }
  return connecting;
}

/** Run one command with a hard timeout; any failure reads as a miss. */
async function command<T>(run: (c: RedisClient) => Promise<T>): Promise<T | null> {
  const c = await getClient().catch(() => null);
  if (!c) return null;
  try {
    return await Promise.race([
      run(c),
      new Promise<null>((resolve) => {
        const timer = setTimeout(() => resolve(null), COMMAND_TIMEOUT_MS);
        timer.unref?.();
      }),
    ]);
  } catch {
    noteUnavailable();
    return null;
  }
}

export async function cacheGet(key: string): Promise<string | null> {
  const value = await command((c) => c.get(key));
  return typeof value === 'string' ? value : null;
}

export async function cacheSet(
  key: string,
  value: string,
  ttlSeconds: number,
): Promise<void> {
  if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) return;
  await command((c) => c.set(key, value, { EX: Math.floor(ttlSeconds) }));
}

export async function cacheDel(key: string): Promise<void> {
  await command((c) => c.del(key));
}

/** Cache key for one account's integration (encrypted tokens / status). */
export function integrationCacheKey(userId: string, provider: string): string {
  return `yoloday:integration:${userId}:${provider}`;
}

export async function closeRedisCache(): Promise<void> {
  const c = client;
  client = null;
  connecting = null;
  if (c) await c.quit().catch(() => undefined);
}
