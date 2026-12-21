import { randomUUID } from 'crypto';
import { normalizeTagName } from './tags';

/**
 * Knowledge-graph relationships: edges only, no entity data duplicated.
 * Node ids are prefixed references: task:<id>, note:<id>, tag:<name>,
 * source:<provider>. Tag/source suffixes normalize to lowercase (tags via
 * normalizeTagName, matching the registry); task/note ids keep their case.
 */

export const RELATIONSHIP_TYPES = [
  'related',
  'belongs-to',
  'depends-on',
  'references',
  'part-of',
  'blocks',
] as const;

export type RelationshipType = (typeof RELATIONSHIP_TYPES)[number];

export const NODE_PREFIXES = ['task', 'note', 'tag', 'source'] as const;

export const RELATIONSHIPS_MAX = 2000;
const NODE_SUFFIX_MAX = 128;

export interface Relationship {
  id: string;
  fromId: string;
  toId: string;
  type: RelationshipType;
  /** ISO timestamp. */
  createdAt: string;
}

export interface RelationshipInput {
  fromId: string;
  toId: string;
  type: RelationshipType;
}

/** Canonical node id, or null when the prefix/suffix is invalid. */
export function normalizeNodeId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const sep = trimmed.indexOf(':');
  if (sep <= 0) return null;
  const prefix = trimmed.slice(0, sep).toLowerCase();
  if (!(NODE_PREFIXES as readonly string[]).includes(prefix)) return null;
  let suffix = trimmed.slice(sep + 1).trim();
  if (!suffix || suffix.length > NODE_SUFFIX_MAX || /\s/.test(suffix)) return null;
  if (prefix === 'tag') suffix = normalizeTagName(suffix);
  if (prefix === 'source') {
    suffix = suffix.toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]*$/.test(suffix)) return null;
  }
  if (!suffix) return null;
  return `${prefix}:${suffix}`;
}

export function normalizeRelationshipType(raw: unknown): RelationshipType | null {
  if (typeof raw !== 'string') return null;
  const type = raw.trim().toLowerCase();
  return (RELATIONSHIP_TYPES as readonly string[]).includes(type)
    ? (type as RelationshipType)
    : null;
}

/** Dedupe key: one edge per (fromId, toId, type). */
export function relationshipKey(r: RelationshipInput): string {
  return `${r.fromId}\n${r.toId}\n${r.type}`;
}

export type RelationshipValidation =
  | { value: RelationshipInput; field: null }
  | { value: null; field: 'fromId' | 'toId' | 'type' };

/** Validate a {fromId, toId, type} payload (self-loops rejected). */
export function validateRelationshipInput(raw: unknown): RelationshipValidation {
  const r =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const fromId = normalizeNodeId(r.fromId);
  if (!fromId) return { value: null, field: 'fromId' };
  const toId = normalizeNodeId(r.toId);
  if (!toId || toId === fromId) return { value: null, field: 'toId' };
  const type = normalizeRelationshipType(r.type);
  if (!type) return { value: null, field: 'type' };
  return { value: { fromId, toId, type }, field: null };
}

export function relationshipFieldMessage(field: string): string {
  if (field === 'type') {
    return `type must be one of: ${RELATIONSHIP_TYPES.join(', ')}.`;
  }
  return `${field} must be a node id prefixed task:, note:, tag: or source: ` +
    `(non-empty suffix, no spaces; fromId and toId must differ).`;
}

function normalizeId(raw: unknown): string {
  if (typeof raw === 'string' && raw.trim()) return raw.trim().slice(0, 128);
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  return randomUUID();
}

/** ISO createdAt from an ISO string or epoch ms; falls back to `now`. */
function normalizeCreatedAt(raw: unknown, now: number): string {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return new Date(raw < 1e11 ? raw * 1000 : raw).toISOString();
  }
  if (typeof raw === 'string' && raw && !Number.isNaN(Date.parse(raw))) {
    return new Date(raw).toISOString();
  }
  return new Date(now).toISOString();
}

/** Normalize one stored/PUT relationship; null when from/to/type invalid. */
export function normalizeRelationship(
  raw: unknown,
  now: number = Date.now(),
): Relationship | null {
  const { value } = validateRelationshipInput(raw);
  if (!value) return null;
  const r = raw as Record<string, unknown>;
  return {
    id: normalizeId(r.id),
    ...value,
    createdAt: normalizeCreatedAt(r.createdAt, now),
  };
}

/**
 * Normalize a relationship list. Duplicate (from,to,type) edges collapse
 * (first wins); a reused id on a different edge gets a fresh id so no
 * edge is lost. `invalidIndex`/`invalidField` name the first bad entry.
 */
export function normalizeRelationships(
  raw: unknown[],
  now: number = Date.now(),
): {
  relationships: Relationship[];
  invalidIndex: number;
  invalidField: string | null;
} {
  const relationships: Relationship[] = [];
  const seenKeys = new Set<string>();
  const seenIds = new Set<string>();
  let invalidIndex = -1;
  let invalidField: string | null = null;
  raw.forEach((entry, i) => {
    const rel = normalizeRelationship(entry, now);
    if (!rel) {
      if (invalidIndex === -1) {
        invalidIndex = i;
        invalidField = validateRelationshipInput(entry).field;
      }
      return;
    }
    const key = relationshipKey(rel);
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    if (seenIds.has(rel.id)) rel.id = randomUUID();
    seenIds.add(rel.id);
    relationships.push(rel);
  });
  return { relationships, invalidIndex, invalidField };
}
