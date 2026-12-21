import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import ScreensaverOverlay from './ScreensaverOverlay';
import {
  ApiError, api, addDaysKey, compareTasksByTime, dateKey, defaultTagColor,
  isLifetime, normalizeTagName, normalizeTags, parseCountdownsSnapshot,
  parseDateKey, parseNotesSnapshot, parseTagsSnapshot, parseUpdatedAt,
  parseTasksSnapshot, storage, todayKey, WEB_URL,
  type Countdown, type Device, type Integration, type IntegrationOptions,
  type Note, type NotionDatabase, type Provider, type TagColor, type TagDef,
  type Task, type User, type WebhookStatus,
  type CollectionSnapshot, type TasksSnapshot,
} from './api';
import { ConfirmModal } from './components/ConfirmModal';
import { CountdownModal, type CountdownDraft } from './components/CountdownModal';
import { INTEGRATION_DEFS } from './components/IntegrationMark';
import { NoteModal, type NoteDraft } from './components/NoteModal';
import { TaskDetailModal } from './components/TaskDetailModal';
import { Toasts } from './components/Toasts';
import { isTauri, openExternal } from './external';
import { useSyncedCollection } from './hooks/useSyncedCollection';
import {
  SCREENSAVER_DISMISSED_EVENT, SCREENSAVER_READY_EVENT,
  SCREENSAVER_SHOWN_EVENT, SCREENSAVER_TASKS_EVENT, getSystemIdleMs,
  hideScreensaverWindow, loadScreensaverOverlayPrefs, openScreensaverSettings,
  saveScreensaverOverlayPrefs, showScreensaverWindow,
} from './screensaver';
import type {
  AuthScreen, CalMode, GridMode, IntegrationState, Phase, Toast, ToastKind, View,
} from './types';
import { dayLabel, mondayOf, monthLabel } from './utils/date';
import { newId } from './utils/id';
import { CalendarView } from './views/CalendarView';
import { GateView } from './views/GateView';
import { IntegrationDetailView } from './views/IntegrationDetailView';
import { IntegrationOptionsView } from './views/IntegrationOptions';
import { NotesView } from './views/NotesView';
import { ProfileView } from './views/ProfileView';
import { SettingsView } from './views/SettingsView';
import { Sidebar } from './views/Sidebar';
import { TagsView } from './views/TagsView';
import { setWallpaper } from './wallpaper';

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
  const [overlayPrefs, setOverlayPrefs] = useState(loadScreensaverOverlayPrefs);
  const [idleSource, setIdleSource] = useState<'system' | 'app' | null>(null);
  const [browserOverlayOpen, setBrowserOverlayOpen] = useState(false);
  const [lockSettingsBusy, setLockSettingsBusy] = useState(false);

  // Login form state: sign-in, create-account, verification-code, and
  // forgot-password are separate screens linked to each other (no tabs).
  const [authScreen, setAuthScreen] = useState<AuthScreen>('signin');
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
  const lastRemoteUpdatedAt = useRef<number | null>(storage.getTasksUpdatedAt());
  // Signature of a remote state we just applied, so the tasks effect does
  // not push it straight back. Signature-based (not a boolean) so a local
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
  useEffect(() => {
    if (!wallpaperOn || phase !== 'ready') return;
    const timer = setTimeout(() => {
      void applyWallpaper();
    }, 250);
    return () => clearTimeout(timer);
  }, [tasks, notes, countdowns, wallpaperOn, phase, applyWallpaper]);

  // --- In-app YoloDay screensaver overlay ------------------------------------
  // GNOME's lock screen blurs the wallpaper, so readable tasks need our own
  const overlayOpen = useRef(false);
  const overlayByIdle = useRef(false);
  const lastActivityAt = useRef(Date.now());
  // Idle-transition tracking. The overlay may only appear when idle time
  // is *observed crossing* the threshold while the session is active.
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

  if (phase !== 'ready') {
    return (
      <GateView phase={phase} busy={busy} user={user} authScreen={authScreen}
        name={name} email={email} password={password} code={code}
        authError={authError} authNotice={authNotice}
        waitingProvider={waitingProvider}
        setName={setName} setEmail={setEmail} setPassword={setPassword}
        setCode={setCode} providerLabel={providerLabel}
        startBrowserSignIn={startBrowserSignIn}
        cancelBrowserSignIn={cancelBrowserSignIn} reopenBrowser={reopenBrowser}
        switchScreen={switchScreen} submitSignin={submitSignin}
        submitSignup={submitSignup} submitSignupVerify={submitSignupVerify}
        submitForgot={submitForgot} resendCode={resendCode}
        openPricing={openPricing} refreshEntitlement={refreshEntitlement}
        logout={logout} />
    );
  }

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
    onDragOver: (e: DragEvent) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (dragOver !== key) setDragOver(key);
    },
    onDragLeave: () => setDragOver((cur) => (cur === key ? null : cur)),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      const id = e.dataTransfer.getData('text/plain');
      if (id) moveTask(id, key);
      setDragOver(null);
    },
  });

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

  return (
    <div className="shell">
      <Sidebar view={view} today={today} notes={notes} noteEditor={noteEditor}
        allTagNames={allTagNames} tagFilter={tagFilter} tagCounts={tagCounts}
        tagByName={tagByName} sideExpanded={sideExpanded} user={user}
        initials={initials} openToday={openToday} openCalendar={openCalendar}
        openNotes={openNotes} openTags={openTags}
        toggleSideExpanded={toggleSideExpanded}
        openNoteFromSidebar={openNoteFromSidebar}
        openTagFromSidebar={openTagFromSidebar} onTagFilter={setTagFilter}
        onOpenSettings={() => {
          setSelectedIntegration(null); setProfileOpen(false); setView('settings');
        }}
        onOpenProfile={() => {
          setSelectedIntegration(null); setView('settings'); openProfile();
        }} />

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
          {(view === 'today' || view === 'calendar') && (
            <CalendarView view={view} gridMode={gridMode} anchor={anchor}
              rangeLabel={rangeLabel} visibleDone={visibleDone}
              visibleTasks={visibleTasks} visibleKeys={visibleKeys}
              calMode={calMode} navDir={navDir} allTagNames={allTagNames}
              tagFilter={tagFilter} tagByName={tagByName} tagCounts={tagCounts}
              addingDate={addingDate} draft={draft} dragOver={dragOver}
              navigate={navigate} setAnchor={setAnchor} openToday={openToday}
              setMode={setMode} setTagFilter={setTagFilter}
              setAddingDate={setAddingDate} setDraft={setDraft}
              submitAdd={submitAdd} tasksOn={tasksOn} openDay={openDay}
              dropProps={dropProps} onToggleTask={toggle}
              onOpenTask={setDetailId} />
          )}
          {view === 'notes' && (
            <NotesView notes={notes} countdowns={countdowns}
              setNoteEditor={setNoteEditor}
              setCountdownEditor={setCountdownEditor} togglePin={togglePin} />
          )}
          {view === 'tags' && (
            <TagsView tagDefs={tagDefs} allTagNames={allTagNames}
              tagCounts={tagCounts} tagDoneCounts={tagDoneCounts}
              tagByName={tagByName} tagFilter={tagFilter}
              tagFilterTasks={tagFilterTasks} newTagName={newTagName}
              newTagColor={newTagColor} renamingTagId={renamingTagId}
              renameTagDraft={renameTagDraft} recolorTagId={recolorTagId}
              setNewTagName={setNewTagName} setNewTagColor={setNewTagColor}
              setRenamingTagId={setRenamingTagId}
              setRenameTagDraft={setRenameTagDraft}
              setRecolorTagId={setRecolorTagId}
              setDeleteTagTarget={setDeleteTagTarget} setTagFilter={setTagFilter}
              createTag={createTag} renameTag={renameTag} recolorTag={recolorTag}
              ensureTagsRegistered={ensureTagsRegistered} showToast={showToast}
              onToggleTask={toggle} onOpenTask={setDetailId} />
          )}
          {view === 'settings' && selectedIntegrationDef ? (
            <IntegrationDetailView def={selectedIntegrationDef}
              integrations={integrations} integrationsError={integrationsError}
              integrationBusy={integrationBusy} slackLinkCode={slackLinkCode}
              notionDatabases={notionDatabases} notionDbError={notionDbError}
              integrationState={integrationState}
              integrationStatusText={integrationStatusText}
              formatSyncTime={formatSyncTime} loadIntegrations={loadIntegrations}
              connectIntegration={connectIntegration}
              syncIntegration={syncIntegration} linkSlack={linkSlack}
              selectNotionDatabase={selectNotionDatabase}
              setSelectedIntegration={setSelectedIntegration}
              setDisconnectTarget={setDisconnectTarget}
              setSlackLinkCode={setSlackLinkCode}
              options={(
                <IntegrationOptionsView def={selectedIntegrationDef}
                  entry={integrations?.find(
                    (i) => i.provider === selectedIntegrationDef.provider)}
                  integrations={integrations} optionsBusy={optionsBusy}
                  optionTextDrafts={optionTextDrafts}
                  setOptionTextDrafts={setOptionTextDrafts}
                  saveIntegrationOptions={saveIntegrationOptions}
                  saveOptionText={saveOptionText} />
              )} />
          ) : view === 'settings' && profileOpen ? (
            <ProfileView user={user} initials={initials}
              profileName={profileName} profileAvatar={profileAvatar}
              profileBusy={profileBusy} devices={devices}
              devicesError={devicesError} deviceBusy={deviceBusy}
              syncStatus={syncStatus} setProfileName={setProfileName}
              setProfileAvatar={setProfileAvatar} setProfileOpen={setProfileOpen}
              setDisconnectDeviceTarget={setDisconnectDeviceTarget}
              saveProfile={saveProfile} loadDevices={loadDevices}
              logout={logout} />
          ) : view === 'settings' ? (
            <SettingsView user={user} initials={initials}
              syncStatus={syncStatus} integrations={integrations}
              integrationsError={integrationsError} webhook={webhook}
              webhookUrl={webhookUrl} webhookBusy={webhookBusy}
              webhookOpen={webhookOpen} webhookDetailsOpen={webhookDetailsOpen}
              webhookSummary={webhookSummary} webhookLastUsed={webhookLastUsed}
              webhookCurl={webhookCurl} wallpaperOn={wallpaperOn}
              wallpaperBusy={wallpaperBusy} overlayPrefs={overlayPrefs}
              idleSource={idleSource} lockSettingsBusy={lockSettingsBusy}
              openProfile={openProfile} loadIntegrations={loadIntegrations}
              integrationState={integrationState}
              integrationStatusText={integrationStatusText}
              setSelectedIntegration={setSelectedIntegration}
              setWebhookOpen={setWebhookOpen}
              setWebhookDetailsOpen={setWebhookDetailsOpen}
              setWebhookConfirm={setWebhookConfirm} copyText={copyText}
              createWebhook={createWebhook} toggleWallpaper={toggleWallpaper}
              applyWallpaper={applyWallpaper}
              updateOverlayPrefs={updateOverlayPrefs}
              previewOverlay={previewOverlay}
              openSystemLockSettings={openSystemLockSettings} />
          ) : null}
        </div>
      </main>

      <Toasts toasts={toasts} onDismiss={dismissToast} />
      {disconnectTarget && (
        <ConfirmModal
          label={`Disconnect ${integrationName(disconnectTarget)}`}
          title={<>Disconnect {integrationName(disconnectTarget)}?</>}
          body="Tasks already added stay."
          confirmLabel="Disconnect"
          onCancel={() => setDisconnectTarget(null)}
          onConfirm={() => {
            const provider = disconnectTarget;
            setDisconnectTarget(null);
            void disconnectIntegration(provider);
          }} />
      )}
      {disconnectDeviceTarget && (
        <ConfirmModal
          label={`Disconnect ${disconnectDeviceTarget.name}`}
          title={<>Disconnect {disconnectDeviceTarget.name}?</>}
          body={disconnectDeviceTarget.id === storage.getDeviceId()
            ? 'This device will be removed and re-register on next start.'
            : 'Device will be removed and re-register on next start.'}
          confirmLabel={deviceBusy === disconnectDeviceTarget.id
            ? 'Disconnecting…' : 'Disconnect'}
          confirmDisabled={deviceBusy === disconnectDeviceTarget.id}
          onCancel={() => setDisconnectDeviceTarget(null)}
          onConfirm={() => void disconnectDevice(disconnectDeviceTarget)} />
      )}
      {webhookConfirm && (
        <ConfirmModal
          label={webhookConfirm === 'rotate' ? 'Rotate webhook token' : 'Revoke webhook'}
          title={webhookConfirm === 'rotate' ? 'Rotate token?' : 'Revoke webhook?'}
          body={webhookConfirm === 'rotate'
            ? 'Current URL stops working. You get a new one.'
            : 'URL stops working. Apps using it can no longer add tasks.'}
          confirmLabel={webhookConfirm === 'rotate' ? 'Rotate token' : 'Revoke'}
          confirmClass={webhookConfirm === 'rotate' ? 'add-btn' : 'btn-delete-confirm'}
          onCancel={() => setWebhookConfirm(null)}
          onConfirm={() => {
            const action = webhookConfirm;
            setWebhookConfirm(null);
            if (action === 'rotate') void createWebhook();
            else void revokeWebhook();
          }} />
      )}
      {deleteTagTarget && (
        <ConfirmModal
          label={`Delete tag ${deleteTagTarget.name}`}
          title={<>Delete tag "{deleteTagTarget.name}"?</>}
          body={<>
            Removed from {tagCounts.get(deleteTagTarget.name) ?? 0}{' '}
            task{(tagCounts.get(deleteTagTarget.name) ?? 0) === 1 ? '' : 's'}. Tasks stay.
          </>}
          confirmLabel="Delete tag"
          onCancel={() => setDeleteTagTarget(null)}
          onConfirm={() => deleteTag(deleteTagTarget)} />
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
