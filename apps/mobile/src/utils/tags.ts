import { SOURCE_TAG_COLORS, TAG_COLORS, TAG_COLOR_KEYS } from '../theme';
import type { TagColorKey } from '../theme';
import type { TagDef } from '../types';
import { normalizeTagName, parseStamp } from './tasks';

/**
 * Deterministic color for a tag with no registry entry (orphan task tag,
 * or a brand-new typed tag): source defaults above, else a stable hash
 * of the name into the palette — same name, same color, every device.
 */
export function defaultTagColorKey(name: string): TagColorKey {
  const source = SOURCE_TAG_COLORS[name];
  if (source) return source;
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return TAG_COLOR_KEYS[hash % TAG_COLOR_KEYS.length];
}

export function normalizeTagDef(raw: unknown): TagDef | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || !obj.id) return null;
  const name = normalizeTagName(obj.name);
  if (!name) return null;
  const color =
    typeof obj.color === 'string' && obj.color in TAG_COLORS
      ? (obj.color as TagColorKey)
      : defaultTagColorKey(name);
  const updatedAt = parseStamp(obj.updatedAt);
  return {
    id: obj.id,
    name,
    color,
    createdAt: parseStamp(obj.createdAt) || updatedAt,
    updatedAt,
  };
}

/** Alphabetical, so the Tags screen and the filter row are stable. */
export function sortTagDefs(tags: TagDef[]): TagDef[] {
  return [...tags].sort(
    (a, b) => a.name.localeCompare(b.name) || a.createdAt - b.createdAt,
  );
}

export function tagDefsSignature(tags: TagDef[]): string {
  return JSON.stringify(
    tags
      .map((tag) => [tag.id, tag.name, tag.color, tag.createdAt, tag.updatedAt])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  );
}

/** Registry color for a tag name; orphans use the deterministic default. */
export function tagColorHex(name: string, registry: TagDef[]): string {
  const def = registry.find((tag) => tag.name === name);
  return TAG_COLORS[def ? def.color : defaultTagColorKey(name)];
}

/** Union merge, last-write-wins per id by updatedAt (same rule as tasks). */
export function mergeById<T extends { id: string; updatedAt: number }>(local: T[], remote: T[]): T[] {
  const byId = new Map<string, T>();
  for (const item of local) byId.set(item.id, item);
  for (const item of remote) {
    const existing = byId.get(item.id);
    if (!existing || item.updatedAt >= existing.updatedAt) byId.set(item.id, item);
  }
  return [...byId.values()];
}
