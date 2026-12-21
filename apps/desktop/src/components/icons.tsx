import type { ReactNode } from 'react';
import type { CalMode, View } from '../types';

export function ChevronIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

/** Small stroke icons for the sidebar nav rows (Notion-style, 16px). */
export function NavIcon({ view }: { view: View }) {
  const paths: Record<View, ReactNode> = {
    today: (
      <>
        <rect x="3" y="4.5" width="18" height="17" rx="2" />
        <path d="M3 9.5h18M8 2.5v4M16 2.5v4" />
        <path d="m9.5 15.5 2 2 3.5-4" />
      </>
    ),
    calendar: (
      <>
        <rect x="3" y="4.5" width="18" height="17" rx="2" />
        <path d="M3 9.5h18M8 2.5v4M16 2.5v4" />
        <path d="M7 13h.01M12 13h.01M17 13h.01M7 17h.01M12 17h.01M17 17h.01" strokeWidth="2.6" />
      </>
    ),
    notes: (
      <>
        <path d="M6 2.5h8L19.5 8v13.5h-13.5Z" />
        <path d="M13.5 2.5v6h6M9 13h6M9 17h6" />
      </>
    ),
    tags: (
      <>
        <path d="M3.5 12.5v-9h9l8 8-9 9Z" />
        <circle cx="8" cy="8" r="1.4" fill="currentColor" stroke="none" />
      </>
    ),
    graph: (
      <>
        <circle cx="6" cy="6" r="2.6" />
        <circle cx="18" cy="8" r="2.6" />
        <circle cx="10" cy="18" r="2.6" />
        <path d="m8.3 7 7.1.6M7.2 8.4l1.7 7M16.3 10.2l-4.2 5.6" />
      </>
    ),
    settings: (
      <>
        <circle cx="12" cy="12" r="3.2" />
        <path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1" />
      </>
    ),
  };
  return (
    <svg className="nav-icon" width="16" height="16" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true">
      {paths[view]}
    </svg>
  );
}

/** Day = one column, Week = seven columns. Symbol-only toggle icons. */
export function CalModeIcon({ mode }: { mode: CalMode }) {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4.5" width="18" height="17" rx="2" />
      <path d="M3 9.5h18M8 2.5v4M16 2.5v4" />
      {mode === 'day'
        ? <path d="M12 13v5" strokeWidth="2.6" />
        : <path d="M6.5 13v5M10.2 13v5M13.8 13v5M17.5 13v5" />}
    </svg>
  );
}

export function PinIcon({ filled }: { filled: boolean }) {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true">
      <path d="M12 17v5" />
      <path d="M9 3h6l-1 7 3 3H7l3-3Z" />
    </svg>
  );
}
