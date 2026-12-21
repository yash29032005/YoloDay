import { useCallback, useEffect, useRef, useState } from 'react';
import duckPeek from './assets/duck-peek3.png';
import { storage, type Box, type Task } from './api';
import { isTauri } from './external';
import {
  SCREENSAVER_DISMISSED_EVENT,
  SCREENSAVER_READY_EVENT,
  SCREENSAVER_SHOWN_EVENT,
  SCREENSAVER_TASKS_EVENT,
  hideScreensaverWindow,
} from './screensaver';

// Fullscreen YoloDay screensaver: date/time + today's open tasks, sharp and
// readable (unlike GNOME's lock screen, which blurs the wallpaper).
//
// Runs in its own Tauri window (label "screensaver", hash #/screensaver) and
// also as an in-window fallback for browser dev / preview. The main window
// owns the task state and pushes every change over a Tauri event, so
// realtime updates from the phone show here without reopening. Dismisses on
// mouse move (past a small threshold, after a short grace period), key
// press, or click.

const BOXES: { id: Box; label: string }[] = [
  { id: 'now', label: 'Now' },
  { id: 'important', label: 'Important' },
  { id: 'later', label: 'Later' },
  { id: 'someday', label: 'Someday' },
];

const MAX_PER_BOX = 6;

export default function ScreensaverOverlay({
  initialTasks,
  onDismiss,
}: {
  /** Browser-fallback mode: tasks from the main window component. */
  initialTasks?: Task[];
  /** Browser-fallback mode: called instead of hiding a Tauri window. */
  onDismiss?: () => void;
}) {
  const [tasks, setTasks] = useState<Task[]>(
    () => initialTasks ?? storage.getTasks(),
  );
  const [now, setNow] = useState(() => new Date());
  const dismissed = useRef(false);
  const shownAt = useRef(Date.now());
  const firstMouse = useRef<{ x: number; y: number } | null>(null);

  // Keep browser-fallback tasks in sync with the main component.
  useEffect(() => {
    if (initialTasks) setTasks(initialTasks);
  }, [initialTasks]);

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
          listen<Task[]>(SCREENSAVER_TASKS_EVENT, (event) => {
            if (Array.isArray(event.payload)) setTasks(event.payload);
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

  const open = tasks.filter((t) => !t.done);
  const doneCount = tasks.length - open.length;
  const time = now.toLocaleTimeString('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
  });
  const date = now.toLocaleDateString('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  return (
    <div className="screensaver-overlay" role="presentation">
      <header className="screensaver-head">
        <img className="screensaver-duck" src={duckPeek} alt="" />
        <div className="screensaver-time">{time}</div>
        <div className="screensaver-date">{date}</div>
        <div className="screensaver-summary">
          {open.length === 0
            ? 'All done for today'
            : `${open.length} open task${open.length === 1 ? '' : 's'}`}
          {doneCount > 0 ? ` · ${doneCount} done` : ''}
        </div>
      </header>
      {open.length > 0 && (
        <div className="screensaver-boxes">
          {BOXES.map((box) => {
            const boxTasks = open.filter((t) => t.box === box.id);
            if (boxTasks.length === 0) return null;
            return (
              <section key={box.id} className="screensaver-box">
                <h2>{box.label}</h2>
                <ul>
                  {boxTasks.slice(0, MAX_PER_BOX).map((task) => (
                    <li key={task.id}>
                      <span className="screensaver-check" aria-hidden="true" />
                      <span>{task.title}</span>
                    </li>
                  ))}
                </ul>
                {boxTasks.length > MAX_PER_BOX && (
                  <p className="screensaver-more">
                    +{boxTasks.length - MAX_PER_BOX} more in YoloDay
                  </p>
                )}
              </section>
            );
          })}
        </div>
      )}
      <footer className="screensaver-foot">
        YoloDay · move the mouse or press a key to dismiss
      </footer>
    </div>
  );
}
