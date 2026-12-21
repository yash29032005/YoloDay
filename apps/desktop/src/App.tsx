import { useCallback, useEffect, useRef, useState } from 'react';
import duckPeek from './assets/duck-peek3.png';
import {
  API_URL,
  ApiError,
  Provider,
  Task,
  User,
  WEB_URL,
  api,
  isLifetime,
  parseTasksSnapshot,
  storage,
  type Box,
  type TasksSnapshot,
} from './api';
import { openExternal } from './external';
import {
  getScreensaverSettings,
  openScreensaverSettings,
  setLockWhenIdle,
  setScreensaverIdleDelay,
  type ScreensaverSettings,
} from './screensaver';
import { setWallpaper } from './wallpaper';

type View = 'today' | 'sync' | 'settings';
type Phase = 'loading' | 'login' | 'paywall' | 'ready';

const BOXES: { id: Box; label: string }[] = [
  { id: 'now', label: 'Now' },
  { id: 'important', label: 'Important' },
  { id: 'later', label: 'Later' },
  { id: 'someday', label: 'Someday' },
];

const INTEGRATIONS = [
  { name: 'Google Calendar', group: 'Calendar', hint: 'Events into Today' },
  { name: 'Outlook Calendar', group: 'Calendar', hint: 'Events into Today' },
  { name: 'Slack', group: 'Work', hint: 'Saved messages, reminders' },
  { name: 'Microsoft Teams', group: 'Work', hint: 'Meetings, mentions' },
  { name: 'Confluence', group: 'Work', hint: 'Pages you follow' },
  { name: 'Notion', group: 'Work', hint: 'Tasks and notes' },
  { name: 'Jira', group: 'Dev', hint: 'Tickets assigned to you' },
  { name: 'GitHub', group: 'Dev', hint: 'PRs and reviews' },
];

const PRICE = '₹99';

