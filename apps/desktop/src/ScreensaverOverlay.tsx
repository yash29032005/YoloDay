import { useCallback, useEffect, useRef, useState } from 'react';
import duckPeek from './assets/duck-peek3.png';
import {
  COUNTDOWNS_KEY,
  NOTES_KEY,
  TAG_COLORS,
  TAGS_KEY,
  compareTasksByTime,
  countdownLabel,
  formatTaskTime,
  defaultTagColor,
  nearestCountdown,
  normalizeCountdown,
  normalizeNote,
  normalizeTagDef,
  normalizeTagName,
  normalizeTask,
  pinnedNote,
  storage,
  todayKey,
  type Countdown,
  type Note,
  type TagDef,
  type Task,
} from './api';
import { isTauri } from './external';
import {
  SCREENSAVER_DISMISSED_EVENT,
  SCREENSAVER_READY_EVENT,
  SCREENSAVER_SHOWN_EVENT,
  SCREENSAVER_TASKS_EVENT,
  hideScreensaverWindow,
} from './screensaver';

// Fullscreen YoloDay screensaver: date/time + today's tasks (done
// included, ticked and dimmed), sharp and
// readable (unlike GNOME's lock screen, which blurs the wallpaper).
//
// Runs in its own Tauri window (label "screensaver", hash #/screensaver) and
// also as an in-window fallback for browser dev / preview. The main window
// owns the task state and pushes every change over a Tauri event, so
// realtime updates from the phone show here without reopening. Dismisses on
// mouse move (past a small threshold, after a short grace period), key
// press, or click.

const MAX_TASKS = 12;
const MAX_TAG_CHIPS = 2;

/** Hex for a tag name: registry colour, else the deterministic default. */
function tagHex(name: string, byName: Map<string, TagDef>): string {
  return TAG_COLORS[byName.get(name)?.color ?? defaultTagColor(name)];
}

