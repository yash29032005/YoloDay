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
// Yellow is the accent: primary actions, progress and selection only.
export const COLORS: Palette = {
  bg: '#0A0A0A',
  card: '#1C1C1C',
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

/** Semantic aliases for new code; same values as COLORS. */
export const COLOR = {
  background: COLORS.bg,
  surface: COLORS.card,
  surfaceRaised: COLORS.raised,
  input: COLORS.input,
  text: COLORS.text,
  textMuted: COLORS.muted,
  textFaint: COLORS.faint,
  border: COLORS.border,
  accent: COLORS.yellow,
  onAccent: COLORS.onYellow,
  // Tab bar is black-and-white only: white selected pill, black on it.
  tabSelected: COLORS.text,
  onTabSelected: COLORS.bg,
  accentSoft: COLORS.chipOnBg,
  accentBorder: 'rgba(247,215,116,0.35)',
  accentBorderStrong: 'rgba(247,215,116,0.45)',
  borderStrong: 'rgba(255,255,255,0.18)',
  success: '#30D158',
  // OAuth/integration success mark (mirrors api resultPage.ts).
  successRing: '#22C55E',
  successCheck: '#4ADE80',
  successSoft: 'rgba(34,197,94,0.12)',
  successHalo: 'rgba(34,197,94,0.06)',
  danger: '#B3261E',
  warning: '#FF9F0A',
  neutralDot: 'rgba(255,255,255,0.35)',
  scrim: 'rgba(0,0,0,0.72)',
  transparent: 'transparent',
} as const;

export const SPACING = {
  none: 0, xxs: 2, xs: 4, sm: 6, md: 8, lg: 10, xl: 12, xxl: 14,
  xxxl: 16, gutter: 18, huge: 20, giant: 24, mega: 28, colossal: 32,
} as const;

/** Minimal, Notion-like radii: barely-rounded rows, cards and buttons. */
export const RADII = {
  xs: 3, sm: 5, md: 6, lg: 7, xl: 8, xxl: 10, pill: 999,
} as const;

/**
 * Compact type scale: fontSize + matching lineHeight where text wraps.
 * Body sits at 13-14, screen titles cap at 22, captions at 10-11.
 * `display` (24) is reserved for the paywall price, not screen titles.
 */
export const TYPE = {
  caption: { fontSize: 10, lineHeight: 13 },
  small: { fontSize: 11, lineHeight: 14 },
  footnote: { fontSize: 12, lineHeight: 16 },
  bodySmall: { fontSize: 13, lineHeight: 17 },
  body: { fontSize: 14, lineHeight: 19 },
  bodyLarge: { fontSize: 15, lineHeight: 20 },
  heading: { fontSize: 15, lineHeight: 19 },
  titleSmall: { fontSize: 17, lineHeight: 21 },
  title: { fontSize: 20, lineHeight: 24 },
  titleLarge: { fontSize: 22, lineHeight: 26 },
  display: { fontSize: 24, lineHeight: 29 },
} as const;

export const FONT_WEIGHT = {
  regular: '400', medium: '500', semibold: '600', bold: '700', heavy: '800',
} as const;

export const BORDER_WIDTH = { hairline: 1, strong: 1.5, heavy: 2 } as const;

/** Minimum comfortable touch target (Material / WCAG guidance). */
export const TOUCH_TARGET = 48;

/**
 * Floor for compact rows/buttons: visuals may be smaller, but minHeight
 * plus hitSlop must keep the effective target at least this tall/wide.
 */
export const MIN_TOUCH_TARGET = 44;

/** Inline time-selector wheels in the task edit sheet. */
export const TIME_PICKER = {
  itemHeight: 36,
  visibleRows: 5,
  minuteStep: 5,
} as const;

/** Motion durations for later steps; keep interactions in 150-300ms. */
export const MOTION = { fast: 150, base: 220, slow: 300 } as const;

/**
 * Floating pill tab bar metrics. `clearance` is the bottom padding scroll
 * content needs so lists end above the bar; toasts sit above it too.
 */
export const TAB_BAR = {
  height: 68,
  padding: SPACING.md,
  gap: SPACING.sm,
  pillHeight: 52,
  circle: 52,
  minCircle: TOUCH_TARGET,
  minExpanded: 104,
  bottomGap: SPACING.xxxl,
  clearance: 128,
  toastBottom: 204,
  shadowRadius: 18,
  shadowOffsetY: 8,
} as const;

export const theme = {
  color: COLOR, spacing: SPACING, radii: RADII, type: TYPE,
  fontWeight: FONT_WEIGHT, borderWidth: BORDER_WIDTH,
  touchTarget: TOUCH_TARGET, motion: MOTION,
} as const;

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
