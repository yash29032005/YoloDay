import {
  ApiCallCounter,
  decryptTokens,
  encryptTokens,
  ensureFreshTokens,
  fetchGoogleCalendarTasks,
  fetchJiraTasks,
  fetchNotionTasks,
  IntegrationError,
  IntegrationProvider,
  IntegrationTokens,
  missingEnvFor,
  resolveProvider,
} from './integrations';
import { cacheDel, cacheGet, cacheSet, integrationCacheKey } from './redisCache';
import {
  GoogleCalendarIntegrationOptions,
  JiraIntegrationOptions,
  NotionIntegrationOptions,
  optionsForUser,
} from './integrationOptions';
import {
  IntegrationRecord,
  loadIntegrationOptions,
  loadIntegrations,
  loadTags,
  loadTasks,
  loadUsers,
  saveIntegrations,
  saveTags,
  saveTasks,
  User,
} from './store';
import { ensureTagDefs, normalizeTagDefs, TagDef } from './tags';
import { mergeImportedTasks, normalizeTasks, Task, todayInTimezone } from './tasks';

/**
 * One sync path for manual (`POST /api/integrations/:provider/sync`)
 * and scheduled syncs, plus the hourly background scheduler. Both
 * load the user's integration options (integrationOptions.ts) here,
 * so the hourly job honours them exactly like a manual sync.
 *
 * Failure contract (see integrations.ts): transient provider
 * failures retry with backoff and never disconnect the account;
 * only a revoked/invalid refresh grant sets `needsReconnect` on the
 * record, which the status endpoint exposes as
 * `status: "needs_reconnect"`. The scheduler skips needs-reconnect
 * accounts (no point hammering a dead grant hourly) until the user
 * reconnects; a manual sync still attempts and clears the flag on
 * success.
 *
 * Redis (optional, REDIS_URL): the encrypted token payload and a
 * status copy are cached write-through; a cached payload with a
 * later expiry than the stored one (refreshed by another instance)
 * is adopted and persisted. The store stays authoritative and
 * everything works with Redis absent or down.
 */

export type TasksBroadcaster = (
  userId: string,
  payload: {
    tasks: Task[];
    updatedAt: string;
    originDeviceId: string | null;
    originConnectionId: string | null;
  },
) => void;

let broadcaster: TasksBroadcaster | null = null;

/** app.ts registers its SSE broadcaster so scheduled syncs push live. */
export function registerTasksBroadcaster(fn: TasksBroadcaster): void {
  broadcaster = fn;
}

export type TagsBroadcaster = (
  userId: string,
  payload: {
    tags: TagDef[];
    updatedAt: string;
    originDeviceId: string | null;
    originConnectionId: string | null;
  },
) => void;

let tagsBroadcaster: TagsBroadcaster | null = null;

/** app.ts registers its SSE broadcaster for auto-registered tags. */
export function registerTagsBroadcaster(fn: TagsBroadcaster): void {
  tagsBroadcaster = fn;
}

export interface SyncResult {
  provider: string;
  imported: number;
  updated: number;
  skipped: number;
  total: number;
  counts: { imported: number; updated: number; skipped: number; total: number };
  tasks: Task[];
  updatedAt: string;
  lastSyncAt: string;
  /** Provider API calls this sync made (refresh + pages + retries). */
  providerApiCalls: number;
}

// Per-account lock: a manual sync and the scheduler (or two manual
// syncs) must not refresh concurrently — Atlassian rotates the
// refresh token on every refresh, so a race could invalidate the
// stored grant and falsely mark the account needs-reconnect.
// In-process only, matching the single-instance deployment.
const syncLocks = new Map<string, Promise<unknown>>();

function withSyncLock<T>(key: string, run: () => Promise<T>): Promise<T> {
  const previous = syncLocks.get(key) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(run);
  syncLocks.set(key, current);
  void current
    .catch(() => undefined)
    .finally(() => {
      if (syncLocks.get(key) === current) syncLocks.delete(key);
    });
  return current;
}