export default function ScreensaverOverlay({
  initialTasks,
  initialNotes,
  initialCountdowns,
  initialTagDefs,
  onDismiss,
}: {
  /** Browser-fallback mode: tasks from the main window component. */
  initialTasks?: Task[];
  initialNotes?: Note[];
  initialCountdowns?: Countdown[];
  /** Tag registry for chip colours; defaults to the localStorage copy. */
  initialTagDefs?: TagDef[];
  /** Browser-fallback mode: called instead of hiding a Tauri window. */
  onDismiss?: () => void;
}) {
  const [tasks, setTasks] = useState<Task[]>(
    () => initialTasks ?? storage.getTasks(),
  );
  const [notes, setNotes] = useState<Note[]>(
    () => initialNotes ?? storage.getNotes(),
  );
  const [countdowns, setCountdowns] = useState<Countdown[]>(
    () => initialCountdowns ?? storage.getCountdowns(),
  );
  const [tagDefs, setTagDefs] = useState<TagDef[]>(
    () => initialTagDefs ?? storage.getTags(),
  );
  const [now, setNow] = useState(() => new Date());
  const dismissed = useRef(false);
  const shownAt = useRef(Date.now());
  const firstMouse = useRef<{ x: number; y: number } | null>(null);

  // Keep browser-fallback tasks in sync with the main component.
  useEffect(() => {
    if (initialTasks) setTasks(initialTasks);
  }, [initialTasks]);
  useEffect(() => {
    if (initialNotes) setNotes(initialNotes);
  }, [initialNotes]);
  useEffect(() => {
    if (initialCountdowns) setCountdowns(initialCountdowns);
  }, [initialCountdowns]);
  useEffect(() => {
    if (initialTagDefs) setTagDefs(initialTagDefs);
  }, [initialTagDefs]);

  // Clock.
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const dismiss = useCallback(() => {
    if (dismissed.current) return;
    dismissed.current = true;
    if (onDismiss) {
      onDismiss();
      return;
    }
    void (async () => {
      if (isTauri()) {
        try {
          const { emit } = await import('@tauri-apps/api/event');
          await emit(SCREENSAVER_DISMISSED_EVENT);
        } catch {
          // Main window also resyncs from the idle watcher.
        }
      }
      await hideScreensaverWindow();
      // Allow the next show (window is reused, component stays mounted).
      dismissed.current = false;
      shownAt.current = Date.now();
      firstMouse.current = null;
    })();
  }, [onDismiss]);

  // Realtime task updates from the main window + announce readiness so it
  // sends the current list immediately (initial localStorage read may be
  // stale if the overlay window has its own storage snapshot).
  useEffect(() => {
    if (!isTauri() || onDismiss) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void (async () => {
      try {
        const { emit, listen } = await import('@tauri-apps/api/event');
        const resetShowState = () => {
          // Window/component are reused across shows (and the main window
          // can hide us without our dismiss path running, e.g. on unlock):
          // every show starts with a fresh grace period and mouse baseline.
          dismissed.current = false;
          shownAt.current = Date.now();
          firstMouse.current = null;
        };
        const offs = await Promise.all([
          listen<unknown>(SCREENSAVER_TASKS_EVENT, (event) => {
            // Current payload: { tasks, notes, countdowns }. A bare task
            // array (older main window) still works.
            if (Array.isArray(event.payload)) {
              setTasks(event.payload.map(normalizeTask).filter(Boolean) as Task[]);
              return;
            }
            if (event.payload && typeof event.payload === 'object') {
              const payload = event.payload as Record<string, unknown>;
              if (Array.isArray(payload.tasks)) {
                setTasks(payload.tasks.map(normalizeTask).filter(Boolean) as Task[]);
              }
              if (Array.isArray(payload.notes)) {
                setNotes(payload.notes.map(normalizeNote).filter(Boolean) as Note[]);
              }
              if (Array.isArray(payload.countdowns)) {
                setCountdowns(
                  payload.countdowns.map(normalizeCountdown).filter(Boolean) as Countdown[],
                );
              }
              if (Array.isArray(payload.tags)) {
                setTagDefs(
                  payload.tags.map(normalizeTagDef).filter(Boolean) as TagDef[],
                );
              }
            }
          }),
          listen(SCREENSAVER_SHOWN_EVENT, resetShowState),
        ]);
        const onVisibility = () => {
          if (!document.hidden) resetShowState();
        };
        document.addEventListener('visibilitychange', onVisibility);
        window.addEventListener('focus', resetShowState);
        if (cancelled) {
          offs.forEach((off) => off());
          document.removeEventListener('visibilitychange', onVisibility);
          window.removeEventListener('focus', resetShowState);
          return;
        }
        unlisten = () => {
          offs.forEach((off) => off());
          document.removeEventListener('visibilitychange', onVisibility);
          window.removeEventListener('focus', resetShowState);
        };
        await emit(SCREENSAVER_READY_EVENT);
      } catch {
        // Overlay still shows the localStorage snapshot.
      }
    })();
    // Cross-window localStorage writes (main window persists every change).
    const onStorage = (event: StorageEvent) => {
      if (event.key === 'yoloday.tasks') setTasks(storage.getTasks());
      if (event.key === NOTES_KEY) setNotes(storage.getNotes());
      if (event.key === COUNTDOWNS_KEY) setCountdowns(storage.getCountdowns());
      if (event.key === TAGS_KEY) setTagDefs(storage.getTags());
    };
    window.addEventListener('storage', onStorage);
    return () => {
      cancelled = true;
      unlisten?.();
      window.removeEventListener('storage', onStorage);
    };
  }, [onDismiss]);

  // Dismiss on input. Grace period + movement threshold so the click/move
  // that was already in flight when the overlay appeared doesn't kill it.
  useEffect(() => {
    const onMouseMove = (event: MouseEvent) => {
      if (Date.now() - shownAt.current < 600) return;
      if (!firstMouse.current) {
        firstMouse.current = { x: event.clientX, y: event.clientY };
        return;
      }
      const dx = event.clientX - firstMouse.current.x;
      const dy = event.clientY - firstMouse.current.y;
      if (dx * dx + dy * dy > 64) dismiss();
    };
    const onKey = () => {
      if (Date.now() - shownAt.current < 300) return;
      dismiss();
    };
    const onClick = () => {
      if (Date.now() - shownAt.current < 600) return;
      dismiss();
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onClick);
    window.addEventListener('wheel', onClick, { passive: true });
    window.addEventListener('touchstart', onClick, { passive: true });
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onClick);
      window.removeEventListener('wheel', onClick);
      window.removeEventListener('touchstart', onClick);
    };
  }, [dismiss]);

  // Only today's tasks are listed or counted in "+N more" below:
  // other days are excluded (done stay, ticked and dimmed), and a
  // missing/invalid date
  // never equals today's key (normalizeTask's undated→today migration
  // happens upstream). Recomputed every render; the 1s clock tick rolls
  // the list over at midnight.
  const today = todayKey();
  // Timed first by time, then all-day; creation order within each group
  // so ticking a task doesn't move it (done stay ticked/dimmed).
  const todays = tasks
    .filter((t) => t.date === today)
    .sort((a, b) => compareTasksByTime(a, b)
      || a.createdAt - b.createdAt || a.title.localeCompare(b.title));
  const open = todays.filter((t) => !t.done);
  const tagByName = new Map(tagDefs.map((def) => [def.name, def]));
  const doneCount = todays.length - open.length;
  const time = now.toLocaleTimeString('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
  });
  const date = now.toLocaleDateString('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
  const countdown = nearestCountdown(countdowns);
  const pinned = pinnedNote(notes);
  const pinnedText = pinned
    ? [pinned.title, pinned.body.replace(/\s+/g, ' ').trim()].filter(Boolean).join(' — ')
    : '';

  return (
    <div className="screensaver-overlay" role="presentation">
      <header className="screensaver-head">
        <img className="screensaver-duck" src={duckPeek} alt="" />
        <div className="screensaver-time">{time}</div>
        <div className="screensaver-date">{date}</div>
        <div className="screensaver-summary">
          {todays.length === 0
            ? 'Nothing planned today'
            : open.length === 0
              ? 'All done for today'
              : `${open.length} open task${open.length === 1 ? '' : 's'}`}
          {doneCount > 0 ? ` · ${doneCount} done` : ''}
        </div>
        {countdown && (
          <div className="screensaver-countdown">
            {countdown.title} · {countdownLabel(countdown.targetDate)}
          </div>
        )}
        {pinnedText && <div className="screensaver-pinned">{pinnedText}</div>}
      </header>
      {todays.length > 0 && (
        <section className="screensaver-list">
          <ul>
            {todays.slice(0, MAX_TASKS).map((task) => {
              const tags = (Array.isArray(task.tags) ? task.tags : [])
                .map(normalizeTagName)
                .filter(Boolean);
              return (
                <li key={task.id} className={task.done ? 'screensaver-task-done' : undefined}>
                  <span
                    className={`screensaver-check${task.done ? ' screensaver-check-done' : ''}`}
                    aria-hidden="true"
                  >
                    {task.done ? '✓' : ''}
                  </span>
                  {task.time && (
                    <span className="screensaver-task-time">
                      {formatTaskTime(task.time)}
                    </span>
                  )}
                  <span className="screensaver-task-title">{task.title}</span>
                  {tags.length > 0 && (
                    <span className="screensaver-tags">
                      {tags.slice(0, MAX_TAG_CHIPS).map((name) => {
                        const hex = tagHex(name, tagByName);
                        return (
                          <span
                            key={name}
                            className="screensaver-tag"
                            style={{
                              color: hex,
                              background: `${hex}1F`,
                              borderColor: `${hex}59`,
                            }}
                          >
                            <span className="tag-dot" style={{ background: hex }} />
                            <span className="screensaver-tag-name">{name}</span>
                          </span>
                        );
                      })}
                      {tags.length > MAX_TAG_CHIPS && (
                        <span className="screensaver-tag screensaver-tag-more">
                          +{tags.length - MAX_TAG_CHIPS}
                        </span>
                      )}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          {todays.length > MAX_TASKS && (
            <p className="screensaver-more">+{todays.length - MAX_TASKS} more in YoloDay</p>
          )}
        </section>
      )}
      <footer className="screensaver-foot">
        YoloDay · move the mouse or press a key to dismiss
      </footer>
    </div>
  );
}
