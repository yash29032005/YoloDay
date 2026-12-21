import express from 'express';
import { Router } from 'express';
import { randomUUID } from 'crypto';
import { loadIntegrationOptions, loadSlackLinkCodes, loadSlackLinks, loadTasks, loadUsers, saveSlackLinkCodes, saveSlackLinks, saveTasks } from '../models/store';
import { mergeImportedTasks, normalizeTasks, todayInTimezone } from '../models/tasks';
import { consumeHookRateLimit, hookInputToTask, parseHookPayload } from '../services/hooks';
import { SlackIntegrationOptions, optionsForUser } from '../services/integrationOptions';
import { SLACK_LINK_CODE_TTL_MS, SLACK_SIGNING_SECRET_ENV, generateSlackLinkCode, hashSlackLinkCode, verifySlackSignature } from '../services/slack';
import { autoRegisterTaskTags, broadcastTasksUpdated } from '../services/syncBroadcast';
import { fail } from '../utils/http';

const router = Router();

router.post(
  '/api/slack/command',
  express.raw({ type: '*/*', limit: '64kb' }),
  async (req, res, next) => {
    const ephemeral = (text: string) =>
      res.json({ response_type: 'ephemeral', text });
    try {
      const signingSecret = process.env[SLACK_SIGNING_SECRET_ENV]?.trim();
      if (!signingSecret) {
        return res.status(503).json({
          response_type: 'ephemeral',
          text: 'Slack is not configured on the YoloDay server yet.',
        });
      }
      const rawBody: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
      if (
        !verifySlackSignature(
          rawBody,
          req.header('x-slack-request-timestamp'),
          req.header('x-slack-signature'),
          signingSecret,
        )
      ) {
        return fail(res, 401, 'INVALID_SIGNATURE', 'Invalid Slack signature.');
      }
      const form = Object.fromEntries(new URLSearchParams(rawBody.toString('utf8')));
      const teamId = typeof form.team_id === 'string' ? form.team_id : '';
      const slackUserId = typeof form.user_id === 'string' ? form.user_id : '';
      const teamName =
        typeof form.team_domain === 'string' && form.team_domain ? form.team_domain : null;
      if (!teamId || !slackUserId) {
        return ephemeral('YoloDay could not identify your Slack workspace/user.');
      }
      if (!consumeHookRateLimit(`slack:${teamId}:${slackUserId}`)) {
        return ephemeral('Too many /yoloday calls. Try again in a minute.');
      }

      const links = await loadSlackLinks();
      const link = links.find((l) => l.teamId === teamId && l.slackUserId === slackUserId);
      if (!link) {
        // Unlinked member: issue a one-time code (replaces any prior
        // code for this member) to enter in YoloDay Settings.
        const code = generateSlackLinkCode();
        const now = new Date();
        const codes = await loadSlackLinkCodes();
        const kept = codes.filter(
          (c) => !(c.teamId === teamId && c.slackUserId === slackUserId),
        );
        codes.length = 0;
        codes.push(
          ...kept,
          {
            id: `${teamId}:${slackUserId}`,
            teamId,
            teamName,
            slackUserId,
            codeHash: hashSlackLinkCode(code),
            expiresAt: new Date(now.getTime() + SLACK_LINK_CODE_TTL_MS).toISOString(),
            attempts: 0,
            createdAt: now.toISOString(),
          },
        );
        await saveSlackLinkCodes();
        return ephemeral(
          `Link Slack to YoloDay first: open YoloDay → Settings → Integrations → Slack, ` +
            `enter code ${code} (valid 15 minutes), then run /yoloday again. ` +
            `No account yet? Create one in the app, then enter the code.`,
        );
      }

      const users = await loadUsers();
      const user = users.find((u) => u.id === link.userId);
      if (!user) {
        return ephemeral('Your linked YoloDay account no longer exists. Disconnect Slack in YoloDay Settings and link again.');
      }
      // The linked account's Slack options (default tag/date); settable in
      // Settings even for link-code members, who have no integration record.
      const slackOptions = optionsForUser(
        await loadIntegrationOptions(),
        user.id,
        'slack',
      ) as SlackIntegrationOptions;
      const input = parseHookPayload(form, user.timezone, null, slackOptions);
      if (!input) {
        return ephemeral('Usage: /yoloday <task> [today|tomorrow] [6pm] [#tag] — e.g. /yoloday buy milk tomorrow 6pm #home');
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
      const task =
        tasks.find(
          (t) => input.externalId && t.source === input.source && t.externalId === input.externalId,
        ) ?? incoming;
      if (!deduped || counts.updated > 0) {
        const updatedAt = new Date().toISOString();
        all[user.id] = { tasks, updatedAt };
        // Registry entries for the new task's tags (default tag + #tags),
        // broadcast before tasks-updated so clients can colour it.
        await autoRegisterTaskTags(user.id, incoming.tags);
        broadcastTasksUpdated(user.id, {
          tasks,
          updatedAt,
          originDeviceId: null,
          originConnectionId: null,
        });
        await saveTasks();
      }
      link.lastUsedAt = new Date().toISOString();
      link.updatedAt = link.lastUsedAt;
      if (teamName && !link.teamName) link.teamName = teamName;
      await saveSlackLinks();
      return ephemeral(
        deduped
          ? `Already in YoloDay: ${task.title} (${task.date}${task.time ? ` ${task.time}` : ''})`
          : `Added to YoloDay: ${task.title} (${task.date}${task.time ? ` ${task.time}` : ''})`,
      );
    } catch (err) {
      return next(err);
    }
  },
);


export default router;