function tokenCacheTtlSeconds(tokens: IntegrationTokens): number {
  if (!tokens.expiresAt) return 3600;
  const seconds = Math.floor((Date.parse(tokens.expiresAt) - Date.now()) / 1000);
  return Math.max(60, Math.min(seconds, 24 * 3600));
}

/** Write-through cache of encrypted tokens + status. Never throws. */
export async function cacheIntegrationState(
  record: IntegrationRecord,
  tokens?: IntegrationTokens,
): Promise<void> {
  const key = integrationCacheKey(record.userId, record.provider);
  const writes: Promise<void>[] = [
    cacheSet(
      `${key}:status`,
      JSON.stringify({
        status: record.needsReconnect ? 'needs_reconnect' : 'connected',
        needsReconnect: record.needsReconnect === true,
        lastSyncAt: record.lastSyncAt,
        lastSyncError: record.lastSyncError,
        lastSyncApiCalls: record.lastSyncApiCalls ?? null,
        updatedAt: record.updatedAt,
      }),
      3600,
    ),
  ];
  if (tokens) {
    writes.push(
      cacheSet(key, record.encryptedTokens, tokenCacheTtlSeconds(tokens)),
    );
  }
  await Promise.all(writes).catch(() => undefined);
}

export async function clearIntegrationCache(
  userId: string,
  provider: string,
): Promise<void> {
  const key = integrationCacheKey(userId, provider);
  await Promise.all([cacheDel(key), cacheDel(`${key}:status`)]).catch(
    () => undefined,
  );
}

/**
 * Sync one connected account. Caller guarantees the provider is
 * configured, sync-implemented, and `record` exists. Throws
 * IntegrationError with the HTTP status/code the manual route
 * returns; the record's lastSyncError / needsReconnect /
 * lastSyncApiCalls are updated and persisted either way.
 */
