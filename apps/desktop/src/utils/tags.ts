import type { CSSProperties } from 'react';
import { TAG_COLORS, defaultTagColor, type TagDef } from '../api';

/** Hex for a tag name: registry colour, else the deterministic default. */
export function tagHex(name: string, byName: Map<string, TagDef>): string {
  return TAG_COLORS[byName.get(name)?.color ?? defaultTagColor(name)];
}

/** Subtle tinted chip colours from a palette hex (alpha-suffixed hex). */
export function tagChipStyle(hex: string, strong = false): CSSProperties {
  return {
    color: hex,
    background: `${hex}${strong ? '3D' : '1F'}`,
    borderColor: `${hex}${strong ? 'B3' : '59'}`,
  };
}
