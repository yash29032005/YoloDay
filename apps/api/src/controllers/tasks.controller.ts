import { Router } from 'express';
import { randomUUID } from 'crypto';
import { AuthedRequest, requireAuth, requireAuthWith } from '../middleware/auth';
import { User, loadNotes, loadTags, loadTasks, saveTasks } from '../models/store';
import { normalizeTasks, todayInTimezone } from '../models/tasks';
import { TASK_STREAM_HEARTBEAT_MS, TASK_STREAM_MAX_PER_USER, TaskStreamSubscriber, autoRegisterTaskTags, broadcastTasksUpdated, taskStreamSubscribers, validClientId, writeSseEvent } from '../services/syncBroadcast';
import { fail, isPlainObject } from '../utils/http';

const router = Router();

router.get(
  '/api/tasks/stream',
  requireAuthWith({ allowQueryToken: true }),
  async (req: AuthedRequest, res) => {
    const user = req.user as User;
    const existing = taskStreamSubscribers.get(user.id);
    if (existing && existing.size >= TASK_STREAM_MAX_PER_USER) {
      return fail(
        res,
        429,
        'TOO_MANY_STREAMS',
        `Too many open task streams for this account (max ${TASK_STREAM_MAX_PER_USER}).`,
      );
    }
    const subscriber: TaskStreamSubscriber = {
      connectionId:
        validClientId(req.query.connectionId) ??
        validClientId(req.header('x-connection-id')) ??
        randomUUID(),
      deviceId:
        validClientId(req.query.deviceId) ?? validClientId(req.header('x-device-id')),
      res,
    };

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no'); // disable proxy buffering (nginx/Render)
    res.flushHeaders();
    // Padding comment defeats proxy/CDN buffering of small SSE chunks
    // (Render/Cloudflare can hold events for seconds without it).
    res.write(`: connected ${' '.repeat(2048)}\n\n`);
    req.socket.setTimeout(0);
    req.socket.setNoDelay(true);

    // Register before reading current state so a PUT landing during setup is
    // broadcast to this connection rather than missed.
    let subscribers = taskStreamSubscribers.get(user.id);
    if (!subscribers) {
      subscribers = new Set();
      taskStreamSubscribers.set(user.id, subscribers);
    }
    const userSubscribers: Set<TaskStreamSubscriber> = subscribers;
    userSubscribers.add(subscriber);

    const heartbeat = setInterval(() => {
      if (res.writableEnded || res.destroyed) {
        cleanup();
        return;
      }
      try {
        res.write(`: heartbeat ${new Date().toISOString()}\n\n`);
      } catch {
        cleanup();
      }
    }, TASK_STREAM_HEARTBEAT_MS);
    heartbeat.unref?.();

    let cleanedUp = false;
    function cleanup() {
      if (cleanedUp) return;
      cleanedUp = true;
      clearInterval(heartbeat);
      userSubscribers.delete(subscriber);
      if (!userSubscribers.size) taskStreamSubscribers.delete(user.id);
      if (!res.writableEnded && !res.destroyed) res.end();
    }
    req.on('close', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);

    try {
      const [all, allNotes, allTags] = await Promise.all([
        loadTasks(),
        loadNotes(),
        loadTags(),
      ]);
      writeSseEvent(res, 'ready', {
        serverTime: new Date().toISOString(),
        // Stored tasks version (null before first sync); clients pull GET
        // /api/tasks if newer. notes/tagsUpdatedAt are the same signal
        // for those lists.
        updatedAt: all[user.id]?.updatedAt ?? null,
        notesUpdatedAt: allNotes[user.id]?.updatedAt ?? null,
        tagsUpdatedAt: allTags[user.id]?.updatedAt ?? null,
        connectionId: subscriber.connectionId,
        deviceId: subscriber.deviceId,
      });
    } catch (err) {
      // Headers are already flushed — no JSON error possible; just
      // close the stream (client reconnects and retries).
      console.error('tasks stream setup failed', err);
      cleanup();
    }
  },
);

router.get('/api/tasks', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = req.user as User;
    const all = await loadTasks();
    const record = all[user.id];
    // Normalize on read: legacy stored tasks ({box}, no date/tags)
    // are migrated to the canonical model in the response.
    const { tasks } = normalizeTasks(
      Array.isArray(record?.tasks) ? record.tasks : [],
      todayInTimezone(user.timezone),
    );
    return res.json({ tasks, updatedAt: record?.updatedAt ?? null });
  } catch (err) {
    return next(err);
  }
});

router.put('/api/tasks', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = req.user as User;
    const body = isPlainObject(req.body) ? req.body : {};
    if (!Array.isArray(body.tasks)) {
      return fail(res, 400, 'VALIDATION', 'tasks must be an array.');
    }
    if (body.tasks.length > 5000 || !body.tasks.every((t) => isPlainObject(t))) {
      return fail(res, 400, 'VALIDATION', 'tasks must be an array of task objects (max 5000).');
    }
    // Canonical model {id,title,done,date,time,tags,createdAt,source?,
    // externalId?}; legacy box migrates to tags:[box], missing date becomes
    // today (user timezone), unknown fields are dropped.
    const { tasks: normalizedTasks, invalidIndex } = normalizeTasks(
      body.tasks,
      todayInTimezone(user.timezone),
    );
    if (invalidIndex !== -1) {
      return fail(
        res,
        400,
        'VALIDATION',
        `tasks[${invalidIndex}].title is required (non-empty string).`,
      );
    }
    let updatedAt = new Date().toISOString();
    if (body.updatedAt !== undefined) {
      if (typeof body.updatedAt !== 'string' || Number.isNaN(Date.parse(body.updatedAt))) {
        return fail(res, 400, 'VALIDATION', 'updatedAt must be an ISO date string.');
      }
      updatedAt = new Date(body.updatedAt).toISOString();
    }
    // Optional realtime origin ids (see stream notes above). Invalid
    // values are ignored, not rejected — older clients send neither.
    const originDeviceId =
      validClientId(body.originDeviceId) ?? validClientId(req.header('x-device-id'));
    const originConnectionId =
      validClientId(body.originConnectionId) ??
      validClientId(req.header('x-connection-id'));

    const all = await loadTasks();
    const stored = all[user.id];
    if (stored && Date.parse(updatedAt) < Date.parse(stored.updatedAt)) {
      // Stale write: keep the newer stored copy and tell the client.
      // No broadcast — nothing changed.
      const { tasks: storedTasks } = normalizeTasks(
        Array.isArray(stored.tasks) ? stored.tasks : [],
        todayInTimezone(user.timezone),
      );
      return res.json({ tasks: storedTasks, updatedAt: stored.updatedAt, conflict: true });
    }
    all[user.id] = { tasks: normalizedTasks, updatedAt };
    // Auto-register registry entries for any task tags the registry does not
    // know yet (default colours; existing entries are never recoloured).
    await autoRegisterTaskTags(
      user.id,
      normalizedTasks.flatMap((t) => t.tags),
    );
    // Broadcast BEFORE the Mongo write: realtime clients (wallpaper,
    // screensaver, other device) must not wait on database latency.
    broadcastTasksUpdated(user.id, {
      tasks: normalizedTasks,
      updatedAt,
      originDeviceId,
      originConnectionId,
    });
    await saveTasks();
    return res.json({ tasks: normalizedTasks, updatedAt, conflict: false });
  } catch (err) {
    return next(err);
  }
});




export default router;