export async function syncIntegration(input: {
  user: User;
  provider: IntegrationProvider;
  record: IntegrationRecord;
  broadcast?: TasksBroadcaster;
  broadcastTags?: TagsBroadcaster;
}): Promise<SyncResult> {
  const { user, provider, record } = input;
  return withSyncLock(record.id, async () => {
    const counter: ApiCallCounter = { count: 0 };
    let tokens: IntegrationTokens;
    try {
      tokens = decryptTokens(record.encryptedTokens);
    } catch (err) {
      console.error(err);
      throw new IntegrationError(
        500,
        'INTEGRATION_TOKEN_INVALID',
        `${provider.name} connection could not be read (encryption key changed?). Disconnect and reconnect ${provider.name}.`,
      );
    }

    // Adopt a fresher cached payload (another instance refreshed and
    // rotated the grant); a stale/unreadable cache entry is ignored.
    const cached = await cacheGet(
      integrationCacheKey(record.userId, record.provider),
    ).catch(() => null);
    if (cached && cached !== record.encryptedTokens) {
      try {
        const cachedTokens = decryptTokens(cached);
        const cachedExpiry = cachedTokens.expiresAt
          ? Date.parse(cachedTokens.expiresAt)
          : 0;
        const storedExpiry = tokens.expiresAt ? Date.parse(tokens.expiresAt) : 0;
        if (cachedExpiry > storedExpiry) {
          tokens = cachedTokens;
          record.encryptedTokens = cached;
          record.accountLabel = cachedTokens.accountLabel;
          record.updatedAt = new Date().toISOString();
          await saveIntegrations().catch(() => undefined);
        }
      } catch {
        await clearIntegrationCache(record.userId, record.provider);
      }
    }

    const persistTokens = async (fresh: IntegrationTokens) => {
      record.encryptedTokens = encryptTokens(fresh);
      record.accountLabel = fresh.accountLabel;
      record.updatedAt = new Date().toISOString();
      // Persist a rotated refresh token before using the access
      // token, so a crash cannot strand the account on a dead grant.
      await saveIntegrations();
      await cacheIntegrationState(record, fresh);
    };
    // Per-user options, re-read on every sync (manual + hourly
    // share this path) so a Settings change applies to the next
    // run with no reconnect. A read failure falls back to defaults
    // rather than failing the sync.
    const optionRecords = await loadIntegrationOptions().catch(() => []);
    const options = optionsForUser(optionRecords, user.id, provider.id);
    const fetchImported = (accessToken: string, cloudId?: string | null) =>
      provider.id === 'google-calendar'
        ? fetchGoogleCalendarTasks(accessToken, user.timezone, {
            counter,
            options: options as GoogleCalendarIntegrationOptions,
          })
        : provider.id === 'notion'
          ? fetchNotionTasks(accessToken, record.notionDatabaseId, {
              counter,
              options: options as NotionIntegrationOptions,
              today: todayInTimezone(user.timezone),
              timezone: user.timezone,
            })
          : fetchJiraTasks(accessToken, cloudId, user.timezone, {
              counter,
              options: options as JiraIntegrationOptions,
            });

    let imported: Task[];
    try {
      let fresh = await ensureFreshTokens(provider, tokens, false, { counter });
      if (fresh.changed) await persistTokens(fresh.tokens);
      try {
        imported = await fetchImported(fresh.tokens.accessToken, fresh.tokens.cloudId);
      } catch (err) {
        if (
          err instanceof IntegrationError &&
          err.code === 'INTEGRATION_EXPIRED' &&
          fresh.tokens.refreshToken
        ) {
          // Access token rejected before its stated expiry: force one
          // refresh and retry the fetch once.
          fresh = await ensureFreshTokens(provider, fresh.tokens, true, { counter });
          if (fresh.changed) await persistTokens(fresh.tokens);
          imported = await fetchImported(fresh.tokens.accessToken, fresh.tokens.cloudId);
        } else {
          throw err;
        }
      }
    } catch (err) {
      record.lastSyncError =
        err instanceof IntegrationError ? err.message : 'Sync failed unexpectedly.';
      record.lastSyncApiCalls = counter.count;
      if (err instanceof IntegrationError && err.needsReconnect) {
        record.needsReconnect = true;
      }
      record.updatedAt = new Date().toISOString();
      await saveIntegrations().catch(() => undefined);
      await cacheIntegrationState(record);
      throw err;
    }

    const all = await loadTasks();
    const stored = all[user.id];
    const today = todayInTimezone(user.timezone);
    const { tasks: existing } = normalizeTasks(
      Array.isArray(stored?.tasks) ? stored.tasks : [],
      today,
    );
    const { tasks, counts } = mergeImportedTasks(existing, imported);
    // Newer than any stored client write so last-write-wins clients
    // (and the SSE broadcast) apply the imported state.
    const updatedAt = new Date(
      Math.max(Date.now(), (stored ? Date.parse(stored.updatedAt) : 0) + 1),
    ).toISOString();
    all[user.id] = { tasks, updatedAt };
    // Auto-register registry entries for the imported tasks' tags
    // (source tags like jira/calendar/notion plus any provider
    // tags) so clients get colours without creating them by hand.
    // Only saves/broadcasts when something was actually added; the
    // registry updatedAt is bumped past the stored version so
    // last-write-wins clients pull/apply it. Origin ids are null —
    // this is a server-generated change every device should apply.
    const allTags = await loadTags();
    const storedTags = allTags[user.id];
    const { tags: existingTags } = normalizeTagDefs(
      Array.isArray(storedTags?.tags) ? storedTags.tags : [],
    );
    const ensured = ensureTagDefs(
      existingTags,
      imported.flatMap((t) => t.tags),
    );
    if (ensured.changed) {
      const tagsUpdatedAt = new Date(
        Math.max(
          Date.now(),
          (storedTags ? Date.parse(storedTags.updatedAt) : 0) + 1,
        ),
      ).toISOString();
      allTags[user.id] = { tags: ensured.tags, updatedAt: tagsUpdatedAt };
      (input.broadcastTags ?? tagsBroadcaster)?.(user.id, {
        tags: ensured.tags,
        updatedAt: tagsUpdatedAt,
        originDeviceId: null,
        originConnectionId: null,
      });
      await saveTags();
    }
    (input.broadcast ?? broadcaster)?.(user.id, {
      tasks,
      updatedAt,
      originDeviceId: null,
      originConnectionId: null,
    });
    await saveTasks();

    const now = new Date().toISOString();
    record.lastSyncAt = now;
    record.lastSyncError = null;
    record.needsReconnect = false;
    record.lastSyncApiCalls = counter.count;
    record.updatedAt = now;
    await saveIntegrations();
    await cacheIntegrationState(record);

    return {
      provider: provider.id,
      imported: counts.imported,
      updated: counts.updated,
      skipped: counts.skipped,
      total: counts.total,
      counts,
      tasks,
      updatedAt,
      lastSyncAt: now,
      providerApiCalls: counter.count,
    };
  });
}

