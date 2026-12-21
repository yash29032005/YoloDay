import { useCallback, useEffect, useRef, useState } from 'react';
import duckPeek from './assets/duck-peek3.png';
import {
  ApiError,
  Countdown,
  Device,
  Integration,
  IntegrationOptions,
  NotionDatabase,
  Note,
  Provider,
  TAG_COLORS,
  TAG_COLOR_KEYS,
  TagColor,
  TagDef,
  Task,
  User,
  WEB_URL,
  WebhookStatus,
  addDaysKey,
  api,
  compareTasksByTime,
  countdownLabel,
  dateKey,
  defaultTagColor,
  formatTaskTime,
  getConnectionId,
  isLifetime,
  normalizeTagName,
  normalizeTags,
  normalizeTaskTime,
  parseCountdownsSnapshot,
  parseDateKey,
  parseNotesSnapshot,
  parseTagsSnapshot,
  parseUpdatedAt,
  parseTasksSnapshot,
  sortCountdowns,
  sortNotes,
  storage,
  todayKey,
  type CollectionSnapshot,
  type TasksSnapshot,
} from './api';
import {
  SCREENSAVER_DELAY_OPTIONS,
  SCREENSAVER_DISMISSED_EVENT,
  SCREENSAVER_READY_EVENT,
  SCREENSAVER_SHOWN_EVENT,
  SCREENSAVER_TASKS_EVENT,
  getSystemIdleMs,
  hideScreensaverWindow,
  loadScreensaverOverlayPrefs,
  openScreensaverSettings,
  saveScreensaverOverlayPrefs,
  showScreensaverWindow,
  type ScreensaverDelayMinutes,
} from './screensaver';
import ScreensaverOverlay from './ScreensaverOverlay';
import { isTauri, openExternal } from './external';
import { setWallpaper } from './wallpaper';

type View = 'today' | 'calendar' | 'notes' | 'tags' | 'settings';
type ToastKind = 'success' | 'error';
interface Toast { id: number; message: string; kind: ToastKind }
type Phase = 'loading' | 'login' | 'paywall' | 'ready';
type CalMode = 'day' | 'week';
/** Effective grid: Month is the Calendar page, not a Today toggle. */
type GridMode = CalMode | 'month';

// Settings > Integrations. Ids are the API provider slugs; the server list
// (GET /api/integrations) supplies connected/configured state per provider.
// `sync` marks providers with a real task sync; the rest are connect-only
// (Slack adds tasks via /yoloday instead) and must not show a fake Sync.
interface IntegrationDef {
  provider: string;
  name: string;
  hint: string;
  sync: boolean;
}
const INTEGRATION_DEFS: IntegrationDef[] = [
  { provider: 'google-calendar', name: 'Google Calendar', hint: 'Events into your day', sync: true },
  { provider: 'jira', name: 'Jira', hint: 'Tickets assigned to you', sync: true },
  { provider: 'slack', name: 'Slack', hint: '/yoloday in Slack adds tasks', sync: false },
  { provider: 'notion', name: 'Notion', hint: 'Database pages with a due date', sync: true },
  { provider: 'confluence', name: 'Confluence', hint: 'Connect-only for now', sync: false },
  { provider: 'github', name: 'GitHub', hint: 'Connect-only for now', sync: false },
  { provider: 'outlook', name: 'Outlook', hint: 'Connect-only for now', sync: false },
];

/**
 * Real brand mark drawn inline (no external assets or hotlinks): each
 * provider's glyph in its brand colours on a neutral dark tile.
 * Glyphs use a 24x24 grid (simple-icons style); GitHub is the
 * simple-icons path, the rest are faithful redraws of the brand marks
 * (multi-colour where the brand is multi-colour).
 */
function IntegrationMark({ def, size = 42 }: { def: IntegrationDef; size?: number }) {
  const glyph = (() => {
    switch (def.provider) {
      case 'google-calendar':
        // White calendar page, blue header, red/yellow binder rings,
        // blue "31" and a green corner fold (Google's four colours).
        return (
          <>
            <rect x="2" y="3" width="20" height="19" rx="3" fill="#FFFFFF" />
            <path d="M2 6a3 3 0 0 1 3-3h14a3 3 0 0 1 3 3v3H2Z" fill="#4285F4" />
            <rect x="6.4" y="1.4" width="2.2" height="4.4" rx="1.1" fill="#EA4335" />
            <rect x="15.4" y="1.4" width="2.2" height="4.4" rx="1.1" fill="#FBBC04" />
            <text x="11.2" y="19.6" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#4285F4">31</text>
            <path d="M16.8 22 22 16.8v2.2a3 3 0 0 1-3 3Z" fill="#34A853" />
          </>
        );
      case 'jira':
        // Layered blue chevrons forming the Jira diamond.
        return (
          <>
            <path d="M12 2.2 18 8.2h-2.8L12 5 8.8 8.2H6Z" fill="#4C9AFF" />
            <path d="M4.4 9.8h2.9L12 14.5l4.7-4.7h2.9L12 17.2Z" fill="#2684FF" />
            <path d="M8 18.2h2.2L12 20l1.8-1.8H16L12 22.2Z" fill="#0065FF" />
          </>
        );
      case 'slack': {
        // Four-colour pinwheel: a lozenge + dot per colour, rotated.
        const arm = (color: string, rotate: number) => (
          <g key={color} transform={`rotate(${rotate} 12 12)`} fill={color}>
            <rect x="6.6" y="2.4" width="4.4" height="7.6" rx="2.2" />
            <circle cx="14.4" cy="4.4" r="2.1" />
          </g>
        );
        return (
          <>
            {arm('#36C5F0', 0)}
            {arm('#2EB67D', 90)}
            {arm('#ECB22E', 180)}
            {arm('#E01E5A', 270)}
          </>
        );
      }
      case 'notion':
        // Black "N" on a white page.
        return (
          <>
            <rect x="3" y="2.4" width="18" height="19.2" rx="2.4" fill="#FFFFFF" />
            <path d="M17.2 2.4 21 6.2h-3.8Z" fill="#D9D9D9" />
            <path
              d="M7.4 17.6V6.6h2.7l4.1 6.3V6.6h2.7v11h-2.7l-4.1-6.3v6.3Z"
              fill="#111111"
            />
          </>
        );
      case 'confluence':
        // Two interlocking blue "C" arcs.
        return (
          <>
            <path
              d="M18.9 5.9A7.6 7.6 0 1 0 20.1 15"
              fill="none" stroke="#2684FF" strokeWidth="3.3" strokeLinecap="round"
            />
            <path
              d="M5.1 18.1A7.6 7.6 0 1 0 3.9 9"
              fill="none" stroke="#4C9AFF" strokeWidth="3.3" strokeLinecap="round"
            />
          </>
        );
      case 'github':
        // Octocat mark (simple-icons path), white on the dark tile.
        return (
          <path
            transform="translate(0.96 0.96) scale(0.92)"
            fill="#FFFFFF"
            d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12Z"
          />
        );
      case 'outlook':
        // Blue envelope with the "O" tile overlapping its left edge.
        return (
          <>
            <rect x="6.4" y="5.2" width="15.6" height="13.6" rx="2" fill="#28A8EA" />
            <path d="M6.4 7.2 14.2 13l7.8-5.8V7a1.8 1.8 0 0 0-1.8-1.8H8.2A1.8 1.8 0 0 0 6.4 7Z" fill="#0F6CBD" />
            <rect x="2" y="6.8" width="10.4" height="10.4" rx="2" fill="#0A5CAB" />
            <circle cx="7.2" cy="12" r="3" fill="none" stroke="#FFFFFF" strokeWidth="2" />
          </>
        );
      default:
        return <circle cx="12" cy="12" r="9" fill="none" stroke="#FFFFFF" strokeWidth="2" />;
    }
  })();
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" className="integration-mark">
      <rect x="1" y="1" width="38" height="38" rx="10" fill="#202020" stroke="rgba(255,255,255,0.14)" />
      <g transform="translate(8 8)">{glyph}</g>
    </svg>
  );
}

/** Monday of the week containing `key`. */
function mondayOf(key: string): string {
  const d = parseDateKey(key);
  const offset = (d.getDay() + 6) % 7;
  return addDaysKey(key, -offset);
}
function monthLabel(key: string): string {
  return parseDateKey(key).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
}
function dayLabel(key: string): string {
  return parseDateKey(key).toLocaleDateString('en-IN', {
    weekday: 'long', day: 'numeric', month: 'long',
  });
}

/** Hex for a tag name: registry colour, else the deterministic default. */
function tagHex(name: string, byName: Map<string, TagDef>): string {
  return TAG_COLORS[byName.get(name)?.color ?? defaultTagColor(name)];
}

/** Subtle tinted chip colours from a palette hex (alpha-suffixed hex). */
function tagChipStyle(hex: string, strong = false): React.CSSProperties {
  return {
    color: hex,
    background: `${hex}${strong ? '3D' : '1F'}`,
    borderColor: `${hex}${strong ? 'B3' : '59'}`,
  };
}

/**
 * Task detail: title/date/time/done plus tags. The add-task box stays
 * title-only; time and tags are set here by clicking the task. Chips are coloured from the
 * registry (deterministic default for unregistered names); suggestions
 * offer existing registry tags, and a brand-new typed tag is registered
 * by the parent on save.
 */
function TaskDetailModal({ task, tagDefs, onClose, onSave, onDelete }: {
  task: Task;
  tagDefs: TagDef[];
  onClose: () => void;
  onSave: (patch: Partial<Task>) => void;
  onDelete: () => void;
}) {
  const [title, setTitle] = useState(task.title);
  const [date, setDate] = useState(task.date);
  // '' = all-day (saved as time: null); otherwise native "HH:mm".
  const [time, setTime] = useState(task.time ?? '');
  const [done, setDone] = useState(task.done);
  const [tags, setTags] = useState<string[]>(task.tags);
  const [tagDraft, setTagDraft] = useState('');
  const byName = new Map(tagDefs.map((def) => [def.name, def]));
  // Commas separate tags; spaces inside a name become '-' (normalizeTags).
  const draftTags = () => tagDraft.split(',').map(normalizeTagName).filter(Boolean);
  const addTag = () => {
    setTags((prev) => normalizeTags([...prev, ...draftTags()]));
    setTagDraft('');
  };
  const suggestions = tagDefs.filter((def) => !tags.includes(def.name));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Task details"
        onClick={(e) => e.stopPropagation()}>
        <input className="modal-title" value={title} autoFocus
          onChange={(e) => setTitle(e.target.value)} placeholder="Task title" />
        <label className="modal-row">
          <span>Date</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <div className="modal-row">
          <span>Time</span>
          <span className="modal-time">
            {!time && <span className="muted small">All day</span>}
            <input type="time" value={time} aria-label="Task time"
              onChange={(e) => setTime(e.target.value)} />
            {time && (
              <button type="button" className="modal-clear"
                onClick={() => setTime('')}>Clear</button>
            )}
          </span>
        </div>
        <label className="modal-row modal-check">
          <span>Done</span>
          <input type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} />
        </label>
        <div className="modal-tags-block">
          <div className="modal-row modal-tags-row">
            <span>Tags</span>
            <div className="tag-editor">
              {tags.map((tag) => (
                <span key={tag} className="tag-chip" style={tagChipStyle(tagHex(tag, byName))}>
                  <span className="tag-dot" style={{ background: tagHex(tag, byName) }} />
                  {tag}
                  <button type="button" aria-label={`Remove tag ${tag}`}
                    onClick={() => setTags(tags.filter((t) => t !== tag))}>×</button>
                </span>
              ))}
              <input value={tagDraft} placeholder="Add tag" maxLength={40}
                onChange={(e) => setTagDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTag(); }
                }}
                onBlur={addTag} />
            </div>
          </div>
          {suggestions.length > 0 && (
            <div className="tag-suggestions">
              {suggestions.map((def) => (
                <button key={def.id} type="button" className="tag-suggest-chip"
                  style={tagChipStyle(TAG_COLORS[def.color])}
                  onClick={() => setTags((prev) => normalizeTags([...prev, def.name]))}>
                  + {def.name}
                </button>
              ))}
            </div>
          )}
        </div>
        {task.source && (
          <p className="muted small" title={task.externalId || undefined}>From {task.source}</p>
        )}
        <div className="modal-actions">
          <button className="btn-danger" onClick={onDelete}>Delete</button>
          <span className="modal-actions-right">
            <button className="connect" onClick={onClose}>Cancel</button>
            <button className="add-btn" disabled={!title.trim() || !date}
              onClick={() => onSave({
                title: title.trim(), date, done,
                time: normalizeTaskTime(time),
                tags: normalizeTags([...tags, ...draftTags()]),
              })}>Save</button>
          </span>
        </div>
      </div>
    </div>
  );
}

/** Custom tooltip: native `title` tooltips don't show in Tauri/WebKitGTK,
 *  so render our own fixed-position bubble on hover, focus and click.
 *  Fixed positioning avoids clipping by card overflow; the bubble is
 *  clamped inside the viewport and flips below the icon near the top. */
function InfoTip({ text }: { text: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; below: boolean } | null>(null);

  const show = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const width = Math.min(260, window.innerWidth - 16);
    const left = Math.max(8, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - 8));
    const below = rect.top < 110;
    setPos({ left, top: below ? rect.bottom + 8 : rect.top - 8, below });
  }, []);
  const hide = useCallback(() => setPos(null), []);

  useEffect(() => {
    if (!pos) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') hide(); };
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [pos, hide]);

  return (
    <>
      <button
        ref={ref}
        type="button"
        className="info-tip"
        aria-label={text}
        aria-expanded={pos !== null}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        onClick={(e) => { e.stopPropagation(); if (pos) hide(); else show(); }}
      >
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
          <circle cx="12" cy="8" r="1" fill="currentColor" stroke="none" />
          <path d="M12 11v6" />
        </svg>
      </button>
      {pos && (
        <span
          role="tooltip"
          className="info-tip-bubble"
          style={{
            left: pos.left,
            top: pos.top,
            transform: pos.below ? 'none' : 'translateY(-100%)',
          }}
        >
          {text}
        </span>
      )}
    </>
  );
}

/** Slim done/total bar; the fill animates (CSS width transition)
 *  whenever a task is checked/unchecked or the range changes.
 *  With 0 tasks it renders as a dim empty track (no layout jump). */
function ProgressBar({ done, total, className = '' }: {
  done: number; total: number; className?: string;
}) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <div className={`progress${total === 0 ? ' progress-empty' : ''} ${className}`}
      role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}
      aria-label={`${done} of ${total} done`} title={`${done}/${total} done`}>
      <span className="progress-fill" style={{ width: `${pct}%` }} />
    </div>
  );
}

function ChevronIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

