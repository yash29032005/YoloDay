import { randomUUID } from 'crypto';
import { Router, Response, NextFunction } from 'express';
import { AuthedRequest, requireAuth } from '../middleware/auth';
import {
  RELATIONSHIPS_MAX,
  Relationship,
  normalizeRelationships,
  relationshipFieldMessage,
  relationshipKey,
  validateRelationshipInput,
} from '../models/graph';
import {
  User,
  loadGraphRelationships,
  saveGraphRelationships,
} from '../models/store';
import { fail, isPlainObject } from '../utils/http';

const router = Router();

// --- Knowledge-graph relationships ---
// Edges only (models/graph.ts); entities stay in tasks/notes/tags.
// PUT is replace-all with the same last-write-wins contract as
// notes/tags. No SSE broadcast yet — clients refetch on focus.

/** Stored edges for a user, normalized on read like notes/tags. */
async function loadUserRelationships(userId: string) {
  const all = await loadGraphRelationships();
  const record = all[userId];
  const { relationships } = normalizeRelationships(
    Array.isArray(record?.relationships) ? record.relationships : [],
  );
  return { all, record, relationships };
}

/** Monotonic version stamp so same-ms writes still order. */
function nextUpdatedAt(storedUpdatedAt: string | undefined): string {
  const floor = storedUpdatedAt ? Date.parse(storedUpdatedAt) + 1 : 0;
  return new Date(Math.max(Date.now(), floor)).toISOString();
}

router.get(
  '/api/graph/relationships',
  requireAuth,
  async (req: AuthedRequest, res: Response, next: NextFunction) => {
    try {
      const user = req.user as User;
      const { record, relationships } = await loadUserRelationships(user.id);
      return res.json({ relationships, updatedAt: record?.updatedAt ?? null });
    } catch (err) {
      return next(err);
    }
  },
);

router.post(
  '/api/graph/relationships',
  requireAuth,
  async (req: AuthedRequest, res: Response, next: NextFunction) => {
    try {
      const user = req.user as User;
      const { value, field } = validateRelationshipInput(req.body);
      if (!value || field) {
        return fail(
          res,
          400,
          'VALIDATION',
          relationshipFieldMessage(field ?? 'fromId'),
        );
      }
      const { all, record, relationships } = await loadUserRelationships(user.id);
      const existing = relationships.find(
        (r) => relationshipKey(r) === relationshipKey(value),
      );
      if (existing) {
        return res.json({
          relationship: existing,
          relationships,
          updatedAt: record?.updatedAt ?? null,
          deduped: true,
        });
      }
      if (relationships.length >= RELATIONSHIPS_MAX) {
        return fail(
          res,
          400,
          'VALIDATION',
          `relationships max ${RELATIONSHIPS_MAX} reached.`,
        );
      }
      const relationship: Relationship = {
        id: randomUUID(),
        ...value,
        createdAt: new Date().toISOString(),
      };
      const nextRelationships = [...relationships, relationship];
      const updatedAt = nextUpdatedAt(record?.updatedAt);
      all[user.id] = { relationships: nextRelationships, updatedAt };
      await saveGraphRelationships();
      return res.status(201).json({
        relationship,
        relationships: nextRelationships,
        updatedAt,
        deduped: false,
      });
    } catch (err) {
      return next(err);
    }
  },
);

router.delete(
  '/api/graph/relationships/:id',
  requireAuth,
  async (req: AuthedRequest, res: Response, next: NextFunction) => {
    try {
      const user = req.user as User;
      const { all, record, relationships } = await loadUserRelationships(user.id);
      const nextRelationships = relationships.filter((r) => r.id !== req.params.id);
      if (nextRelationships.length === relationships.length) {
        return fail(res, 404, 'NOT_FOUND', 'Relationship not found.');
      }
      const updatedAt = nextUpdatedAt(record?.updatedAt);
      all[user.id] = { relationships: nextRelationships, updatedAt };
      await saveGraphRelationships();
      return res.json({ relationships: nextRelationships, updatedAt });
    } catch (err) {
      return next(err);
    }
  },
);

router.put(
  '/api/graph/relationships',
  requireAuth,
  async (req: AuthedRequest, res: Response, next: NextFunction) => {
    try {
      const user = req.user as User;
      const body = isPlainObject(req.body) ? req.body : {};
      const rawList = body.relationships;
      if (!Array.isArray(rawList)) {
        return fail(res, 400, 'VALIDATION', 'relationships must be an array.');
      }
      if (
        rawList.length > RELATIONSHIPS_MAX ||
        !rawList.every((r) => isPlainObject(r))
      ) {
        return fail(
          res,
          400,
          'VALIDATION',
          `relationships must be an array of objects (max ${RELATIONSHIPS_MAX}).`,
        );
      }
      const { relationships, invalidIndex, invalidField } =
        normalizeRelationships(rawList);
      if (invalidIndex !== -1) {
        return fail(
          res,
          400,
          'VALIDATION',
          `relationships[${invalidIndex}].${invalidField}: ` +
            relationshipFieldMessage(invalidField ?? 'fromId'),
        );
      }
      let updatedAt: string | null = null;
      if (body.updatedAt !== undefined) {
        if (
          typeof body.updatedAt !== 'string' ||
          Number.isNaN(Date.parse(body.updatedAt))
        ) {
          return fail(res, 400, 'VALIDATION', 'updatedAt must be an ISO date string.');
        }
        updatedAt = new Date(body.updatedAt).toISOString();
      }
      const { all, record, relationships: stored } =
        await loadUserRelationships(user.id);
      if (
        record &&
        updatedAt !== null &&
        Date.parse(updatedAt) < Date.parse(record.updatedAt)
      ) {
        // Stale write: keep the newer stored copy, like notes/tags.
        return res.json({
          relationships: stored,
          updatedAt: record.updatedAt,
          conflict: true,
        });
      }
      const finalUpdatedAt = updatedAt ?? nextUpdatedAt(record?.updatedAt);
      all[user.id] = { relationships, updatedAt: finalUpdatedAt };
      await saveGraphRelationships();
      return res.json({ relationships, updatedAt: finalUpdatedAt, conflict: false });
    } catch (err) {
      return next(err);
    }
  },
);

export default router;
