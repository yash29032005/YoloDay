/**
 * YoloDay shared theme — single source of truth for colours and typography.
 * Mobile (React Native), desktop (Tauri), and web (Astro) all use these
 * exact values. If a colour changes here, update the CSS variables in
 * apps/desktop/src/styles.css and apps/web/src/styles/global.css, and the
 * palette in apps/mobile/App.tsx, to match.
 */
export const colors = {
  black: '#0A0A0A',
  surface: '#1C1C1C',
  yellow: '#F7D774',
  white: '#FFFFFF',
} as const;

export const fontStack =
  "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";