/** Small stroke icons for the sidebar nav rows (Notion-style, 16px). */
function NavIcon({ view }: { view: View }) {
  const paths: Record<View, React.ReactNode> = {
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
function CalModeIcon({ mode }: { mode: CalMode }) {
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

function PinIcon({ filled }: { filled: boolean }) {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true">
      <path d="M12 17v5" />
      <path d="M9 3h6l-1 7 3 3H7l3-3Z" />
    </svg>
  );
}

function newId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** 1-2 letter tile initials for a note in the expanded sidebar. */
function noteInitials(note: Note): string {
  const text = (note.title || note.body || 'Untitled').trim();
  return text.split(/\s+/).slice(0, 2)
    .map((w) => w[0]?.toUpperCase()).join('') || 'N';
}

/** Deterministic subtle tint for a note card, from the tag palette. */
function noteTint(note: Note): string {
  let hash = 0;
  for (const ch of note.id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return TAG_COLORS[TAG_COLOR_KEYS[hash % TAG_COLOR_KEYS.length]];
}

/** Preview lines by content length, so cards vary in height. */
function notePreviewLines(note: Note): number {
  const len = note.body.trim().length;
  return len > 220 ? 7 : len > 120 ? 5 : len > 45 ? 3 : 2;
}

function shortDate(key: string): string {
  return parseDateKey(key).toLocaleDateString('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric',
  });
}

interface NoteDraft { title: string; body: string; date: string | null; pinned: boolean }

/** Note editor: same modal pattern as TaskDetailModal. */
function NoteModal({ note, onClose, onSave, onDelete }: {
  note: Note | null;
  onClose: () => void;
  onSave: (draft: NoteDraft) => void;
  onDelete?: () => void;
}) {
  const [title, setTitle] = useState(note?.title ?? '');
  const [body, setBody] = useState(note?.body ?? '');
  const [date, setDate] = useState(note?.date ?? '');
  const [pinned, setPinned] = useState(note?.pinned ?? false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={note ? 'Edit note' : 'New note'}
        onClick={(e) => e.stopPropagation()}>
        <input className="modal-title" value={title} autoFocus maxLength={200}
          onChange={(e) => setTitle(e.target.value)} placeholder="Title" />
        <textarea className="modal-body" value={body} rows={5} maxLength={10000}
          onChange={(e) => setBody(e.target.value)} placeholder="Note" />
        <label className="modal-row">
          <span title="Optional">Date</span>
          <span className="modal-date">
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            {date && (
              <button type="button" className="btn-danger" onClick={() => setDate('')}>Clear</button>
            )}
          </span>
        </label>
        <label className="modal-row modal-check">
          <span>Pinned</span>
          <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
        </label>
        <div className="modal-actions">
          {onDelete
            ? <button className="btn-danger" onClick={onDelete}>Delete</button>
            : <span />}
          <span className="modal-actions-right">
            <button className="connect" onClick={onClose}>Cancel</button>
            <button className="add-btn" disabled={!title.trim() && !body.trim()}
              onClick={() => onSave({
                title: title.trim(), body: body.trim(), date: date || null, pinned,
              })}>Save</button>
          </span>
        </div>
      </div>
    </div>
  );
}

interface CountdownDraft { title: string; targetDate: string }

/** Countdown editor: same modal pattern as TaskDetailModal. */
function CountdownModal({ countdown, onClose, onSave, onDelete }: {
  countdown: Countdown | null;
  onClose: () => void;
  onSave: (draft: CountdownDraft) => void;
  onDelete?: () => void;
}) {
  const [title, setTitle] = useState(countdown?.title ?? '');
  const [date, setDate] = useState(countdown?.targetDate ?? todayKey());
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true"
        aria-label={countdown ? 'Edit countdown' : 'New countdown'}
        onClick={(e) => e.stopPropagation()}>
        <input className="modal-title" value={title} autoFocus maxLength={200}
          onChange={(e) => setTitle(e.target.value)} placeholder="Title" />
        <label className="modal-row">
          <span>Date</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <div className="modal-actions">
          {onDelete
            ? <button className="btn-danger" onClick={onDelete}>Delete</button>
            : <span />}
          <span className="modal-actions-right">
            <button className="connect" onClick={onClose}>Cancel</button>
            <button className="add-btn" disabled={!title.trim() || !date}
              onClick={() => onSave({ title: title.trim(), targetDate: date })}>Save</button>
          </span>
        </div>
      </div>
    </div>
  );
}

/**
 * Whole-list sync for notes/countdowns/tags, mirroring the task sync in App:
 * localStorage cache, load on sign-in, debounced push stamped with the
 * edit time, conflict adopts the server list, realtime snapshots
 * apply unless they are our own echo or local edits are still unsynced.
 */
function useSyncedCollection<T>(opts: {
  /** Singular label for toasts, e.g. "Note". */
  label: string;
  initial: T[];
  getCachedUpdatedAt: () => number | null;
  setCachedUpdatedAt: (updatedAt: number | null) => void;
  persist: (items: T[]) => void;
  pull: (token: string) => Promise<CollectionSnapshot<T>>;
  push: (token: string, items: T[], updatedAtMs: number) => Promise<CollectionSnapshot<T>>;
  itemUpdatedAt: (item: T) => number;
  token: string | null;
  phase: Phase;
  onAuthError: () => void;
  onError: (message: string) => void;
}) {
  const [items, setItems] = useState<T[]>(opts.initial);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const tokenRef = useRef(opts.token);
  tokenRef.current = opts.token;
  const phaseRef = useRef(opts.phase);
  phaseRef.current = opts.phase;
  const optsRef = useRef(opts);
  optsRef.current = opts;

  const lastUpdatedAt = useRef<number | null>(opts.getCachedUpdatedAt());
  const remoteSignature = useRef<string | null>(null);
  const lastSignature = useRef(JSON.stringify(opts.initial));
  const dirty = useRef(false);
  const editVersion = useRef(0);
  const hydrated = useRef(false);
  const sessionFor = useRef<string | null>(null);
  const pushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pushInFlight = useRef(false);
  const pullInFlight = useRef<Promise<void> | null>(null);
  const pullQueued = useRef(false);
  const pendingRemote = useRef(false);
  const errorToasted = useRef(false);
  const suppressPersist = useRef(false);
  // Client edit timestamp sent as the push updatedAt (last-write-wins):
  // an intervening newer write on another device then conflicts instead
  // of being silently overwritten by a late push.
  const lastEditAt = useRef(
    opts.initial.reduce((max, item) => Math.max(max, opts.itemUpdatedAt(item)), 0),
  );

  const recordUpdatedAt = useCallback((updatedAt: number | null) => {
    if (updatedAt == null) return;
    if (lastUpdatedAt.current == null || updatedAt > lastUpdatedAt.current) {
      lastUpdatedAt.current = updatedAt;
      optsRef.current.setCachedUpdatedAt(updatedAt);
    }
  }, []);

  const adopt = useCallback((next: T[]) => {
    const signature = JSON.stringify(next);
    if (signature === JSON.stringify(itemsRef.current)) return;
    remoteSignature.current = signature;
    optsRef.current.persist(next);
    setItems(next);
  }, []);

  // Apply a server snapshot. False when stale or deferred (unsynced edits).
  const applySnapshot = useCallback(
    (snapshot: CollectionSnapshot<T>): boolean => {
      if (!snapshot.itemsIncluded) return false;
      if (
        snapshot.updatedAt != null &&
        lastUpdatedAt.current != null &&
        snapshot.updatedAt <= lastUpdatedAt.current
      ) {
        return false;
      }
      if (dirty.current) {
        pendingRemote.current = true;
        return false;
      }
      recordUpdatedAt(snapshot.updatedAt);
      adopt(snapshot.items);
      return true;
    },
    [adopt, recordUpdatedAt],
  );

  const pull = useCallback(async (): Promise<void> => {
    if (pullInFlight.current) {
      pullQueued.current = true;
      return pullInFlight.current;
    }
    const run = (async () => {
      do {
        pullQueued.current = false;
        const currentToken = tokenRef.current;
        if (!currentToken || phaseRef.current !== 'ready' || !hydrated.current) return;
        try {
          const snapshot = await optsRef.current.pull(currentToken);
          if (tokenRef.current !== currentToken) return;
          if (
            snapshot.items.length === 0 &&
            itemsRef.current.length > 0 &&
            lastUpdatedAt.current == null &&
            !dirty.current
          ) {
            dirty.current = true;
            await pushNowRef.current();
          } else {
            applySnapshot(snapshot);
          }
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) optsRef.current.onAuthError();
          // Offline: cache stays; the fallback poll retries.
        }
      } while (pullQueued.current);
    })();
    pullInFlight.current = run;
    try {
      await run;
    } finally {
      if (pullInFlight.current === run) pullInFlight.current = null;
    }
  }, [applySnapshot]);

  const pushNow = useCallback(async (): Promise<boolean> => {
    const currentToken = tokenRef.current;
    if (!currentToken || phaseRef.current !== 'ready' || !dirty.current) return false;
    if (pushInFlight.current) return false;
    pushInFlight.current = true;
    try {
      while (dirty.current) {
        const versionAtStart = editVersion.current;
        const snapshot = await optsRef.current.push(
          currentToken,
          itemsRef.current,
          Math.max(lastEditAt.current || Date.now(), (lastUpdatedAt.current ?? 0) + 1),
        );
        if (tokenRef.current !== currentToken) return false;
        recordUpdatedAt(snapshot.updatedAt);
        if (snapshot.conflict) {
          if (editVersion.current !== versionAtStart) continue; // re-push newer edits on the new base
          dirty.current = false;
          if (snapshot.itemsIncluded) adopt(snapshot.items);
          else void pull();
          optsRef.current.onError(
            `${optsRef.current.label} updated elsewhere.`,
          );
        } else if (editVersion.current === versionAtStart) {
          dirty.current = false;
          if (snapshot.itemsIncluded) adopt(snapshot.items);
        }
      }
      errorToasted.current = false;
      if (pendingRemote.current) {
        pendingRemote.current = false;
        void pull();
      }
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        optsRef.current.onAuthError();
      } else if (!errorToasted.current) {
        errorToasted.current = true;
        optsRef.current.onError(
          `${optsRef.current.label}s sync failed. Saved locally.`,
        );
      }
      return false;
    } finally {
      pushInFlight.current = false;
    }
  }, [adopt, pull, recordUpdatedAt]);
  const pushNowRef = useRef(pushNow);
  pushNowRef.current = pushNow;

  // Load on sign-in (once per token). Server wins when it has items or a
  // newer empty list; a never-synced local cache seeds the server.
  useEffect(() => {
    if (opts.phase !== 'ready' || !opts.token) return;
    if (sessionFor.current === opts.token) return;
    sessionFor.current = opts.token;
    const currentToken = opts.token;
    (async () => {
      try {
        const snapshot = await optsRef.current.pull(currentToken);
        if (tokenRef.current !== currentToken) return;
        const lastKnown = lastUpdatedAt.current;
        const local = itemsRef.current;
        if (
          snapshot.itemsIncluded &&
          snapshot.updatedAt != null &&
          lastKnown != null &&
          snapshot.updatedAt <= lastKnown &&
          local.length > 0 &&
          JSON.stringify(local) !== JSON.stringify(snapshot.items)
        ) {
          // Unsynced local edits from before a restart: push them; the
          // conflict check protects anything newer on the server.
          dirty.current = true;
          await pushNowRef.current();
        } else if (
          snapshot.items.length > 0 ||
          (snapshot.updatedAt != null && lastKnown != null && snapshot.updatedAt > lastKnown)
        ) {
          applySnapshot(snapshot);
        } else if (local.length > 0) {
          dirty.current = true;
          await pushNowRef.current();
        } else {
          recordUpdatedAt(snapshot.updatedAt);
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          optsRef.current.onAuthError();
        } else if (itemsRef.current.length === 0) {
          optsRef.current.onError(
            `Couldn't load ${optsRef.current.label.toLowerCase()}s.`,
          );
        }
        // Offline with a cache: it stays; poll pulls/seeds later.
      } finally {
        if (tokenRef.current === currentToken) {
          hydrated.current = true;
          if (dirty.current) void pushNowRef.current();
        }
      }
    })();
  }, [opts.phase, opts.token, applySnapshot, recordUpdatedAt]);

  // Persist locally + debounced push, like tasks.
  useEffect(() => {
    const signature = JSON.stringify(items);
    if (suppressPersist.current && items.length === 0) {
      suppressPersist.current = false;
      lastSignature.current = signature;
      return;
    }
    optsRef.current.persist(items);
    if (remoteSignature.current !== null && signature === remoteSignature.current) {
      remoteSignature.current = null;
      lastSignature.current = signature;
      return;
    }
    remoteSignature.current = null;
    if (signature === lastSignature.current) return;
    lastSignature.current = signature;
    editVersion.current += 1;
    lastEditAt.current = Date.now();
    dirty.current = true;
    if (opts.phase !== 'ready' || !opts.token || !hydrated.current) return;
    if (pushTimer.current) clearTimeout(pushTimer.current);
    pushTimer.current = setTimeout(() => void pushNowRef.current(), 300);
  }, [items, opts.phase, opts.token]);

  const applyRemote = useCallback(
    (snapshot: CollectionSnapshot<T> | null) => {
      if (!snapshot || !hydrated.current) return;
      if (
        snapshot.originConnectionId
          ? snapshot.originConnectionId === getConnectionId()
          : snapshot.originDeviceId === storage.getDeviceId()
      ) {
        recordUpdatedAt(snapshot.updatedAt); // our own echo
        return;
      }
      if (snapshot.itemsIncluded) applySnapshot(snapshot);
      else void pull();
    },
    [applySnapshot, pull, recordUpdatedAt],
  );

  const syncNow = useCallback(() => {
    if (!hydrated.current) return;
    if (dirty.current) void pushNowRef.current();
    else void pull();
  }, [pull]);

  const clear = useCallback(() => {
    if (pushTimer.current) clearTimeout(pushTimer.current);
    dirty.current = false;
    pendingRemote.current = false;
    remoteSignature.current = null;
    lastUpdatedAt.current = null;
    hydrated.current = false;
    sessionFor.current = null;
    errorToasted.current = false;
    lastEditAt.current = 0;
    editVersion.current += 1;
    suppressPersist.current = true;
    lastSignature.current = '[]';
    setItems([]);
  }, []);

  const knownUpdatedAt = useCallback(() => lastUpdatedAt.current, []);

  return { items, setItems, applyRemote, pull, syncNow, clear, knownUpdatedAt };
}

const PRICE = '₹99';

