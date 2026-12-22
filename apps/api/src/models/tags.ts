import { randomUUID } from 'crypto';

/**
 * Canonical tag registry shared by every surface: TagDef
 * {id,name,color,createdAt,updatedAt}; tasks carry tag names. Rules in the
 * normalizers below.
 */

export const TAG_COLORS = [
  'yellow',
  'green',
  'blue',
  'purple',
  'pink',
  'orange',
  'red',
  'teal',
  'gray',
] as const;

export type TagColor = (typeof TAG_COLORS)[number];

export const TAG_NAME_MAX = 40;
export const TAGS_MAX = 200;

export interface TagDef {
  id: string;
  /** Normalized tag name — the same string tasks carry in `tags`. */
  name: string;
  color: TagColor;
  /** Epoch milliseconds. */
  createdAt: number;
  /** Epoch milliseconds. */
  updatedAt: number;
}

/**
 * Normalize a tag name (registry entries and task tags alike): trim,
 * lowercase, strip leading `#`, whitespace -> `-`, max 40.
 */
export function normalizeTagName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .toLowerCase()
    .replace(/^#+/, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, TAG_NAME_MAX);
}

function normalizeId(raw: unknown): string {
  if (typeof raw === 'string' && raw.trim()) return raw.trim().slice(0, 128);
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  return randomUUID();
}

/** Epoch-ms timestamp; null when `raw` carries no usable time. */
function parseEpochMs(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    // Epoch seconds (pre-2001 in ms) -> ms.
    return raw < 1e11 ? Math.round(raw * 1000) : Math.round(raw);
  }
  if (typeof raw === 'string' && raw) {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

/** Colour key, or null when `raw` is not one of TAG_COLORS. */
function normalizeColor(raw: unknown): TagColor | null {
  if (typeof raw !== 'string') return null;
  const color = raw.trim().toLowerCase();
  return (TAG_COLORS as readonly string[]).includes(color)
    ? (color as TagColor)
    : null;
}

/**
 * Normalize one raw tag definition. Returns null when the name is empty
 * after normalization or the colour is not a TAG_COLORS key (callers decide:
 * PUT rejects, stored-data reads drop).
 */
export function normalizeTagDef(
  raw: unknown,
  now: number = Date.now(),
): TagDef | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const t = raw as Record<string, unknown>;
  const name = normalizeTagName(t.name);
  const color = normalizeColor(t.color);
  if (!name || !color) return null;
  const createdAt = parseEpochMs(t.createdAt ?? t.created_at) ?? now;
  const updatedAt = parseEpochMs(t.updatedAt ?? t.updated_at) ?? createdAt;
  return { id: normalizeId(t.id), name, color, createdAt, updatedAt };
}

/**
 * Normalize a tag registry; see module header for the rules. Pure.
 * `invalidIndex`/`invalidField` name the first invalid entry ('name' checked
 * before 'color'), or -1/null when all are valid.
 */
export function normalizeTagDefs(
  raw: unknown[],
  now: number = Date.now(),
): { tags: TagDef[]; invalidIndex: number; invalidField: string | null } {
  const tags: TagDef[] = [];
  let invalidIndex = -1;
  let invalidField: string | null = null;
  raw.forEach((entry, i) => {
    const tag = normalizeTagDef(entry, now);
    if (!tag) {
      if (invalidIndex === -1) {
        invalidIndex = i;
        const e =
          entry && typeof entry === 'object' && !Array.isArray(entry)
            ? (entry as Record<string, unknown>)
            : {};
        invalidField = normalizeTagName(e.name) ? 'color' : 'name';
      }
      return;
    }
    // Dedupe by id and by name: last write wins, first position kept. An entry
    // can match one slot by id and another by name; both collapse into the
    // earlier slot.
    const matchIndexes = tags
      .map((existing, idx) =>
        existing.id === tag.id || existing.name === tag.name ? idx : -1,
      )
      .filter((idx) => idx !== -1);
    if (!matchIndexes.length) {
      tags.push(tag);
      return;
    }
    tags[matchIndexes[0]] = tag;
    for (const idx of matchIndexes.slice(1).reverse()) tags.splice(idx, 1);
  });
  return { tags, invalidIndex, invalidField };
}

/** Fixed colours for the auto-tags integrations/webhooks attach. */
const SOURCE_TAG_COLORS: Record<string, TagColor> = {
  calendar: 'green',
  jira: 'blue',
  slack: 'purple',
  notion: 'gray',
  webhook: 'orange',
  github: 'teal',
  gitlab: 'orange',
  'needs-you': 'red',
  confluence: 'blue',
  outlook: 'blue',
};

/**
 * Default colour for a tag name: source tags get their fixed colour (above);
 * anything else is picked deterministically from TAG_COLORS by hashing the
 * normalized name, so every surface/server agrees.
 */
export function defaultColorForTag(name: string): TagColor {
  const normalized = normalizeTagName(name);
  const source = SOURCE_TAG_COLORS[normalized];
  if (source) return source;
  // FNV-1a hash — stable across runs/processes, unlike Math.random.
  let hash = 0x811c9dc5;
  for (let i = 0; i < normalized.length; i++) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return TAG_COLORS[(hash >>> 0) % TAG_COLORS.length];
}

/**
 * Ensure registry entries exist for `names` (auto-register): missing names
 * are appended with defaultColorForTag; existing entries are never removed
 * or recoloured.
 */
export function ensureTagDefs(
  existing: TagDef[],
  names: Iterable<string>,
  now: number = Date.now(),
): { tags: TagDef[]; changed: boolean } {
  const tags = [...existing];
  const known = new Set(tags.map((t) => t.name));
  let changed = false;
  for (const rawName of names) {
    if (tags.length >= TAGS_MAX) break;
    const name = normalizeTagName(rawName);
    if (!name || known.has(name)) continue;
    known.add(name);
    tags.push({
      id: randomUUID(),
      name,
      color: defaultColorForTag(name),
      createdAt: now,
      updatedAt: now,
    });
    changed = true;
  }
  return { tags, changed };
}

/**
 * Cascade a registry change onto task tag names, comparing previous vs new
 * registry by id (rename/delete; see below).
 */
export function cascadeTagDefsToTasks<T extends { tags: string[] }>(
  tasks: T[],
  previous: TagDef[],
  next: TagDef[],
): { tasks: T[]; changed: boolean } {
  const nextById = new Map(next.map((t) => [t.id, t]));
  const nextNames = new Set(next.map((t) => t.name));
  const renames = new Map<string, string>();
  const deleted = new Set<string>();
  for (const prev of previous) {
    const current = nextById.get(prev.id);
    if (current) {
      if (current.name !== prev.name) renames.set(prev.name, current.name);
    } else if (!nextNames.has(prev.name)) {
      deleted.add(prev.name);
    }
  }
  if (!renames.size && !deleted.size) return { tasks, changed: false };

  let changed = false;
  const out = tasks.map((task) => {
    const tags: string[] = [];
    for (const name of task.tags) {
      const renamed = renames.get(name);
      if (renamed === undefined && deleted.has(name)) continue;
      const finalName = renamed ?? name;
      if (!tags.includes(finalName)) tags.push(finalName);
    }
    if (
      tags.length === task.tags.length &&
      tags.every((name, i) => name === task.tags[i])
    ) {
      return task;
    }
    changed = true;
    return { ...task, tags };
  });
  return { tasks: out, changed };
}
