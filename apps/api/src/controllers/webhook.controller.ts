import { Router } from 'express';
import { randomUUID } from 'crypto';
import { apiPublicUrl } from '../config/env';
import { AuthedRequest, requireAuth } from '../middleware/auth';
import { User, loadTasks, loadUsers, loadWebhooks, saveTasks, saveWebhooks } from '../models/store';
import { mergeImportedTasks, normalizeTasks, todayInTimezone } from '../models/tasks';
import { consumeHookRateLimit, generateWebhookToken, hashWebhookToken, hookInputToTask, isWebhookTokenShape, parseHookPayload, webhookTokenMatches } from '../services/hooks';
import { autoRegisterTaskTags, broadcastTasksUpdated } from '../services/syncBroadcast';
import { fail, isPlainObject } from '../utils/http';

const router = Router();

// --- Generic webhook / API token ---
// One personal URL any tool can POST to add a task (Slack slash
// command/workflow, GitHub Actions, Zapier/Make, shortcuts, curl).

function webhookStatus(record: { tokenHint: string; createdAt: string; rotatedAt: string | null; lastUsedAt: string | null } | undefined) {
  return record
    ? {
        enabled: true,
        tokenHint: record.tokenHint,
        createdAt: record.createdAt,
        rotatedAt: record.rotatedAt,
        lastUsedAt: record.lastUsedAt,
      }
    : { enabled: false, tokenHint: null, createdAt: null, rotatedAt: null, lastUsedAt: null };
}

router.get('/api/webhook', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = req.user as User;
    const records = await loadWebhooks();
    return res.json({ webhook: webhookStatus(records.find((r) => r.userId === user.id)) });
  } catch (err) {
    return next(err);
  }
});

/** Create or rotate. The raw token + URL are returned ONLY here. */
router.post('/api/webhook', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = req.user as User;
    const records = await loadWebhooks();
    const token = generateWebhookToken();
    const now = new Date().toISOString();
    const existing = records.find((r) => r.userId === user.id);
    const record = {
      id: user.id,
      userId: user.id,
      tokenHash: hashWebhookToken(token),
      tokenHint: token.slice(-4),
      createdAt: existing?.createdAt ?? now,
      rotatedAt: existing ? now : null,
      lastUsedAt: existing?.lastUsedAt ?? null,
    };
    if (existing) Object.assign(existing, record);
    else records.push(record);
    await saveWebhooks();
    return res.json({
      ok: true,
      rotated: Boolean(existing),
      token,
      url: `${apiPublicUrl(req)}/api/hooks/${token}`,
      webhook: webhookStatus(record),
    });
  } catch (err) {
    return next(err);
  }
});

router.delete('/api/webhook', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = req.user as User;
    const records = await loadWebhooks();
    const idx = records.findIndex((r) => r.userId === user.id);
    if (idx !== -1) {
      records.splice(idx, 1);
      await saveWebhooks();
    }
    return res.json({ ok: true, webhook: webhookStatus(undefined) });
  } catch (err) {
    return next(err);
  }
});

/**
 * POST /api/hooks/:token — add a task. Accepts JSON
 * {title,date?,time?,tags?,source?,externalId?}, Slack slash-command form
 * (text field; replies in Slack's ephemeral format), or text/plain.
 */
router.post('/api/hooks/:token', async (req, res, next) => {
  try {
    const token = String(req.params.token ?? '');
    if (!isWebhookTokenShape(token)) {
      return fail(res, 401, 'INVALID_TOKEN', 'Invalid webhook token.');
    }
    if (!consumeHookRateLimit(`ip:${req.ip ?? 'unknown'}`) ||
        !consumeHookRateLimit(`token:${hashWebhookToken(token)}`)) {
      return fail(res, 429, 'RATE_LIMITED', 'Too many webhook calls. Try again in a minute.');
    }
    const records = await loadWebhooks();
    const record = records.find((r) => webhookTokenMatches(token, r.tokenHash));
    if (!record) return fail(res, 401, 'INVALID_TOKEN', 'Invalid webhook token.');
    const users = await loadUsers();
    const user = users.find((u) => u.id === record.userId);
    if (!user) return fail(res, 401, 'INVALID_TOKEN', 'Invalid webhook token.');

    const idempotencyKey = req.header('idempotency-key')?.trim() || null;
    const input = parseHookPayload(req.body, user.timezone, idempotencyKey);
    if (!input) {
      const message = 'A task title is required (JSON {title}, Slack text, or plain text).';
      if (isPlainObject(req.body) && typeof req.body.command === 'string') {
        return res.json({ response_type: 'ephemeral', text: `Usage: /yoloday <task> — ${message}` });
      }
      return fail(res, 400, 'VALIDATION', message);
    }

    const all = await loadTasks();
    const stored = all[user.id];
    const { tasks: existing } = normalizeTasks(
      Array.isArray(stored?.tasks) ? stored.tasks : [],
      todayInTimezone(user.timezone),
    );
    const incoming = hookInputToTask(input, randomUUID());
    const { tasks, counts } = mergeImportedTasks(existing, [incoming]);
    const deduped = counts.imported === 0;
    const task = tasks.find(
      (t) => input.externalId && t.source === input.source && t.externalId === input.externalId,
    ) ?? incoming;

    if (!deduped || counts.updated > 0) {
      const updatedAt = new Date().toISOString();
      all[user.id] = { tasks, updatedAt };
      // Registry entries for the new task's tags (source tag +
      // payload tags), broadcast before tasks-updated.
      await autoRegisterTaskTags(user.id, incoming.tags);
      broadcastTasksUpdated(user.id, {
        tasks,
        updatedAt,
        originDeviceId: null,
        originConnectionId: null,
      });
      await saveTasks();
    }
    record.lastUsedAt = new Date().toISOString();
    await saveWebhooks();

    if (input.slack) {
      return res.json({
        response_type: 'ephemeral',
        text: deduped
          ? `Already in YoloDay: ${task.title} (${task.date}${task.time ? ` ${task.time}` : ''})`
          : `Added to YoloDay: ${task.title} (${task.date}${task.time ? ` ${task.time}` : ''})`,
      });
    }
    return res.status(deduped ? 200 : 201).json({ ok: true, task, deduped });
  } catch (err) {
    return next(err);
  }
});


export default router;
