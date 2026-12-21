import { Response } from 'express';
import { Note } from '../models/notes';
import { loadTags, saveTags } from '../models/store';
import { TagDef, ensureTagDefs, normalizeTagDefs } from '../models/tags';
import { Task } from '../models/tasks';
import { registerTagsBroadcaster, registerTasksBroadcaster } from './integrationSync';

export const TASK_STREAM_HEARTBEAT_MS = 15_000;
/** Generous cap (1 mobile + 1 desktop + tabs/reconnect overlap). */
export const TASK_STREAM_MAX_PER_USER = 20;

export interface TaskStreamSubscriber {
  connectionId: string;
  deviceId: string | null;
  res: Response;
}

export const taskStreamSubscribers = new Map<string, Set<TaskStreamSubscriber>>();

/** Client-supplied id (device/connection): trimmed string, 1-128 chars. */
export function validClientId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const id = value.trim();
  return id.length >= 1 && id.length <= 128 ? id : null;
}

export function writeSseEvent(res: Response, event: string, data: unknown): boolean {
  if (res.writableEnded || res.destroyed) return false;
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    return true;
  } catch {
    return false;
  }
}

export interface SyncBroadcastPayload {
  updatedAt: string;
  originDeviceId: string | null;
  originConnectionId: string | null;
}

/** Send a sync event to a user's subscribers, skipping the origin connection. */
export function broadcastSyncUpdated<P extends SyncBroadcastPayload>(
  userId: string,
  event:
    | 'tasks-updated'
    | 'notes-updated'
    | 'tags-updated',
  payload: P,
): void {
  const subscribers = taskStreamSubscribers.get(userId);
  if (!subscribers?.size) return;
  for (const subscriber of [...subscribers]) {
    if (
      payload.originConnectionId &&
      subscriber.connectionId === payload.originConnectionId
    ) {
      continue; // the connection that made the PUT — no echo
    }
    if (!writeSseEvent(subscriber.res, event, payload)) {
      subscribers.delete(subscriber); // dead socket; close handler also cleans up
    }
  }
  if (!subscribers.size) taskStreamSubscribers.delete(userId);
}

/** Send `tasks-updated` to a user's subscribers, skipping the origin connection. */
export function broadcastTasksUpdated(
  userId: string,
  payload: SyncBroadcastPayload & { tasks: Task[] },
): void {
  broadcastSyncUpdated(userId, 'tasks-updated', payload);
}

export function broadcastNotesUpdated(
  userId: string,
  payload: SyncBroadcastPayload & { notes: Note[] },
): void {
  broadcastSyncUpdated(userId, 'notes-updated', payload);
}

export function broadcastTagsUpdated(
  userId: string,
  payload: SyncBroadcastPayload & { tags: TagDef[] },
): void {
  broadcastSyncUpdated(userId, 'tags-updated', payload);
}

// Scheduled integration syncs broadcast through the same channel.
registerTasksBroadcaster(broadcastTasksUpdated);
registerTagsBroadcaster(broadcastTagsUpdated);

/**
 * Auto-register tag entries for task tag names that have none (default
 * colours; existing never removed/recoloured). Saves + broadcasts
 * `tags-updated` only when something was added. Never from PUT /api/tags, so
 * a deleted tag stays deleted.
 */
export async function autoRegisterTaskTags(
  userId: string,
  names: Iterable<string>,
): Promise<void> {
  const allTags = await loadTags();
  const stored = allTags[userId];
  const { tags: existing } = normalizeTagDefs(
    Array.isArray(stored?.tags) ? stored.tags : [],
  );
  const ensured = ensureTagDefs(existing, names);
  if (!ensured.changed) return;
  const updatedAt = new Date(
    Math.max(Date.now(), (stored ? Date.parse(stored.updatedAt) : 0) + 1),
  ).toISOString();
  allTags[userId] = { tags: ensured.tags, updatedAt };
  broadcastTagsUpdated(userId, {
    tags: ensured.tags,
    updatedAt,
    originDeviceId: null,
    originConnectionId: null,
  });
  await saveTags();
}