// --- Hourly scheduler ---

export interface ScheduledSyncSummary {
  /** True when a run was already in progress and this one was skipped. */
  skippedRun: boolean;
  accounts: number;
  ok: number;
  failed: number;
  needsReconnect: number;
  skipped: number;
  providerApiCalls: number;
  imported: number;
  durationMs: number;
}

let scheduledRunInProgress = false;
let lastRunAt: string | null = null;
let lastSummary: ScheduledSyncSummary | null = null;

/**
 * SYNC_INTERVAL_MINUTES: default 60, 0 disables, values under 1
 * minute clamp to 1 (no hammering providers), invalid values fall
 * back to the default.
 */
export function parseSyncIntervalMinutes(
  env: NodeJS.ProcessEnv = process.env,
): number {
  const raw = env.SYNC_INTERVAL_MINUTES?.trim();
  if (!raw) return 60;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return 60;
  if (value === 0) return 0;
  return Math.max(1, value);
}

export function syncSchedulerStatus(env: NodeJS.ProcessEnv = process.env) {
  const intervalMinutes = parseSyncIntervalMinutes(env);
  return {
    enabled: intervalMinutes > 0,
    intervalMinutes,
    running: scheduledRunInProgress,
    lastRunAt,
    lastRun: lastSummary
      ? {
          accounts: lastSummary.accounts,
          ok: lastSummary.ok,
          failed: lastSummary.failed,
          needsReconnect: lastSummary.needsReconnect,
          providerApiCalls: lastSummary.providerApiCalls,
          imported: lastSummary.imported,
        }
      : null,
  };
}

export interface ScheduledSyncDeps {
  loadRecords?: () => Promise<IntegrationRecord[]>;
  loadAllUsers?: () => Promise<User[]>;
  syncOne?: (input: {
    user: User;
    provider: IntegrationProvider;
    record: IntegrationRecord;
  }) => Promise<SyncResult>;
  logger?: Pick<Console, 'log'>;
}

/**
 * Sync every connected Google Calendar + Jira + Notion account once
 * (Notion accounts with no database picked yet are skipped — a
 * manual sync tells the user to choose one),
 * sequentially (rate-limit friendly; one account's failure never
 * blocks the rest). No overlapping runs: a tick that fires while a
 * run is still going is skipped. Logs counts only — no user ids,
 * emails, account labels, or tokens.
 */