export default function App() {
  const [phase, setPhase] = useState<Phase>('loading');
  const [user, setUser] = useState<User | null>(() => storage.getUser());
  const [token, setToken] = useState<string | null>(() => storage.getToken());
  const [view, setView] = useState<View>('today');
  // VSCode-style sidebar tree: Notes/Tags expand to child rows.
  // Collapsed by default; the choice is remembered per install.
  const [sideExpanded, setSideExpanded] = useState<{ notes: boolean; tags: boolean }>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('yoloday.sidebarExpanded') || '{}');
      return { notes: raw?.notes === true, tags: raw?.tags === true };
    } catch {
      return { notes: false, tags: false };
    }
  });
  const toggleSideExpanded = (key: 'notes' | 'tags') => {
    const next = { ...sideExpanded, [key]: !sideExpanded[key] };
    setSideExpanded(next);
    try {
      localStorage.setItem('yoloday.sidebarExpanded', JSON.stringify(next));
    } catch {
      // Expansion just won't be remembered on this install.
    }
  };
  const [tasks, setTasks] = useState<Task[]>(() => storage.getTasks());
  const [draft, setDraft] = useState('');
  // Bottom-right toasts for manual actions only (Sync now, profile save,
  // wallpaper set, …). Background/realtime sync never toasts.
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);
  const toastTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const dismissToast = useCallback((id: number) => {
    const timer = toastTimers.current.get(id);
    if (timer) clearTimeout(timer);
    toastTimers.current.delete(id);
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);
  const showToast = useCallback((message: string, kind: ToastKind = 'success') => {
    const id = ++toastId.current;
    // Dedupe repeats, cap the stack at 3, auto-dismiss after ~3s.
    setToasts((prev) => [
      ...prev.filter((t) => !(t.message === message && t.kind === kind)),
      { id, message, kind },
    ].slice(-3));
    toastTimers.current.set(id, setTimeout(() => dismissToast(id), 3000));
  }, [dismissToast]);
  useEffect(() => () => {
    toastTimers.current.forEach((timer) => clearTimeout(timer));
  }, []);
  // Calendar task UI: Day (default, today) / Week icons; Month = Calendar page.
  const [calMode, setCalMode] = useState<CalMode>('day');
  const [anchor, setAnchor] = useState<string>(() => todayKey());
  const [navDir, setNavDir] = useState(0);
  const [addingDate, setAddingDate] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  // Tag filter for the calendar views (null = All).
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  // Tags view: create form, inline rename, recolour row, delete target.
  const [newTagName, setNewTagName] = useState('');
  const [newTagColor, setNewTagColor] = useState<TagColor>('yellow');
  const [renamingTagId, setRenamingTagId] = useState<string | null>(null);
  const [renameTagDraft, setRenameTagDraft] = useState('');
  const [recolorTagId, setRecolorTagId] = useState<string | null>(null);
  const [deleteTagTarget, setDeleteTagTarget] = useState<TagDef | null>(null);
  // Notes view editors: null closed; { note: null } = new note.
  const [noteEditor, setNoteEditor] = useState<{ note: Note | null } | null>(null);
  const [countdownEditor, setCountdownEditor] =
    useState<{ countdown: Countdown | null } | null>(null);
  // Notes/countdowns sync hooks are created after logout (they need it);
  // logout clears them through this ref.
  const clearCollectionsRef = useRef<() => void>(() => {});
  const [dragOver, setDragOver] = useState<string | null>(null);
  // Settings: profile page (edit + connected devices) + integrations.
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileName, setProfileName] = useState('');
  const [profileAvatar, setProfileAvatar] = useState('');
  const [profileBusy, setProfileBusy] = useState(false);
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [devicesError, setDevicesError] = useState('');
  const [deviceBusy, setDeviceBusy] = useState('');
  const [disconnectDeviceTarget, setDisconnectDeviceTarget] =
    useState<Device | null>(null);
  const [integrations, setIntegrations] = useState<Integration[] | null>(null);
  const [integrationsError, setIntegrationsError] = useState('');
  const [integrationBusy, setIntegrationBusy] = useState('');
  const [pendingIntegration, setPendingIntegration] = useState<string | null>(null);
  const [slackLinkCode, setSlackLinkCode] = useState('');
  const [notionDatabases, setNotionDatabases] = useState<NotionDatabase[] | null>(null);
  const [notionDbError, setNotionDbError] = useState('');
  const [unconfigured, setUnconfigured] = useState<string[]>([]);
  // Integrations grid -> detail sub-view (provider slug, null = grid).
  const [selectedIntegration, setSelectedIntegration] = useState<string | null>(null);
  const [disconnectTarget, setDisconnectTarget] = useState<string | null>(null);
  const [optionsBusy, setOptionsBusy] = useState('');
  // Text-option drafts keyed `${provider}:${field}` so the 5s status poll
  // never clobbers typing; saved on blur, then the draft is dropped.
  const [optionTextDrafts, setOptionTextDrafts] = useState<Record<string, string>>({});
  // Settings: generic webhook. The full URL exists only right after
  // create/rotate (server stores a hash) — kept in memory, never persisted.
  const [webhook, setWebhook] = useState<WebhookStatus | null>(null);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookBusy, setWebhookBusy] = useState('');
  // Settings > Advanced: webhook row and its developer details both
  // start collapsed so Settings stays uncluttered.
  const [webhookOpen, setWebhookOpen] = useState(false);
  const [webhookDetailsOpen, setWebhookDetailsOpen] = useState(false);
  const [webhookConfirm, setWebhookConfirm] = useState<'rotate' | 'revoke' | null>(null);
  const [syncStatus, setSyncStatus] = useState('');
  const [deviceConflict, setDeviceConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  // Desktop wallpaper (Settings). Persisted per install; auto-updates below.
  const [wallpaperOn, setWallpaperOn] = useState(
    () => localStorage.getItem('yoloday.wallpaper') === '1',
  );
  const [wallpaperBusy, setWallpaperBusy] = useState(false);
  // In-app YoloDay screensaver overlay (Settings). Prefs persist per install;
  // the idle watcher below shows the fullscreen overlay window. GNOME's own
  // lock toggle/delay are NOT duplicated here — they stay in GNOME Settings,
  // reachable via the open-settings button.
  const [overlayPrefs, setOverlayPrefs] = useState(loadScreensaverOverlayPrefs);
  const [idleSource, setIdleSource] = useState<'system' | 'app' | null>(null);
  const [browserOverlayOpen, setBrowserOverlayOpen] = useState(false);
  const [lockSettingsBusy, setLockSettingsBusy] = useState(false);

  // Login form state: sign-in, create-account, verification-code, and
  // forgot-password are separate screens linked to each other (no tabs).
  const [authScreen, setAuthScreen] = useState<
    'signin' | 'create' | 'signup-code' | 'forgot' | 'forgot-sent'
  >('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [authError, setAuthError] = useState('');
  const [authNotice, setAuthNotice] = useState('');
  // Browser sign-in: provider whose session we're polling, + its URL (reopen).
  const [waitingProvider, setWaitingProvider] = useState<Provider | null>(null);
  const [waitingUrl, setWaitingUrl] = useState('');
  const pollGeneration = useRef(0);

  const today = new Date().toLocaleDateString('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  const bootstrapped = useRef(false);
  const sessionStartedFor = useRef<string | null>(null);
  const hydrated = useRef(false);
  const pushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  // --- Realtime sync state ---------------------------------------------------
  // Server timestamp of the newest task state we applied or pushed; remote
  // states at or before it are stale/echoes and ignored (last-write-wins).
  const lastRemoteUpdatedAt = useRef<number | null>(storage.getTasksUpdatedAt());
  // Signature of a remote state we just applied, so the tasks effect does
  // not push it straight back. Signature-based (not a boolean) so a local
  // edit landing before the effect runs is still treated as a local edit.
  const remoteApplySignature = useRef<string | null>(null);
  const lastTasksSignature = useRef(JSON.stringify(tasks));
  // Unsynced local edits exist. While dirty, remote states are deferred
  // (never clobber offline edits); the pending push is the later write.
  const dirty = useRef(false);
  const localEditVersion = useRef(0);
  const pushInFlight = useRef(false);
  const pullInFlight = useRef<Promise<void> | null>(null);
  const pullQueued = useRef(false);
  const pendingRemote = useRef(false);

  const logout = useCallback(() => {
    pollGeneration.current += 1;
    setWaitingProvider(null);
    setWaitingUrl('');
    setPassword('');
    setCode('');
    setAuthScreen('signin');
    storage.clearSession();
    clearCollectionsRef.current();
    setNoteEditor(null);
    setCountdownEditor(null);
    setTagFilter(null);
    setNewTagName('');
    setRenamingTagId(null);
    setRecolorTagId(null);
    setDeleteTagTarget(null);
    // The one-time webhook URL must not survive into the next account.
    setWebhook(null);
    setWebhookUrl('');
    setWebhookOpen(false);
    setWebhookDetailsOpen(false);
    setWebhookConfirm(null);
    setSelectedIntegration(null);
    setProfileOpen(false);
    setDevices(null);
    setDevicesError('');
    setDisconnectDeviceTarget(null);
    setDisconnectTarget(null);
    setOptionTextDrafts({});
    setIntegrations(null);
    setView('today');
    setToken(null);
    setUser(null);
    setDeviceConflict(false);
    hydrated.current = false;
    sessionStartedFor.current = null;
    // Realtime/poll effects clean up on phase/token change; reset their
    // bookkeeping so the next account starts clean.
    if (pushTimer.current) clearTimeout(pushTimer.current);
    dirty.current = false;
    pendingRemote.current = false;
    remoteApplySignature.current = null;
    lastRemoteUpdatedAt.current = null;
    setSyncStatus('');
    toastTimers.current.forEach((timer) => clearTimeout(timer));
    toastTimers.current.clear();
    setToasts([]);
    setPhase('login');
  }, []);

  // Notes + countdowns + tags: same sync pattern as tasks (see hook above).
  const [initialNotes] = useState(storage.getNotes);
  const [initialCountdowns] = useState(storage.getCountdowns);
  const [initialTags] = useState(storage.getTags);
  const notesSync = useSyncedCollection<Note>({
    label: 'Note',
    initial: initialNotes,
    getCachedUpdatedAt: storage.getNotesUpdatedAt,
    setCachedUpdatedAt: storage.setNotesUpdatedAt,
    persist: storage.setNotes,
    pull: api.pullNotes,
    push: api.pushNotes,
    itemUpdatedAt: (note) => note.updatedAt,
    token,
    phase,
    onAuthError: logout,
    onError: (message) => showToast(message, 'error'),
  });
  const countdownsSync = useSyncedCollection<Countdown>({
    label: 'Countdown',
    initial: initialCountdowns,
    getCachedUpdatedAt: storage.getCountdownsUpdatedAt,
    setCachedUpdatedAt: storage.setCountdownsUpdatedAt,
    persist: storage.setCountdowns,
    pull: api.pullCountdowns,
    push: api.pushCountdowns,
    itemUpdatedAt: (countdown) => countdown.updatedAt,
    token,
    phase,
    onAuthError: logout,
    onError: (message) => showToast(message, 'error'),
  });
  const tagsSync = useSyncedCollection<TagDef>({
    label: 'Tag',
    initial: initialTags,
    getCachedUpdatedAt: storage.getTagsUpdatedAt,
    setCachedUpdatedAt: storage.setTagsUpdatedAt,
    persist: storage.setTags,
    pull: api.pullTags,
    push: api.pushTags,
    itemUpdatedAt: (tag) => tag.updatedAt,
    token,
    phase,
    onAuthError: logout,
    onError: (message) => showToast(message, 'error'),
  });
  const notes = notesSync.items;
  const countdowns = countdownsSync.items;
  const tagDefs = tagsSync.items;
  const notesRef = useRef(notes);
  notesRef.current = notes;
  const countdownsRef = useRef(countdowns);
  countdownsRef.current = countdowns;
  clearCollectionsRef.current = () => {
    notesSync.clear();
    countdownsSync.clear();
    tagsSync.clear();
  };
  const {
    applyRemote: applyRemoteNotes,
    pull: pullNotes,
    syncNow: syncNotesNow,
    knownUpdatedAt: knownNotesUpdatedAt,
  } = notesSync;
  const {
    applyRemote: applyRemoteCountdowns,
    pull: pullCountdowns,
    syncNow: syncCountdownsNow,
    knownUpdatedAt: knownCountdownsUpdatedAt,
  } = countdownsSync;
  const {
    applyRemote: applyRemoteTags,
    pull: pullTags,
    syncNow: syncTagsNow,
    knownUpdatedAt: knownTagsUpdatedAt,
  } = tagsSync;

  const recordUpdatedAt = useCallback((updatedAt: number | null) => {
    if (updatedAt == null) return;
    if (lastRemoteUpdatedAt.current == null || updatedAt > lastRemoteUpdatedAt.current) {
      lastRemoteUpdatedAt.current = updatedAt;
      storage.setTasksUpdatedAt(updatedAt);
    }
  }, []);

  // Apply a remote task state to the UI. Returns false when it was stale,
  // metadata-only, or deferred because local edits are still unsynced.
  const applySnapshot = useCallback(
    (snapshot: TasksSnapshot): boolean => {
      if (!snapshot.tasksIncluded) return false;
      if (
        snapshot.updatedAt != null &&
        lastRemoteUpdatedAt.current != null &&
        snapshot.updatedAt <= lastRemoteUpdatedAt.current
      ) {
        return false; // stale, or our own push echoed back
      }
      if (dirty.current) {
        pendingRemote.current = true;
        return false;
      }
      recordUpdatedAt(snapshot.updatedAt);
      const signature = JSON.stringify(snapshot.tasks);
      if (signature === JSON.stringify(tasksRef.current)) {
        setSyncStatus('Synced');
        return true;
      }
      remoteApplySignature.current = signature;
      storage.setTasks(snapshot.tasks);
      setTasks(snapshot.tasks);
      setSyncStatus('Synced');
      return true;
    },
    [recordUpdatedAt],
  );

  // Pull the canonical state and apply it if newer. Concurrent calls
  // coalesce into one in-flight request plus at most one rerun.
  const pullAndApply = useCallback(async (): Promise<void> => {
    if (pullInFlight.current) {
      pullQueued.current = true;
      return pullInFlight.current;
    }
    const run = (async () => {
      do {
        pullQueued.current = false;
        const currentToken = tokenRef.current;
        if (!currentToken || phaseRef.current !== 'ready' || !hydrated.current) return;
        try {
          const snapshot = await api.pullTasksSnapshot(currentToken);
          if (tokenRef.current !== currentToken) return; // logged out mid-pull
          if (
            snapshot.tasks.length === 0 &&
            tasksRef.current.length > 0 &&
            lastRemoteUpdatedAt.current == null &&
            !dirty.current
          ) {
            // Never synced from this install and the server is empty: seed
            // it with local tasks instead of wiping them (first sync, or
            // the initial pull happened offline).
            dirty.current = true;
            await pushNowRef.current();
          } else {
            applySnapshot(snapshot);
            if (!dirty.current) setSyncStatus('Synced');
          }
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) {
            logout();
            return;
          }
          if (!dirty.current) setSyncStatus('Offline');
        }
      } while (pullQueued.current);
    })();
    pullInFlight.current = run;
    try {
      await run;
    } finally {
      if (pullInFlight.current === run) pullInFlight.current = null;
    }
  }, [applySnapshot, logout]);

  // Push local tasks (tagged with this device id so the realtime echo can
  // be ignored). Loops while edits land during a push; failures keep the
  // dirty flag so the fallback poll retries.
  const pushNow = useCallback(async (): Promise<boolean> => {
    const currentToken = tokenRef.current;
    if (!currentToken || phaseRef.current !== 'ready') return false;
    if (!dirty.current) return true;
    if (pushInFlight.current) {
      return false;
    }
    pushInFlight.current = true;
    try {
      while (dirty.current) {
        const versionAtStart = localEditVersion.current;
        const snapshot = await api.pushTasks(currentToken, tasksRef.current);
        if (tokenRef.current !== currentToken) return false; // logged out mid-push
        recordUpdatedAt(snapshot.updatedAt);
        if (localEditVersion.current === versionAtStart) dirty.current = false;
      }
      setSyncStatus('Synced');
      if (pendingRemote.current) {
        pendingRemote.current = false;
        void pullAndApply();
      }
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        logout();
      } else {
        setSyncStatus('Offline');
      }
      return false;
    } finally {
      pushInFlight.current = false;
    }
  }, [logout, pullAndApply, recordUpdatedAt]);

  // pullAndApply seeds via pushNow; a ref breaks the circular dependency.
  const pushNowRef = useRef(pushNow);
  pushNowRef.current = pushNow;

  const enterWithUser = useCallback((nextUser: User | null) => {
    setUser(nextUser);
    if (nextUser) storage.setUser(nextUser);
    setPhase(isLifetime(nextUser) ? 'ready' : 'paywall');
  }, []);

  const handleAuthResult = useCallback(
    async (result: { token: string; user: User | null }) => {
      storage.setSession(result.token, result.user);
      setToken(result.token);
      setAuthError('');
      setAuthNotice('');
      let nextUser = result.user;
      // Always confirm entitlement from the server when we can.
      try {
        nextUser = (await api.me(result.token)) ?? nextUser;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          logout();
          setAuthError('Session expired. Log in again.');
          return;
        }
        // Offline: fall back to whatever the auth response carried.
      }
      enterWithUser(nextUser);
    },
    [enterWithUser, logout],
  );

  // --- Bootstrap: OAuth callback, then session restore ----------------------
  useEffect(() => {
    if (bootstrapped.current) return;
    bootstrapped.current = true;

    (async () => {
      const savedToken = storage.getToken();
      if (!savedToken) {
        setPhase('login');
        return;
      }
      try {
        const me = await api.me(savedToken);
        enterWithUser(me ?? storage.getUser());
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          logout();
          return;
        }
        // Offline / server unreachable: keep the cached session usable.
        const cached = storage.getUser();
        if (cached) {
          setSyncStatus('Offline');
          enterWithUser(cached);
        } else {
          setPhase('login');
          setAuthError(
            'Could not reach server. Check your connection.',
          );
        }
      }
    })();
  }, [enterWithUser, handleAuthResult, logout]);

  // --- Device registration + initial task pull (once per session) -----------
  useEffect(() => {
    if (phase !== 'ready' || !token) return;
    if (sessionStartedFor.current === token) return;
    sessionStartedFor.current = token;

    (async () => {
      try {
        await api.registerDevice(token);
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          setDeviceConflict(true);
        } else if (err instanceof ApiError && err.status === 401) {
          logout();
          return;
        }
        // Network/other errors: don't block the app; tasks stay local.
      }

      try {
        const snapshot = await api.pullTasksSnapshot(token);
        const lastKnown = lastRemoteUpdatedAt.current;
        if (
          snapshot.tasks.length > 0 ||
          (snapshot.updatedAt != null && lastKnown != null && snapshot.updatedAt > lastKnown)
        ) {
          // Server state wins, including an empty list when it is newer
          // than what we last synced (deletions from another device).
          applySnapshot(snapshot);
        } else if (tasksRef.current.length > 0) {
          // First sync from this device: seed the server with local tasks.
          dirty.current = true;
          await pushNow();
        } else {
          recordUpdatedAt(snapshot.updatedAt);
        }
        if (!dirty.current) setSyncStatus('Synced');
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          logout();
          return;
        }
        // Offline: local tasks stay; the fallback poll pulls/seeds later.
        setSyncStatus('Offline');
      } finally {
        if (tokenRef.current === token) {
          hydrated.current = true;
          // Edits made while the initial pull was in flight still need pushing.
          if (dirty.current) void pushNow();
        }
      }
    })();
  }, [phase, token, logout, applySnapshot, pushNow, recordUpdatedAt]);

  // --- Persist locally + debounced push -------------------------------------
  useEffect(() => {
    storage.setTasks(tasks);
    const signature = JSON.stringify(tasks);
    if (remoteApplySignature.current !== null && signature === remoteApplySignature.current) {
      // This change came from the server; do not push it back.
      remoteApplySignature.current = null;
      lastTasksSignature.current = signature;
      return;
    }
    remoteApplySignature.current = null;
    if (signature === lastTasksSignature.current) return; // phase/token rerun
    lastTasksSignature.current = signature;
    localEditVersion.current += 1;
    dirty.current = true;
    if (phase !== 'ready' || !token || !hydrated.current) return;
    setSyncStatus('Saving…');
    if (pushTimer.current) clearTimeout(pushTimer.current);
    pushTimer.current = setTimeout(() => {
      void pushNow();
    }, 50);
    // No cleanup clearing the timer: a phase/token rerun must not drop a
    // pending push. pushNow itself no-ops when logged out or already synced.
  }, [tasks, phase, token, pushNow]);

  // --- Realtime sync: SSE stream + 60s fallback poll -------------------------
  // Runs only while logged in and entitled (phase 'ready'). Cleanup closes
  // the stream on logout/entitlement loss/unmount, so StrictMode effect
  // cycles and token changes never leave duplicate connections.
  useEffect(() => {
    if (phase !== 'ready' || !token) return;
    const ownDeviceId = storage.getDeviceId();
    let closed = false;
    let source: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const scheduleReconnect = () => {
      if (closed || reconnectTimer) return;
      // Exponential backoff with jitter, capped at 30s. Manual control
      // (instead of EventSource's fixed-interval auto-retry) also covers
      // HTTP errors like 401/404, where the browser gives up permanently;
      // the fallback poll's 401 handling logs out if the token is dead.
      const delay = Math.min(30_000, 1_000 * 2 ** attempt) + Math.random() * 500;
      attempt += 1;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connect();
      }, delay);
    };

    const connect = () => {
      if (closed || source) return;
      let stream: EventSource;
      try {
        stream = new EventSource(api.tasksStreamUrl(token));
      } catch {
        scheduleReconnect();
        return;
      }
      source = stream;
      stream.onopen = () => {
        attempt = 0;
      };
      stream.addEventListener('ready', (event) => {
        attempt = 0;
        // Catch up on anything missed while disconnected. The initial
        // pull covers the first connect, so only pull once hydrated.
        if (hydrated.current) void pullAndApply();
        // Notes/countdowns/tags: pull when the server version differs.
        try {
          const payload = JSON.parse((event as MessageEvent).data) as Record<string, unknown>;
          const notesVersion = parseUpdatedAt(payload?.notesUpdatedAt);
          if (notesVersion != null && notesVersion !== knownNotesUpdatedAt()) {
            void pullNotes();
          }
          const countdownsVersion = parseUpdatedAt(payload?.countdownsUpdatedAt);
          if (countdownsVersion != null && countdownsVersion !== knownCountdownsUpdatedAt()) {
            void pullCountdowns();
          }
          const tagsVersion = parseUpdatedAt(payload?.tagsUpdatedAt);
          if (tagsVersion != null && tagsVersion !== knownTagsUpdatedAt()) {
            void pullTags();
          }
        } catch {
          // Ready without a payload: the poll still catches up.
        }
      });
      const onCollectionEvent =
        <T,>(
          parse: (body: unknown) => CollectionSnapshot<T> | null,
          apply: (snapshot: CollectionSnapshot<T> | null) => void,
        ) =>
        (event: Event) => {
          let payload: unknown = null;
          try {
            payload = JSON.parse((event as MessageEvent).data);
          } catch {
            payload = null;
          }
          apply(parse(payload));
        };
      stream.addEventListener(
        'notes-updated',
        onCollectionEvent(parseNotesSnapshot, applyRemoteNotes),
      );
      stream.addEventListener(
        'countdowns-updated',
        onCollectionEvent(parseCountdownsSnapshot, applyRemoteCountdowns),
      );
      stream.addEventListener(
        'tags-updated',
        onCollectionEvent(parseTagsSnapshot, applyRemoteTags),
      );
      stream.addEventListener('tasks-updated', (event) => {
        // The initial pull fetches the canonical state; applying events
        // before it finishes could wipe first-sync local tasks.
        if (!hydrated.current) return;
        let payload: unknown = null;
        try {
          payload = JSON.parse((event as MessageEvent).data);
        } catch {
          payload = null;
        }
        const snapshot = parseTasksSnapshot(payload);
        if (snapshot?.originDeviceId && snapshot.originDeviceId === ownDeviceId) {
          recordUpdatedAt(snapshot.updatedAt); // our own echo; just learn its timestamp
          return;
        }
        if (
          snapshot?.updatedAt != null &&
          lastRemoteUpdatedAt.current != null &&
          snapshot.updatedAt <= lastRemoteUpdatedAt.current
        ) {
          return; // stale event
        }
        if (snapshot?.tasksIncluded) {
          applySnapshot(snapshot);
        } else if (hydrated.current) {
          void pullAndApply();
        }
      });
      stream.onerror = () => {
        if (source === stream) source = null;
        stream.close();
        scheduleReconnect();
      };
    };
    connect();

    const syncNow = () => {
      syncNotesNow();
      syncCountdownsNow();
      syncTagsNow();
      if (!hydrated.current) return;
      if (dirty.current) void pushNow();
      else void pullAndApply();
    };
    const pollTimer = setInterval(syncNow, 60_000);
    const onOnline = () => {
      syncNow();
      if (!source && !reconnectTimer) connect();
    };
    window.addEventListener('online', onOnline);

    return () => {
      closed = true;
      clearInterval(pollTimer);
      window.removeEventListener('online', onOnline);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (source) {
        source.close();
        source = null;
      }
    };
  }, [
    phase, token, applySnapshot, pullAndApply, pushNow, recordUpdatedAt,
    applyRemoteNotes, applyRemoteCountdowns, applyRemoteTags,
    pullNotes, pullCountdowns, pullTags,
    syncNotesNow, syncCountdownsNow, syncTagsNow,
    knownNotesUpdatedAt, knownCountdownsUpdatedAt, knownTagsUpdatedAt,
  ]);

  // --- Desktop wallpaper -----------------------------------------------------
  // One path for the manual button and auto-updates. Reads tasksRef so a
  // debounced auto-update always renders the newest tasks.
  // `manual` = the Settings button: toast the result. Auto-updates
  // (task/realtime changes) stay silent, success or failure.
  const applyWallpaper = useCallback(async (manual = false) => {
    setWallpaperBusy(true);
    try {
      await setWallpaper(tasksRef.current, notesRef.current, countdownsRef.current);
      if (manual) showToast('Wallpaper set.');
    } catch (err) {
      if (manual) {
        showToast(
          err instanceof Error ? err.message : 'Could not set the wallpaper.',
          'error',
        );
      }
    } finally {
      setWallpaperBusy(false);
    }
  }, [showToast]);

  const toggleWallpaper = (on: boolean) => {
    setWallpaperOn(on);
    localStorage.setItem('yoloday.wallpaper', on ? '1' : '0');
    showToast(on ? 'Wallpaper auto-update on.' : 'Wallpaper auto-update off.');
    // Turning on is handled by the effect below (wallpaperOn is a dep).
  };

  // Auto-update, debounced: `tasks` changes on local edits AND when a
  // realtime/poll snapshot is applied, so both paths refresh the wallpaper.
  // Also fires once when the app becomes ready / the toggle turns on, which
  // refreshes the date and any tasks synced while the app was closed.
  useEffect(() => {
    if (!wallpaperOn || phase !== 'ready') return;
    const timer = setTimeout(() => {
      void applyWallpaper();
    }, 250);
    return () => clearTimeout(timer);
  }, [tasks, notes, countdowns, wallpaperOn, phase, applyWallpaper]);

  // --- In-app YoloDay screensaver overlay ------------------------------------
  // GNOME's lock screen blurs the wallpaper, so readable tasks need our own
  // fullscreen window. Idle time comes from the system (Mutter IdleMonitor /
  // freedesktop ScreenSaver via Rust); when that is unavailable we fall back
  // to an in-app activity timer, which only sees input inside YoloDay.
  const overlayOpen = useRef(false);
  const overlayByIdle = useRef(false);
  const lastActivityAt = useRef(Date.now());
  // Idle-transition tracking. The overlay may only appear when idle time
  // is *observed crossing* the threshold while the session is active.
  // If we first observe idle already far past the threshold (app started,
  // prefs changed, or the machine was blanked/locked/suspended), we stay
  // disarmed until activity resets idle below the threshold — otherwise
  // the overlay pops up under the GNOME lock screen and is revealed,
  // glitching, right after the user unlocks.
  const prevIdleMs = useRef<number | null>(null);
  const suppressOverlayUntil = useRef(0);
  // After any dismiss, require a fresh full delay of continuous idle
  // before showing again — never re-fire from the previous idle stretch.
  const rearmAfterDismissAt = useRef(0);
  const debugScreensaver =
    typeof localStorage !== 'undefined' &&
    localStorage.getItem('yoloday.debugScreensaver') === '1';
  const overlayPrefsRef = useRef(overlayPrefs);
  overlayPrefsRef.current = overlayPrefs;

  const emitOverlayTasks = useCallback(async () => {
    if (!isTauri()) return;
    try {
      const { emit } = await import('@tauri-apps/api/event');
      await emit(SCREENSAVER_TASKS_EVENT, {
        tasks: tasksRef.current,
        notes: notesRef.current,
        countdowns: countdownsRef.current,
      });
    } catch {
      // Overlay falls back to its localStorage snapshot.
    }
  }, []);

  const showOverlay = useCallback(
    async (byIdle: boolean) => {
      if (overlayOpen.current) {
        if (byIdle) overlayByIdle.current = true;
        return;
      }
      overlayOpen.current = true;
      overlayByIdle.current = byIdle;
      if (!isTauri()) {
        setBrowserOverlayOpen(true);
        return;
      }
      try {
        await showScreensaverWindow();
        // The overlay window/component is reused across shows; tell it to
        // reset its dismiss grace period and mouse baseline for this show.
        try {
          const { emit } = await import('@tauri-apps/api/event');
          await emit(SCREENSAVER_SHOWN_EVENT);
        } catch {
          // Overlay also resets on focus/visibility change.
        }
        await emitOverlayTasks();
      } catch (err) {
        overlayOpen.current = false;
        overlayByIdle.current = false;
        // Idle-triggered failures stay silent; a manual preview reports.
        if (!byIdle) {
          showToast(
            err instanceof Error ? err.message : 'Could not open the screensaver.',
            'error',
          );
        }
      }
    },
    [emitOverlayTasks, showToast],
  );

  const hideOverlay = useCallback(async () => {
    overlayOpen.current = false;
    overlayByIdle.current = false;
    lastActivityAt.current = Date.now();
    rearmAfterDismissAt.current =
      Date.now() + overlayPrefsRef.current.minutes * 60_000;
    prevIdleMs.current = null;
    setBrowserOverlayOpen(false);
    await hideScreensaverWindow();
  }, []);

  // Realtime: every task change (local edit or phone update) is pushed to
  // the overlay window, visible or not, so it is never stale when shown.
  useEffect(() => {
    void emitOverlayTasks();
  }, [tasks, notes, countdowns, emitOverlayTasks]);

  // Overlay handshake: it asks for tasks on mount and reports dismissal.
  useEffect(() => {
    if (!isTauri()) return;
    let unlisteners: (() => void)[] = [];
    let cancelled = false;
    void (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        const offs = await Promise.all([
          listen(SCREENSAVER_READY_EVENT, () => void emitOverlayTasks()),
          listen(SCREENSAVER_DISMISSED_EVENT, () => {
            overlayOpen.current = false;
            overlayByIdle.current = false;
            lastActivityAt.current = Date.now();
            rearmAfterDismissAt.current =
              Date.now() + overlayPrefsRef.current.minutes * 60_000;
            prevIdleMs.current = null;
          }),
        ]);
        if (cancelled) offs.forEach((off) => off());
        else unlisteners = offs;
      } catch {
        // Idle watcher still shows/hides; overlay uses localStorage.
      }
    })();
    return () => {
      cancelled = true;
      unlisteners.forEach((off) => off());
    };
  }, [emitOverlayTasks]);

  // In-app activity tracking for the fallback idle timer.
  useEffect(() => {
    const mark = () => {
      lastActivityAt.current = Date.now();
    };
    const events = ['mousemove', 'keydown', 'mousedown', 'wheel', 'touchstart'] as const;
    events.forEach((name) =>
      window.addEventListener(name, mark, { passive: true }),
    );
    return () =>
      events.forEach((name) => window.removeEventListener(name, mark));
  }, []);

  // Idle watcher: poll every 2s while signed in with the screensaver on,
  // tightening to 500ms while the overlay is shown so an unlock/activity
  // reset hides it almost immediately instead of lingering for seconds.
  useEffect(() => {
    if (phase !== 'ready' || !overlayPrefs.on) {
      if (overlayOpen.current && overlayByIdle.current) void hideOverlay();
      prevIdleMs.current = null;
      return;
    }
    // Fresh baseline whenever the watcher (re)starts: never trigger from
    // idle time that accumulated before we were watching.
    prevIdleMs.current = null;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inFlight = false;
    const poll = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        const systemIdle = await getSystemIdleMs();
        if (cancelled) return;
        // In the desktop app, only system idle counts. An in-app timer
        // cannot see activity in other apps, so falling back to it made
        // the screensaver fire every delay while the user was actively
        // working elsewhere. No system source = never auto-show (the
        // Settings note explains); browser dev preview keeps the timer.
        if (systemIdle == null && isTauri()) {
          setIdleSource((prev) => (prev === 'app' ? prev : 'app'));
          prevIdleMs.current = null;
          if (debugScreensaver) {
            console.debug('[screensaver] no system idle source; not showing');
          }
          return;
        }
        const idleMs =
          systemIdle ?? Math.max(0, Date.now() - lastActivityAt.current);
        setIdleSource((prev) => {
          const next = systemIdle != null ? 'system' : 'app';
          return prev === next ? prev : next;
        });
        const threshold = overlayPrefsRef.current.minutes * 60_000;
        const prevIdle = prevIdleMs.current;
        const now = Date.now();
        if (debugScreensaver) {
          console.debug(
            `[screensaver] idle=${idleMs}ms prev=${prevIdle} threshold=${threshold} open=${overlayOpen.current}`,
          );
        }
        // Any idle decrease means the user was active: the countdown
        // restarts fully from the new idle value.
        if (prevIdle != null && idleMs < prevIdle - 1_500) {
          lastActivityAt.current = now - idleMs;
          if (overlayOpen.current && overlayByIdle.current && idleMs < 2_000) {
            void hideOverlay();
          }
          prevIdleMs.current = idleMs;
          return;
        }

        // Activity resumed after a long idle stretch — this is also what
        // unlocking looks like (idle collapses to near zero while the
        // password is typed). Hide any idle-shown overlay at once and
        // suppress re-showing for 30s so the overlay never appears right
        // after unlock.
        const activityResumed =
          prevIdle != null && prevIdle >= 5_000 && idleMs < 2_000;
        if (activityResumed) {
          suppressOverlayUntil.current = now + 30_000;
          lastActivityAt.current = now;
          if (overlayOpen.current && overlayByIdle.current) {
            void hideOverlay();
          }
        } else if (
          idleMs < 2_000 &&
          overlayOpen.current &&
          overlayByIdle.current
        ) {
          // Backup dismiss: user active again (possibly on another
          // monitor/workspace, where the overlay never saw the input).
          void hideOverlay();
        } else if (!overlayOpen.current && idleMs >= threshold) {
          // Only an observed crossing counts: previous sample below the
          // threshold, this sample at/just past it. First observation
          // already past the threshold, or a big jump past it (blanked /
          // locked / suspended between polls), stays disarmed until idle
          // resets below the threshold.
          const crossed =
            prevIdle != null &&
            prevIdle < threshold &&
            idleMs < threshold + 15_000;
          if (
            crossed &&
            now >= suppressOverlayUntil.current &&
            now >= rearmAfterDismissAt.current
          ) {
            void showOverlay(true);
          }
        }
        prevIdleMs.current = idleMs;
      } finally {
        inFlight = false;
        if (!cancelled) {
          timer = setTimeout(() => void poll(), overlayOpen.current ? 500 : 2000);
        }
      }
    };
    void poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [phase, overlayPrefs.on, showOverlay, hideOverlay]);

  const updateOverlayPrefs = (prefs: typeof overlayPrefs) => {
    setOverlayPrefs(prefs);
    saveScreensaverOverlayPrefs(prefs);
    lastActivityAt.current = Date.now();
    // Changing delay/toggle restarts the idle baseline: the overlay must
    // not fire immediately from idle time accumulated under the old prefs.
    prevIdleMs.current = null;
    suppressOverlayUntil.current = Date.now() + 30_000;
    showToast(
      prefs.on
        ? `Screensaver: ${prefs.minutes} min idle.`
        : 'Screensaver off.',
    );
  };

  const previewOverlay = () => {
    // The fullscreen overlay itself is the feedback; failures toast.
    void showOverlay(false);
  };

  // System lock settings: shortcut only. GNOME's lock toggle/delay already
  // live in GNOME Settings; duplicating them here only confused things.
  const openSystemLockSettings = async () => {
    setLockSettingsBusy(true);
    try {
      const result = await openScreensaverSettings();
      showToast(result.message);
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : 'Could not open screen-lock settings.',
        'error',
      );
    } finally {
      setLockSettingsBusy(false);
    }
  };

  // --- Auth actions ----------------------------------------------------------
  const providerLabel = (provider: Provider) => (provider === 'google' ? 'Google' : 'GitHub');

  const cancelBrowserSignIn = () => {
    pollGeneration.current += 1;
    setWaitingProvider(null);
    setWaitingUrl('');
    setBusy(false);
  };

  // Google/GitHub: backend auth session -> system browser (opener plugin) ->
  // poll the session until the browser callback completes it.
  const startBrowserSignIn = async (provider: Provider) => {
    setAuthError('');
    setAuthNotice('');
    setBusy(true);
    const generation = ++pollGeneration.current;
    try {
      const session = await api.createAuthSession();
      const url = provider === 'google' ? session.googleUrl : session.githubUrl;
      await openExternal(url);
      if (pollGeneration.current !== generation) return;
      setWaitingProvider(provider);
      setWaitingUrl(url);
      setBusy(false);

      const deadline = Date.now() + 5 * 60 * 1000;
      while (pollGeneration.current === generation) {
        if (Date.now() > deadline) {
          cancelBrowserSignIn();
          setAuthError(
            `${providerLabel(provider)} sign-in timed out.`,
          );
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 2000));
        if (pollGeneration.current !== generation) return;
        try {
          const result = await api.pollAuthSession(session.sessionId);
          if (result.status === 'error') {
            cancelBrowserSignIn();
            setAuthError(
              result.error === 'ACCESS_DENIED'
                ? 'Sign-in cancelled.'
                : 'Sign-in failed.',
            );
            return;
          }
          if (result.status === 'complete') {
            pollGeneration.current += 1;
            setWaitingProvider(null);
            setWaitingUrl('');
            await handleAuthResult({ token: result.token, user: result.user });
            return;
          }
        } catch (err) {
          // Session gone/expired: stop. Anything else (network blip): keep
          // polling until the deadline.
          if (err instanceof ApiError && [400, 404, 410].includes(err.status)) {
            cancelBrowserSignIn();
            setAuthError('Sign-in expired.');
            return;
          }
        }
      }
    } catch (err) {
      if (pollGeneration.current !== generation) return;
      setWaitingProvider(null);
      setWaitingUrl('');
      setBusy(false);
      setAuthError(
        err instanceof Error ? err.message : `Could not start ${providerLabel(provider)} sign-in.`,
      );
    }
  };

  const reopenBrowser = async () => {
    if (!waitingUrl) return;
    setAuthError('');
    try {
      await openExternal(waitingUrl);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not open your browser.');
    }
  };

  const validEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

  const switchScreen = (screen: 'signin' | 'create' | 'forgot') => {
    setAuthScreen(screen);
    setCode('');
    setPassword('');
    setAuthError('');
    setAuthNotice('');
  };

  const submitSignin = async () => {
    const value = email.trim();
    if (!validEmail(value)) return setAuthError('Enter a valid email.');
    if (!password) return setAuthError('Enter your password.');
    setBusy(true);
    setAuthError('');
    try {
      await handleAuthResult(await api.signin(value, password));
      setPassword('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  const submitSignup = async () => {
    const value = email.trim();
    if (!name.trim()) return setAuthError('Enter your name.');
    if (!validEmail(value)) return setAuthError('Enter a valid email.');
    if (password.length < 8) return setAuthError('Password: 8+ characters.');
    setBusy(true);
    setAuthError('');
    try {
      await api.signup(name.trim(), value, password);
      setCode('');
      setAuthScreen('signup-code');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not create account.');
    } finally {
      setBusy(false);
    }
  };

  const submitSignupVerify = async () => {
    if (code.length !== 6) return setAuthError('Enter the 6-digit code.');
    setBusy(true);
    setAuthError('');
    try {
      await handleAuthResult(await api.verifySignup(email.trim(), code));
      setCode('');
      setPassword('');
      setAuthScreen('signin');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Invalid code.');
    } finally {
      setBusy(false);
    }
  };

  const submitForgot = async () => {
    const value = email.trim();
    if (!validEmail(value)) return setAuthError('Enter a valid email.');
    setBusy(true);
    setAuthError('');
    setAuthNotice('');
    try {
      // Generic success either way (no account enumeration): show the sent
      // screen on any 2xx, whatever the body says.
      await api.forgotPassword(value);
      setCode('');
      setPassword('');
      setAuthScreen('forgot-sent');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not send reset link.');
    } finally {
      setBusy(false);
    }
  };

  const resendCode = async () => {
    setBusy(true);
    setAuthError('');
    try {
      await api.signup(name.trim(), email.trim(), password);
      setAuthNotice('Code sent.');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not resend code.');
    } finally {
      setBusy(false);
    }
  };

  const openPricing = async () => {
    setAuthError('');
    try {
      await openExternal(`${WEB_URL}/pricing`);
      setAuthNotice('Finish payment in browser, then refresh.');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not open your browser.');
    }
  };

  const refreshEntitlement = async () => {
    if (!token) return;
    setBusy(true);
    setAuthError('');
    try {
      const me = await api.me(token);
      if (me && isLifetime(me)) {
        sessionStartedFor.current = null; // allow device + sync to start
        enterWithUser(me);
      } else {
        if (me) {
          setUser(me);
          storage.setUser(me);
        }
        setAuthError(`No lifetime plan yet. Just paid? Wait, then refresh.`);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) logout();
      else setAuthError(err instanceof Error ? err.message : 'Could not refresh.');
    } finally {
      setBusy(false);
    }
  };

  const replaceDevice = async () => {
    if (!token) return;
    setBusy(true);
    try {
      await api.registerDevice(token, true);
      setDeviceConflict(false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) logout();
      else showToast(err instanceof Error ? err.message : 'Could not replace device.', 'error');
    } finally {
      setBusy(false);
    }
  };

  // --- Tasks -----------------------------------------------------------------
  const tasksOn = useCallback(
    (key: string) =>
      tasks
        .filter((t) => t.date === key && (!tagFilter || t.tags.includes(tagFilter)))
        .sort((a, b) => compareTasksByTime(a, b)
          || Number(a.done) - Number(b.done) || a.createdAt - b.createdAt),
    [tasks, tagFilter],
  );

  const addTask = (date: string, title: string) => {
    const trimmed = title.trim();
    if (!trimmed) return;
    setTasks((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        title: trimmed,
        done: false,
        date,
        time: null,
        tags: [],
        createdAt: Date.now(),
      },
    ]);
  };

  const submitAdd = (date: string) => {
    if (!draft.trim()) return;
    addTask(date, draft);
    setDraft('');
    if (addingDate) setAddingDate(null);
  };

  const toggle = (id: string) =>
    setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, done: !t.done } : t)));

  const moveTask = (id: string, date: string) =>
    setTasks((prev) => prev.map((t) => (t.id === id && t.date !== date ? { ...t, date } : t)));

  const updateTask = (id: string, patch: Partial<Task>) =>
    setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));

  const deleteTask = (id: string) => {
    setTasks((prev) => prev.filter((t) => t.id !== id));
    setDetailId(null);
  };

  // --- Tags ------------------------------------------------------------------
  // Registry (synced) + any tag names still only on tasks (orphans, e.g.
  // from an integration before the server auto-registration syncs back).
  const tagByName = new Map(tagDefs.map((def) => [def.name, def]));
  const tagCounts = new Map<string, number>();
  const tagDoneCounts = new Map<string, number>();
  for (const task of tasks) {
    for (const name of task.tags) {
      tagCounts.set(name, (tagCounts.get(name) ?? 0) + 1);
      if (task.done) tagDoneCounts.set(name, (tagDoneCounts.get(name) ?? 0) + 1);
    }
  }
  const allTagNames = [...new Set([...tagByName.keys(), ...tagCounts.keys()])]
    .sort((a, b) => (tagCounts.get(b) ?? 0) - (tagCounts.get(a) ?? 0) || a.localeCompare(b));

  // A filter whose tag vanished (deleted here or on another device) clears.
  useEffect(() => {
    if (tagFilter && !allTagNames.includes(tagFilter)) setTagFilter(null);
    // allTagNames is rebuilt every render; its contents are the dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tagFilter, allTagNames.join(',')]);

  const createTag = () => {
    const name = normalizeTagName(newTagName);
    if (!name) {
      showToast('Enter a tag name.', 'error');
      return;
    }
    if (tagByName.has(name)) {
      showToast(`Tag "${name}" already exists.`, 'error');
      return;
    }
    const now = Date.now();
    // Adopting an orphan task tag just registers it with the chosen colour.
    tagsSync.setItems((prev) => [
      ...prev,
      { id: newId(), name, color: newTagColor, createdAt: now, updatedAt: now },
    ]);
    setNewTagName('');
    showToast(`Tag "${name}" created.`);
  };

  // Register names typed on a task so they appear in Tags/filter with
  // the deterministic default colour. No-op for already-registered names.
  const ensureTagsRegistered = (names: string[]) => {
    const missing = names.filter((name) => !tagByName.has(name));
    if (missing.length === 0) return;
    const now = Date.now();
    tagsSync.setItems((prev) => {
      const known = new Set(prev.map((def) => def.name));
      return [
        ...prev,
        ...missing
          .filter((name) => !known.has(name))
          .map((name) => ({
            id: newId(), name, color: defaultTagColor(name),
            createdAt: now, updatedAt: now,
          })),
      ];
    });
  };

  const renameTag = (def: TagDef) => {
    const name = normalizeTagName(renameTagDraft);
    if (!name) {
      showToast('Enter a tag name.', 'error');
      return;
    }
    if (name === def.name) {
      setRenamingTagId(null);
      return;
    }
    if (tagByName.has(name) || tagCounts.has(name)) {
      showToast(`Tag "${name}" already exists.`, 'error');
      return;
    }
    const now = Date.now();
    tagsSync.setItems((prev) =>
      prev.map((t) => (t.id === def.id ? { ...t, name, updatedAt: now } : t)),
    );
    // Update local tasks now; the server cascades too. Both whole-list
    // pushes are last-write-wins and the renamed task list is the final
    // task write, so a stale in-flight push cannot resurrect the old name.
    setTasks((prev) =>
      prev.map((t) =>
        t.tags.includes(def.name)
          ? { ...t, tags: normalizeTags(t.tags.map((tag) => (tag === def.name ? name : tag))) }
          : t,
      ),
    );
    if (tagFilter === def.name) setTagFilter(name);
    setRenamingTagId(null);
    showToast(`Tag renamed to "${name}".`);
  };

  const recolorTag = (def: TagDef, color: TagColor) => {
    if (def.color !== color) {
      tagsSync.setItems((prev) =>
        prev.map((t) => (t.id === def.id ? { ...t, color, updatedAt: Date.now() } : t)),
      );
    }
    setRecolorTagId(null);
  };

  const deleteTag = (def: TagDef) => {
    tagsSync.setItems((prev) => prev.filter((t) => t.id !== def.id));
    setTasks((prev) =>
      prev.map((t) =>
        t.tags.includes(def.name)
          ? { ...t, tags: t.tags.filter((tag) => tag !== def.name) }
          : t,
      ),
    );
    if (tagFilter === def.name) setTagFilter(null);
    setDeleteTagTarget(null);
    setRenamingTagId(null);
    setRecolorTagId(null);
    showToast(`Tag "${def.name}" deleted.`);
  };

  // --- Notes + countdowns ----------------------------------------------------
  const saveNote = (draft: NoteDraft) => {
    const now = Date.now();
    const existing = noteEditor?.note;
    notesSync.setItems((prev) =>
      existing
        ? prev.map((n) => (n.id === existing.id ? { ...n, ...draft, updatedAt: now } : n))
        : [{ id: newId(), ...draft, createdAt: now, updatedAt: now }, ...prev],
    );
    setNoteEditor(null);
    showToast('Note saved.');
  };

  const deleteNote = (id: string) => {
    notesSync.setItems((prev) => prev.filter((n) => n.id !== id));
    setNoteEditor(null);
    showToast('Note deleted.');
  };

  const togglePin = (note: Note) => {
    notesSync.setItems((prev) =>
      prev.map((n) =>
        n.id === note.id ? { ...n, pinned: !n.pinned, updatedAt: Date.now() } : n,
      ),
    );
    showToast(note.pinned ? 'Note unpinned.' : 'Note pinned.');
  };

  const saveCountdown = (draft: CountdownDraft) => {
    const now = Date.now();
    const existing = countdownEditor?.countdown;
    countdownsSync.setItems((prev) =>
      existing
        ? prev.map((c) => (c.id === existing.id ? { ...c, ...draft, updatedAt: now } : c))
        : [{ id: newId(), ...draft, createdAt: now, updatedAt: now }, ...prev],
    );
    setCountdownEditor(null);
    showToast('Countdown saved.');
  };

  const deleteCountdown = (id: string) => {
    countdownsSync.setItems((prev) => prev.filter((c) => c.id !== id));
    setCountdownEditor(null);
    showToast('Countdown deleted.');
  };

  const setMode = (mode: CalMode) => {
    setNavDir(0);
    setCalMode(mode);
    setView('today');
  };
  const openCalendar = () => {
    setNavDir(0);
    setSelectedIntegration(null);
    setProfileOpen(false);
    setView('calendar');
  };
  const openNotes = () => {
    setSelectedIntegration(null);
    setProfileOpen(false);
    setView('notes');
  };
  const openTags = () => {
    setSelectedIntegration(null);
    setProfileOpen(false);
    setView('tags');
  };
  // Sidebar child rows: a note opens Notes with that note in the editor;
  // a tag opens the Tags page filtered to it (its existing pattern:
  // selected tag row + that tag's tasks below).
  const openNoteFromSidebar = (note: Note) => {
    openNotes();
    setNoteEditor({ note });
  };
  const openTagFromSidebar = (name: string) => {
    setTagFilter(name);
    openTags();
  };
  const openToday = () => {
    setAnchor(todayKey());
    setCalMode('day');
    setSelectedIntegration(null);
    setProfileOpen(false);
    setView('today');
  };
  const openDay = (key: string) => {
    setAnchor(key);
    setCalMode('day');
    setView('today');
  };
  const navigate = (dir: 1 | -1) => {
    setNavDir(dir);
    if (view === 'calendar') {
      const d = parseDateKey(anchor);
      d.setDate(1);
      d.setMonth(d.getMonth() + dir);
      setAnchor(dateKey(d));
    } else if (calMode === 'day') {
      setAnchor(addDaysKey(anchor, dir));
      setView('today');
    } else {
      setAnchor((a) => addDaysKey(a, dir * 7));
    }
  };

  // --- Settings: profile page --------------------------------------------------
  const loadDevices = async () => {
    const currentToken = tokenRef.current;
    if (!currentToken) return;
    try {
      const list = await api.listDevices(currentToken);
      if (tokenRef.current !== currentToken) return;
      setDevices(list);
      setDevicesError('');
    } catch (err) {
      if (tokenRef.current !== currentToken) return;
      if (err instanceof ApiError && err.status === 401) logout();
      else {
        setDevicesError(
          err instanceof Error ? err.message : 'Could not load devices.',
        );
      }
    }
  };
  const openProfile = () => {
    setProfileName(user?.name ?? '');
    setProfileAvatar(user?.avatarUrl ?? '');
    setProfileOpen(true);
    void loadDevices();
  };
  const disconnectDevice = async (device: Device) => {
    if (!token) return;
    setDeviceBusy(device.id);
    try {
      const list = await api.disconnectDevice(token, device.id);
      setDevices(list);
      setDevicesError('');
      setDisconnectDeviceTarget(null);
      showToast(`Disconnected ${device.name}.`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) logout();
      else {
        showToast(
          err instanceof Error ? err.message : 'Could not disconnect device.',
          'error',
        );
      }
    } finally {
      setDeviceBusy('');
    }
  };
  const saveProfile = async () => {
    if (!token || !profileName.trim()) return;
    setProfileBusy(true);
    try {
      const updated = await api.updateMe(token, {
        name: profileName.trim(),
        avatarUrl: profileAvatar.trim(),
      });
      const next: User = {
        ...(user ?? {}),
        ...(updated ?? {}),
        name: updated?.name ?? profileName.trim(),
        avatarUrl: updated?.avatarUrl ?? (profileAvatar.trim() || undefined),
        email: updated?.email ?? user?.email,
      };
      setUser(next);
      storage.setUser(next);
      showToast('Profile saved.');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) logout();
      else {
        showToast(
          err instanceof Error ? err.message : 'Could not save profile.',
          'error',
        );
      }
    } finally {
      setProfileBusy(false);
    }
  };

  // --- Settings: integrations --------------------------------------------------
  const loadIntegrations = useCallback(async () => {
    const currentToken = tokenRef.current;
    if (!currentToken || phaseRef.current !== 'ready') return;
    try {
      const list = await api.listIntegrations(currentToken);
      if (tokenRef.current !== currentToken) return;
      setIntegrations(list);
      setIntegrationsError('');
      setPendingIntegration((pending) =>
        pending && list.some((i) => i.provider === pending && i.connected) ? null : pending,
      );
    } catch (err) {
      if (tokenRef.current !== currentToken) return;
      if (err instanceof ApiError && err.status === 401) logout();
      else {
        setIntegrationsError(
          err instanceof ApiError && (err.status === 404 || err.status === 501)
            ? 'Integrations unavailable.'
            : err instanceof Error ? err.message : 'Could not load integrations.',
        );
      }
    }
  }, [logout]);

  // Poll status while Settings is open; faster while a connect is pending
  // in the system browser.
  useEffect(() => {
    if (view !== 'settings' || phase !== 'ready' || !token) return;
    void loadIntegrations();
    void loadWebhook();
    const timer = setInterval(
      () => void loadIntegrations(),
      pendingIntegration ? 2000 : 5000,
    );
    return () => clearInterval(timer);
  }, [view, phase, token, pendingIntegration, loadIntegrations]);


  const loadWebhook = useCallback(async () => {
    const currentToken = tokenRef.current;
    if (!currentToken || phaseRef.current !== 'ready') return;
    try {
      const status = await api.webhookStatus(currentToken);
      if (tokenRef.current === currentToken) setWebhook(status);
    } catch {
      if (tokenRef.current === currentToken) setWebhook({ enabled: false, tokenHint: null, lastUsedAt: null });
    }
  }, []);

  const createWebhook = async () => {
    if (!token || webhookBusy) return;
    setWebhookBusy('create');
    try {
      const { url, webhook: status } = await api.createWebhook(token);
      setWebhookUrl(url);
      setWebhook(status);
      showToast(webhook?.enabled ? 'Webhook rotated.' : 'Webhook created — copy URL now.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not create webhook.', 'error');
    } finally {
      setWebhookBusy('');
    }
  };

  const revokeWebhook = async () => {
    if (!token || webhookBusy) return;
    setWebhookBusy('revoke');
    try {
      setWebhook(await api.revokeWebhook(token));
      setWebhookUrl('');
      showToast('Webhook revoked.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not revoke webhook.', 'error');
    } finally {
      setWebhookBusy('');
    }
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`${label} copied.`);
    } catch {
      showToast('Copy failed.', 'error');
    }
  };

  const integrationName = (provider: string) =>
    INTEGRATION_DEFS.find((d) => d.provider === provider)?.name ?? provider;

  const markUnconfigured = (provider: string) =>
    setUnconfigured((prev) => (prev.includes(provider) ? prev : [...prev, provider]));

  // One derived state per provider for the grid dot + detail page.
  type IntegrationState =
    | 'checking' | 'pending' | 'not_configured'
    | 'needs_reconnect' | 'connected' | 'not_connected';
  const integrationState = (provider: string, entry?: Integration): IntegrationState => {
    if (pendingIntegration === provider) return 'pending';
    if (entry?.configured === false || unconfigured.includes(provider)
      || entry?.status === 'not_configured' || entry?.status === 'not-configured') {
      return 'not_configured';
    }
    if (entry?.status === 'needs_reconnect' || entry?.status === 'needs-reconnect'
      || entry?.status === 'reconnect_required') {
      return 'needs_reconnect';
    }
    if (entry?.connected) return 'connected';
    if (integrations === null && !integrationsError) return 'checking';
    return 'not_connected';
  };
  const integrationStatusText = (state: IntegrationState, entry?: Integration): string => {
    switch (state) {
      case 'pending': return 'Waiting for browser…';
      case 'not_configured': return 'Not configured';
      case 'needs_reconnect': return 'Reconnect needed';
      case 'connected': return entry?.account ? `Connected · ${entry.account}` : 'Connected';
      case 'checking': return 'Checking…';
      default: return 'Not connected';
    }
  };
  const formatSyncTime = (iso?: string): string | null => {
    if (!iso) return null;
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    return d.toLocaleString('en-IN', {
      day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
    });
  };

  // Options auto-save: optimistic local merge, PUT partial, adopt the
  // server's fully-defaulted options. Toast confirms; failure reverts
  // from the server. Works whether or not the provider is connected —
  // the API persists options per user.
  const saveIntegrationOptions = async (
    provider: string,
    patch: IntegrationOptions,
  ): Promise<boolean> => {
    if (!token || optionsBusy) return false;
    setOptionsBusy(provider);
    setIntegrations((prev) => prev?.map((i) => (
      i.provider === provider ? { ...i, options: { ...i.options, ...patch } } : i
    )) ?? prev);
    try {
      const { options, integration } = await api.updateIntegrationOptions(token, provider, patch);
      setIntegrations((prev) => {
        if (!prev) return prev;
        if (prev.some((i) => i.provider === provider)) {
          return prev.map((i) => (i.provider === provider
            ? { ...(integration ?? i), options }
            : i));
        }
        return integration ? [...prev, { ...integration, options }] : prev;
      });
      showToast('Options saved.');
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) logout();
      else {
        showToast(
          err instanceof Error ? `Options not saved: ${err.message}` : 'Options not saved.',
          'error',
        );
        await loadIntegrations();
      }
      return false;
    } finally {
      setOptionsBusy('');
    }
  };

  // Text options save on blur (Enter blurs too); unchanged text is a no-op.
  const saveOptionText = async (
    provider: string,
    field: 'projectFilter' | 'defaultTag',
    serverValue: string,
  ) => {
    const key = `${provider}:${field}`;
    const draft = optionTextDrafts[key];
    // Another option is mid-save: keep the draft visible; refocusing and
    // blurring again retries instead of silently dropping the edit.
    if (optionsBusy && draft !== undefined && draft.trim() !== serverValue) return;
    if (draft === undefined || draft.trim() === serverValue) {
      setOptionTextDrafts((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      return;
    }
    await saveIntegrationOptions(provider, { [field]: draft.trim() });
    // Drop the draft either way: success shows the server's value,
    // failure reverts to it.
    setOptionTextDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const connectIntegration = async (provider: string) => {
    if (!token) return;
    setIntegrationBusy(`${provider}:connect`);
    try {
      const { authUrl } = await api.connectIntegration(token, provider);
      if (authUrl) {
        await openExternal(authUrl);
        setPendingIntegration(provider);
        showToast(
          'Finish in your browser.',
        );
        // Stop fast-polling after 3 minutes; status still refreshes in Settings.
        setTimeout(() => setPendingIntegration((p) => (p === provider ? null : p)), 180_000);
      } else {
        showToast(`${integrationName(provider)} connected.`);
      }
      await loadIntegrations();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) logout();
      else if (
        err instanceof ApiError &&
        (err.status === 404 || err.status === 501 || /not.?configured|not available/i.test(err.message))
      ) {
        markUnconfigured(provider);
        showToast(`${integrationName(provider)} not configured.`, 'error');
      } else {
        showToast(
          err instanceof Error ? err.message : `Could not connect ${integrationName(provider)}.`,
          'error',
        );
      }
    } finally {
      setIntegrationBusy('');
    }
  };

  const linkSlack = async () => {
    if (!token || !slackLinkCode.trim()) return;
    setIntegrationBusy('slack:link');
    try {
      await api.linkSlack(token, slackLinkCode.trim());
      setSlackLinkCode('');
      showToast('Slack linked.');
      await loadIntegrations();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) logout();
      else showToast(err instanceof Error ? err.message : 'Could not link Slack.', 'error');
    } finally {
      setIntegrationBusy('');
    }
  };

  const disconnectIntegration = async (provider: string) => {
    if (!token) return;
    setIntegrationBusy(`${provider}:disconnect`);
    try {
      await api.disconnectIntegration(token, provider);
      if (provider === 'notion') { setNotionDatabases(null); setNotionDbError(''); }
      showToast(`${integrationName(provider)} disconnected.`);
      await loadIntegrations();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) logout();
      else showToast(err instanceof Error ? err.message : 'Could not disconnect.', 'error');
    } finally {
      setIntegrationBusy('');
    }
  };

  // Manual "Sync now" only — background/job sync never reaches here and
  // stays silent. Result (or failure) is a bottom-right toast.
  const syncIntegration = async (provider: string) => {
    if (!token) return;
    setIntegrationBusy(`${provider}:sync`);
    try {
      const result = await api.syncIntegration(token, provider);
      showToast(
        result.imported != null
          ? `${integrationName(provider)} synced — ${result.imported} task${result.imported === 1 ? '' : 's'}`
          : result.message ?? `${integrationName(provider)} synced.`,
      );
      await loadIntegrations();
      await pullAndApply();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) logout();
      else if (err instanceof ApiError && /not.?configured|not connected/i.test(err.message)) {
        showToast(`${integrationName(provider)} not connected.`, 'error');
        await loadIntegrations();
      } else {
        showToast(
          err instanceof Error
            ? `${integrationName(provider)} sync failed: ${err.message}`
            : `${integrationName(provider)} sync failed.`,
          'error',
        );
      }
    } finally {
      setIntegrationBusy('');
    }
  };


  // Notion: load shared databases once connected; picking one saves
  // it server-side and syncs immediately (toast via syncIntegration).
  const notionConnected = integrations?.some((i) => i.provider === 'notion' && i.connected);
  useEffect(() => {
    if (!notionConnected || notionDatabases !== null || !token || view !== 'settings') return;
    let cancelled = false;
    api.listNotionDatabases(token)
      .then((list) => { if (!cancelled) { setNotionDatabases(list); setNotionDbError(''); } })
      .catch((err) => {
        if (cancelled) return;
        setNotionDatabases([]);
        setNotionDbError(err instanceof Error ? err.message : 'Could not load databases.');
      });
    return () => { cancelled = true; };
  }, [notionConnected, notionDatabases, token, view]);

  const selectNotionDatabase = async (databaseId: string) => {
    if (!token || !databaseId) return;
    setIntegrationBusy('notion:database');
    try {
      await api.selectNotionDatabase(token, databaseId);
      await loadIntegrations();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) logout();
      else showToast(err instanceof Error ? err.message : 'Could not set database.', 'error');
      setIntegrationBusy('');
      return;
    }
    setIntegrationBusy('');
    await syncIntegration('notion');
  };

  // --- Gate screens ------------------------------------------------------------
  if (phase === 'loading') {
    return (
      <div className="gate">
        <div className="gate-card">
          <img src={duckPeek} alt="" className="gate-duck" />
          <h1>YoloDay</h1>
          <p className="muted">Loading…</p>
        </div>
      </div>
    );
  }

  if (phase === 'login') {
    // Shared by the sign-in and create-account screens, below the divider.
    // Text-only provider buttons — no letter badges/icons.
    const dividerAndProviders = (
      <>
        <div className="gate-divider">or</div>
        <button
          className="gate-btn"
          onClick={() => startBrowserSignIn('google')}
          disabled={busy}
        >
          Continue with Google
        </button>
        <button
          className="gate-btn"
          onClick={() => startBrowserSignIn('github')}
          disabled={busy}
        >
          Continue with GitHub
        </button>
      </>
    );

    return (
      <div className="gate">
        <div className="gate-card">
          <img src={duckPeek} alt="" className="gate-duck" />
          <h1>YoloDay</h1>

          {waitingProvider ? (
            <div className="waiting">
              <span className="spinner" aria-hidden="true" />
              <p className="waiting-title">
                Waiting for {providerLabel(waitingProvider)} sign-in…
              </p>
              <p className="muted small">Finish in your browser.</p>
              <button className="gate-btn" onClick={reopenBrowser}>
                Reopen browser
              </button>
              <button className="gate-link" onClick={cancelBrowserSignIn}>
                Cancel
              </button>
            </div>
          ) : (
            <>
              {authScreen === 'signin' && (
                <>
                  <h2>Sign in</h2>
                  <input
                    className="gate-input"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && submitSignin()}
                    placeholder="Email"
                  />
                  <input
                    className="gate-input"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && submitSignin()}
                    placeholder="Password"
                  />
                  <button
                    className="gate-btn gate-btn-primary"
                    onClick={submitSignin}
                    disabled={busy}
                  >
                    {busy ? 'Signing in…' : 'Sign in'}
                  </button>
                  <button
                    className="gate-link"
                    onClick={() => switchScreen('forgot')}
                    disabled={busy}
                  >
                    Forgot password?
                  </button>
                  {dividerAndProviders}
                  <button
                    className="gate-link"
                    onClick={() => switchScreen('create')}
                    disabled={busy}
                  >
                    Create account
                  </button>
                </>
              )}

              {authScreen === 'create' && (
                <>
                  <h2>Create account</h2>
                  <input
                    className="gate-input"
                    type="text"
                    autoComplete="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Name"
                  />
                  <input
                    className="gate-input"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Email"
                  />
                  <input
                    className="gate-input"
                    type="password"
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && submitSignup()}
                    placeholder="Password"
                  />
                  <p className="muted small gate-hint">8+ characters</p>
                  <button
                    className="gate-btn gate-btn-primary"
                    onClick={submitSignup}
                    disabled={busy}
                  >
                    {busy ? 'Creating account…' : 'Create account'}
                  </button>
                  {dividerAndProviders}
                  <button
                    className="gate-link"
                    onClick={() => switchScreen('signin')}
                    disabled={busy}
                  >
                    Sign in
                  </button>
                </>
              )}

              {authScreen === 'signup-code' && (
                <>
                  <h2>Check your email</h2>
                  <p className="muted small">Code sent to {email.trim()}</p>
                  <input
                    className="gate-input gate-code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                    onKeyDown={(e) => e.key === 'Enter' && submitSignupVerify()}
                    placeholder="123456"
                  />
                  <button
                    className="gate-btn gate-btn-primary"
                    onClick={submitSignupVerify}
                    disabled={busy}
                  >
                    {busy ? 'Verifying…' : 'Verify'}
                  </button>
                  <button className="gate-link" onClick={resendCode} disabled={busy}>
                    Resend code
                  </button>
                  <button
                    className="gate-link"
                    onClick={() => switchScreen('create')}
                    disabled={busy}
                  >
                    Back
                  </button>
                </>
              )}

              {authScreen === 'forgot' && (
                <>
                  <h2>Forgot password</h2>
                  <input
                    className="gate-input"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && submitForgot()}
                    placeholder="Email"
                  />
                  <button
                    className="gate-btn gate-btn-primary"
                    onClick={submitForgot}
                    disabled={busy}
                  >
                    {busy ? 'Sending…' : 'Send reset link'}
                  </button>
                  <button
                    className="gate-link"
                    onClick={() => switchScreen('signin')}
                    disabled={busy}
                  >
                    Back to sign in
                  </button>
                </>
              )}

              {authScreen === 'forgot-sent' && (
                <>
                  <h2>Check your email</h2>
                  <p className="muted small">Reset link sent.</p>
                  <button
                    className="gate-link"
                    onClick={() => switchScreen('signin')}
                    disabled={busy}
                  >
                    Back to sign in
                  </button>
                </>
              )}
            </>
          )}

          {authNotice && <p className="muted small">{authNotice}</p>}
          {authError && <p className="gate-error">{authError}</p>}
          <p className="muted small" title="1 mobile + 1 laptop">{PRICE} once · lifetime</p>
        </div>
      </div>
    );
  }

  if (phase === 'paywall') {
    const benefits = [
      'Lock screen',
      'Widget & screensaver',
      'Synced tasks, notes & countdowns',
      '1 mobile + 1 laptop',
    ];
    return (
      <div className="gate">
        <div className="gate-card paywall-card">
          <img src={duckPeek} alt="" className="gate-duck" />
          <p className="paywall-eyebrow">YOLODAY LIFETIME</p>
          <h1>
            {PRICE} once. <span className="paywall-accent">Yours for life.</span>
          </h1>

          <ul className="paywall-benefits">
            {benefits.map((benefit) => (
              <li key={benefit}>
                <span className="paywall-check" aria-hidden="true">
                  ✓
                </span>
                {benefit}
              </li>
            ))}
          </ul>

          <div className="paywall-price">
            <span className="paywall-amount">{PRICE}</span>
          </div>

          <button className="gate-btn gate-btn-primary paywall-cta" onClick={openPricing}>
            Get lifetime
          </button>
          <button className="gate-btn" onClick={refreshEntitlement} disabled={busy}>
            {busy ? 'Checking…' : "Paid — refresh"}
          </button>
          {user?.email && <p className="muted small">{user.email}</p>}
          <button className="gate-link" onClick={logout}>
            Log out
          </button>
          {authNotice && <p className="muted small">{authNotice}</p>}
          {authError && <p className="gate-error">{authError}</p>}
        </div>
      </div>
    );
  }

  // --- Main app ---------------------------------------------------------------
  const detailTask = detailId ? tasks.find((t) => t.id === detailId) ?? null : null;
  const selectedIntegrationDef = selectedIntegration
    ? INTEGRATION_DEFS.find((d) => d.provider === selectedIntegration) ?? null
    : null;
  const initials = (user?.name || user?.email || 'Y')
    .trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || 'Y';

  // Settings > Advanced > Webhook & API: one-line summary for the
  // collapsed row; detail lives in the expanded panel.
  const webhookLastUsed = webhook?.lastUsedAt
    ? new Date(webhook.lastUsedAt).toLocaleString('en-IN', {
      day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
    })
    : null;
  const webhookSummary = webhook === null
    ? 'Checking…'
    : !webhook.enabled
      ? 'Not set up'
      : webhookUrl
        ? 'New URL ready'
        : webhookLastUsed
          ? `Last used ${webhookLastUsed}`
          : 'Not used yet';
  const webhookCurl = webhookUrl
    ? `curl -X POST ${webhookUrl} -H 'Content-Type: application/json' -d '{"title":"Buy milk","tags":["home"]}'`
    : '';

  const dropProps = (key: string) => ({
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (dragOver !== key) setDragOver(key);
    },
    onDragLeave: () => setDragOver((cur) => (cur === key ? null : cur)),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      const id = e.dataTransfer.getData('text/plain');
      if (id) moveTask(id, key);
      setDragOver(null);
    },
  });

  // --- Settings > Integrations: grid + detail --------------------------------
  const renderOptionToggle = (
    provider: string, label: string, value: boolean,
    patch: (next: boolean) => IntegrationOptions,
  ) => (
    <div className="option-row" key={label}>
      <span className="option-label">{label}</span>
      <button type="button" role="switch" aria-checked={value} aria-label={label}
        className={value ? 'switch switch-on' : 'switch'}
        disabled={optionsBusy === provider || integrations === null}
        onClick={() => void saveIntegrationOptions(provider, patch(!value))}>
        <span className="switch-thumb" aria-hidden="true" />
      </button>
    </div>
  );

  const renderOptionSelect = (
    provider: string, label: string, value: string,
    choices: { value: string; label: string }[],
    patch: (next: string) => IntegrationOptions,
  ) => (
    <label className="option-row" key={label}>
      <span className="option-label">{label}</span>
      <select className="option-select" aria-label={label} value={value}
        disabled={optionsBusy === provider || integrations === null}
        onChange={(e) => void saveIntegrationOptions(provider, patch(e.target.value))}>
        {choices.map((choice) => (
          <option key={choice.value} value={choice.value}>{choice.label}</option>
        ))}
      </select>
    </label>
  );

  const renderOptionText = (
    provider: string, label: string,
    field: 'projectFilter' | 'defaultTag',
    serverValue: string, placeholder: string,
  ) => {
    const key = `${provider}:${field}`;
    return (
      <label className="option-row" key={label}>
        <span className="option-label">{label}</span>
        <input className="option-input" aria-label={label} placeholder={placeholder}
          disabled={integrations === null}
          value={optionTextDrafts[key] ?? serverValue}
          onChange={(e) => setOptionTextDrafts((prev) => ({ ...prev, [key]: e.target.value }))}
          onBlur={() => void saveOptionText(provider, field, serverValue)}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
      </label>
    );
  };

  const renderIntegrationOptions = (def: IntegrationDef, entry?: Integration) => {
    const o: IntegrationOptions = entry?.options ?? {};
    let rows: React.ReactNode = null;
    if (def.provider === 'jira') {
      rows = (
        <>
          {renderOptionToggle(def.provider, 'Assigned to me', o.assignedToMeOnly ?? true,
            (v) => ({ assignedToMeOnly: v }))}
          {renderOptionSelect(def.provider, 'Order by', o.orderBy ?? 'sla', [
            { value: 'sla', label: 'SLA' },
            { value: 'due', label: 'Due date' },
            { value: 'updated', label: 'Updated' },
          ], (v) => ({ orderBy: v as IntegrationOptions['orderBy'] }))}
          {renderOptionToggle(def.provider, 'Done', o.includeDone ?? false,
            (v) => ({ includeDone: v }))}
          {renderOptionText(def.provider, 'Projects', 'projectFilter',
            o.projectFilter ?? '', 'e.g. ENG, OPS')}
        </>
      );
    } else if (def.provider === 'notion') {
      rows = (
        <>
          {renderOptionToggle(def.provider, 'Undated', o.includeUndated ?? false,
            (v) => ({ includeUndated: v }))}
          {renderOptionToggle(def.provider, 'Done', o.includeDone ?? false,
            (v) => ({ includeDone: v }))}
        </>
      );
    } else if (def.provider === 'google-calendar') {
      rows = (
        <>
          {renderOptionSelect(def.provider, 'Range', String(o.rangeDays ?? 1), [
            { value: '1', label: 'Today' },
            { value: '7', label: 'Next 7 days' },
          ], (v) => ({ rangeDays: Number(v) === 7 ? 7 : 1 }))}
          {renderOptionToggle(def.provider, 'All-day', o.includeAllDay ?? true,
            (v) => ({ includeAllDay: v }))}
        </>
      );
    } else if (def.provider === 'slack') {
      rows = (
        <>
          {renderOptionText(def.provider, 'Tag', 'defaultTag',
            o.defaultTag ?? 'slack', 'slack')}
          {renderOptionSelect(def.provider, 'Date', o.defaultDate ?? 'today', [
            { value: 'today', label: 'Today' },
            { value: 'tomorrow', label: 'Tomorrow' },
          ], (v) => ({ defaultDate: v as IntegrationOptions['defaultDate'] }))}
        </>
      );
    }
    if (!rows) return null;
    const connected = entry?.connected === true;
    return (
      <section className="card settings-card">
        <div className="section-head">
          <h2>Options</h2>
          {!connected && <InfoTip text="Saved now, applied when you connect." />}
        </div>
        <div className="option-list">{rows}</div>
      </section>
    );
  };

  const renderIntegrationDetail = (def: IntegrationDef) => {
    const entry = integrations?.find((i) => i.provider === def.provider);
    const state = integrationState(def.provider, entry);
    const connected = state === 'connected';
    const needsReconnect = state === 'needs_reconnect';
    const notConfigured = state === 'not_configured';
    const pending = state === 'pending';
    const busyHere = integrationBusy.startsWith(`${def.provider}:`);
    const lastSync = formatSyncTime(entry?.lastSyncAt);
    const lastError = entry?.lastError
      ?? (needsReconnect ? entry?.message : undefined);
    const connectLabel = pending
      ? 'Waiting for browser…'
      : integrationBusy === `${def.provider}:connect`
        ? 'Connecting…'
        : needsReconnect ? 'Reconnect' : 'Connect';
    return (
      <div className="integration-detail">
        <button type="button" className="back-btn"
          onClick={() => setSelectedIntegration(null)}>
          <span className="back-chevron" aria-hidden="true"><ChevronIcon /></span>
          Integrations
        </button>
        <header className="integration-detail-head">
          <IntegrationMark def={def} size={56} />
          <div className="integration-detail-meta">
            <h1>{def.name} <InfoTip text={def.hint} /></h1>
          </div>
        </header>

        {integrationsError && (
          <p className="gate-error">
            {integrationsError}{' '}
            <button type="button" className="gate-link" onClick={() => void loadIntegrations()}>Retry</button>
          </p>
        )}

        <section className="card settings-card">
          <dl className="integration-facts">
            <div>
              <dt>Status</dt>
              <dd>{integrationStatusText(state, entry)}</dd>
            </div>
            {entry?.account && (
              <div>
                <dt>Account</dt>
                <dd>{entry.account}</dd>
              </div>
            )}
            {def.sync && (
              <div>
                <dt>Synced</dt>
                <dd>{lastSync ?? 'Never'}</dd>
              </div>
            )}
            {def.provider === 'notion' && connected && (
              <div>
                <dt>Database</dt>
                <dd>{entry?.notionDatabaseName ?? 'Not chosen'}</dd>
              </div>
            )}
            {lastError && !notConfigured && (
              <div>
                <dt>Error</dt>
                <dd className="integration-error-text">{lastError}</dd>
              </div>
            )}
          </dl>

          {notConfigured && (
            <div className="integration-note">
              <p>Not configured on server.</p>
              {entry?.missingEnv && entry.missingEnv.length > 0 && (
                <p className="integration-env-list">
                  Missing:{' '}
                  {entry.missingEnv.map((name) => (
                    <code key={name} className="webhook-inline-code">{name}</code>
                  ))}
                </p>
              )}
              {!entry?.missingEnv && entry?.message && <p className="muted">{entry.message}</p>}
            </div>
          )}

          {pending && (
            <p className="muted small">Finish in your browser.</p>
          )}


          <div className="integration-detail-actions">
            {!connected && (
              <button type="button" className="add-btn integration-primary"
                disabled={busyHere || pending || notConfigured || integrations === null}
                onClick={() => void connectIntegration(def.provider)}>
                {connectLabel}
              </button>
            )}
            {connected && def.sync && (
              <button type="button" className="connect" disabled={busyHere}
                onClick={() => void syncIntegration(def.provider)}>
                {integrationBusy === `${def.provider}:sync` ? 'Syncing…' : 'Sync now'}
              </button>
            )}
            {(connected || needsReconnect) && (
              <button type="button" className="btn-danger" disabled={busyHere}
                onClick={() => setDisconnectTarget(def.provider)}>
                {integrationBusy === `${def.provider}:disconnect` ? 'Disconnecting…' : 'Disconnect'}
              </button>
            )}
          </div>
        </section>

        {def.provider === 'slack' && (
          <section className="card settings-card">
            <div className="section-head">
              <h2>Slack</h2>
              <InfoTip text="Connect installs YoloDay in your workspace. Teammates get a one-time link code from /yoloday." />
            </div>
            <p className="muted small">
              <code className="webhook-inline-code">/yoloday buy milk tomorrow</code>
            </p>
            {!connected && !notConfigured && (
              <div className="integration-actions integration-link-row">
                <input
                  className="gate-input slack-link-input"
                  value={slackLinkCode}
                  onChange={(e) => setSlackLinkCode(e.target.value.toUpperCase())}
                  onKeyDown={(e) => { if (e.key === 'Enter') void linkSlack(); }}
                  placeholder="Link code"
                  aria-label="Slack link code"
                />
                <button type="button" className="connect"
                  disabled={busyHere || !slackLinkCode.trim()}
                  onClick={() => void linkSlack()}>
                  {integrationBusy === 'slack:link' ? 'Linking…' : 'Link'}
                </button>
              </div>
            )}
          </section>
        )}

        {def.provider === 'notion' && connected && (
          <section className="card settings-card">
            <div className="section-head">
              <h2>Database</h2>
              <InfoTip text="Dated pages become tasks. Choosing syncs immediately." />
            </div>
            {notionDatabases === null ? (
              <p className="muted small">Loading…</p>
            ) : notionDatabases.length === 0 ? (
              <p className="muted small">
                {notionDbError || 'No databases shared. Reconnect and select one.'}
              </p>
            ) : (
              <select
                className="gate-input notion-db-select"
                aria-label="Notion database"
                value={entry?.notionDatabaseId ?? ''}
                disabled={busyHere}
                onChange={(e) => void selectNotionDatabase(e.target.value)}
              >
                <option value="" disabled>Choose a database</option>
                {notionDatabases.map((db) => (
                  <option key={db.id} value={db.id}>{db.name}</option>
                ))}
              </select>
            )}
          </section>
        )}

        {renderIntegrationOptions(def, entry)}
      </div>
    );
  };

  // Settings > Profile: edit form, connected devices, account actions.
  // A sub-view of Settings, like the integration detail page.
  const renderProfile = () => {
    const ownDeviceId = storage.getDeviceId();
    const profileDirty =
      profileName.trim() !== (user?.name ?? '')
      || profileAvatar.trim() !== (user?.avatarUrl ?? '');
    const deviceLabel = (device: Device) =>
      device.platform === 'mobile'
        ? 'Mobile'
        : device.platform === 'desktop'
          ? 'Laptop'
          : device.platform || 'Device';
    const lastSeen = (device: Device) => {
      if (!device.lastSeenAt) return null;
      const at = new Date(device.lastSeenAt);
      return Number.isNaN(at.getTime())
        ? null
        : at.toLocaleString('en-IN', {
          day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
        });
    };
    return (
      <div className="integration-detail">
        <button type="button" className="back-btn"
          onClick={() => setProfileOpen(false)}>
          <span className="back-chevron" aria-hidden="true"><ChevronIcon /></span>
          Settings
        </button>
        <header className="integration-detail-head">
          {user?.avatarUrl
            ? <img className="avatar avatar-lg" src={user.avatarUrl} alt="" />
            : <span className="avatar avatar-lg avatar-fallback" aria-hidden="true">{initials}</span>}
          <div className="integration-detail-meta">
            <h1>{user?.name || 'Your profile'}</h1>
            {user?.email && <p className="muted small">{user.email}</p>}
            <p className="muted small" title="1 phone + 1 laptop">Lifetime · {PRICE}</p>
          </div>
        </header>

        <section className="card settings-card">
          <h2>Profile</h2>
          <div className="profile-form">
            <label>
              <span>Name</span>
              <input value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void saveProfile()}
                placeholder="Your name" />
            </label>
            <label>
              <span>Avatar</span>
              <input value={profileAvatar}
                onChange={(e) => setProfileAvatar(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void saveProfile()}
                placeholder="https://…" />
            </label>
            <div className="screensaver-actions">
              <button className="add-btn" onClick={() => void saveProfile()}
                disabled={profileBusy || !profileName.trim() || !profileDirty}>
                {profileBusy ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        </section>

        <section className="card settings-card">
          <div className="section-head">
            <h2>Devices</h2>
            <InfoTip text="Plan covers 1 phone + 1 laptop." />
          </div>
          {devicesError ? (
            <p className="gate-error">
              {devicesError}{' '}
              <button type="button" className="gate-link" onClick={() => void loadDevices()}>Retry</button>
            </p>
          ) : devices === null ? (
            <p className="muted small">Loading…</p>
          ) : devices.length === 0 ? (
            <p className="muted small">No devices.</p>
          ) : (
            <div className="device-list">
              {devices.map((device) => {
                const isOwn = device.id === ownDeviceId;
                const seen = lastSeen(device);
                return (
                  <div key={device.id} className="device-row">
                    <span className="device-icon" aria-hidden="true">
                      {device.platform === 'mobile' ? (
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none"
                          stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                          <rect x="7" y="2.5" width="10" height="19" rx="2.5" />
                          <path d="M11 18.5h2" />
                        </svg>
                      ) : (
                        <svg width="22" height="22" viewBox="0 0 24 24" fill="none"
                          stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"
                          strokeLinejoin="round">
                          <rect x="5" y="4.5" width="14" height="10" rx="1.5" />
                          <path d="M2.5 19.5h19l-1.8-3H4.3Z" />
                        </svg>
                      )}
                    </span>
                    <span className="device-meta">
                      <span className="device-name">
                        {device.name}
                        {isOwn && <span className="device-own-pill">This device</span>}
                      </span>
                      <span className="muted small">
                        {deviceLabel(device)}{seen ? ` · Seen ${seen}` : ''}
                      </span>
                    </span>
                    <button type="button" className="btn-danger device-disconnect"
                      disabled={deviceBusy === device.id}
                      onClick={() => setDisconnectDeviceTarget(device)}>
                      {deviceBusy === device.id ? 'Disconnecting…' : 'Disconnect'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="card settings-card">
          <h2>Account</h2>
          {syncStatus && syncStatus !== 'Synced' && (
            <p className="muted small">{syncStatus}</p>
          )}
          <button className="connect" onClick={logout}>Log out</button>
        </section>
      </div>
    );
  };

  const renderTagSwatches = (selected: TagColor, onPick: (color: TagColor) => void) => (
    <span className="tag-swatches" role="radiogroup" aria-label="Tag colour">
      {TAG_COLOR_KEYS.map((key) => (
        <button key={key} type="button" role="radio" aria-checked={selected === key}
          aria-label={`${key} tag colour`} title={key}
          className={selected === key ? 'tag-swatch tag-swatch-on' : 'tag-swatch'}
          style={{ background: TAG_COLORS[key] }}
          onClick={() => onPick(key)} />
      ))}
    </span>
  );

  const renderTask = (t: Task, compact = false) => {
    // Compact week/month cells show fewer chips so rows stay short.
    const maxChips = compact ? 2 : 3;
    const shownTags = t.tags.slice(0, maxChips);
    const extraTags = t.tags.slice(maxChips);
    return (
      <div
        key={t.id}
        className={compact ? 'cal-task' : 'task'}
        draggable={compact}
        onDragStart={compact ? (e) => {
          e.dataTransfer.setData('text/plain', t.id);
          e.dataTransfer.effectAllowed = 'move';
        } : undefined}
      >
        <input
          type="checkbox"
          checked={t.done}
          onChange={() => toggle(t.id)}
          aria-label={t.done ? `Mark ${t.title} not done` : `Mark ${t.title} done`}
        />
        <span className="task-main">
          <button type="button" className={t.done ? 'task-title done' : 'task-title'}
            onClick={() => setDetailId(t.id)} title={t.title}>
            {t.title}
          </button>
          {t.time && (
            <button type="button"
              className={t.done ? 'task-time task-time-done' : 'task-time'}
              title="Edit time" aria-label={`Time ${formatTaskTime(t.time)}. Edit task`}
              onClick={() => setDetailId(t.id)}>
              {formatTaskTime(t.time)}
            </button>
          )}
          {t.tags.length > 0 && (
            <span className={t.done ? 'task-tags task-tags-done' : 'task-tags'}>
              {shownTags.map((name) => (
                <button key={name} type="button" className="task-tag"
                  style={tagChipStyle(tagHex(name, tagByName), tagFilter === name)}
                  title={tagFilter === name ? `Clear ${name} filter` : `Show only ${name}`}
                  onClick={() => setTagFilter(tagFilter === name ? null : name)}>
                  <span className="tag-dot" style={{ background: tagHex(name, tagByName) }} />
                  <span className="task-tag-name">{name}</span>
                </button>
              ))}
              {extraTags.length > 0 && (
                <button type="button" className="task-tag task-tag-more"
                  title={extraTags.join(', ')}
                  onClick={() => setDetailId(t.id)}>
                  +{extraTags.length}
                </button>
              )}
            </span>
          )}
        </span>
      </div>
    );
  };

  const renderAddForDate = (key: string) =>
    addingDate === key ? (
      <div className="cal-add">
        <input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submitAdd(key);
            if (e.key === 'Escape') { setAddingDate(null); setDraft(''); }
          }}
          placeholder="Add a task…"
        />
        <button type="button" className="cal-add-btn" onClick={() => submitAdd(key)}>Add</button>
      </div>
    ) : (
      <button type="button" className="cal-add-link"
        onClick={() => { setDraft(''); setAddingDate(key); }}>
        + Add
      </button>
    );

  const gridMode: GridMode = view === 'calendar' ? 'month' : calMode;
  const rangeLabel =
    gridMode === 'day'
      ? dayLabel(anchor)
      : gridMode === 'week'
        ? (() => {
            const start = mondayOf(anchor);
            const end = addDaysKey(start, 6);
            const fmt = (k: string) => parseDateKey(k).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
            return `${fmt(start)} – ${fmt(end)}`;
          })()
        : monthLabel(anchor);

  const visibleKeys =
    gridMode === 'day'
      ? [anchor]
      : gridMode === 'week'
        ? Array.from({ length: 7 }, (_, i) => addDaysKey(mondayOf(anchor), i))
        : Array.from({ length: 42 }, (_, i) =>
            addDaysKey(mondayOf(`${anchor.slice(0, 7)}-01`), i));
  const visibleTasks = tasks.filter(
    (t) => visibleKeys.includes(t.date) && (!tagFilter || t.tags.includes(tagFilter)),
  );
  const visibleDone = visibleTasks.filter((t) => t.done).length;
  // Tags page: every task with the selected tag, soonest first.
  const tagFilterTasks = tagFilter
    ? tasks
      .filter((t) => t.tags.includes(tagFilter))
      .sort((a, b) => a.date.localeCompare(b.date) || compareTasksByTime(a, b)
        || Number(a.done) - Number(b.done) || a.createdAt - b.createdAt)
    : [];

  const renderCalendar = () => (
    <>
      <header className="head cal-head">
        <div>
          <h1>{gridMode === 'month' ? 'Calendar' : gridMode === 'day' && anchor === todayKey() ? 'Today' : gridMode === 'day' ? 'Day' : 'Week'}</h1>
          <p className="muted small">{rangeLabel} · {visibleDone}/{visibleTasks.length} done</p>
          <ProgressBar className="progress-head" done={visibleDone} total={visibleTasks.length} />
        </div>
        <div className="cal-toolbar">
          <div className="cal-nav">
            <button type="button" className="icon-btn" aria-label="Previous" onClick={() => navigate(-1)}>‹</button>
            <button type="button" className="connect"
              onClick={view === 'calendar' ? () => setAnchor(todayKey()) : openToday}>Today</button>
            <button type="button" className="icon-btn" aria-label="Next" onClick={() => navigate(1)}>›</button>
          </div>
          {view !== 'calendar' && (
            <div className="segmented" role="tablist" aria-label="Calendar view">
              {(['day', 'week'] as CalMode[]).map((mode) => (
                <button key={mode} type="button" role="tab" aria-selected={calMode === mode}
                  aria-label={mode === 'day' ? 'Day view' : 'Week view'}
                  title={mode === 'day' ? 'Day' : 'Week'}
                  className={calMode === mode ? 'segment segment-icon segment-on' : 'segment segment-icon'}
                  onClick={() => setMode(mode)}>
                  <CalModeIcon mode={mode} />
                </button>
              ))}
            </div>
          )}
        </div>
      </header>

      {allTagNames.length > 0 && (
        <div className="tag-filter" role="group" aria-label="Filter by tag">
          <button type="button"
            className={tagFilter === null ? 'tag-filter-chip tag-filter-all-on' : 'tag-filter-chip'}
            aria-pressed={tagFilter === null}
            onClick={() => setTagFilter(null)}>
            All
          </button>
          {allTagNames.map((name) => (
            <button key={name} type="button" className="tag-filter-chip"
              style={tagChipStyle(tagHex(name, tagByName), tagFilter === name)}
              aria-pressed={tagFilter === name}
              onClick={() => setTagFilter(tagFilter === name ? null : name)}>
              <span className="tag-dot" style={{ background: tagHex(name, tagByName) }} />
              {name}
              <span className="tag-filter-count">{tagCounts.get(name) ?? 0}</span>
            </button>
          ))}
        </div>
      )}

      <div key={`${gridMode}-${anchor}`}
        className={`cal-anim${navDir > 0 ? ' cal-from-right' : navDir < 0 ? ' cal-from-left' : ''}`}>
        {gridMode === 'day' && (
          <>
            <div className="add-row">
              <input
                value={addingDate ? '' : draft}
                onChange={(e) => { setAddingDate(null); setDraft(e.target.value); }}
                onKeyDown={(e) => e.key === 'Enter' && submitAdd(anchor)}
                placeholder="Add task…"
              />
              <span className="add-btn-wrap">
                <img src={duckPeek} alt="" className="duck-peek" />
                <button className="add-btn" onClick={() => submitAdd(anchor)}>Add</button>
              </span>
            </div>
            <section className="card day-card">
              {tasksOn(anchor).length === 0
                ? <p className="muted small">{tagFilter ? `No "${tagFilter}" tasks.` : 'No tasks.'}</p>
                : tasksOn(anchor).map((t) => renderTask(t))}
            </section>
          </>
        )}

        {gridMode === 'week' && (
          <div className="week-grid">
            {visibleKeys.map((key) => {
              const d = parseDateKey(key);
              const isToday = key === todayKey();
              const items = tasksOn(key);
              return (
                <section key={key}
                  className={`week-day${isToday ? ' is-today' : ''}${dragOver === key ? ' drag-over' : ''}`}
                  {...dropProps(key)}>
                  <button type="button" className="week-day-head" onClick={() => openDay(key)}>
                    <span>{d.toLocaleDateString('en-IN', { weekday: 'short' })}</span>
                    <span className={isToday ? 'date-badge date-badge-today' : 'date-badge'}>{d.getDate()}</span>
                  </button>
                  {items.length > 0 && (
                    <ProgressBar className="progress-mini"
                      done={items.filter((t) => t.done).length} total={items.length} />
                  )}
                  <div className="week-tasks">
                    {items.map((t) => renderTask(t, true))}
                  </div>
                  {renderAddForDate(key)}
                </section>
              );
            })}
          </div>
        )}

        {gridMode === 'month' && (
          <div className="month-wrap">
            <div className="month-weekdays">
              {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <span key={d}>{d}</span>)}
            </div>
            <div className="month-grid">
              {visibleKeys.map((key) => {
                const d = parseDateKey(key);
                const inMonth = key.slice(0, 7) === anchor.slice(0, 7);
                const isToday = key === todayKey();
                const items = tasksOn(key);
                return (
                  <section key={key}
                    className={`month-day${inMonth ? '' : ' other-month'}${dragOver === key ? ' drag-over' : ''}`}
                    {...dropProps(key)}>
                    <button type="button" className="month-day-head" onClick={() => openDay(key)}
                      aria-label={dayLabel(key)}>
                      <span className={isToday ? 'date-badge date-badge-today' : 'date-badge'}>{d.getDate()}</span>
                    </button>
                    {items.length > 0 && (
                      <ProgressBar className="progress-mini"
                        done={items.filter((t) => t.done).length} total={items.length} />
                    )}
                    <div className="month-tasks">
                      {items.slice(0, 3).map((t) => renderTask(t, true))}
                      {items.length > 3 && (
                        <button type="button" className="cal-more" onClick={() => openDay(key)}>
                          +{items.length - 3} more
                        </button>
                      )}
                    </div>
                    {renderAddForDate(key)}
                  </section>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </>
  );

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="workspace-head">
          <span className="workspace-duck">
            <img src={duckPeek} alt="" className="wordmark-duck" />
          </span>
          <span className="workspace-meta">
            <span className="workspace-name">YoloDay</span>
            <span className="workspace-date">{today}</span>
          </span>
        </div>
        <nav aria-label="Main">
          <button type="button" aria-current={view === 'today' ? 'page' : undefined}
            className={view === 'today' ? 'nav active' : 'nav'} onClick={openToday}>
            <NavIcon view="today" /><span className="nav-label">Today</span>
          </button>
          <button type="button" aria-current={view === 'calendar' ? 'page' : undefined}
            className={view === 'calendar' ? 'nav active' : 'nav'} onClick={openCalendar}>
            <NavIcon view="calendar" /><span className="nav-label">Calendar</span>
          </button>
          <div className="nav-group">
            <div className={view === 'notes' ? 'nav-row nav-row-active' : 'nav-row'}>
              <button type="button" aria-current={view === 'notes' ? 'page' : undefined}
                className={view === 'notes' ? 'nav active' : 'nav'} onClick={openNotes}>
                <NavIcon view="notes" /><span className="nav-label">Notes</span>
              </button>
              <button type="button" className="nav-chevron"
                aria-expanded={sideExpanded.notes}
                aria-label={sideExpanded.notes ? 'Collapse notes' : 'Expand notes'}
                onClick={() => toggleSideExpanded('notes')}>
                <span className={sideExpanded.notes
                  ? 'nav-chevron-icon nav-chevron-open' : 'nav-chevron-icon'}
                  aria-hidden="true">
                  <ChevronIcon />
                </span>
              </button>
            </div>
            {sideExpanded.notes && (
              <div className="side-children">
                {notes.length === 0 ? (
                  <button type="button" className="side-child side-child-muted"
                    onClick={openNotes}>
                    <span className="side-child-spacer" aria-hidden="true" />
                    <span className="side-child-label">No notes yet</span>
                  </button>
                ) : (
                  <>
                    {sortNotes(notes).slice(0, 5).map((note) => (
                      <button key={note.id} type="button"
                        className={noteEditor?.note?.id === note.id
                          ? 'side-child side-child-active' : 'side-child'}
                        title={note.title || 'Untitled'}
                        onClick={() => openNoteFromSidebar(note)}>
                        <span className="side-note-avatar" aria-hidden="true">
                          {noteInitials(note)}
                        </span>
                        <span className="side-child-label">{note.title || 'Untitled'}</span>
                      </button>
                    ))}
                    {notes.length > 5 && (
                      <button type="button" className="side-child side-child-more"
                        onClick={openNotes}>
                        <span className="side-child-spacer" aria-hidden="true" />
                        <span className="side-child-label">View all</span>
                        <span className="side-child-count">{notes.length}</span>
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
          <div className="nav-group">
            <div className={view === 'tags' ? 'nav-row nav-row-active' : 'nav-row'}>
              <button type="button" aria-current={view === 'tags' ? 'page' : undefined}
                className={view === 'tags' ? 'nav active' : 'nav'} onClick={openTags}>
                <NavIcon view="tags" /><span className="nav-label">Tags</span>
              </button>
              <button type="button" className="nav-chevron"
                aria-expanded={sideExpanded.tags}
                aria-label={sideExpanded.tags ? 'Collapse tags' : 'Expand tags'}
                onClick={() => toggleSideExpanded('tags')}>
                <span className={sideExpanded.tags
                  ? 'nav-chevron-icon nav-chevron-open' : 'nav-chevron-icon'}
                  aria-hidden="true">
                  <ChevronIcon />
                </span>
              </button>
            </div>
            {sideExpanded.tags && (
              <div className="side-children">
                {allTagNames.length === 0 ? (
                  <button type="button" className="side-child side-child-muted"
                    onClick={openTags}>
                    <span className="side-child-spacer" aria-hidden="true" />
                    <span className="side-child-label">No tags yet</span>
                  </button>
                ) : (
                  <>
                    {allTagNames.slice(0, 5).map((name) => (
                      <button key={name} type="button"
                        className={tagFilter === name
                          ? 'side-child side-child-active' : 'side-child'}
                        title={`Show tasks tagged ${name}`}
                        onClick={() => openTagFromSidebar(name)}>
                        <span className="tag-dot side-tag-dot"
                          style={{ background: tagHex(name, tagByName) }}
                          aria-hidden="true" />
                        <span className="side-child-label">{name}</span>
                        <span className="side-child-count">{tagCounts.get(name) ?? 0}</span>
                      </button>
                    ))}
                    {allTagNames.length > 5 && (
                      <button type="button" className="side-child side-child-more"
                        onClick={() => { setTagFilter(null); openTags(); }}>
                        <span className="side-child-spacer" aria-hidden="true" />
                        <span className="side-child-label">View all</span>
                        <span className="side-child-count">{allTagNames.length}</span>
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
          <div className="nav-separator" aria-hidden="true" />
          <button type="button" aria-current={view === 'settings' ? 'page' : undefined}
            className={view === 'settings' ? 'nav active' : 'nav'}
            onClick={() => { setSelectedIntegration(null); setProfileOpen(false); setView('settings'); }}>
            <NavIcon view="settings" /><span className="nav-label">Settings</span>
          </button>
        </nav>
        <button type="button" className="side-profile"
          onClick={() => { setSelectedIntegration(null); setView('settings'); openProfile(); }}
          aria-label={`Profile: ${user?.name || 'Your profile'}`}>
          {user?.avatarUrl
            ? <img className="side-avatar" src={user.avatarUrl} alt="" />
            : <span className="side-avatar side-avatar-fallback" aria-hidden="true">{initials}</span>}
          <span className="side-profile-meta">
            <span className="side-profile-name">{user?.name || 'Your profile'}</span>
            {user?.email && <span className="side-profile-email">{user.email}</span>}
          </span>
        </button>
      </aside>

      <main className="main">
       <div className="main-inner">
        {deviceConflict && (
          <div className="notice device-conflict">
            <p title="Plan covers 1 phone + 1 laptop.">
              Another laptop is connected. Replace it?
            </p>
            <div className="conflict-actions">
              <button className="add-btn" onClick={replaceDevice} disabled={busy}>
                {busy ? 'Replacing…' : 'Replace'}
              </button>
              <button className="connect" onClick={logout}>Log out</button>
            </div>
          </div>
        )}
        {(view === 'today' || view === 'calendar') && renderCalendar()}

        {view === 'notes' && (
          <>
            <header className="head"><h1>Notes</h1></header>

            <section className="card notes-card">
              <div className="notes-head">
                <h2>Countdowns</h2>
                <button type="button" className="connect"
                  onClick={() => setCountdownEditor({ countdown: null })}>
                  Add
                </button>
              </div>
              {countdowns.length === 0 ? (
                <p className="muted small">No countdowns.</p>
              ) : (
                <div className="countdown-grid">
                  {sortCountdowns(countdowns).map((countdown) => (
                    <button key={countdown.id} type="button" className="countdown-card"
                      onClick={() => setCountdownEditor({ countdown })}>
                      <span className="countdown-title">{countdown.title}</span>
                      <span className="countdown-card-foot">
                        <span className="muted small">{shortDate(countdown.targetDate)}</span>
                        <span className="countdown-pill">{countdownLabel(countdown.targetDate)}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            <section className="card notes-card">
              <div className="notes-head">
                <h2>Notes</h2>
                <button type="button" className="connect" title="Pin a note for your lock screen"
                  onClick={() => setNoteEditor({ note: null })}>
                  Add
                </button>
              </div>
              {notes.length === 0 ? (
                <p className="muted small">No notes.</p>
              ) : (
                <div className="notes-grid">
                  {sortNotes(notes).map((note) => {
                    const tint = noteTint(note);
                    return (
                      <article key={note.id} className="note-card"
                        style={{ background: `linear-gradient(160deg, ${tint}1f, ${tint}0a 55%, transparent), var(--surface)`, borderColor: `${tint}33` }}>
                        <div className="note-card-head">
                          <span className="note-tile" aria-hidden="true"
                            style={{ background: `${tint}26`, color: tint, borderColor: `${tint}40` }}>
                            {noteInitials(note)}
                          </span>
                          <button type="button"
                            className={note.pinned ? 'pin-btn pin-on' : 'pin-btn'}
                            aria-label={note.pinned ? `Unpin ${note.title || 'note'}` : `Pin ${note.title || 'note'}`}
                            title={note.pinned ? 'Unpin' : 'Pin'}
                            onClick={() => togglePin(note)}>
                            <PinIcon filled={note.pinned} />
                          </button>
                        </div>
                        <button type="button" className="note-card-main"
                          onClick={() => setNoteEditor({ note })}>
                          <span className="note-title">{note.title || 'Untitled'}</span>
                          {note.body && (
                            <span className="note-body muted"
                              style={{ WebkitLineClamp: notePreviewLines(note) }}>
                              {note.body}
                            </span>
                          )}
                          {note.date && <span className="note-card-date">{shortDate(note.date)}</span>}
                        </button>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        )}

        {view === 'tags' && (
          <>
            <header className="head"><h1>Tags</h1></header>

            <section className="card settings-card tags-card">
              <div className="section-head">
                <h2>Tags</h2>
                <InfoTip text="Renaming or deleting updates every task." />
              </div>
              <div className="tag-create">
                <input value={newTagName} maxLength={40} placeholder="New tag"
                  aria-label="New tag name"
                  onChange={(e) => setNewTagName(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && createTag()} />
                {renderTagSwatches(newTagColor, setNewTagColor)}
                <button type="button" className="connect" onClick={createTag}
                  disabled={!newTagName.trim()}>
                  Add
                </button>
              </div>
              {tagDefs.length === 0 && allTagNames.length === 0 ? (
                <p className="muted small">No tags.</p>
              ) : (
                <div className="tag-list">
                  {[...tagDefs]
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .map((def) => {
                      const count = tagCounts.get(def.name) ?? 0;
                      const renaming = renamingTagId === def.id;
                      return (
                        <div key={def.id} className={tagFilter === def.name ? 'tag-row tag-row-selected' : 'tag-row'}>
                          <div className="tag-row-main">
                            <button type="button" className="tag-dot-btn"
                              aria-label={`Recolour tag ${def.name}`}
                              title="Recolour"
                              onClick={() => {
                                setRecolorTagId(recolorTagId === def.id ? null : def.id);
                                setRenamingTagId(null);
                              }}>
                              <span className="tag-dot tag-dot-lg"
                                style={{ background: TAG_COLORS[def.color] }} />
                            </button>
                            {renaming ? (
                              <input className="tag-rename-input" value={renameTagDraft}
                                autoFocus maxLength={40} aria-label="Tag name"
                                onChange={(e) => setRenameTagDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') renameTag(def);
                                  if (e.key === 'Escape') setRenamingTagId(null);
                                }} />
                            ) : (
                              <button type="button" className="tag-row-name tag-row-name-btn"
                                aria-pressed={tagFilter === def.name}
                                title={tagFilter === def.name ? `Clear ${def.name} filter` : `Show tasks tagged ${def.name}`}
                                onClick={() => setTagFilter(tagFilter === def.name ? null : def.name)}>
                                {def.name}
                              </button>
                            )}
                            <span className="muted small">
                              {count} task{count === 1 ? '' : 's'}
                            </span>
                            {count > 0 && (
                              <ProgressBar className="progress-tag"
                                done={tagDoneCounts.get(def.name) ?? 0} total={count} />
                            )}
                            <span className="tag-row-actions">
                              {renaming ? (
                                <>
                                  <button type="button" className="connect"
                                    onClick={() => renameTag(def)}>Save</button>
                                  <button type="button" className="btn-danger"
                                    onClick={() => setRenamingTagId(null)}>Cancel</button>
                                </>
                              ) : (
                                <>
                                  <button type="button" className="btn-danger"
                                    onClick={() => {
                                      setRenamingTagId(def.id);
                                      setRenameTagDraft(def.name);
                                      setRecolorTagId(null);
                                    }}>Rename</button>
                                  <button type="button" className="btn-danger"
                                    onClick={() => setDeleteTagTarget(def)}>Delete</button>
                                </>
                              )}
                            </span>
                          </div>
                          {recolorTagId === def.id && (
                            <div className="tag-recolor-row">
                              {renderTagSwatches(def.color, (color) => recolorTag(def, color))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  {allTagNames
                    .filter((name) => !tagByName.has(name))
                    .map((name) => (
                      <div key={name} className={tagFilter === name ? 'tag-row tag-row-selected' : 'tag-row'}>
                        <div className="tag-row-main">
                          <span className="tag-dot tag-dot-lg tag-dot-orphan"
                            style={{ background: tagHex(name, tagByName) }} />
                          <button type="button" className="tag-row-name tag-row-name-btn"
                            aria-pressed={tagFilter === name}
                            title={tagFilter === name ? `Clear ${name} filter` : `Show tasks tagged ${name}`}
                            onClick={() => setTagFilter(tagFilter === name ? null : name)}>
                            {name}
                          </button>
                          <span className="muted small">
                            {tagCounts.get(name) ?? 0} task{(tagCounts.get(name) ?? 0) === 1 ? '' : 's'}
                          </span>
                          <ProgressBar className="progress-tag"
                            done={tagDoneCounts.get(name) ?? 0}
                            total={tagCounts.get(name) ?? 0} />
                          <span className="tag-row-actions">
                            <button type="button" className="btn-danger"
                              title="Register tag (rename/recolour)"
                              onClick={() => {
                                ensureTagsRegistered([name]);
                                showToast(`Tag "${name}" created.`);
                              }}>Add</button>
                          </span>
                        </div>
                      </div>
                    ))}
                </div>
              )}
            </section>

            {tagFilter ? (
              <section className="card settings-card tags-card">
                <div className="notes-head">
                  <h2>{tagFilter}</h2>
                  <button type="button" className="connect"
                    onClick={() => setTagFilter(null)}>
                    Clear
                  </button>
                </div>
                {tagFilterTasks.length === 0 ? (
                  <p className="muted small">No tasks.</p>
                ) : (
                  <div className="tag-task-list">
                    {tagFilterTasks.map((t) => (
                      <div key={t.id} className="tag-task-row">
                        {renderTask(t)}
                        <span className="muted small tag-task-date">
                          {t.date === todayKey() ? 'Today' : shortDate(t.date)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            ) : null}
          </>
        )}

        {view === 'settings' && selectedIntegrationDef
          ? renderIntegrationDetail(selectedIntegrationDef)
          : view === 'settings' && profileOpen
            ? renderProfile()
            : view === 'settings' && (
          <>
            <header className="head"><h1>Settings</h1></header>

            <button type="button" className="card settings-card profile-card"
              onClick={openProfile}
              aria-label={`Profile: ${user?.name || 'Your profile'}`}>
              <span className="profile-head">
                {user?.avatarUrl
                  ? <img className="avatar" src={user.avatarUrl} alt="" />
                  : <span className="avatar avatar-fallback" aria-hidden="true">{initials}</span>}
                <span className="profile-meta">
                  <span className="profile-card-name">{user?.name || 'Your profile'}</span>
                  {user?.email && <span className="muted small">{user.email}</span>}
                  <span className="muted small" title="1 phone + 1 laptop">Lifetime · {PRICE}</span>
                  {syncStatus && syncStatus !== 'Synced' && (
                    <span className="muted small">{syncStatus}</span>
                  )}
                </span>
                <span className="integration-card-chevron" aria-hidden="true">
                  <ChevronIcon />
                </span>
              </span>
            </button>

            <section className="card settings-card">
              <div className="section-head">
                <h2>Integrations</h2>
                <InfoTip text="Official OAuth only — YoloDay never sees your password." />
              </div>
              {integrationsError && (
                <p className="gate-error">
                  {integrationsError}{' '}
                  <button type="button" className="gate-link" onClick={() => void loadIntegrations()}>Retry</button>
                </p>
              )}
              <div className="integration-grid">
                {INTEGRATION_DEFS.map((def) => {
                  const entry = integrations?.find((i) => i.provider === def.provider);
                  const state = integrationState(def.provider, entry);
                  const notionNeedsDatabase = def.provider === 'notion'
                    && state === 'connected' && !entry?.notionDatabaseId;
                  const cardStatus = notionNeedsDatabase
                    ? 'Choose a database'
                    : integrationStatusText(state, entry);
                  return (
                    <button key={def.provider} type="button" className="integration-card"
                      onClick={() => setSelectedIntegration(def.provider)}
                      aria-label={`${def.name}: ${cardStatus}`}>
                      <IntegrationMark def={def} />
                      <span className="integration-card-meta">
                        <span className="integration-card-name">{def.name}</span>
                        <span className="integration-card-status">
                          <span className={`status-dot-lg dot-${notionNeedsDatabase ? 'needs_reconnect' : state}`} aria-hidden="true" />
                          <span className="integration-card-status-text">
                            {cardStatus}
                          </span>
                        </span>
                      </span>
                      <span className="integration-card-chevron" aria-hidden="true">
                        <ChevronIcon />
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="card settings-card advanced-card">
              <div className="section-head">
                <h2>Advanced</h2>
                <InfoTip text="Add tasks from other apps with one personal URL." />
              </div>
              <button type="button" className="advanced-row"
                aria-expanded={webhookOpen} aria-controls="webhook-panel"
                onClick={() => setWebhookOpen((open) => !open)}>
                <span className="advanced-row-meta">
                  <span className="advanced-row-title">Webhook &amp; API</span>
                  <span className="muted small">{webhookSummary}</span>
                </span>
                <span className={webhook?.enabled ? 'status-pill status-pill-on' : 'status-pill'}>
                  <span className="status-dot" aria-hidden="true" />
                  {webhook === null ? 'Checking' : webhook.enabled ? 'Active' : 'Off'}
                </span>
                <span className={webhookOpen ? 'chevron chevron-open' : 'chevron'}
                  aria-hidden="true">
                  <ChevronIcon />
                </span>
              </button>

              {webhookOpen && (
                <div className="advanced-panel" id="webhook-panel">
                  {webhook?.enabled && (
                    <p className="muted small">
                      Token …{webhook.tokenHint ?? ''}
                      {webhookLastUsed ? ` · Used ${webhookLastUsed}` : ' · Not used'}
                    </p>
                  )}

                  {webhookUrl && (
                    <div className="webhook-secret">
                      <div className="webhook-secret-head">
                        <span>Webhook URL</span>
                        <button type="button" className="connect"
                          onClick={() => void copyText(webhookUrl, 'Webhook URL')}>
                          Copy URL
                        </button>
                      </div>
                      <code className="webhook-code">{webhookUrl}</code>
                      <p className="muted small">
                        Copy now — shown once. Anyone with this URL can add tasks.
                      </p>
                    </div>
                  )}

                  <div className="webhook-actions">
                    {webhook?.enabled ? (
                      <>
                        <button type="button" className="connect"
                          disabled={Boolean(webhookBusy)}
                          onClick={() => setWebhookConfirm('rotate')}>
                          {webhookBusy === 'create' ? 'Rotating…' : 'Rotate token'}
                        </button>
                        <button type="button" className="btn-danger webhook-revoke"
                          disabled={Boolean(webhookBusy)}
                          onClick={() => setWebhookConfirm('revoke')}>
                          {webhookBusy === 'revoke' ? 'Revoking…' : 'Revoke'}
                        </button>
                      </>
                    ) : (
                      <button type="button" className="add-btn webhook-create"
                        disabled={Boolean(webhookBusy) || webhook === null}
                        onClick={() => void createWebhook()}>
                        {webhookBusy === 'create' ? 'Creating…' : 'Create'}
                      </button>
                    )}
                  </div>

                  <button type="button" className="developer-toggle"
                    aria-expanded={webhookDetailsOpen}
                    aria-controls="webhook-developer-details"
                    onClick={() => setWebhookDetailsOpen((open) => !open)}>
                    Developer
                    <span className={webhookDetailsOpen ? 'chevron chevron-open' : 'chevron'}
                      aria-hidden="true">
                      <ChevronIcon />
                    </span>
                  </button>

                  {webhookDetailsOpen && (
                    <div className="developer-details" id="webhook-developer-details">
                      {webhookUrl ? (
                        <>
                          <div className="webhook-secret-head">
                            <span>Example request</span>
                            <button type="button" className="connect"
                              onClick={() => void copyText(webhookCurl, 'curl example')}>
                              Copy curl
                            </button>
                          </div>
                          <code className="webhook-code">{webhookCurl}</code>
                        </>
                      ) : (
                        <p className="muted small">
                          {webhook?.enabled
                            ? 'Rotate token for a new URL + example.'
                            : 'Create webhook for URL + example.'}
                        </p>
                      )}
                      <dl className="webhook-presets">
                        <div>
                          <dt>Request</dt>
                          <dd>
                            POST JSON:{' '}
                            <code className="webhook-inline-code">title</code>{' '}
                            <code className="webhook-inline-code">date</code>{' '}
                            <code className="webhook-inline-code">tags</code>{' '}
                            <code className="webhook-inline-code">source</code>
                            {' '}— or plain text.
                          </dd>
                        </div>
                        <div>
                          <dt>Slack</dt>
                          <dd>
                            <code className="webhook-inline-code">/yoloday buy milk tomorrow</code>
                          </dd>
                        </div>
                        <div>
                          <dt>GitHub</dt>
                          <dd>Actions + curl example.</dd>
                        </div>
                        <div>
                          <dt>Shortcuts</dt>
                          <dd>POST plain text.</dd>
                        </div>
                      </dl>
                    </div>
                  )}
                </div>
              )}
            </section>

            <section className="card settings-card">
              <div className="section-head">
                <h2>Wallpaper</h2>
                <InfoTip text="Today's tasks, countdown and pinned note. Updates on change, including from your phone." />
              </div>
              <div className="toggle-row">
                <span>Auto-update</span>
                <button type="button" role="switch" aria-checked={wallpaperOn}
                  aria-label="Wallpaper auto-update"
                  className={wallpaperOn ? 'switch switch-on' : 'switch'}
                  onClick={() => toggleWallpaper(!wallpaperOn)}>
                  <span className="switch-thumb" aria-hidden="true" />
                </button>
              </div>
              <button className="connect" onClick={() => void applyWallpaper(true)} disabled={wallpaperBusy}>
                {wallpaperBusy ? 'Setting…' : 'Set now'}
              </button>
            </section>

            <section className="card settings-card">
              <div className="section-head">
                <h2>Screensaver</h2>
                <InfoTip text="Fullscreen tasks, countdown and pinned note when idle. Move mouse or press a key to dismiss." />
              </div>
              <div className="toggle-row">
                <span>Show when idle</span>
                <button type="button" role="switch" aria-checked={overlayPrefs.on}
                  aria-label="Show screensaver when idle"
                  className={overlayPrefs.on ? 'switch switch-on' : 'switch'}
                  onClick={() => updateOverlayPrefs({ ...overlayPrefs, on: !overlayPrefs.on })}>
                  <span className="switch-thumb" aria-hidden="true" />
                </button>
              </div>
              <label className="screensaver-delay">
                <span>Idle delay</span>
                <select value={overlayPrefs.minutes}
                  onChange={(e) => updateOverlayPrefs({
                    ...overlayPrefs,
                    minutes: Number(e.target.value) as ScreensaverDelayMinutes,
                  })}>
                  {SCREENSAVER_DELAY_OPTIONS.map((minutes) => (
                    <option key={minutes} value={minutes}>
                      {minutes} minute{minutes === 1 ? '' : 's'}
                    </option>
                  ))}
                </select>
              </label>
              <div className="screensaver-actions">
                <button className="connect" onClick={previewOverlay}>Preview</button>
                <button className="connect" onClick={() => void openSystemLockSettings()}
                  disabled={lockSettingsBusy}>
                  {lockSettingsBusy ? 'Opening…' : 'GNOME Screen Lock…'}
                </button>
              </div>
              <p className="muted small">{'Settings > Privacy & Security > Screen Lock > Blank Screen Delay to Never'}</p>
              {idleSource === 'app' && overlayPrefs.on && (
                <p className="muted small">
                  Auto-show unavailable here. Preview works.
                </p>
              )}
            </section>

            <section className="card">
              <h2>About</h2>
              <p className="muted small">YoloDay Desktop 0.1.0</p>
            </section>
          </>
        )}
       </div>
      </main>

      {toasts.length > 0 && (
        <div className="toast-stack">
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={toast.kind === 'error' ? 'toast toast-error' : 'toast'}
              role={toast.kind === 'error' ? 'alert' : 'status'}
            >
              <span className="toast-icon" aria-hidden="true">
                {toast.kind === 'error' ? '!' : '✓'}
              </span>
              <span className="toast-message">{toast.message}</span>
              <button
                type="button"
                className="toast-close"
                aria-label="Dismiss"
                onClick={() => dismissToast(toast.id)}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
      {disconnectTarget && (
        <div className="modal-backdrop" onClick={() => setDisconnectTarget(null)}>
          <div className="modal" role="alertdialog" aria-modal="true"
            aria-label={`Disconnect ${integrationName(disconnectTarget)}`}
            onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-confirm-title">
              Disconnect {integrationName(disconnectTarget)}?
            </h2>
            <p className="muted small">
              Tasks already added stay.
            </p>
            <div className="modal-actions">
              <span />
              <span className="modal-actions-right">
                <button type="button" className="connect"
                  onClick={() => setDisconnectTarget(null)}>Cancel</button>
                <button type="button" className="btn-delete-confirm"
                  onClick={() => {
                    const provider = disconnectTarget;
                    setDisconnectTarget(null);
                    void disconnectIntegration(provider);
                  }}>
                  Disconnect
                </button>
              </span>
            </div>
          </div>
        </div>
      )}
      {disconnectDeviceTarget && (
        <div className="modal-backdrop" onClick={() => setDisconnectDeviceTarget(null)}>
          <div className="modal" role="alertdialog" aria-modal="true"
            aria-label={`Disconnect ${disconnectDeviceTarget.name}`}
            onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-confirm-title">
              Disconnect {disconnectDeviceTarget.name}?
            </h2>
            <p className="muted small">
              {disconnectDeviceTarget.id === storage.getDeviceId()
                ? 'This device will be removed and re-register on next start.'
                : 'Device will be removed and re-register on next start.'}
            </p>
            <div className="modal-actions">
              <span />
              <span className="modal-actions-right">
                <button type="button" className="connect"
                  onClick={() => setDisconnectDeviceTarget(null)}>Cancel</button>
                <button type="button" className="btn-delete-confirm"
                  disabled={deviceBusy === disconnectDeviceTarget.id}
                  onClick={() => void disconnectDevice(disconnectDeviceTarget)}>
                  {deviceBusy === disconnectDeviceTarget.id ? 'Disconnecting…' : 'Disconnect'}
                </button>
              </span>
            </div>
          </div>
        </div>
      )}
      {webhookConfirm && (
        <div className="modal-backdrop" onClick={() => setWebhookConfirm(null)}>
          <div className="modal" role="alertdialog" aria-modal="true"
            aria-label={webhookConfirm === 'rotate' ? 'Rotate webhook token' : 'Revoke webhook'}
            onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-confirm-title">
              {webhookConfirm === 'rotate' ? 'Rotate token?' : 'Revoke webhook?'}
            </h2>
            <p className="muted small">
              {webhookConfirm === 'rotate'
                ? 'Current URL stops working. You get a new one.'
                : 'URL stops working. Apps using it can no longer add tasks.'}
            </p>
            <div className="modal-actions">
              <span />
              <span className="modal-actions-right">
                <button type="button" className="connect"
                  onClick={() => setWebhookConfirm(null)}>Cancel</button>
                <button type="button"
                  className={webhookConfirm === 'rotate' ? 'add-btn' : 'btn-delete-confirm'}
                  onClick={() => {
                    const action = webhookConfirm;
                    setWebhookConfirm(null);
                    if (action === 'rotate') void createWebhook();
                    else void revokeWebhook();
                  }}>
                  {webhookConfirm === 'rotate' ? 'Rotate token' : 'Revoke'}
                </button>
              </span>
            </div>
          </div>
        </div>
      )}
      {deleteTagTarget && (
        <div className="modal-backdrop" onClick={() => setDeleteTagTarget(null)}>
          <div className="modal" role="alertdialog" aria-modal="true"
            aria-label={`Delete tag ${deleteTagTarget.name}`}
            onClick={(e) => e.stopPropagation()}>
            <h2 className="modal-confirm-title">Delete tag "{deleteTagTarget.name}"?</h2>
            <p className="muted small">
              Removed from {tagCounts.get(deleteTagTarget.name) ?? 0}{' '}
              task{(tagCounts.get(deleteTagTarget.name) ?? 0) === 1 ? '' : 's'}. Tasks stay.
            </p>
            <div className="modal-actions">
              <span />
              <span className="modal-actions-right">
                <button type="button" className="connect"
                  onClick={() => setDeleteTagTarget(null)}>Cancel</button>
                <button type="button" className="btn-delete-confirm"
                  onClick={() => deleteTag(deleteTagTarget)}>Delete tag</button>
              </span>
            </div>
          </div>
        </div>
      )}
      {noteEditor && (
        <NoteModal
          key={noteEditor.note?.id ?? 'new-note'}
          note={noteEditor.note}
          onClose={() => setNoteEditor(null)}
          onSave={saveNote}
          onDelete={noteEditor.note ? () => deleteNote(noteEditor.note!.id) : undefined}
        />
      )}
      {countdownEditor && (
        <CountdownModal
          key={countdownEditor.countdown?.id ?? 'new-countdown'}
          countdown={countdownEditor.countdown}
          onClose={() => setCountdownEditor(null)}
          onSave={saveCountdown}
          onDelete={
            countdownEditor.countdown
              ? () => deleteCountdown(countdownEditor.countdown!.id)
              : undefined
          }
        />
      )}
      {detailTask && (
        <TaskDetailModal
          key={detailTask.id}
          task={detailTask}
          tagDefs={tagDefs}
          onClose={() => setDetailId(null)}
          onSave={(patch) => {
            updateTask(detailTask.id, patch);
            if (patch.tags) ensureTagsRegistered(patch.tags);
            setDetailId(null);
          }}
          onDelete={() => deleteTask(detailTask.id)}
        />
      )}
      {browserOverlayOpen && (
        <ScreensaverOverlay initialTasks={tasks} initialNotes={notes}
          initialCountdowns={countdowns} onDismiss={() => void hideOverlay()} />
      )}
    </div>
  );
}
