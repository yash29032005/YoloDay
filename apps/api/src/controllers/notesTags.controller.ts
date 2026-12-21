import { Router, Response, NextFunction } from 'express';
import { AuthedRequest, requireAuth } from '../middleware/auth';
import { Note, normalizeNotes } from '../models/notes';
import { User, loadNotes, loadTags, loadTasks, saveNotes, saveTags, saveTasks } from '../models/store';
import { TAGS_MAX, TAG_COLORS, TagDef, cascadeTagDefsToTasks, normalizeTagDefs } from '../models/tags';
import { normalizeTasks, todayInTimezone } from '../models/tasks';
import { broadcastNotesUpdated, broadcastTagsUpdated, broadcastTasksUpdated, validClientId, SyncBroadcastPayload } from '../services/syncBroadcast';
import { fail, isPlainObject } from '../utils/http';

const router = Router();

// --- Notes / tags sync ---
// Same last-write-wins contract as tasks: stale PUT returns stored copy +
// conflict:true, broadcasts nothing; fresh PUT stores, broadcasts
// `<key>-updated`, and tags cascade renames/deletes onto tasks.

const NOTES_MAX = 1000;

/** Extra broadcast/save a list PUT triggers (tags -> tasks cascade). */
interface SyncListSideEffect {
  broadcast?: () => void;
  save?: () => Promise<void>;
}

interface SyncListConfig<T> {
  key: 'notes' | 'tags';
  max: number;
  load: () => Promise<Record<string, { updatedAt: string } & Record<string, unknown>>>;
  save: () => Promise<void>;
  normalize: (raw: unknown[]) => {
    items: T[];
    invalidIndex: number;
    invalidField: string | null;
  };
  invalidMessage: (index: number, field: string | null) => string;
  broadcast: (
    userId: string,
    payload: SyncBroadcastPayload & Record<string, unknown>,
  ) => void;
  /**
   * Optional, fresh writes only: given the new items and the previously
   * stored ones, prepare a side effect (mutating other caches is fine — they
   * are the in-memory source of truth).
   */
  prepareSideEffects?: (ctx: {
    user: User;
    items: T[];
    previousItems: T[];
    originDeviceId: string | null;
    originConnectionId: string | null;
  }) => Promise<SyncListSideEffect | null>;
}

function syncListGetHandler<T>(config: SyncListConfig<T>) {
  return async (req: AuthedRequest, res: Response, next: NextFunction) => {
    try {
      const user = req.user as User;
      const all = await config.load();
      const record = all[user.id];
      // Normalize on read, like tasks: stored entries always match
      // the canonical model in the response.
      const { items } = config.normalize(
        Array.isArray(record?.[config.key]) ? (record[config.key] as unknown[]) : [],
      );
      return res.json({ [config.key]: items, updatedAt: record?.updatedAt ?? null });
    } catch (err) {
      return next(err);
    }
  };
}

function syncListPutHandler<T>(config: SyncListConfig<T>) {
  return async (req: AuthedRequest, res: Response, next: NextFunction) => {
    try {
      const user = req.user as User;
      const body = isPlainObject(req.body) ? req.body : {};
      const rawList = body[config.key];
      if (!Array.isArray(rawList)) {
        return fail(res, 400, 'VALIDATION', `${config.key} must be an array.`);
      }
      if (rawList.length > config.max || !rawList.every((t) => isPlainObject(t))) {
        return fail(
          res,
          400,
          'VALIDATION',
          `${config.key} must be an array of objects (max ${config.max}).`,
        );
      }
      const { items, invalidIndex, invalidField } = config.normalize(rawList);
      if (invalidIndex !== -1) {
        return fail(res, 400, 'VALIDATION', config.invalidMessage(invalidIndex, invalidField));
      }
      let updatedAt = new Date().toISOString();
      if (body.updatedAt !== undefined) {
        if (typeof body.updatedAt !== 'string' || Number.isNaN(Date.parse(body.updatedAt))) {
          return fail(res, 400, 'VALIDATION', 'updatedAt must be an ISO date string.');
        }
        updatedAt = new Date(body.updatedAt).toISOString();
      }
      // Optional realtime origin ids (see stream notes above).
      // Invalid values are ignored, not rejected.
      const originDeviceId =
        validClientId(body.originDeviceId) ?? validClientId(req.header('x-device-id'));
      const originConnectionId =
        validClientId(body.originConnectionId) ??
        validClientId(req.header('x-connection-id'));

      const all = await config.load();
      const stored = all[user.id];
      if (stored && Date.parse(updatedAt) < Date.parse(stored.updatedAt)) {
        // Stale write: keep the newer stored copy and tell the
        // client. No broadcast — nothing changed.
        const { items: storedItems } = config.normalize(
          Array.isArray(stored[config.key]) ? (stored[config.key] as unknown[]) : [],
        );
        return res.json({
          [config.key]: storedItems,
          updatedAt: stored.updatedAt,
          conflict: true,
        });
      }
      // Side effects (tags cascade) are prepared against the previously stored
      // list before it is overwritten. A stale write above never reaches here,
      // so it cascades nothing.
      let sideEffect: SyncListSideEffect | null = null;
      if (config.prepareSideEffects) {
        const { items: previousItems } = config.normalize(
          Array.isArray(stored?.[config.key])
            ? (stored[config.key] as unknown[])
            : [],
        );
        sideEffect = await config.prepareSideEffects({
          user,
          items,
          previousItems,
          originDeviceId,
          originConnectionId,
        });
      }
      all[user.id] = { [config.key]: items, updatedAt };
      // Broadcast BEFORE the Mongo write, like tasks: realtime clients must
      // not wait on database latency. Cache already holds the new state;
      // persistence follows immediately.
      config.broadcast(user.id, {
        [config.key]: items,
        updatedAt,
        originDeviceId,
        originConnectionId,
      });
      sideEffect?.broadcast?.();
      await config.save();
      await sideEffect?.save?.();
      return res.json({ [config.key]: items, updatedAt, conflict: false });
    } catch (err) {
      return next(err);
    }
  };
}