export async function runScheduledSync(
  deps: ScheduledSyncDeps = {},
): Promise<ScheduledSyncSummary> {
  const empty: ScheduledSyncSummary = {
    skippedRun: false,
    accounts: 0,
    ok: 0,
    failed: 0,
    needsReconnect: 0,
    skipped: 0,
    providerApiCalls: 0,
    imported: 0,
    durationMs: 0,
  };
  if (scheduledRunInProgress) return { ...empty, skippedRun: true };
  scheduledRunInProgress = true;
  const startedAt = Date.now();
  const summary = { ...empty };
  try {
    const records = await (deps.loadRecords ?? loadIntegrations)();
    const users = await (deps.loadAllUsers ?? loadUsers)();
    const syncOne = deps.syncOne ?? ((input) => syncIntegration(input));
    for (const record of records) {
      const provider = resolveProvider(record.provider);
      if (!provider?.syncImplemented || missingEnvFor(provider).length) {
        summary.skipped += 1;
        continue;
      }
      if (record.needsReconnect) {
        summary.skipped += 1;
        summary.needsReconnect += 1;
        continue;
      }
      if (provider.id === 'notion' && !record.notionDatabaseId) {
        summary.skipped += 1;
        continue;
      }
      const user = users.find((u) => u.id === record.userId);
      if (!user) {
        summary.skipped += 1;
        continue;
      }
      summary.accounts += 1;
      try {
        const result = await syncOne({ user, provider, record });
        summary.ok += 1;
        summary.providerApiCalls += result.providerApiCalls;
        summary.imported += result.imported;
      } catch (err) {
        summary.failed += 1;
        summary.providerApiCalls += record.lastSyncApiCalls ?? 0;
        if (err instanceof IntegrationError && err.needsReconnect) {
          summary.needsReconnect += 1;
        }
        // Per-user isolation: log nothing identifying, keep going.
      }
    }
  } finally {
    summary.durationMs = Date.now() - startedAt;
    scheduledRunInProgress = false;
    lastRunAt = new Date().toISOString();
    lastSummary = summary;
    (deps.logger ?? console).log(
      `[sync] scheduled run: accounts=${summary.accounts} ok=${summary.ok} ` +
        `failed=${summary.failed} needsReconnect=${summary.needsReconnect} ` +
        `skipped=${summary.skipped} providerApiCalls=${summary.providerApiCalls} ` +
        `imported=${summary.imported} durationMs=${summary.durationMs}`,
    );
  }
  return summary;
}

/**
 * Start the background scheduler. First run shortly after boot
 * (min(interval, 5 min) + up to 60s jitter, so a waking Render free
 * instance syncs soon instead of waiting a full interval), then
 * every interval with jitter. Returns a stop function.
 *
 * Single-instance assumption: on Render free there is one instance,
 * so the in-process no-overlap guard is sufficient. Running more
 * than one instance would double-sync (harmless but wasteful —
 * imports dedupe — except concurrent refresh-token rotation, which
 * the per-account lock only serializes within one process; use
 * SYNC_INTERVAL_MINUTES=0 on all but one instance if you scale out).
 */
export function startSyncScheduler(
  env: NodeJS.ProcessEnv = process.env,
): () => void {
  const intervalMinutes = parseSyncIntervalMinutes(env);
  if (intervalMinutes === 0) {
    console.log('[sync] scheduler disabled (SYNC_INTERVAL_MINUTES=0)');
    return () => undefined;
  }
  const intervalMs = intervalMinutes * 60_000;
  const jitterMs = () => Math.floor(Math.random() * 60_000);
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;

  const schedule = (delayMs: number) => {
    timer = setTimeout(() => {
      if (stopped) return;
      void runScheduledSync()
        .catch((err) => console.error('[sync] scheduled run failed', err))
        .finally(() => {
          if (!stopped) schedule(intervalMs + jitterMs());
        });
    }, delayMs);
    timer.unref?.();
  };

  const firstDelayMs = Math.min(intervalMs, 5 * 60_000) + jitterMs();
  console.log(
    `[sync] scheduler on: every ${intervalMinutes} min ` +
      `(first run in ~${Math.round(firstDelayMs / 1000)}s, jittered)`,
  );
  schedule(firstDelayMs);
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
