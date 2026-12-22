export interface Palette {
  bg: string;
  card: string;
  input: string;
  text: string;
  muted: string;
  faint: string;
  border: string;
  yellow: string;
  onYellow: string;
  chipOnBg: string;
  chipOnText: string;
  track: string;
  toggleOff: string;
  shadow: string;
  hover: string;
  raised: string;
}

// Fixed black / light-black / light-yellow theme (mirrors packages/shared).
export const COLORS: Palette = {
  bg: '#0A0A0A',
  card: '#171717',
  input: '#101010',
  text: '#FFFFFF',
  muted: 'rgba(255,255,255,0.60)',
  faint: 'rgba(255,255,255,0.40)',
  border: 'rgba(255,255,255,0.09)',
  yellow: '#F7D774',
  onYellow: '#0A0A0A',
  chipOnBg: 'rgba(247,215,116,0.16)',
  chipOnText: '#F7D774',
  track: 'rgba(255,255,255,0.12)',
  toggleOff: 'rgba(255,255,255,0.14)',
  shadow: '#0A0A0A',
  hover: 'rgba(255,255,255,0.055)',
  raised: '#262626',
};

export type TagColorKey =
  | 'yellow' | 'green' | 'blue' | 'purple' | 'pink'
  | 'orange' | 'red' | 'teal' | 'gray';

export const TAG_COLORS: Record<TagColorKey, string> = {
  yellow: '#F7D774',
  green: '#8FCB9B',
  blue: '#7FB3D5',
  purple: '#B39DDB',
  pink: '#F2A7C3',
  orange: '#F2B880',
  red: '#F28B82',
  teal: '#7FC8BC',
  gray: '#B8B8B8',
};

export const TAG_COLOR_KEYS = Object.keys(TAG_COLORS) as TagColorKey[];

/** Fixed colors for the auto-tags the server registers per source. */
export const SOURCE_TAG_COLORS: Record<string, TagColorKey> = {
  jira: 'blue',
  slack: 'purple',
  notion: 'gray',
  calendar: 'green',
  webhook: 'orange',
  github: 'teal',
  gitlab: 'orange',
  confluence: 'blue',
  outlook: 'blue',
  'needs-you': 'red',
};