const notesSyncConfig: SyncListConfig<Note> = {
  key: 'notes',
  max: NOTES_MAX,
  load: loadNotes,
  save: saveNotes,
  normalize: (raw) => {
    const { notes, invalidIndex, invalidField } = normalizeNotes(raw);
    return { items: notes, invalidIndex, invalidField };
  },
  invalidMessage: (index) =>
    `notes[${index}] needs a non-empty title or body.`,
  broadcast: (userId, payload) =>
    broadcastNotesUpdated(userId, payload as unknown as SyncBroadcastPayload & { notes: Note[] }),
};

const tagsSyncConfig: SyncListConfig<TagDef> = {
  key: 'tags',
  max: TAGS_MAX,
  load: loadTags,
  save: saveTags,
  normalize: (raw) => {
    const { tags, invalidIndex, invalidField } = normalizeTagDefs(raw);
    return { items: tags, invalidIndex, invalidField };
  },
  invalidMessage: (index, field) =>
    field === 'color'
      ? `tags[${index}].color must be one of: ${TAG_COLORS.join(', ')}.`
      : `tags[${index}].name is required (non-empty after normalization).`,
  broadcast: (userId, payload) =>
    broadcastTagsUpdated(
      userId,
      payload as unknown as SyncBroadcastPayload & { tags: TagDef[] },
    ),
  // Cascade renames/deletes onto the user's tasks (by tag id; see
  // cascadeTagDefsToTasks in tags.ts).
  prepareSideEffects: async ({
    user,
    items,
    previousItems,
    originDeviceId,
    originConnectionId,
  }) => {
    const allTasks = await loadTasks();
    const storedTasks = allTasks[user.id];
    const { tasks: existing } = normalizeTasks(
      Array.isArray(storedTasks?.tasks) ? storedTasks.tasks : [],
      todayInTimezone(user.timezone),
    );
    const cascaded = cascadeTagDefsToTasks(existing, previousItems, items);
    if (!cascaded.changed) return null;
    // Bumped past the stored tasks version so last-write-wins
    // clients apply the cascaded tasks.
    const tasksUpdatedAt = new Date(
      Math.max(
        Date.now(),
        (storedTasks ? Date.parse(storedTasks.updatedAt) : 0) + 1,
      ),
    ).toISOString();
    allTasks[user.id] = { tasks: cascaded.tasks, updatedAt: tasksUpdatedAt };
    return {
      broadcast: () =>
        broadcastTasksUpdated(user.id, {
          tasks: cascaded.tasks,
          updatedAt: tasksUpdatedAt,
          originDeviceId,
          originConnectionId,
        }),
      save: () => saveTasks(),
    };
  },
};

router.get('/api/notes', requireAuth, syncListGetHandler(notesSyncConfig));
router.put('/api/notes', requireAuth, syncListPutHandler(notesSyncConfig));
router.get('/api/tags', requireAuth, syncListGetHandler(tagsSyncConfig));
router.put('/api/tags', requireAuth, syncListPutHandler(tagsSyncConfig));


export default router;