export default function App() {
  const [phase, setPhase] = useState<Phase>('loading');
  const [user, setUser] = useState<User | null>(() => storage.getUser());
  const [token, setToken] = useState<string | null>(() => storage.getToken());
  const [view, setView] = useState<View>('today');
  const [tasks, setTasks] = useState<Task[]>(() => storage.getTasks());
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState('');
  const [box, setBox] = useState<Box>('now');
  const [syncStatus, setSyncStatus] = useState('');
  const [deviceConflict, setDeviceConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  // Desktop wallpaper (Settings). Persisted per install; auto-updates below.
  const [wallpaperOn, setWallpaperOn] = useState(
    () => localStorage.getItem('yoloday.wallpaper') === '1',
  );
  const [wallpaperStatus, setWallpaperStatus] = useState('');
  const [wallpaperError, setWallpaperError] = useState(false);
  const [wallpaperBusy, setWallpaperBusy] = useState(false);
  // Linux lock screen / screensaver (Settings). Values are read from the
  // system (GNOME gsettings / KDE kscreenlockerrc), never stored locally.
  const [screensaver, setScreensaver] = useState<ScreensaverSettings | null>(null);
  const [screensaverStatus, setScreensaverStatus] = useState('');
  const [screensaverError, setScreensaverError] = useState(false);
  const [screensaverBusy, setScreensaverBusy] = useState<
    '' | 'load' | 'toggle' | 'delay' | 'open'
  >('');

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

  const screensaverDesktop = `${screensaver?.method ?? ''} ${screensaver?.desktop ?? ''}`.toLowerCase();
  const isGnomeScreensaver =
    screensaverDesktop.includes('gnome') || screensaverDesktop.includes('ubuntu');
  const isKdeScreensaver =
    screensaverDesktop.includes('kde') || screensaverDesktop.includes('plasma');
  const idleDelayMinutes =
    screensaver?.idleDelaySeconds == null
      ? null
      : Math.round(screensaver.idleDelaySeconds / 60);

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
    setPhase('login');
  }, []);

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
          if (!dirty.current) setSyncStatus('Offline — saved on this device');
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
        setSyncStatus('Offline — saved on this device');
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
      setNotice('');
      setAuthError('');
      setAuthNotice('');
      let nextUser = result.user;
      // Always confirm entitlement from the server when we can.
      try {
        nextUser = (await api.me(result.token)) ?? nextUser;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          logout();
          setAuthError('Your session expired. Please log in again.');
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
          setSyncStatus('Offline — saved on this device');
          enterWithUser(cached);
        } else {
          setPhase('login');
          setAuthError(
            `Could not reach the YoloDay server (${API_URL}). Check your connection and log in again.`,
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
        setSyncStatus('Offline — saved on this device');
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
      stream.addEventListener('ready', () => {
        attempt = 0;
        // Catch up on anything missed while disconnected. The initial
        // pull covers the first connect, so only pull once hydrated.
        if (hydrated.current) void pullAndApply();
      });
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
  }, [phase, token, applySnapshot, pullAndApply, pushNow, recordUpdatedAt]);

  // --- Desktop wallpaper -----------------------------------------------------
  // One path for the manual button and auto-updates. Reads tasksRef so a
  // debounced auto-update always renders the newest tasks.
  const applyWallpaper = useCallback(async () => {
    setWallpaperBusy(true);
    try {
      const result = await setWallpaper(tasksRef.current);
      setWallpaperError(false);
      setWallpaperStatus(`Wallpaper updated (${result.method}).`);
    } catch (err) {
      setWallpaperError(true);
      setWallpaperStatus(
        err instanceof Error ? err.message : 'Could not set the wallpaper.',
      );
    } finally {
      setWallpaperBusy(false);
    }
  }, []);

  const toggleWallpaper = (on: boolean) => {
    setWallpaperOn(on);
    localStorage.setItem('yoloday.wallpaper', on ? '1' : '0');
    if (!on) {
      setWallpaperError(false);
      setWallpaperStatus('Auto-update off. The current wallpaper stays.');
    }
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
  }, [tasks, wallpaperOn, phase, applyWallpaper]);

  // --- Linux lock screen / screensaver ---------------------------------------
  const loadScreensaver = useCallback(async () => {
    setScreensaverBusy('load');
    try {
      const settings = await getScreensaverSettings();
      setScreensaver(settings);
      setScreensaverError(!settings.supported);
      setScreensaverStatus(settings.message ?? '');
    } catch (err) {
      setScreensaver(null);
      setScreensaverError(true);
      setScreensaverStatus(
        err instanceof Error
          ? err.message
          : 'Could not read the system screen-lock settings.',
      );
    } finally {
      setScreensaverBusy('');
    }
  }, []);

  // Read current system values when Settings is opened (and refresh them if
  // the user changed them in GNOME/KDE Settings in between).
  useEffect(() => {
    if (view !== 'settings' || phase !== 'ready') return;
    void loadScreensaver();
  }, [view, phase, loadScreensaver]);

  const toggleLockWhenIdle = async (enabled: boolean) => {
    setScreensaverBusy('toggle');
    try {
      const settings = await setLockWhenIdle(enabled);
      setScreensaver(settings);
      setScreensaverError(false);
      setScreensaverStatus(
        settings.message ??
          (enabled
            ? 'Automatic screen lock is on.'
            : 'Automatic screen lock is off. You can still lock manually.'),
      );
    } catch (err) {
      setScreensaverError(true);
      setScreensaverStatus(
        err instanceof Error
          ? err.message
          : 'Could not change the system screen-lock setting.',
      );
    } finally {
      setScreensaverBusy('');
    }
  };

  const changeIdleDelay = async (minutes: number) => {
    setScreensaverBusy('delay');
    try {
      const settings = await setScreensaverIdleDelay(minutes);
      setScreensaver(settings);
      setScreensaverError(false);
      setScreensaverStatus(
        settings.message ?? `Idle delay set to ${minutes} minute${minutes === 1 ? '' : 's'}.`,
      );
    } catch (err) {
      setScreensaverError(true);
      setScreensaverStatus(
        err instanceof Error ? err.message : 'Could not change the idle delay.',
      );
    } finally {
      setScreensaverBusy('');
    }
  };

  const openSystemLockSettings = async () => {
    setScreensaverBusy('open');
    try {
      const result = await openScreensaverSettings();
      setScreensaverError(false);
      setScreensaverStatus(result.message);
    } catch (err) {
      setScreensaverError(true);
      setScreensaverStatus(
        err instanceof Error
          ? err.message
          : 'Could not open the system screen-lock settings.',
      );
    } finally {
      setScreensaverBusy('');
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
            `${providerLabel(provider)} sign-in timed out. Please try again.`,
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
                ? 'Sign-in was cancelled in the browser. Please try again.'
                : 'Browser sign-in failed. Please try again.',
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
            setAuthError('That sign-in session expired. Please try again.');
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
    if (!validEmail(value)) return setAuthError('Enter a valid email address.');
    if (!password) return setAuthError('Enter your password.');
    setBusy(true);
    setAuthError('');
    try {
      await handleAuthResult(await api.signin(value, password));
      setPassword('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in failed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const submitSignup = async () => {
    const value = email.trim();
    if (!name.trim()) return setAuthError('Enter your name.');
    if (!validEmail(value)) return setAuthError('Enter a valid email address.');
    if (password.length < 8) return setAuthError('Password must be at least 8 characters.');
    setBusy(true);
    setAuthError('');
    try {
      await api.signup(name.trim(), value, password);
      setCode('');
      setAuthScreen('signup-code');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not create your account.');
    } finally {
      setBusy(false);
    }
  };

  const submitSignupVerify = async () => {
    if (code.length !== 6) return setAuthError('Enter the 6-digit code from your email.');
    setBusy(true);
    setAuthError('');
    try {
      await handleAuthResult(await api.verifySignup(email.trim(), code));
      setCode('');
      setPassword('');
      setAuthScreen('signin');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'That code did not work.');
    } finally {
      setBusy(false);
    }
  };

  const submitForgot = async () => {
    const value = email.trim();
    if (!validEmail(value)) return setAuthError('Enter a valid email address.');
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
      setAuthError(err instanceof Error ? err.message : 'Could not send the reset link.');
    } finally {
      setBusy(false);
    }
  };

  const resendCode = async () => {
    setBusy(true);
    setAuthError('');
    try {
      await api.signup(name.trim(), email.trim(), password);
      setAuthNotice('Code sent. Check your email.');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not resend the code.');
    } finally {
      setBusy(false);
    }
  };

  const openPricing = async () => {
    setAuthError('');
    try {
      await openExternal(`${WEB_URL}/pricing`);
      setAuthNotice('Finish payment in your browser, then come back and refresh.');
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
        setAuthError(`No ${PRICE} lifetime plan on this account yet. If you just paid, wait a moment and refresh again.`);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) logout();
      else setAuthError(err instanceof Error ? err.message : 'Could not refresh. Try again.');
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
      else setNotice(err instanceof Error ? err.message : 'Could not replace the device.');
    } finally {
      setBusy(false);
    }
  };

  // --- Tasks -----------------------------------------------------------------
  const done = tasks.filter((t) => t.done).length;

  const add = () => {
    const title = draft.trim();
    if (!title) return;
    setTasks((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        title,
        box,
        done: false,
      },
    ]);
    setDraft('');
  };

  const toggle = (id: string) =>
    setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, done: !t.done } : t)));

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
          <p className="muted small">Your day, on every screen.</p>

          {waitingProvider ? (
            <div className="waiting">
              <span className="spinner" aria-hidden="true" />
              <p className="waiting-title">
                Waiting for {providerLabel(waitingProvider)} sign-in…
              </p>
              <p className="muted small">
                Finish in your browser, then come back here. This updates
                automatically — you can close the browser tab when it says so.
              </p>
              <button className="gate-btn" onClick={reopenBrowser}>
                Open browser again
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
                    New here? Create account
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
                  <p className="muted small gate-hint">At least 8 characters.</p>
                  <button
                    className="gate-btn gate-btn-primary"
                    onClick={submitSignup}
                    disabled={busy}
                  >
                    {busy ? 'Creating account…' : 'Create account'}
                  </button>
                  <p className="muted small">We'll email you a 6-digit code to verify.</p>
                  {dividerAndProviders}
                  <button
                    className="gate-link"
                    onClick={() => switchScreen('signin')}
                    disabled={busy}
                  >
                    Already have an account? Sign in
                  </button>
                </>
              )}

              {authScreen === 'signup-code' && (
                <>
                  <h2>Check your email</h2>
                  <p className="muted small">
                    Enter the 6-digit code sent to {email.trim()}.
                  </p>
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
                    {busy ? 'Verifying…' : 'Verify & continue'}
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
                  <p className="muted small">
                    Enter your email and we'll send you a reset link.
                  </p>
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
                  <p className="muted small">Reset link sent. Check your email.</p>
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
          <p className="muted small">{PRICE} once, lifetime. 1 mobile + 1 laptop.</p>
        </div>
      </div>
    );
  }

  if (phase === 'paywall') {
    const benefits = [
      'Your day on your lock screen',
      'Home-screen widget & charging screensaver',
      'Tasks synced across your devices',
      '1 mobile + 1 laptop, one account',
    ];
    return (
      <div className="gate">
        <div className="gate-card paywall-card">
          <img src={duckPeek} alt="" className="gate-duck" />
          <p className="paywall-eyebrow">YOLODAY LIFETIME</p>
          <h1>
            {PRICE} once. <span className="paywall-accent">Yours for life.</span>
          </h1>
          <p className="muted small">
            No trial, no subscription — one payment unlocks YoloDay on your
            phone and this laptop.
          </p>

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
            <span className="muted small">one-time · lifetime</span>
          </div>

          <button className="gate-btn gate-btn-primary paywall-cta" onClick={openPricing}>
            Get lifetime — {PRICE}
          </button>
          <button className="gate-btn" onClick={refreshEntitlement} disabled={busy}>
            {busy ? 'Checking…' : "I've paid — refresh"}
          </button>
          {user?.email && <p className="muted small">Logged in as {user.email}</p>}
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
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="wordmark">
          <img src={duckPeek} alt="" className="wordmark-duck" /> YoloDay
        </div>
        <nav>
          {(
            [
              ['today', 'Today'],
              ['sync', 'Sync'],
              ['settings', 'Settings'],
            ] as [View, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              className={view === id ? 'nav active' : 'nav'}
              onClick={() => setView(id)}
            >
              {label}
            </button>
          ))}
        </nav>
        {syncStatus && <p className="side-sync">{syncStatus}</p>}
        <p className="side-date">{today}</p>
      </aside>

      <main className="main">
        {deviceConflict && (
          <div className="notice device-conflict">
            <p>
              This account already has a laptop connected. YoloDay covers 1 phone + 1
              laptop — replace the other laptop with this one?
            </p>
            <div className="conflict-actions">
              <button className="add-btn" onClick={replaceDevice} disabled={busy}>
                {busy ? 'Replacing…' : 'Replace other laptop'}
              </button>
              <button className="connect" onClick={logout}>
                Log out
              </button>
            </div>
          </div>
        )}

        {view === 'today' && (
          <>
            <header className="head">
              <div>
                <h1>Today</h1>
                <p className="muted small">{today}</p>
              </div>
              <span className="muted">
                {done}/{tasks.length} done
              </span>
            </header>
            <div className="add-row">
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && add()}
                placeholder="Add a task…"
              />
              <span className="add-btn-wrap">
                <img src={duckPeek} alt="" className="duck-peek" />
                <button className="add-btn" onClick={add}>
                  Add
                </button>
              </span>
            </div>
            <div className="chips">
              {BOXES.map((b) => (
                <button
                  key={b.id}
                  className={box === b.id ? 'chip chip-on' : 'chip'}
                  onClick={() => setBox(b.id)}
                >
                  {b.label}
                </button>
              ))}
            </div>
            <div className="boxes">
              {BOXES.map((b) => {
                const items = tasks.filter((t) => t.box === b.id);
                return (
                  <section key={b.id} className="card">
                    <h2>{b.label}</h2>
                    {items.length === 0 && <p className="muted small">Nothing here.</p>}
                    {items.map((t) => (
                      <label key={t.id} className="task">
                        <input type="checkbox" checked={t.done} onChange={() => toggle(t.id)} />
                        <span className={t.done ? 'done' : ''}>{t.title}</span>
                      </label>
                    ))}
                  </section>
                );
              })}
            </div>
          </>
        )}

        {view === 'sync' && (
          <>
            <header className="head">
              <h1>Sync</h1>
              <span className="muted">Connect your work apps.</span>
            </header>
            {notice && <div className="notice">{notice}</div>}
            <div className="grid">
              {INTEGRATIONS.map((i) => (
                <section key={i.name} className="card integration">
                  <div>
                    <h2>{i.name}</h2>
                    <p className="muted small">
                      {i.group} · {i.hint}
                    </p>
                  </div>
                  <button
                    className="connect"
                    onClick={() =>
                      setNotice(
                        `Coming soon — secure OAuth connect for ${i.name} is in development. No account is linked yet.`,
                      )
                    }
                  >
                    Connect
                  </button>
                </section>
              ))}
            </div>
            <p className="muted small foot">Official OAuth only. YoloDay never sees your password.</p>
          </>
        )}

        {view === 'settings' && (
          <>
            <header className="head">
              <h1>Settings</h1>
            </header>
            <section className="card settings-card">
              <h2>Account</h2>
              {user?.email && <p className="small">{user.email}</p>}
              <p className="muted small">
                Lifetime plan · {PRICE} once · 1 phone + 1 laptop
              </p>
              {syncStatus && <p className="muted small">{syncStatus}</p>}
              <button className="connect" onClick={logout}>
                Log out
              </button>
            </section>
            <section className="card settings-card">
              <h2>Desktop wallpaper</h2>
              <p className="muted small">
                Today's open tasks on your desktop background. Updates when
                tasks change, including from your phone.
              </p>
              <label className="wallpaper-toggle">
                <input
                  type="checkbox"
                  checked={wallpaperOn}
                  onChange={(e) => toggleWallpaper(e.target.checked)}
                />
                <span>Keep wallpaper updated</span>
              </label>
              <button
                className="connect"
                onClick={() => void applyWallpaper()}
                disabled={wallpaperBusy}
              >
                {wallpaperBusy ? 'Setting…' : 'Set wallpaper now'}
              </button>
              {wallpaperStatus && (
                <p className={wallpaperError ? 'gate-error' : 'muted small'}>
                  {wallpaperStatus}
                </p>
              )}
            </section>
            <section className="card settings-card">
              <h2>Lock screen / screensaver</h2>
              <p className="muted small">
                {isKdeScreensaver
                  ? 'Control when KDE Plasma locks the screen. KDE keeps its own lock-screen wallpaper, so this changes timing only.'
                  : isGnomeScreensaver
                    ? 'On GNOME, the lock screen shows your YoloDay wallpaper. These controls decide when that lock screen appears after idle time.'
                    : 'Control when your Linux desktop locks the screen after idle time. On GNOME, the lock screen shows your YoloDay wallpaper.'}
              </p>
              {!wallpaperOn && isGnomeScreensaver && (
                <p className="muted small">
                  Turn on “Keep wallpaper updated” above so the lock screen
                  stays current with your tasks.
                </p>
              )}
              {screensaverBusy === 'load' && !screensaver && (
                <p className="muted small">Reading system screen-lock settings…</p>
              )}
              {screensaver && (
                <p className="muted small">
                  Detected: {screensaver.desktop}
                  {screensaver.method ? ` · ${screensaver.method}` : ''}
                </p>
              )}
              <label className="wallpaper-toggle">
                <input
                  type="checkbox"
                  checked={screensaver?.lockWhenIdle === true}
                  disabled={!screensaver?.supported || screensaverBusy !== ''}
                  onChange={(e) => void toggleLockWhenIdle(e.target.checked)}
                />
                <span>Lock when idle</span>
              </label>
              <label className="screensaver-delay">
                <span>Idle delay</span>
                <select
                  value={idleDelayMinutes ?? ''}
                  disabled={!screensaver?.supported || screensaverBusy !== ''}
                  onChange={(e) => void changeIdleDelay(Number(e.target.value))}
                >
                  {idleDelayMinutes == null && (
                    <option value="">Not available</option>
                  )}
                  {idleDelayMinutes != null &&
                    ![1, 5, 10, 15].includes(idleDelayMinutes) && (
                      <option value={idleDelayMinutes}>
                        {idleDelayMinutes === 0
                          ? 'Never (current)'
                          : `${idleDelayMinutes} minutes (current)`}
                      </option>
                    )}
                  <option value={1}>1 minute</option>
                  <option value={5}>5 minutes</option>
                  <option value={10}>10 minutes</option>
                  <option value={15}>15 minutes</option>
                </select>
              </label>
              <div className="screensaver-actions">
                <button
                  className="connect"
                  onClick={() => void openSystemLockSettings()}
                  disabled={screensaverBusy !== '' || !screensaver}
                >
                  {screensaverBusy === 'open'
                    ? 'Opening…'
                    : isKdeScreensaver
                      ? 'Open KDE Screen Locking settings'
                      : isGnomeScreensaver
                        ? 'Open GNOME Privacy > Screen Lock settings'
                        : 'Open system screen-lock settings'}
                </button>
                <button
                  className="connect"
                  onClick={() => void loadScreensaver()}
                  disabled={screensaverBusy !== ''}
                >
                  {screensaverBusy === 'load' ? 'Refreshing…' : 'Refresh'}
                </button>
              </div>
              {screensaverStatus && (
                <p className={screensaverError ? 'gate-error' : 'muted small'}>
                  {screensaverStatus}
                </p>
              )}
            </section>
            <section className="card">
              <h2>YoloDay Desktop</h2>
              <p className="muted small">Version 0.1.0 · Sync hub for your phone.</p>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
