import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  BackHandler,
  Platform,
  Share,
  ToastAndroid,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import * as WebBrowser from 'expo-web-browser';
import { API_URL, AUTH_KEY, AUTH_REDIRECT, DEVICE_KEY, STORAGE_KEY, SYNC_KEY, debugSync } from '../config';
import { STRINGS } from '../i18n';
import type { Lang, Strings } from '../i18n';
import { clearBackgroundSyncConfig, isNativeAvailable, openScreensaverSettings, requestBackgroundSync, setBackgroundSyncConfig, setWallpaper, updateWidget } from '../native';
import type { WallpaperTarget } from '../native';
import { subscribeTasksStream } from '../realtime';
import { makeStyles } from '../styles';
import { COLORS } from '../theme';
import type { TagColorKey } from '../theme';
import type { AuthState, AuthView, ConnectedDevice, Countdown, IntegrationOptions, IntegrationState, Note, NotionDatabaseOption, Page, SettingsState, TagDef, Task, User, ViewMode } from '../types';
import { apiErrorCode, apiErrorMessage, apiFetch, friendlyApiError, isNotConfigured } from '../utils/api';
import { deepLinkParam, extractToken, isLifetime, isValidEmail, normalizeDevices, normalizeUser } from '../utils/auth';
import { addDaysKey, dateKey, formatDateLabel, formatShortDay, isDateKey, parseDateKey } from '../utils/date';
import { defaultIntegrations, mergeIntegrations, normalizeIntegrationOptions } from '../utils/integrations';
import { countdownsSignature, lockCountdownLabel, lockPinnedNote, lockTagColors, normalizeCountdown, normalizeNote, notesSignature, sortCountdowns, sortNotes } from '../utils/notes';
import { defaultTagColorKey, mergeById, normalizeTagDef, sortTagDefs, tagDefsSignature } from '../utils/tags';
import { compareTaskTime, formatTaskTime, mergeTasks, normalizeTagName, normalizeTags, normalizeTask, parseStamp, parseTimeInput, seed, sortAllTasks, sortDayTasks, tasksSignature } from '../utils/tasks';

// App state, sync and handlers; screens receive slices of this via props.
export function useYoloDayApp() {
  const [page, setPage] = useState<Page>('today');
  const [lang, setLang] = useState<Lang>('en');
  const [name, setName] = useState('');
  const [settings, setSettings] = useState<SettingsState>({
    wallpaper: true,
    widget: true,
    screensaver: false,
    morningSummary: true,
    reminders: true,
  });
  const [tasks, setTasks] = useState<Task[]>(seed);
  const [notes, setNotes] = useState<Note[]>([]);
  const [countdowns, setCountdowns] = useState<Countdown[]>([]);
  const [tagDefs, setTagDefs] = useState<TagDef[]>([]);
  /** Active tag filter for the Day/Week/Calendar list; null = All. */
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  // VSCode-style explorer sections under the header (mobile equivalent of
  // the desktop sidebar): Notes/Tags expand in place, collapsed by default
  // so the day list stays the focus. Full pages stay in the header.
  const [notesSectionOpen, setNotesSectionOpen] = useState(false);
  const [tagsSectionOpen, setTagsSectionOpen] = useState(false);
  // Tag editor (Tags screen): null id = creating, string id = editing that one.
  const [tagEditor, setTagEditor] = useState<{ id: string | null } | null>(null);
  const [tagNameDraft, setTagNameDraft] = useState('');
  const [tagColorDraft, setTagColorDraft] = useState<TagColorKey>('yellow');
  // Dark in-app confirm dialog (native Alert follows the phone theme and
  // can render as a white sheet over the black UI).
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    body: string;
    confirmLabel: string;
    onConfirm: () => void;
  } | null>(null);
  // ⓘ explanation dialog: helper text lives here, not on the screen.
  const [infoDialog, setInfoDialog] = useState<{
    title: string;
    body: string;
  } | null>(null);
  const showInfo = (title: string, body: string) => setInfoDialog({ title, body });
  const [draft, setDraft] = useState('');
  // Note / countdown editors: null id = adding, string id = editing that one.
  const [noteEditor, setNoteEditor] = useState<{ id: string | null } | null>(null);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [noteDate, setNoteDate] = useState('');
  const [notePinned, setNotePinned] = useState(false);
  const [countdownEditor, setCountdownEditor] = useState<{ id: string | null } | null>(null);
  const [countdownTitle, setCountdownTitle] = useState('');
  const [countdownDate, setCountdownDate] = useState('');
  // Today views: Day is the default; Week is one tap away. Month = Calendar page.
  const [viewMode, setViewMode] = useState<ViewMode>('day');
  const [selectedDate, setSelectedDate] = useState<string>(dateKey());
  const [todayKey, setTodayKey] = useState<string>(dateKey());
  const viewAnim = useRef(new Animated.Value(1)).current;
  // Task detail modal (tap) + move sheet (long-press; no drag without a
  // gesture library, so moving is an explicit, labelled date pick).
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detailTitle, setDetailTitle] = useState('');
  const [detailDate, setDetailDate] = useState<string>(dateKey());
  /** Time entry text, e.g. '6:00 PM'; blank = all-day. */
  const [detailTimeDraft, setDetailTimeDraft] = useState('');
  const [detailTags, setDetailTags] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState('');
  const [moveId, setMoveId] = useState<string | null>(null);
  // Profile page (from Settings): name edit + connected devices.
  const [nameDraft, setNameDraft] = useState('');
  const [profileBusy, setProfileBusy] = useState(false);
  const [devices, setDevices] = useState<ConnectedDevice[] | null>(null);
  const [devicesBusy, setDevicesBusy] = useState<string | null>(null);
  const [devicesError, setDevicesError] = useState<string | null>(null);
  // Sync integrations (Settings only).
  const [integrations, setIntegrations] = useState<IntegrationState[]>(defaultIntegrations);
  const [integrationsBusy, setIntegrationsBusy] = useState<string | null>(null);
  const [integrationsError, setIntegrationsError] = useState<string | null>(null);
  const [integrationsUnavailable, setIntegrationsUnavailable] = useState(false);
  const [slackLinkCode, setSlackLinkCode] = useState('');
  const [notionDatabases, setNotionDatabases] = useState<NotionDatabaseOption[] | null>(null);
  // Integrations grid -> per-app detail sub-screen (null = grid in Settings).
  const [integrationDetailKey, setIntegrationDetailKey] = useState<string | null>(null);
  const [optionsBusy, setOptionsBusy] = useState<string | null>(null);
  // Text-option drafts, seeded when the detail opens, saved on blur/submit.
  const [jiraProjectFilterDraft, setJiraProjectFilterDraft] = useState('');
  const [slackDefaultTagDraft, setSlackDefaultTagDraft] = useState('');
  // Generic webhook (Settings > Advanced, collapsed by default): the full
  // URL lives only in memory right after create/rotate, never persisted.
  const [webhook, setWebhook] = useState<{
    enabled: boolean;
    tokenHint: string | null;
    lastUsedAt: string | null;
  } | null>(null);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookBusy, setWebhookBusy] = useState(false);
  const [webhookExpanded, setWebhookExpanded] = useState(false);
  const [webhookDevExpanded, setWebhookDevExpanded] = useState(false);
  const integrationsRef = useRef<IntegrationState[]>(integrations);
  const connectPollRef = useRef(0);
  const loaded = useRef(false);

  const [authState, setAuthState] = useState<AuthState>('loading');
  const [user, setUser] = useState<User | null>(null);
  const [authView, setAuthView] = useState<AuthView>('signin');
  const [authName, setAuthName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authInfo, setAuthInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [nativeBusy, setNativeBusy] = useState<WallpaperTarget | null>(null);
  // Bottom-right toasts for manual actions only (Sync now, profile save,
  // wallpaper set, …). Background/job sync never toasts.
  const [toasts, setToasts] = useState<
    { id: number; message: string; kind: 'success' | 'error' }[]
  >([]);
  const toastIdRef = useRef(0);
  const toastTimersRef = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const dismissToast = (id: number) => {
    const timer = toastTimersRef.current.get(id);
    if (timer) clearTimeout(timer);
    toastTimersRef.current.delete(id);
    setToasts((prev) => prev.filter((toast) => toast.id !== id));
  };
  const showToast = (message: string, kind: 'success' | 'error' = 'success') => {
    const id = ++toastIdRef.current;
    // Dedupe repeats, cap the stack at 3, auto-dismiss after ~3s.
    setToasts((prev) => [
      ...prev.filter((toast) => !(toast.message === message && toast.kind === kind)),
      { id, message, kind },
    ].slice(-3));
    toastTimersRef.current.set(id, setTimeout(() => dismissToast(id), 3000));
  };
  const clearToasts = () => {
    toastTimersRef.current.forEach((timer) => clearTimeout(timer));
    toastTimersRef.current.clear();
    setToasts([]);
  };
  useEffect(() => () => {
    toastTimersRef.current.forEach((timer) => clearTimeout(timer));
  }, []);

  const tokenRef = useRef<string | null>(null);
  const userRef = useRef<User | null>(null);
  const deviceIdRef = useRef<string | null>(null);
  const tasksRef = useRef<Task[]>(seed);
  const authStateRef = useRef<AuthState>('loading');
  /** True once a pull succeeded this session; pushes wait for it so a stale
   *  local list can never overwrite newer tasks from the laptop. */
  const syncReadyRef = useRef(false);
  const pullPromiseRef = useRef<Promise<boolean> | null>(null);
  /** A pull requested while one was in flight; re-run with this stamp hint. */
  const pullAgainRef = useRef<{ stamp: number } | null>(null);
  const pushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Signature of the task list the server last confirmed (pull or push).
   *  Null = unknown this install/session, so local state counts as dirty. */
  const lastSyncedSignatureRef = useRef<string | null>(null);
  /** Newest server collection stamp applied; older snapshots are stale. */
  const lastRemoteUpdatedAtRef = useRef(0);
  // Notes/countdowns sync bookkeeping, mirroring the task refs above.
  const notesRef = useRef<Note[]>([]);
  const countdownsRef = useRef<Countdown[]>([]);
  /** Per-session id sent as originConnectionId so our own realtime echo
   *  can be told apart even before the device id is known. */
  const connectionIdRef = useRef(Crypto.randomUUID());
  const notesSyncReadyRef = useRef(false);
  const countdownsSyncReadyRef = useRef(false);
  const notesPullPromiseRef = useRef<Promise<boolean> | null>(null);
  const countdownsPullPromiseRef = useRef<Promise<boolean> | null>(null);
  const notesPullAgainRef = useRef<{ stamp: number } | null>(null);
  const countdownsPullAgainRef = useRef<{ stamp: number } | null>(null);
  const notesPushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countdownsPushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSyncedNotesSignatureRef = useRef<string | null>(null);
  const lastSyncedCountdownsSignatureRef = useRef<string | null>(null);
  const lastRemoteNotesUpdatedAtRef = useRef(0);
  const lastRemoteCountdownsUpdatedAtRef = useRef(0);
  /** Time of the last local edit per collection (deletions included);
   *  sent as the PUT stamp so last-write-wins compares edit times. */
  const notesLocalUpdatedAtRef = useRef(0);
  const countdownsLocalUpdatedAtRef = useRef(0);
  // Tags registry sync bookkeeping, mirroring notes/countdowns above.
  const tagDefsRef = useRef<TagDef[]>([]);
  const tagsSyncReadyRef = useRef(false);
  const tagsPullPromiseRef = useRef<Promise<boolean> | null>(null);
  const tagsPullAgainRef = useRef<{ stamp: number } | null>(null);
  const tagsPushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSyncedTagsSignatureRef = useRef<string | null>(null);
  const lastRemoteTagsUpdatedAtRef = useRef(0);
  const tagsLocalUpdatedAtRef = useRef(0);
  /** In-flight tags push that task pushes must wait behind (rename/delete
   *  cascade, new registry entry) so a task PUT can never re-register an
   *  old tag name on the server after the registry change lands. */
  const tagsGateRef = useRef<Promise<void> | null>(null);

  const c = COLORS;
  const t: Strings = STRINGS[lang];
  // Network failures name the API URL attempted, to make misconfiguration
  // (wrong env / unreachable host) obvious from the error alone.
  const networkError = t.networkError.replace('{url}', API_URL);
  const styles = useMemo(() => makeStyles(c), [c]);
  // Static per launch: the native module ships with the build, not at runtime.
  const nativeAvailable = isNativeAvailable();
  // One-line status for the collapsed Advanced > Webhook & API row.
  const webhookSummary =
    webhook === null
      ? '…'
      : webhook.enabled
        ? webhook.tokenHint
          ? t.webhookActive.replace('{hint}', webhook.tokenHint)
          : t.webhookActivePlain
        : t.webhookNotCreated;
  const webhookCurl = webhookUrl
    ? `curl -X POST ${webhookUrl} -H 'Content-Type: application/json' -d '{"title":"Buy milk","tags":["home"]}'`
    : '';
  // Developer-details example; placeholder until a URL is created/rotated
  // in this session (the real URL is never stored or re-shown).
  const webhookCurlExample =
    webhookCurl ||
    `curl -X POST <your-webhook-url> -H 'Content-Type: application/json' -d '{"title":"Buy milk","tags":["home"]}'`;

  const setAuth = (next: AuthState) => {
    authStateRef.current = next;
    setAuthState(next);
  };

  const persistAuth = async (token: string, nextUser: User | null) => {
    tokenRef.current = token;
    userRef.current = nextUser;
    setUser(nextUser);
    setName(nextUser?.name ?? '');
    await AsyncStorage.setItem(AUTH_KEY, JSON.stringify({ token, user: nextUser })).catch(() => {});
  };

  /** Persist sync bookkeeping so a restart knows whether local tasks are
   *  exactly what the server confirmed (clean) or carry unsynced edits. */
  const persistSyncMeta = () => {
    AsyncStorage.setItem(
      SYNC_KEY,
      JSON.stringify({
        signature: lastSyncedSignatureRef.current,
        remoteUpdatedAt: lastRemoteUpdatedAtRef.current,
        notesSignature: lastSyncedNotesSignatureRef.current,
        notesRemoteUpdatedAt: lastRemoteNotesUpdatedAtRef.current,
        notesLocalUpdatedAt: notesLocalUpdatedAtRef.current,
        countdownsSignature: lastSyncedCountdownsSignatureRef.current,
        countdownsRemoteUpdatedAt: lastRemoteCountdownsUpdatedAtRef.current,
        countdownsLocalUpdatedAt: countdownsLocalUpdatedAtRef.current,
        tagsSignature: lastSyncedTagsSignatureRef.current,
        tagsRemoteUpdatedAt: lastRemoteTagsUpdatedAtRef.current,
        tagsLocalUpdatedAt: tagsLocalUpdatedAtRef.current,
      }),
    ).catch(() => {});
  };

  const clearAuth = async () => {
    tokenRef.current = null;
    userRef.current = null;
    syncReadyRef.current = false;
    lastSyncedSignatureRef.current = null;
    lastRemoteUpdatedAtRef.current = 0;
    notesSyncReadyRef.current = false;
    countdownsSyncReadyRef.current = false;
    lastSyncedNotesSignatureRef.current = null;
    lastSyncedCountdownsSignatureRef.current = null;
    lastRemoteNotesUpdatedAtRef.current = 0;
    lastRemoteCountdownsUpdatedAtRef.current = 0;
    notesLocalUpdatedAtRef.current = 0;
    countdownsLocalUpdatedAtRef.current = 0;
    tagsSyncReadyRef.current = false;
    lastSyncedTagsSignatureRef.current = null;
    lastRemoteTagsUpdatedAtRef.current = 0;
    tagsLocalUpdatedAtRef.current = 0;
    tagsGateRef.current = null;
    setUser(null);
    setDevices(null);
    setDevicesError(null);
    // Drop native background-sync credentials + stored tasks and cancel
    // WorkManager, so a logged-out phone never keeps pulling — or showing
    // on the widget/screensaver/wallpaper — the previous account's tasks.
    void clearBackgroundSyncConfig();
    await AsyncStorage.multiRemove([AUTH_KEY, SYNC_KEY]).catch(() => {});
  };

  /** Manual logout flushes pending task/note/countdown/tag edits first; the
   *  local copies are then cleared so the next account on this phone
   *  never sees/merges them (clearAuth also drops the native payload,
   *  countdown label and pinned note included). */
  const logout = async () => {
    const token = tokenRef.current;
    if (token && isLifetime(userRef.current)) {
      const origin = {
        ...(deviceIdRef.current ? { originDeviceId: deviceIdRef.current } : {}),
        originConnectionId: connectionIdRef.current,
      };
      // Tags flush first, awaited: a pending rename/delete cascade must
      // land before the task list, or the task PUT could re-register the
      // old tag name server-side.
      if (
        tagsSyncReadyRef.current &&
        tagDefsSignature(tagDefsRef.current) !== lastSyncedTagsSignatureRef.current
      ) {
        try {
          await apiFetch('/api/tags', {
            method: 'PUT',
            token,
            body: {
              tags: tagDefsRef.current,
              updatedAt: tagsLocalUpdatedAtRef.current || Date.now(),
              ...origin,
            },
          });
        } catch {
          // Offline logout still proceeds; server copy remains.
        }
      }
      const flushes: Promise<unknown>[] = [];
      if (syncReadyRef.current) {
        flushes.push(
          apiFetch('/api/tasks', {
            method: 'PUT',
            token,
            body: {
              tasks: tasksRef.current.filter((task) => task.updatedAt > 0),
              ...(deviceIdRef.current ? { originDeviceId: deviceIdRef.current } : {}),
            },
          }),
        );
      }
      if (
        notesSyncReadyRef.current &&
        notesSignature(notesRef.current) !== lastSyncedNotesSignatureRef.current
      ) {
        flushes.push(
          apiFetch('/api/notes', {
            method: 'PUT',
            token,
            body: {
              notes: notesRef.current,
              updatedAt: notesLocalUpdatedAtRef.current || Date.now(),
              ...origin,
            },
          }),
        );
      }
      if (
        countdownsSyncReadyRef.current &&
        countdownsSignature(countdownsRef.current) !==
          lastSyncedCountdownsSignatureRef.current
      ) {
        flushes.push(
          apiFetch('/api/countdowns', {
            method: 'PUT',
            token,
            body: {
              countdowns: countdownsRef.current,
              updatedAt: countdownsLocalUpdatedAtRef.current || Date.now(),
              ...origin,
            },
          }),
        );
      }
      try {
        await Promise.all(flushes);
      } catch {
        // Offline logout still proceeds; server copies remain.
      }
    }
    if (pushTimerRef.current) clearTimeout(pushTimerRef.current);
    if (notesPushTimerRef.current) clearTimeout(notesPushTimerRef.current);
    if (countdownsPushTimerRef.current) clearTimeout(countdownsPushTimerRef.current);
    if (tagsPushTimerRef.current) clearTimeout(tagsPushTimerRef.current);
    await clearAuth();
    setTasks([]);
    tasksRef.current = [];
    setNotes([]);
    notesRef.current = [];
    setCountdowns([]);
    countdownsRef.current = [];
    setTagDefs([]);
    tagDefsRef.current = [];
    setTagFilter(null);
    setTagEditor(null);
    setNoteEditor(null);
    setCountdownEditor(null);
    setAuthView('signin');
    setAuthName('');
    setPassword('');
    setCode('');
    setDevCode(null);
    setAuthError(null);
    setAuthInfo(null);
    connectPollRef.current += 1;
    setIntegrations(defaultIntegrations());
    integrationsRef.current = defaultIntegrations();
    setIntegrationsError(null);
    setIntegrationsUnavailable(false);
    setIntegrationDetailKey(null);
    setOptionsBusy(null);
    setSlackLinkCode('');
    setNotionDatabases(null);
    setJiraProjectFilterDraft('');
    setSlackDefaultTagDraft('');
    setDetailId(null);
    setMoveId(null);
    clearToasts();
    setName('');
    setViewMode('day');
    setSelectedDate(dateKey());
    setPage('today');
    setAuth('login');
  };

  const pushTasks = async () => {
    const token = tokenRef.current;
    if (!token || !isLifetime(userRef.current) || authStateRef.current !== 'ready') return;
    if (tagsGateRef.current) {
      // A tag rename/delete (or new registry entry) pushes first; only
      // then may the task list go up, so it cannot resurrect an old name.
      try {
        await tagsGateRef.current;
      } catch {
        // Tags push failed (offline): server auto-registration is the
        // backstop, and the debounced tags push retries on its own.
      }
      if (tokenRef.current !== token) return; // logged out while waiting
    }
    if (!syncReadyRef.current) {
      const pulled = await pullTasks(token);
      if (!pulled) return;
    }
    const snapshot = tasksRef.current.filter((task) => task.updatedAt > 0);
    const signature = tasksSignature(snapshot);
    try {
      const { status, data } = await apiFetch('/api/tasks', {
        method: 'PUT',
        token,
        body: {
          tasks: snapshot,
          // Lets the server skip echoing this change back to this device
          // on the realtime stream.
          ...(deviceIdRef.current ? { originDeviceId: deviceIdRef.current } : {}),
        },
      });
      if (tokenRef.current !== token) return; // logged out mid-push
      if (status === 401) {
        await logout();
        return;
      }
      if (status >= 200 && status < 300) {
        lastSyncedSignatureRef.current = signature;
        const stamp = parseStamp(data?.updatedAt);
        if (stamp > lastRemoteUpdatedAtRef.current) {
          lastRemoteUpdatedAtRef.current = stamp;
        }
        persistSyncMeta();
      }
    } catch {
      // Offline: local AsyncStorage copy is the fallback; next edit/start retries.
    }
  };

  /** Debounced push, shared by local edits and post-pull reconciliation. */
  const schedulePush = () => {
    if (pushTimerRef.current) clearTimeout(pushTimerRef.current);
    pushTimerRef.current = setTimeout(() => {
      pushTimerRef.current = null;
      void pushTasks();
    }, 50);
  };

  /**
   * Apply a remote task list (from GET /api/tasks or a stream event).
   * Last-write-wins: a snapshot older than the newest applied stamp is
   * ignored outright; otherwise tasks merge per id by updatedAt, so an
   * unsynced local edit is never overwritten by an older remote copy.
   * When local state is clean (exactly what the server last confirmed) and
   * the snapshot is newer, it replaces local state wholesale so deletions
   * made on the laptop propagate too. Applying a change via setTasks is
   * also what re-triggers wallpaper regeneration + widget/screensaver
   * native sync (the debounced native effect below).
   */
  const applyRemoteTasks = (remote: Task[], stamp: number) => {
    if (stamp > 0 && stamp < lastRemoteUpdatedAtRef.current) return; // stale
    const local = tasksRef.current;
    const localSignature = tasksSignature(local);
    const remoteSignature = tasksSignature(remote);
    const clean =
      lastSyncedSignatureRef.current !== null &&
      localSignature === lastSyncedSignatureRef.current;
    const next =
      clean && stamp > lastRemoteUpdatedAtRef.current
        ? sortAllTasks(remote)
        : mergeTasks(local, remote);
    const nextSignature = tasksSignature(next);
    if (stamp > lastRemoteUpdatedAtRef.current) {
      lastRemoteUpdatedAtRef.current = stamp;
    }
    if (nextSignature === remoteSignature) {
      // Purely remote state: mark synced so the push effect does not echo
      // it straight back to the server (and around every other device).
      lastSyncedSignatureRef.current = nextSignature;
    }
    persistSyncMeta();
    if (JSON.stringify(next) !== JSON.stringify(local)) {
      tasksRef.current = next;
      setTasks(next);
    }
    if (
      nextSignature !== remoteSignature &&
      nextSignature !== lastSyncedSignatureRef.current
    ) {
      // Local edits merged in that the server has not seen: upload them.
      schedulePush();
    }
  };

  const pullOnce = async (token: string, stampHint: number): Promise<boolean> => {
    try {
      const { status, data } = await apiFetch('/api/tasks', { token });
      if (tokenRef.current !== token) return false; // logged out mid-pull
      if (status === 401) {
        await logout();
        return false;
      }
      if (status < 200 || status >= 300) return false;
      const rawList = Array.isArray(data) ? data : Array.isArray(data?.tasks) ? data.tasks : [];
      const remote = rawList
        .map(normalizeTask)
        .filter((task: Task | null): task is Task => task !== null);
      // The stream event's stamp counts even if this GET omits its own.
      const stamp = Math.max(parseStamp(data?.updatedAt), stampHint);
      applyRemoteTasks(remote, stamp);
      syncReadyRef.current = true;
      return true;
    } catch {
      return false; // Offline: keep local tasks, retry next start/edit/poll.
    }
  };

  /**
   * Pull remote tasks, deduplicating concurrent callers (stream event,
   * poll, foreground). A request that arrives mid-pull is not dropped:
   * the loop runs once more so a change that landed during the first GET
   * is still picked up immediately.
   */
  const pullTasks = (token: string, stampHint = 0): Promise<boolean> => {
    if (pullPromiseRef.current) {
      const queued = pullAgainRef.current;
      pullAgainRef.current = { stamp: Math.max(stampHint, queued?.stamp ?? 0) };
      return pullPromiseRef.current;
    }
    const promise = (async (): Promise<boolean> => {
      try {
        let stamp = stampHint;
        let ok = false;
        for (;;) {
          pullAgainRef.current = null;
          ok = await pullOnce(token, stamp);
          // Cast: TS narrows the ref to null from the assignment above and
          // does not see pullTasks() calls that land during the await.
          const again = pullAgainRef.current as { stamp: number } | null;
          if (!again) break;
          stamp = again.stamp;
        }
        return ok;
      } finally {
        pullPromiseRef.current = null;
      }
    })();
    pullPromiseRef.current = promise;
    return promise;
  };
  // Notes/countdowns/tags sync: one engine, three collections, same rules
  // as tasks above. GET/PUT /api/notes {notes, updatedAt, conflict},
  // /api/countdowns and /api/tags likewise; last-write-wins by the
  // collection stamp (last local edit time), a conflict response adopts
  // the server copy, and realtime events from this device/connection are
  // ignored.
  interface CollectionSync<T extends { id: string; updatedAt: number }> {
    path: string;
    key: 'notes' | 'countdowns' | 'tags';
    /** Called when a PUT conflict adopts the server copy (tags toast). */
    onConflict?: () => void;
    normalize: (raw: unknown) => T | null;
    signature: (items: T[]) => string;
    sort: (items: T[]) => T[];
    getLocal: () => T[];
    setLocal: (items: T[]) => void;
    syncReadyRef: { current: boolean };
    pullPromiseRef: { current: Promise<boolean> | null };
    pullAgainRef: { current: { stamp: number } | null };
    pushTimerRef: { current: ReturnType<typeof setTimeout> | null };
    lastSyncedSignatureRef: { current: string | null };
    lastRemoteUpdatedAtRef: { current: number };
    localUpdatedAtRef: { current: number };
  }

  const notesSync = (): CollectionSync<Note> => ({
    path: '/api/notes',
    key: 'notes',
    normalize: normalizeNote,
    signature: notesSignature,
    sort: sortNotes,
    getLocal: () => notesRef.current,
    setLocal: (items) => {
      notesRef.current = items;
      setNotes(items);
    },
    syncReadyRef: notesSyncReadyRef,
    pullPromiseRef: notesPullPromiseRef,
    pullAgainRef: notesPullAgainRef,
    pushTimerRef: notesPushTimerRef,
    lastSyncedSignatureRef: lastSyncedNotesSignatureRef,
    lastRemoteUpdatedAtRef: lastRemoteNotesUpdatedAtRef,
    localUpdatedAtRef: notesLocalUpdatedAtRef,
  });

  const countdownsSync = (): CollectionSync<Countdown> => ({
    path: '/api/countdowns',
    key: 'countdowns',
    normalize: normalizeCountdown,
    signature: countdownsSignature,
    sort: (items) => sortCountdowns(items, dateKey()),
    getLocal: () => countdownsRef.current,
    setLocal: (items) => {
      countdownsRef.current = items;
      setCountdowns(items);
    },
    syncReadyRef: countdownsSyncReadyRef,
    pullPromiseRef: countdownsPullPromiseRef,
    pullAgainRef: countdownsPullAgainRef,
    pushTimerRef: countdownsPushTimerRef,
    lastSyncedSignatureRef: lastSyncedCountdownsSignatureRef,
    lastRemoteUpdatedAtRef: lastRemoteCountdownsUpdatedAtRef,
    localUpdatedAtRef: countdownsLocalUpdatedAtRef,
  });

  const tagsSync = (): CollectionSync<TagDef> => ({
    path: '/api/tags',
    key: 'tags',
    normalize: normalizeTagDef,
    signature: tagDefsSignature,
    sort: sortTagDefs,
    getLocal: () => tagDefsRef.current,
    setLocal: (items) => {
      tagDefsRef.current = items;
      setTagDefs(items);
    },
    syncReadyRef: tagsSyncReadyRef,
    pullPromiseRef: tagsPullPromiseRef,
    pullAgainRef: tagsPullAgainRef,
    pushTimerRef: tagsPushTimerRef,
    lastSyncedSignatureRef: lastSyncedTagsSignatureRef,
    lastRemoteUpdatedAtRef: lastRemoteTagsUpdatedAtRef,
    localUpdatedAtRef: tagsLocalUpdatedAtRef,
    onConflict: () => showToast(t.tagsConflict, 'error'),
  });

  /**
   * Apply a remote collection (GET, stream payload, or conflict body).
   * Clean local state + a newer stamp replaces wholesale so deletions
   * propagate; dirty local state merges per id by updatedAt and re-pushes
   * whatever the server has not seen. `adopt` forces the server copy
   * (PUT conflict); `force` skips the stale-stamp guard.
   */
  const applyRemoteCollection = <T extends { id: string; updatedAt: number }>(
    cfg: CollectionSync<T>,
    remoteRaw: T[],
    stamp: number,
    opts: { adopt?: boolean; force?: boolean } = {},
  ) => {
    if (!opts.force && stamp > 0 && stamp < cfg.lastRemoteUpdatedAtRef.current) return;
    const remote = cfg.sort(remoteRaw);
    const local = cfg.getLocal();
    const localSignature = cfg.signature(local);
    const remoteSignature = cfg.signature(remote);
    const clean =
      cfg.lastSyncedSignatureRef.current !== null &&
      localSignature === cfg.lastSyncedSignatureRef.current;
    const replace = opts.adopt || (clean && stamp > cfg.lastRemoteUpdatedAtRef.current);
    const next = replace ? remote : cfg.sort(mergeById(local, remote));
    const nextSignature = cfg.signature(next);
    if (stamp > cfg.lastRemoteUpdatedAtRef.current) {
      cfg.lastRemoteUpdatedAtRef.current = stamp;
    }
    if (nextSignature === remoteSignature) {
      // Purely remote state: mark synced so the push effect never echoes
      // it back, and adopt the server stamp as our edit baseline.
      cfg.lastSyncedSignatureRef.current = nextSignature;
      if (stamp > cfg.localUpdatedAtRef.current) {
        cfg.localUpdatedAtRef.current = stamp;
      }
    }
    persistSyncMeta();
    if (JSON.stringify(next) !== JSON.stringify(local)) {
      cfg.setLocal(next);
    }
    if (
      nextSignature !== remoteSignature &&
      nextSignature !== cfg.lastSyncedSignatureRef.current
    ) {
      scheduleCollectionPush(cfg);
    }
  };

  const pullCollectionOnce = async <T extends { id: string; updatedAt: number }>(
    cfg: CollectionSync<T>,
    token: string,
    stampHint: number,
  ): Promise<boolean> => {
    try {
      const { status, data } = await apiFetch(cfg.path, { token });
      if (tokenRef.current !== token) return false; // logged out mid-pull
      if (status === 401) {
        await logout();
        return false;
      }
      if (status < 200 || status >= 300) return false;
      const rawList = Array.isArray(data)
        ? data
        : Array.isArray(data?.[cfg.key])
          ? data[cfg.key]
          : [];
      const remote = rawList
        .map(cfg.normalize)
        .filter((item: T | null): item is T => item !== null);
      const stamp = Math.max(parseStamp(data?.updatedAt), stampHint);
      applyRemoteCollection(cfg, remote, stamp);
      cfg.syncReadyRef.current = true;
      return true;
    } catch {
      return false; // Offline: keep the cached copy, retry next trigger.
    }
  };

  /** Pull, deduplicating concurrent callers like pullTasks does. */
  const pullCollection = <T extends { id: string; updatedAt: number }>(
    cfg: CollectionSync<T>,
    token: string,
    stampHint = 0,
  ): Promise<boolean> => {
    if (cfg.pullPromiseRef.current) {
      const queued = cfg.pullAgainRef.current;
      cfg.pullAgainRef.current = { stamp: Math.max(stampHint, queued?.stamp ?? 0) };
      return cfg.pullPromiseRef.current;
    }
    const promise = (async (): Promise<boolean> => {
      try {
        let stamp = stampHint;
        let ok = false;
        for (;;) {
          cfg.pullAgainRef.current = null;
          ok = await pullCollectionOnce(cfg, token, stamp);
          const again = cfg.pullAgainRef.current as { stamp: number } | null;
          if (!again) break;
          stamp = again.stamp;
        }
        return ok;
      } finally {
        cfg.pullPromiseRef.current = null;
      }
    })();
    cfg.pullPromiseRef.current = promise;
    return promise;
  };

  const pushCollection = async <T extends { id: string; updatedAt: number }>(
    cfg: CollectionSync<T>,
  ) => {
    const token = tokenRef.current;
    if (!token || !isLifetime(userRef.current) || authStateRef.current !== 'ready') return;
    if (!cfg.syncReadyRef.current) {
      // Never overwrite the account copy with a stale local list: pull
      // (and merge) first, exactly like pushTasks.
      const pulled = await pullCollection(cfg, token);
      if (!pulled) return;
    }
    const snapshot = cfg.getLocal();
    const signature = cfg.signature(snapshot);
    if (signature === cfg.lastSyncedSignatureRef.current) return;
    const stamp =
      cfg.localUpdatedAtRef.current ||
      snapshot.reduce((max, item) => Math.max(max, item.updatedAt), 0) ||
      Date.now();
    try {
      const { status, data } = await apiFetch(cfg.path, {
        method: 'PUT',
        token,
        body: {
          [cfg.key]: snapshot,
          updatedAt: stamp,
          ...(deviceIdRef.current ? { originDeviceId: deviceIdRef.current } : {}),
          originConnectionId: connectionIdRef.current,
        },
      });
      if (tokenRef.current !== token) return; // logged out mid-push
      if (status === 401) {
        await logout();
        return;
      }
      if (status < 200 || status >= 300) return;
      const serverStamp = parseStamp(data?.updatedAt);
      const serverList = Array.isArray(data?.[cfg.key])
        ? (data[cfg.key] as unknown[])
            .map(cfg.normalize)
            .filter((item: T | null): item is T => item !== null)
        : null;
      if (data?.conflict && serverList) {
        cfg.onConflict?.();
        // Server copy is newer: adopt it. Edits that landed while the
        // PUT was in flight merge instead of being silently dropped,
        // and their newer edit stamp wins the re-push.
        const editedDuringFlight = cfg.signature(cfg.getLocal()) !== signature;
        applyRemoteCollection(cfg, serverList, serverStamp, {
          adopt: !editedDuringFlight,
          force: true,
        });
        return;
      }
      cfg.lastSyncedSignatureRef.current = signature;
      if (serverStamp > cfg.lastRemoteUpdatedAtRef.current) {
        cfg.lastRemoteUpdatedAtRef.current = serverStamp;
      }
      persistSyncMeta();
      // Server canonicalized the list (trim/caps): adopt its copy when
      // nothing newer was edited locally in the meantime.
      if (
        serverList &&
        cfg.signature(serverList) !== signature &&
        cfg.signature(cfg.getLocal()) === signature
      ) {
        applyRemoteCollection(cfg, serverList, serverStamp, { adopt: true, force: true });
      }
    } catch {
      // Offline: cached copy is the fallback; next edit/start retries.
    }
  };

  /** Debounced push, shared by local edits and post-pull reconciliation. */
  const scheduleCollectionPush = <T extends { id: string; updatedAt: number }>(
    cfg: CollectionSync<T>,
  ) => {
    if (cfg.pushTimerRef.current) clearTimeout(cfg.pushTimerRef.current);
    cfg.pushTimerRef.current = setTimeout(() => {
      cfg.pushTimerRef.current = null;
      void pushCollection(cfg);
    }, 300);
  };

  const pullNotes = (token: string, stampHint = 0) =>
    pullCollection(notesSync(), token, stampHint);
  const pullCountdowns = (token: string, stampHint = 0) =>
    pullCollection(countdownsSync(), token, stampHint);
  const pullTags = (token: string, stampHint = 0) =>
    pullCollection(tagsSync(), token, stampHint);

  /** Stamp a local edit (add/edit/delete/pin) for last-write-wins. */
  const touchNotes = () => {
    notesLocalUpdatedAtRef.current = Date.now();
    persistSyncMeta();
  };
  const touchCountdowns = () => {
    countdownsLocalUpdatedAtRef.current = Date.now();
    persistSyncMeta();
  };
  const touchTags = () => {
    tagsLocalUpdatedAtRef.current = Date.now();
    persistSyncMeta();
  };

  /**
   * Push the tag registry now, then the task list behind it. Used after
   * rename/delete (local tasks already cascaded) and when a task gains a
   * brand-new registry tag: the registry change must reach the server
   * before any task PUT, or the server would auto-register the old/new
   * name itself and the cascade could be undone. The follow-up task push
   * also overwrites any stale task PUT that was already in flight.
   * Callers update tagDefsRef/tasksRef synchronously before calling, so
   * the snapshots below are the new state, not the pre-render one.
   */
  const pushTagsThenTasks = () => {
    const gate = pushCollection(tagsSync()).catch(() => {});
    tagsGateRef.current = gate;
    void gate.then(() => {
      if (tagsGateRef.current === gate) tagsGateRef.current = null;
      schedulePush();
    });
  };

  const registerDevice = async (
    token: string,
    replace = false,
  ): Promise<'ok' | 'limit' | 'unauthorized' | 'error'> => {
    try {
      const { status, data } = await apiFetch('/api/devices', {
        method: 'POST',
        token,
        body: {
          id: deviceIdRef.current,
          platform: 'mobile',
          name: Platform.OS,
          ...(replace ? { replace: true } : {}),
        },
      });
      if (status === 401) return 'unauthorized';
      if (status === 409 || data?.code === 'DEVICE_LIMIT' || data?.error === 'DEVICE_LIMIT') {
        return 'limit';
      }
      return status >= 200 && status < 300 ? 'ok' : 'error';
    } catch {
      return 'error'; // Offline: don't block the app; retried next start.
    }
  };

  /** Gate after any successful login / session restore. */
  const enterSession = async (token: string, nextUser: User | null) => {
    await persistAuth(token, nextUser);
    setAuthError(null);
    if (!isLifetime(nextUser)) {
      setAuth('paywall');
      return;
    }
    const device = await registerDevice(token);
    if (device === 'unauthorized') {
      await logout();
      return;
    }
    if (device === 'limit') {
      setAuth('device-limit');
      return;
    }
    setAuth('ready');
    void pullTasks(token);
    void pullNotes(token);
    void pullCountdowns(token);
    void pullTags(token);
  };

  const refreshMe = async (fromPaywall = false) => {
    const token = tokenRef.current;
    if (!token) return;
    setBusy('refresh');
    setAuthError(null);
    setAuthInfo(null);
    try {
      const { status, data } = await apiFetch('/api/me', { token });
      if (status === 401) {
        await logout();
        return;
      }
      if (status < 200 || status >= 300) {
        setAuthError(apiErrorMessage(data) ?? t.signInFailed);
        return;
      }
      const fresh = normalizeUser(data);
      if (fromPaywall && !isLifetime(fresh)) {
        await persistAuth(token, fresh);
        setAuthInfo(t.stillUnpaid);
        return;
      }
      await enterSession(token, fresh);
    } catch {
      setAuthError(networkError);
    } finally {
      setBusy(null);
    }
  };

  // Load persisted state + restore session once.
  useEffect(() => {
    (async () => {
      let storedToken: string | null = null;
      let storedUser: User | null = null;
      try {
        const [raw, rawAuth, rawDevice, rawSync] = await Promise.all([
          AsyncStorage.getItem(STORAGE_KEY),
          AsyncStorage.getItem(AUTH_KEY),
          AsyncStorage.getItem(DEVICE_KEY),
          AsyncStorage.getItem(SYNC_KEY),
        ]);
        if (raw) {
          const s = JSON.parse(raw);
          if (Array.isArray(s.tasks)) {
            const restored: Task[] = s.tasks
              .map(normalizeTask)
              .filter((task: Task | null): task is Task => task !== null);
            // Legacy tasks have no updatedAt; treat them as real local edits.
            const legacy = s.tasks.some(
              (task: { updatedAt?: unknown }) => task && task.updatedAt === undefined,
            );
            const withStamps = legacy
              ? restored.map((task) => ({ ...task, updatedAt: task.updatedAt || 1 }))
              : restored;
            tasksRef.current = withStamps;
            setTasks(withStamps);
          }
          if (Array.isArray(s.notes)) {
            const restoredNotes = sortNotes(
              s.notes
                .map(normalizeNote)
                .filter((note: Note | null): note is Note => note !== null),
            );
            notesRef.current = restoredNotes;
            setNotes(restoredNotes);
          }
          if (Array.isArray(s.countdowns)) {
            const restoredCountdowns = sortCountdowns(
              s.countdowns
                .map(normalizeCountdown)
                .filter((cd: Countdown | null): cd is Countdown => cd !== null),
              dateKey(),
            );
            countdownsRef.current = restoredCountdowns;
            setCountdowns(restoredCountdowns);
          }
          if (Array.isArray(s.tagDefs)) {
            const seen = new Set<string>();
            const restoredTags = sortTagDefs(
              s.tagDefs
                .map(normalizeTagDef)
                .filter((tag: TagDef | null): tag is TagDef => tag !== null)
                .filter((tag: TagDef) => {
                  if (seen.has(tag.name)) return false;
                  seen.add(tag.name);
                  return true;
                }),
            );
            tagDefsRef.current = restoredTags;
            setTagDefs(restoredTags);
          }
          if (s.settings) setSettings((v) => ({ ...v, ...s.settings }));
          // Legacy saved theme is ignored: fixed black/yellow theme now.
          if (s.lang === 'en' || s.lang === 'hi') setLang(s.lang);
          if (typeof s.name === 'string') setName(s.name);
        }
        if (rawAuth) {
          const parsed = JSON.parse(rawAuth);
          if (typeof parsed?.token === 'string') storedToken = parsed.token;
          storedUser = normalizeUser(parsed?.user);
        }
        // Sync meta only counts alongside a stored session; without one it
        // could belong to a previous account on this phone.
        if (rawSync && storedToken) {
          const meta = JSON.parse(rawSync);
          if (typeof meta?.signature === 'string') {
            lastSyncedSignatureRef.current = meta.signature;
          }
          lastRemoteUpdatedAtRef.current = parseStamp(meta?.remoteUpdatedAt);
          if (typeof meta?.notesSignature === 'string') {
            lastSyncedNotesSignatureRef.current = meta.notesSignature;
          }
          lastRemoteNotesUpdatedAtRef.current = parseStamp(meta?.notesRemoteUpdatedAt);
          notesLocalUpdatedAtRef.current = parseStamp(meta?.notesLocalUpdatedAt);
          if (typeof meta?.countdownsSignature === 'string') {
            lastSyncedCountdownsSignatureRef.current = meta.countdownsSignature;
          }
          lastRemoteCountdownsUpdatedAtRef.current = parseStamp(
            meta?.countdownsRemoteUpdatedAt,
          );
          countdownsLocalUpdatedAtRef.current = parseStamp(meta?.countdownsLocalUpdatedAt);
          if (typeof meta?.tagsSignature === 'string') {
            lastSyncedTagsSignatureRef.current = meta.tagsSignature;
          }
          lastRemoteTagsUpdatedAtRef.current = parseStamp(meta?.tagsRemoteUpdatedAt);
          tagsLocalUpdatedAtRef.current = parseStamp(meta?.tagsLocalUpdatedAt);
        }
        deviceIdRef.current = rawDevice || Crypto.randomUUID();
        if (!rawDevice) {
          await AsyncStorage.setItem(DEVICE_KEY, deviceIdRef.current).catch(() => {});
        }
      } catch {
        // Corrupt storage: keep defaults. Persist the fresh device id too,
        // or every start would register as a new mobile and hit the limit.
        if (!deviceIdRef.current) {
          deviceIdRef.current = Crypto.randomUUID();
          await AsyncStorage.setItem(DEVICE_KEY, deviceIdRef.current).catch(() => {});
        }
      } finally {
        loaded.current = true;
      }

      if (!storedToken) {
        setAuth('login');
        return;
      }
      tokenRef.current = storedToken;
      userRef.current = storedUser;
      setUser(storedUser);
      try {
        const { status, data } = await apiFetch('/api/me', { token: storedToken });
        if (status === 401) {
          await logout();
          return;
        }
        if (status >= 200 && status < 300) {
          await enterSession(storedToken, normalizeUser(data) ?? storedUser);
          return;
        }
        throw new Error(`me ${status}`);
      } catch {
        // Offline / server error: cached user decides the gate.
        if (storedUser) await enterSession(storedToken, storedUser);
        else {
          setAuthError(networkError);
          setAuth('login');
        }
      }
    })();
    // Session restore runs once; helpers read refs, not stale state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist locally on every change after initial load (offline fallback),
  // and push to the account debounced while signed in with Lifetime.
  useEffect(() => {
    tasksRef.current = tasks;
    notesRef.current = notes;
    countdownsRef.current = countdowns;
    tagDefsRef.current = tagDefs;
    if (!loaded.current) return;
    AsyncStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ tasks, notes, countdowns, tagDefs, settings, lang, name }),
    ).catch(() => {});
  }, [tasks, notes, countdowns, tagDefs, settings, lang, name]);

  useEffect(() => {
    if (!loaded.current || authState !== 'ready' || !isLifetime(user)) return;
    // Skip when this exact list is what the server last confirmed — that
    // is the case for remote-applied changes, which must not echo back.
    if (tasksSignature(tasks) === lastSyncedSignatureRef.current) return;
    schedulePush();
    return () => {
      if (pushTimerRef.current) clearTimeout(pushTimerRef.current);
    };
    // schedulePush/pushTasks read refs; re-arm only on task/auth changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, authState, user]);

  // Same debounced push for notes/countdowns; a list that exactly matches
  // the server-confirmed signature (remote-applied change) never echoes.
  useEffect(() => {
    if (!loaded.current || authState !== 'ready' || !isLifetime(user)) return;
    if (notesSignature(notes) === lastSyncedNotesSignatureRef.current) return;
    scheduleCollectionPush(notesSync());
    return () => {
      if (notesPushTimerRef.current) clearTimeout(notesPushTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes, authState, user]);

  useEffect(() => {
    if (!loaded.current || authState !== 'ready' || !isLifetime(user)) return;
    if (countdownsSignature(countdowns) === lastSyncedCountdownsSignatureRef.current) return;
    scheduleCollectionPush(countdownsSync());
    return () => {
      if (countdownsPushTimerRef.current) clearTimeout(countdownsPushTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countdowns, authState, user]);

  useEffect(() => {
    if (!loaded.current || authState !== 'ready' || !isLifetime(user)) return;
    if (tagDefsSignature(tagDefs) === lastSyncedTagsSignatureRef.current) return;
    scheduleCollectionPush(tagsSync());
    return () => {
      if (tagsPushTimerRef.current) clearTimeout(tagsPushTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tagDefs, authState, user]);

  // Keep lock wallpaper + widget in step with tasks (debounced). Only once
  // signed in with Lifetime, so seed/logged-out tasks never reach the lock
  // screen. In Expo Go the module is absent and this is a silent no-op;
  // Settings shows the fallback note instead.
  useEffect(() => {
    if (!loaded.current || authState !== 'ready' || !nativeAvailable) return;
    if (!settings.wallpaper && !settings.widget && !settings.screensaver) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        const options = {
          dateLabel: formatDateLabel(lang),
          date: dateKey(),
          countdownLabel: lockCountdownLabel(countdowns, t, dateKey()),
          pinnedNote: lockPinnedNote(notes),
          tagColors: lockTagColors(tagDefs),
        };
        // Widget/screensaver SharedPreferences and wallpaper render run
        // concurrently: screensaver must not wait on bitmap rendering.
        const jobs: Promise<{ ok: boolean; error?: string }>[] = [];
        if (settings.widget || settings.screensaver) jobs.push(updateWidget(tasks, options));
        if (settings.wallpaper) jobs.push(setWallpaper(tasks, 'lock', options));
        const results = await Promise.all(jobs);
        debugSync('native updated', results.map((r) => r.ok));
        // Background refresh: silent either way. Only the manual
        // "Set wallpaper now" buttons toast (applyWallpaper below).
        if (cancelled) return;
      })();
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // todayKey re-arms at midnight so the lock surfaces roll to the new day;
    // notes/countdowns re-arm it too: the countdown label / pinned note
    // on every lock surface regenerates when either collection changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, notes, countdowns, tagDefs, settings.wallpaper, settings.widget, settings.screensaver, lang, authState, nativeAvailable, todayKey]);

  // Background sync config for the native WorkManager worker: SSE/poll
  // die when Android suspends or kills the JS process, which is exactly
  // when the lock wallpaper/screensaver matter. Writing token + toggles
  // to native prefs lets the worker pull /api/tasks itself (15-min
  // periodic floor) and refresh wallpaper/widget/screensaver. Rewritten
  // on login, entitlement change, toggle flip, language change, app
  // start (session restore -> ready) and every foreground while signed
  // in — the foreground rewrite is what heals a config the worker
  // cleared after a 401 or one lost to a reinstall, instead of leaving
  // background sync dead until the next toggle flip. Identical rewrites
  // are cheap: native skips the immediate pull when nothing changed.
  // Cleared on logout (clearAuth) and whenever the gate is not ready.
  useEffect(() => {
    if (!loaded.current || !nativeAvailable) return;
    if (authState === 'loading') return; // session restore decides first
    const token = tokenRef.current;
    if (authState !== 'ready' || !isLifetime(user) || !token) {
      void clearBackgroundSyncConfig();
      return;
    }
    const writeConfig = () => {
      void setBackgroundSyncConfig({
        token,
        apiUrl: API_URL,
        deviceId: deviceIdRef.current,
        wallpaper: settings.wallpaper,
        widget: settings.widget,
        screensaver: settings.screensaver,
        lang,
      }).then((result) => debugSync('background sync config', result.ok));
    };
    writeConfig();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') writeConfig();
    });
    return () => sub.remove();
  }, [
    authState,
    user,
    settings.wallpaper,
    settings.widget,
    settings.screensaver,
    lang,
    nativeAvailable,
  ]);

  // View/period change animation: quick fade + slide, Google-Calendar-like.
  useEffect(() => {
    viewAnim.setValue(0);
    Animated.timing(viewAnim, {
      toValue: 1,
      duration: 200,
      useNativeDriver: true,
    }).start();
  }, [viewMode, selectedDate, viewAnim]);

  // Midnight rollover while the app stays open: today advances, and the
  // selection follows if it was sitting on (the old) today.
  useEffect(() => {
    const timer = setInterval(() => {
      const key = dateKey();
      if (key !== todayKey) {
        if (selectedDate === todayKey) setSelectedDate(key);
        setTodayKey(key);
      }
    }, 30_000);
    return () => clearInterval(timer);
  }, [todayKey, selectedDate]);

  // Keep the integrations ref in step for the connect poll loop.
  useEffect(() => {
    integrationsRef.current = integrations;
  }, [integrations]);

  // Leaving Settings closes any integration detail sub-screen.
  useEffect(() => {
    if (page !== 'settings') setIntegrationDetailKey(null);
  }, [page]);

  // Android hardware back returns from an integration detail to the grid,
  // and from the Profile / lock-preview pages to Settings.
  useEffect(() => {
    if (!integrationDetailKey && page !== 'profile' && page !== 'lock' && page !== 'calendar') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (integrationDetailKey) setIntegrationDetailKey(null);
      else if (page === 'calendar') setPage('today');
      else setPage('settings');
      return true;
    });
    return () => sub.remove();
  }, [integrationDetailKey, page]);

  // Fresh device list every time the Profile page opens.
  useEffect(() => {
    if (page === 'profile' && authState === 'ready') void loadDevices();
    // loadDevices reads refs/state setters only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, authState]);

  // Fresh integration status every time Settings opens.
  useEffect(() => {
    if (page === 'settings' && authState === 'ready') { void loadIntegrations(); void loadWebhook(); }
    // loadIntegrations reads refs/state setters only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, authState]);

  // Realtime sync while signed in with Lifetime: SSE stream for instant
  // laptop -> phone updates, a 60s poll as fallback (covers stream
  // failure, background suspension, and a backend without the stream
  // endpoint yet), and a pull on foreground. Cleanup on logout/paywall
  // closes the stream and stops the poll. Remote changes land via
  // applyRemoteTasks -> setTasks, which re-triggers the native
  // wallpaper/widget/screensaver effect above. Notes/countdowns/tags ride
  // the same stream (notes-updated / countdowns-updated / tags-updated,
  // ready stamps), the same 60s poll and the same foreground pull. A tag
  // rename/delete made elsewhere arrives as tags-updated plus the
  // server-cascaded tasks-updated, so local tasks need no cascade here.
  useEffect(() => {
    if (authState !== 'ready' || !isLifetime(user)) return;
    const token = tokenRef.current;
    if (!token) return;
    const stream = subscribeTasksStream({
      url: `${API_URL}/api/tasks/stream?token=${encodeURIComponent(token)}`,
      token,
      onUnauthorized: () => {
        void logout();
      },
      onEvent: (event) => {
        if (
          event.type !== 'ready' &&
          event.type !== 'tasks-updated' &&
          event.type !== 'notes-updated' &&
          event.type !== 'countdowns-updated' &&
          event.type !== 'tags-updated'
        ) {
          return;
        }
        const data =
          event.data && typeof event.data === 'object'
            ? (event.data as Record<string, unknown>)
            : {};
        const stamp = parseStamp(data.updatedAt);
        // Our own change echoed back (same device or same connection):
        // just note the server stamp, never re-apply it.
        const ownOrigin =
          (typeof data.originDeviceId === 'string' &&
            data.originDeviceId === deviceIdRef.current) ||
          (typeof data.originConnectionId === 'string' &&
            data.originConnectionId === connectionIdRef.current);
        if (ownOrigin && event.type !== 'ready') {
          const stampRef =
            event.type === 'notes-updated'
              ? lastRemoteNotesUpdatedAtRef
              : event.type === 'countdowns-updated'
                ? lastRemoteCountdownsUpdatedAtRef
                : event.type === 'tags-updated'
                  ? lastRemoteTagsUpdatedAtRef
                  : lastRemoteUpdatedAtRef;
          if (stamp > stampRef.current) {
            stampRef.current = stamp;
            persistSyncMeta();
          }
          return;
        }
        debugSync('stream event', event.type, data.updatedAt);
        if (event.type === 'ready') {
          // Catch-up: pull tasks, plus notes/countdowns when their ready
          // stamps are newer than what we applied (or absent/unknown).
          void pullTasks(token, stamp);
          const notesStamp = parseStamp(data.notesUpdatedAt);
          if (!notesSyncReadyRef.current || notesStamp === 0 || notesStamp > lastRemoteNotesUpdatedAtRef.current) {
            void pullNotes(token, notesStamp);
          }
          const countdownsStamp = parseStamp(data.countdownsUpdatedAt);
          if (!countdownsSyncReadyRef.current || countdownsStamp === 0 || countdownsStamp > lastRemoteCountdownsUpdatedAtRef.current) {
            void pullCountdowns(token, countdownsStamp);
          }
          const tagsStamp = parseStamp(data.tagsUpdatedAt);
          if (!tagsSyncReadyRef.current || tagsStamp === 0 || tagsStamp > lastRemoteTagsUpdatedAtRef.current) {
            void pullTags(token, tagsStamp);
          }
          return;
        }
        if (
          event.type === 'notes-updated' ||
          event.type === 'countdowns-updated' ||
          event.type === 'tags-updated'
        ) {
          const payload =
            event.type === 'notes-updated'
              ? data.notes
              : event.type === 'countdowns-updated'
                ? data.countdowns
                : data.tags;
          if (Array.isArray(payload)) {
            // Apply the payload directly, like tasks below.
            if (event.type === 'notes-updated') {
              const remote = payload
                .map(normalizeNote)
                .filter((note: Note | null): note is Note => note !== null);
              applyRemoteCollection(notesSync(), remote, stamp);
              notesSyncReadyRef.current = true;
            } else if (event.type === 'countdowns-updated') {
              const remote = payload
                .map(normalizeCountdown)
                .filter((cd: Countdown | null): cd is Countdown => cd !== null);
              applyRemoteCollection(countdownsSync(), remote, stamp);
              countdownsSyncReadyRef.current = true;
            } else {
              const remote = payload
                .map(normalizeTagDef)
                .filter((tag: TagDef | null): tag is TagDef => tag !== null);
              applyRemoteCollection(tagsSync(), remote, stamp);
              tagsSyncReadyRef.current = true;
            }
            debugSync('stream applied', event.type);
          } else {
            // Payload-less event: pull canonical state.
            if (event.type === 'notes-updated') void pullNotes(token, stamp);
            else if (event.type === 'countdowns-updated') void pullCountdowns(token, stamp);
            else void pullTags(token, stamp);
          }
          return;
        }
        if (event.type === 'tasks-updated' && Array.isArray(data.tasks)) {
          // Apply the payload directly — an extra GET /api/tasks here was
          // adding a full round trip (seconds on a cold/slow API) before
          // wallpaper/screensaver could update.
          const remote = data.tasks
            .map(normalizeTask)
            .filter((task: Task | null): task is Task => task !== null);
          applyRemoteTasks(remote, stamp);
          syncReadyRef.current = true;
          debugSync('stream applied');
        } else {
          // Payload-less tasks event: pull canonical state.
          void pullTasks(token, stamp);
        }
      },
    });
    const poll = setInterval(() => {
      void pullTasks(token);
      void pullNotes(token);
      void pullCountdowns(token);
      void pullTags(token);
    }, 60_000);
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void pullTasks(token);
        void pullNotes(token);
        void pullCountdowns(token);
        void pullTags(token);
      } else if (state === 'background') {
        // Hand off to WorkManager before JS suspension: one pull now,
        // then the 15-min periodic worker keeps surfaces current.
        void requestBackgroundSync();
      }
    });
    return () => {
      stream.close();
      clearInterval(poll);
      appStateSub.remove();
    };
    // Helpers read refs; subscribe per session (authState/user), not per task.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authState, user]);

  const handleAuthResponse = async (
    status: number,
    data: unknown,
    fallback: string = t.signInFailed,
  ): Promise<boolean> => {
    const token = extractToken(data);
    if (status < 200 || status >= 300 || !token) {
      setAuthError(friendlyApiError(data, fallback));
      return false;
    }
    // Login responses may omit entitlement; /api/me is the source of truth.
    let nextUser = normalizeUser(data);
    try {
      const me = await apiFetch('/api/me', { token });
      if (me.status >= 200 && me.status < 300) nextUser = normalizeUser(me.data) ?? nextUser;
    } catch {
      // Keep the login response user; gate rechecks on refresh/restart.
    }
    setPassword('');
    setCode('');
    setDevCode(null);
    await enterSession(token, nextUser);
    return true;
  };

  /** Switch login sub-view, clearing transient secrets/messages. */
  const switchAuthView = (view: AuthView) => {
    setAuthView(view);
    setAuthError(null);
    setAuthInfo(null);
    setDevCode(null);
    setCode('');
    setPassword('');
  };

  /**
   * Google/GitHub via the backend bounce: GET {API}/api/auth/<provider>/start
   * ?platform=mobile -> provider -> API callback -> yoloday://auth?token=…
   * (or ?error=…). The app never sees a client ID or secret.
   */
  const oauthLogin = async (provider: 'google' | 'github') => {
    setAuthError(null);
    setAuthInfo(null);
    setBusy(provider);
    try {
      const result = await WebBrowser.openAuthSessionAsync(
        `${API_URL}/api/auth/${provider}/start?platform=mobile`,
        AUTH_REDIRECT,
      );
      if (result.type === 'cancel' || result.type === 'dismiss') {
        setAuthInfo(t.oauthCancelled);
        return;
      }
      if (result.type !== 'success' || !result.url) {
        setAuthError(t.signInFailed);
        return;
      }
      const token = deepLinkParam(result.url, 'token');
      const error = deepLinkParam(result.url, 'error');
      if (!token) {
        if (error && error.toLowerCase() === 'access_denied') {
          setAuthInfo(t.oauthCancelled);
        } else {
          setAuthError(
            error && !/^[A-Z][A-Z0-9_]+$/.test(error) && !/^[a-z][a-z0-9_]+$/.test(error)
              ? error
              : t.signInFailed,
          );
        }
        return;
      }
      await handleAuthResponse(200, { token });
    } catch {
      setAuthError(networkError);
    } finally {
      setBusy(null);
    }
  };

  const signIn = async () => {
    const trimmed = email.trim().toLowerCase();
    setAuthError(null);
    setAuthInfo(null);
    if (!isValidEmail(trimmed)) {
      setAuthError(t.enterEmail);
      return;
    }
    if (!password) {
      setAuthError(t.enterPassword);
      return;
    }
    setBusy('signin');
    try {
      const { status, data } = await apiFetch('/api/auth/signin', {
        method: 'POST',
        body: { email: trimmed, password },
      });
      if (apiErrorCode(data) === 'PASSWORD_NOT_SET') {
        // Legacy code-only account: guide them to set a password.
        setAuthError(t.passwordNotSet);
        return;
      }
      await handleAuthResponse(status, data, t.invalidCredentials);
    } catch {
      setAuthError(networkError);
    } finally {
      setBusy(null);
    }
  };

  /** Create account step 1: name+email+password -> emailed 6-digit code. */
  const signUp = async (isResend = false) => {
    const trimmedName = authName.trim();
    const trimmed = email.trim().toLowerCase();
    setAuthError(null);
    setAuthInfo(null);
    setDevCode(null);
    if (!trimmedName) {
      setAuthError(t.enterName);
      return;
    }
    if (!isValidEmail(trimmed)) {
      setAuthError(t.enterEmail);
      return;
    }
    if (password.length < 8) {
      setAuthError(t.enterPassword);
      return;
    }
    setBusy('signup');
    try {
      const { status, data } = await apiFetch('/api/auth/signup', {
        method: 'POST',
        body: { name: trimmedName, email: trimmed, password },
      });
      if (status < 200 || status >= 300) {
        setAuthError(friendlyApiError(data, t.signInFailed));
        return;
      }
      setAuthView('signup-code');
      if (isResend) setAuthInfo(t.codeSent);
      if (typeof data?.devCode === 'string' && data.devCode) {
        setDevCode(data.devCode);
        setCode(data.devCode);
      }
    } catch {
      setAuthError(networkError);
    } finally {
      setBusy(null);
    }
  };

  /** Create account step 2: verify the emailed code -> session token. */
  const verifySignUp = async () => {
    const trimmed = email.trim().toLowerCase();
    setAuthError(null);
    setAuthInfo(null);
    if (!/^\d{6}$/.test(code.trim())) {
      setAuthError(t.enterCode);
      return;
    }
    setBusy('verify-signup');
    try {
      const { status, data } = await apiFetch('/api/auth/signup/verify', {
        method: 'POST',
        body: { email: trimmed, code: code.trim() },
      });
      await handleAuthResponse(status, data);
    } catch {
      setAuthError(networkError);
    } finally {
      setBusy(null);
    }
  };

  /** Forgot password: email -> POST reset-link request -> sent screen. */
  const requestPasswordReset = async () => {
    const trimmed = email.trim().toLowerCase();
    setAuthError(null);
    setAuthInfo(null);
    setDevCode(null);
    if (!isValidEmail(trimmed)) {
      setAuthError(t.enterEmail);
      return;
    }
    setBusy('forgot');
    try {
      const { status, data } = await apiFetch('/api/auth/forgot-password', {
        method: 'POST',
        body: { email: trimmed },
      });
      if (status < 200 || status >= 300) {
        setAuthError(friendlyApiError(data, t.signInFailed));
        return;
      }
      // Generic success either way (no account enumeration): show the sent
      // screen on any 2xx, whatever the body says.
      setAuthView('forgot-sent');
    } catch {
      setAuthError(networkError);
    } finally {
      setBusy(null);
    }
  };

  const replaceDevice = async () => {
    const token = tokenRef.current;
    if (!token) return;
    setBusy('replace-device');
    setAuthError(null);
    try {
      const result = await registerDevice(token, true);
      if (result === 'unauthorized') {
        await logout();
        return;
      }
      if (result === 'limit') {
        setAuthError(t.signInFailed);
        return;
      }
      setAuth('ready');
      void pullTasks(token);
      void pullNotes(token);
      void pullCountdowns(token);
      void pullTags(token);
    } finally {
      setBusy(null);
    }
  };

  const flip = (key: keyof SettingsState) =>
    setSettings((v) => ({ ...v, [key]: !v[key] }));

  /**
   * The screensaver is ONE toggle. Android cannot enable/disable a
   * screensaver for the user, so flipping it either way opens the
   * system screen saver settings with the instruction for that
   * direction: select YoloDay (on) / turn it off or select None (off).
   * The stored toggle drives background-sync refresh; the DreamService
   * itself shows the day whenever Android has YoloDay selected, so
   * there is no "off in app" error state. In Expo Go the native module
   * is absent and the honest fallback message shows instead.
   */
  const toggleScreensaver = () => {
    const turningOn = !settings.screensaver;
    setSettings((v) => ({ ...v, screensaver: turningOn }));
    void (async () => {
      // ToastAndroid (not the in-app toast): it stays visible over the
      // system screen-saver settings this opens.
      if (Platform.OS === 'android') {
        ToastAndroid.show(
          turningOn ? t.selectScreensaver : t.deselectScreensaver,
          ToastAndroid.LONG,
        );
      }
      const result = await openScreensaverSettings();
      if (!result.ok) {
        showToast(
          result.code === 'unavailable'
            ? t.nativeUnavailable
            : `${t.screensaverSettingsFailed}${result.error ? ` ${result.error}` : ''}`,
          'error',
        );
      }
    })();
  };

  const applyWallpaper = async (target: WallpaperTarget) => {
    if (nativeBusy !== null) return;
    if (!nativeAvailable) {
      showToast(t.nativeUnavailable, 'error');
      return;
    }
    setNativeBusy(target);
    try {
      const result = await setWallpaper(tasks, target, {
        dateLabel: formatDateLabel(lang),
        date: dateKey(),
        countdownLabel: lockCountdownLabel(countdowns, t, dateKey()),
        pinnedNote: lockPinnedNote(notes),
        tagColors: lockTagColors(tagDefs),
      });
      if (result.ok) showToast(t.wallpaperUpdated);
      else {
        showToast(
          `${t.wallpaperFailed}${result.error ? ` ${result.error}` : ''}`,
          'error',
        );
      }
    } finally {
      setNativeBusy(null);
    }
  };

  const updateTask = (id: string, patch: Partial<Task>) =>
    setTasks((v) =>
      v.map((task) =>
        task.id === id ? { ...task, ...patch, updatedAt: Date.now() } : task,
      ),
    );

  /** New tasks land on the selected date (today in the default Day view). */
  const add = () => {
    const title = draft.trim();
    if (!title) return;
    const now = Date.now();
    setTasks((v) => [
      {
        id: Crypto.randomUUID(),
        title,
        done: false,
        date: selectedDate,
        time: null,
        tags: [],
        createdAt: now,
        updatedAt: now,
      },
      ...v,
    ]);
    setDraft('');
  };

  const toggleTask = (id: string) => {
    const task = tasksRef.current.find((item) => item.id === id);
    if (task) updateTask(id, { done: !task.done });
  };

  const deleteTask = (id: string) => {
    setTasks((v) => v.filter((task) => task.id !== id));
    setDetailId(null);
    setMoveId(null);
  };

  /** Long-press move sheet / detail date chips: explicit date pick. */
  const moveTask = (id: string, date: string) => {
    updateTask(id, { date });
    setMoveId(null);
  };

  const openDetail = (task: Task) => {
    setDetailId(task.id);
    setDetailTitle(task.title);
    setDetailDate(task.date);
    setDetailTimeDraft(task.time ? formatTaskTime(task.time) : '');
    setDetailTags(task.tags);
    setTagDraft('');
  };

  const addDetailTag = () => {
    const tag = normalizeTagName(tagDraft);
    if (tag && !detailTags.includes(tag)) setDetailTags((v) => [...v, tag]);
    setTagDraft('');
  };

  const saveDetail = () => {
    if (!detailId) return;
    const title = detailTitle.trim();
    if (!title) return;
    const time = parseTimeInput(detailTimeDraft);
    if (time === undefined) {
      showToast(t.enterValidTime, 'error');
      return;
    }
    // A tag typed but not yet added with the Add button still counts.
    const pending = normalizeTagName(tagDraft);
    const finalTags =
      pending && !detailTags.includes(pending)
        ? [...detailTags, pending]
        : detailTags;
    // New typed tags join the registry (deterministic default color);
    // removing a chip above only ever removes it from this task.
    const registered = ensureTagDefs(finalTags);
    updateTask(detailId, { title, date: detailDate, time, tags: finalTags });
    // Registry first, task list behind it (see pushTagsThenTasks).
    if (registered) pushTagsThenTasks();
    setDetailId(null);
  };

  /** Date chips for moving: today (when relevant), tomorrow, next days. */
  const moveChips = (task: Task): { date: string; label: string }[] => {
    const chips: { date: string; label: string }[] = [];
    if (task.date !== todayKey) {
      chips.push({ date: todayKey, label: t.today });
    }
    chips.push({ date: addDaysKey(todayKey, 1), label: t.moveToTomorrow });
    for (let i = 2; i <= 6; i += 1) {
      const date = addDaysKey(todayKey, i);
      chips.push({ date, label: formatShortDay(lang, date) });
    }
    return chips;
  };
  const openNoteEditor = (note?: Note) => {
    setNoteEditor({ id: note?.id ?? null });
    setNoteTitle(note?.title ?? '');
    setNoteBody(note?.body ?? '');
    setNoteDate(note?.date ?? '');
    setNotePinned(note?.pinned ?? false);
  };

  const saveNote = () => {
    const title = noteTitle.trim();
    const body = noteBody.trim();
    if (!title && !body) {
      showToast(t.enterTitle, 'error');
      return;
    }
    const date = noteDate.trim();
    if (date && !isDateKey(date)) {
      showToast(t.enterValidDate, 'error');
      return;
    }
    const now = Date.now();
    touchNotes();
    if (noteEditor?.id) {
      const id = noteEditor.id;
      setNotes((v) =>
        sortNotes(
          v.map((note) =>
            note.id === id
              ? { ...note, title, body, date: date || null, pinned: notePinned, updatedAt: now }
              : note,
          ),
        ),
      );
    } else {
      setNotes((v) =>
        sortNotes([
          {
            id: Crypto.randomUUID(),
            title,
            body,
            date: date || null,
            pinned: notePinned,
            createdAt: now,
            updatedAt: now,
          },
          ...v,
        ]),
      );
    }
    setNoteEditor(null);
    showToast(t.noteSaved);
  };

  const deleteNote = (id: string) => {
    touchNotes();
    setNotes((v) => v.filter((note) => note.id !== id));
    setNoteEditor(null);
    showToast(t.noteDeleted);
  };

  const togglePinNote = (note: Note) => {
    touchNotes();
    setNotes((v) =>
      sortNotes(
        v.map((item) =>
          item.id === note.id
            ? { ...item, pinned: !item.pinned, updatedAt: Date.now() }
            : item,
        ),
      ),
    );
    showToast(note.pinned ? t.unpin : t.pinned);
  };

  const openCountdownEditor = (countdown?: Countdown) => {
    setCountdownEditor({ id: countdown?.id ?? null });
    setCountdownTitle(countdown?.title ?? '');
    setCountdownDate(countdown?.targetDate ?? addDaysKey(todayKey, 7));
  };

  const saveCountdown = () => {
    const title = countdownTitle.trim();
    if (!title) {
      showToast(t.enterTitle, 'error');
      return;
    }
    const targetDate = countdownDate.trim();
    if (!isDateKey(targetDate)) {
      showToast(t.enterValidDate, 'error');
      return;
    }
    const now = Date.now();
    touchCountdowns();
    if (countdownEditor?.id) {
      const id = countdownEditor.id;
      setCountdowns((v) =>
        sortCountdowns(
          v.map((cd) =>
            cd.id === id ? { ...cd, title, targetDate, updatedAt: now } : cd,
          ),
          todayKey,
        ),
      );
    } else {
      setCountdowns((v) =>
        sortCountdowns(
          [
            {
              id: Crypto.randomUUID(),
              title,
              targetDate,
              createdAt: now,
              updatedAt: now,
            },
            ...v,
          ],
          todayKey,
        ),
      );
    }
    setCountdownEditor(null);
    showToast(t.countdownSaved);
  };

  const deleteCountdown = (id: string) => {
    touchCountdowns();
    setCountdowns((v) => v.filter((cd) => cd.id !== id));
    setCountdownEditor(null);
    showToast(t.countdownDeleted);
  };
  /** Set registry state and its ref together: gated pushes read the ref
   *  synchronously, before React re-renders and the persist effect runs. */
  const applyTagDefs = (next: TagDef[]) => {
    tagDefsRef.current = next;
    setTagDefs(next);
  };
  const applyTasks = (next: Task[]) => {
    tasksRef.current = next;
    setTasks(next);
  };

  /**
   * Register any of `names` missing from the registry with their
   * deterministic default color. Returns true when the registry changed.
   */
  const ensureTagDefs = (names: string[]): boolean => {
    const missing = names.filter(
      (name) => !tagDefsRef.current.some((def) => def.name === name),
    );
    if (missing.length === 0) return false;
    const now = Date.now();
    touchTags();
    applyTagDefs(
      sortTagDefs([
        ...tagDefsRef.current,
        ...missing.map((name) => ({
          id: Crypto.randomUUID(),
          name,
          color: defaultTagColorKey(name),
          createdAt: now,
          updatedAt: now,
        })),
      ]),
    );
    return true;
  };

  const openTagEditor = (def?: TagDef) => {
    setTagEditor({ id: def?.id ?? null });
    setTagNameDraft(def?.name ?? '');
    setTagColorDraft(def?.color ?? 'yellow');
  };

  const saveTag = () => {
    const name = normalizeTagName(tagNameDraft);
    if (!name) {
      showToast(t.enterTagName, 'error');
      return;
    }
    const editingId = tagEditor?.id ?? null;
    // Duplicate registry names are prevented. Creating a name that only
    // exists as an orphan on tasks is allowed — it adopts/registers it.
    if (tagDefsRef.current.some((def) => def.name === name && def.id !== editingId)) {
      showToast(t.tagExists, 'error');
      return;
    }
    const now = Date.now();
    if (editingId) {
      const prev = tagDefsRef.current.find((def) => def.id === editingId);
      if (!prev) {
        setTagEditor(null);
        return;
      }
      const renamed = prev.name !== name;
      // Renaming onto an orphan task tag would silently merge two tags.
      if (renamed && tasksRef.current.some((task) => task.tags.includes(name))) {
        showToast(t.tagExists, 'error');
        return;
      }
      touchTags();
      applyTagDefs(
        sortTagDefs(
          tagDefsRef.current.map((def) =>
            def.id === editingId
              ? { ...def, name, color: tagColorDraft, updatedAt: now }
              : def,
          ),
        ),
      );
      if (renamed) {
        // Cascade into local tasks immediately (the server does the same
        // and broadcasts it; this keeps the UI correct offline). Seed
        // tasks keep updatedAt 0 so they are never pushed as real tasks.
        applyTasks(
          tasksRef.current.map((task) =>
            task.tags.includes(prev.name)
              ? {
                  ...task,
                  tags: normalizeTags(
                    task.tags.map((tag) => (tag === prev.name ? name : tag)),
                  ),
                  updatedAt: task.updatedAt > 0 ? now : 0,
                }
              : task,
          ),
        );
        if (tagFilter === prev.name) setTagFilter(name);
        pushTagsThenTasks();
      }
    } else {
      touchTags();
      applyTagDefs(
        sortTagDefs([
          ...tagDefsRef.current,
          {
            id: Crypto.randomUUID(),
            name,
            color: tagColorDraft,
            createdAt: now,
            updatedAt: now,
          },
        ]),
      );
    }
    setTagEditor(null);
    showToast(t.tagSaved);
  };

  const deleteTag = (def: TagDef) => {
    const count = tasksRef.current.filter((task) =>
      task.tags.includes(def.name),
    ).length;
    // Close the editor first: two stacked Modals don't reliably show.
    setTagEditor(null);
    setConfirmDialog({
      title: t.deleteTagTitle.replace('{name}', def.name),
      body:
        count === 0
          ? t.deleteTagBodyNone
          : count === 1
            ? t.deleteTagBodyOne
            : t.deleteTagBody.replace('{count}', String(count)),
      confirmLabel: t.deleteTag,
      onConfirm: () => {
        const now = Date.now();
        touchTags();
        applyTagDefs(tagDefsRef.current.filter((item) => item.id !== def.id));
        // Remove from local tasks now; server cascade is the backstop
        // for other devices. Registry pushes before the task list.
        applyTasks(
          tasksRef.current.map((task) =>
            task.tags.includes(def.name)
              ? {
                  ...task,
                  tags: task.tags.filter((tag) => tag !== def.name),
                  updatedAt: task.updatedAt > 0 ? now : 0,
                }
              : task,
          ),
        );
        if (tagFilter === def.name) setTagFilter(null);
        pushTagsThenTasks();
        showToast(t.tagDeleted);
      },
    });
  };

  /** Quick date chips for the editors; the text field takes any date. */
  const editorDateChips = (offsets: number[]): { date: string; label: string }[] =>
    offsets.map((offset) => {
      const date = addDaysKey(todayKey, offset);
      return {
        date,
        label:
          offset === 0
            ? t.today
            : offset === 1
              ? t.tomorrow
              : formatShortDay(lang, date),
      };
    });

  const shiftPeriod = (dir: 1 | -1) => {
    if (viewMode === 'day') setSelectedDate((v) => addDaysKey(v, dir));
    else setSelectedDate((v) => addDaysKey(v, dir * 7));
  };

  const shiftMonth = (dir: 1 | -1) => {
    setSelectedDate((v) => {
      const d = parseDateKey(v);
      const day = d.getDate();
      d.setDate(1);
      d.setMonth(d.getMonth() + dir);
      const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      d.setDate(Math.min(day, lastDay));
      return dateKey(d);
    });
  };

  const openDay = (date: string) => {
    setSelectedDate(date);
    setViewMode('day');
    setPage('today');
  };

  /** Profile page: edit display name, saved via PUT /api/me. */
  const saveName = async () => {
    const token = tokenRef.current;
    const trimmed = nameDraft.trim();
    if (!token || profileBusy) return;
    if (!trimmed) {
      showToast(t.enterName, 'error');
      return;
    }
    setProfileBusy(true);
    try {
      const { status, data } = await apiFetch('/api/me', {
        method: 'PUT',
        token,
        body: { name: trimmed },
      });
      if (status === 401) {
        await logout();
        return;
      }
      if (status < 200 || status >= 300) {
        showToast(friendlyApiError(data, t.nameSaveFailed), 'error');
        return;
      }
      const fresh = normalizeUser(data);
      const previous = userRef.current;
      await persistAuth(token, {
        ...previous,
        ...fresh,
        name: fresh?.name ?? trimmed,
        email: fresh?.email ?? previous?.email,
        avatarUrl: fresh?.avatarUrl ?? previous?.avatarUrl,
        // A partial PUT response must not drop the Lifetime entitlement.
        entitlement: fresh?.entitlement?.lifetime
          ? fresh.entitlement
          : previous?.entitlement,
      });
      showToast(t.nameSaved);
    } catch {
      showToast(networkError, 'error');
    } finally {
      setProfileBusy(false);
    }
  };

  const loadDevices = async () => {
    const token = tokenRef.current;
    if (!token) return;
    try {
      const { status, data } = await apiFetch('/api/devices', { token });
      if (tokenRef.current !== token) return;
      if (status === 401) {
        await logout();
        return;
      }
      if (status < 200 || status >= 300) {
        setDevicesError(friendlyApiError(data, t.devicesLoadFailed));
        return;
      }
      setDevicesError(null);
      setDevices(normalizeDevices(data));
    } catch {
      if (tokenRef.current === token) setDevicesError(networkError);
    }
  };

  /** Friendly device label: registration names are often just the OS. */
  const deviceLabel = (device: ConnectedDevice): string => {
    const raw = device.name.trim();
    if (!raw || /^(android|ios)$/i.test(raw)) return t.mobileDevice;
    if (/^(linux|windows|macos|darwin)$/i.test(raw)) return t.desktopDevice;
    return raw;
  };

  const isCurrentDevice = (device: ConnectedDevice): boolean =>
    device.current === true || device.id === deviceIdRef.current;

  const disconnectDevice = (device: ConnectedDevice) => {
    const current = isCurrentDevice(device);
    // Always confirm; disconnecting this phone also logs it out.
    setConfirmDialog({
      title: t.disconnectDeviceTitle.replace('{name}', deviceLabel(device)),
      body: current ? t.disconnectCurrentBody : t.disconnectDeviceBody,
      confirmLabel: t.disconnectDevice,
      onConfirm: () => {
        void (async () => {
          const token = tokenRef.current;
          if (!token || devicesBusy) return;
          setDevicesBusy(device.id);
          try {
            const { status, data } = await apiFetch(
              `/api/devices/${encodeURIComponent(device.id)}`,
              { method: 'DELETE', token },
            );
            if (status === 401) {
              await logout();
              return;
            }
            if (status < 200 || status >= 300) {
              showToast(friendlyApiError(data, t.deviceDisconnectFailed), 'error');
              return;
            }
            const remaining = normalizeDevices(data);
            setDevices(
              remaining.length > 0 || Array.isArray(data?.devices)
                ? remaining
                : (devices ?? []).filter((item) => item.id !== device.id),
            );
            showToast(t.deviceDisconnected);
            if (current) await logout();
          } catch {
            showToast(networkError, 'error');
          } finally {
            setDevicesBusy(null);
          }
        })();
      },
    });
  };

  const loadIntegrations = async (): Promise<IntegrationState[] | null> => {
    const token = tokenRef.current;
    if (!token) return null;
    try {
      const { status, data } = await apiFetch('/api/integrations', { token });
      if (tokenRef.current !== token) return null;
      if (status === 401) {
        await logout();
        return null;
      }
      if (isNotConfigured(status, data)) {
        setIntegrationsUnavailable(true);
        setIntegrationsError(t.integrationsUnavailable);
        return null;
      }
      if (status < 200 || status >= 300) {
        setIntegrationsError(friendlyApiError(data, t.syncFailed));
        return null;
      }
      setIntegrationsUnavailable(false);
      setIntegrationsError(null);
      const merged = mergeIntegrations(integrationsRef.current, data);
      integrationsRef.current = merged;
      setIntegrations(merged);
      if (merged.find((i) => i.key === 'notion')?.connected) {
        void loadNotionDatabases(token);
      }
      return merged;
    } catch {
      setIntegrationsError(networkError);
      return null;
    }
  };


  // Server may report when the webhook last added a task; shown only when
  // it actually sends a valid timestamp.
  const webhookLastUsedOf = (value: unknown): string | null => {
    if (!value || typeof value !== 'object') return null;
    const obj = value as Record<string, unknown>;
    const raw = [obj.lastUsedAt, obj.lastUsed, obj.last_used_at].find(
      (v): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v)),
    );
    return raw ?? null;
  };

  const loadWebhook = async () => {
    const token = tokenRef.current;
    if (!token) return;
    try {
      const { status, data } = await apiFetch('/api/webhook', { token });
      if (tokenRef.current !== token) return;
      if (status >= 200 && status < 300 && data?.webhook) {
        setWebhook({
          enabled: data.webhook.enabled === true,
          tokenHint: data.webhook.tokenHint ?? null,
          lastUsedAt: webhookLastUsedOf(data.webhook),
        });
      } else {
        setWebhook({ enabled: false, tokenHint: null, lastUsedAt: null });
      }
    } catch {
      setWebhook({ enabled: false, tokenHint: null, lastUsedAt: null });
    }
  };

  const createWebhook = async () => {
    const token = tokenRef.current;
    if (!token || webhookBusy) return;
    setWebhookBusy(true);
    try {
      const { status, data } = await apiFetch('/api/webhook', { method: 'POST', body: {}, token });
      if (status < 200 || status >= 300 || typeof data?.url !== 'string') {
        showToast(friendlyApiError(data, t.webhookFailed), 'error');
        return;
      }
      setWebhookUrl(data.url);
      setWebhook({
        enabled: true,
        tokenHint: data.webhook?.tokenHint ?? null,
        lastUsedAt: webhookLastUsedOf(data.webhook),
      });
      setWebhookExpanded(true);
      showToast(data.rotated ? t.webhookRotated : t.webhookCreated);
    } catch {
      showToast(networkError, 'error');
    } finally {
      setWebhookBusy(false);
    }
  };

  const revokeWebhook = async () => {
    const token = tokenRef.current;
    if (!token || webhookBusy) return;
    setWebhookBusy(true);
    try {
      const { status, data } = await apiFetch('/api/webhook', { method: 'DELETE', token });
      if (status < 200 || status >= 300) {
        showToast(friendlyApiError(data, t.webhookFailed), 'error');
        return;
      }
      setWebhook({ enabled: false, tokenHint: null, lastUsedAt: null });
      setWebhookUrl('');
      setWebhookDevExpanded(false);
      showToast(t.webhookRevoked);
    } catch {
      showToast(networkError, 'error');
    } finally {
      setWebhookBusy(false);
    }
  };

  // Rotate/revoke break any app already using the URL, so confirm first.
  const confirmRotateWebhook = () => {
    setConfirmDialog({
      title: t.webhookRotateTitle,
      body: t.webhookRotateBody,
      confirmLabel: t.webhookRotate,
      onConfirm: () => void createWebhook(),
    });
  };

  const confirmRevokeWebhook = () => {
    setConfirmDialog({
      title: t.webhookRevokeTitle,
      body: t.webhookRevokeBody,
      confirmLabel: t.webhookRevoke,
      onConfirm: () => void revokeWebhook(),
    });
  };

  const shareWebhookText = async (text: string) => {
    try {
      await Share.share({ message: text });
    } catch {
      // Share sheet dismissed — nothing to do.
    }
  };

  /**
   * Connect: POST returns {authUrl}; open it in the browser and poll
   * status until the provider reports connected (or ~2 minutes pass).
   * Imported items arrive as tasks, so a connect/sync also pulls tasks.
   */
  const connectIntegration = async (item: IntegrationState) => {
    const token = tokenRef.current;
    if (!token || integrationsBusy) return;
    setIntegrationsBusy(item.key);
    setIntegrationsError(null);
    const pollId = ++connectPollRef.current;
    try {
      const { status, data } = await apiFetch(
        `/api/integrations/${encodeURIComponent(item.providerId)}/connect`,
        { method: 'POST', token, body: {} },
      );
      if (status === 401) {
        await logout();
        return;
      }
      if (isNotConfigured(status, data)) {
        setIntegrations((v) =>
          v.map((i) => (i.key === item.key ? { ...i, configured: false } : i)),
        );
        showToast(`${item.label}: ${t.notConfigured}.`, 'error');
        return;
      }
      const authUrl = [data?.authUrl, data?.url, data?.authorizationUrl].find(
        (value): value is string => typeof value === 'string' && value.length > 0,
      );
      if (status < 200 || status >= 300 || !authUrl) {
        showToast(friendlyApiError(data, t.connectFailed), 'error');
        return;
      }
      showToast(t.connectingHint);
      // Poll while the browser is open; the OAuth callback lands server-side.
      void (async () => {
        for (let i = 0; i < 40; i += 1) {
          await new Promise((resolve) => setTimeout(resolve, 3000));
          if (connectPollRef.current !== pollId || tokenRef.current !== token) return;
          const merged = await loadIntegrations();
          const now = merged?.find((i) => i.key === item.key);
          if (now?.connected && !now.needsReconnect) {
            showToast(`${item.label}: ${t.connected}.`);
            void pullTasks(token);
            void pullTags(token);
            return;
          }
        }
      })();
      await WebBrowser.openBrowserAsync(authUrl).catch(() => {
        showToast(t.couldNotOpen.replace('{url}', authUrl), 'error');
      });
      const merged = await loadIntegrations();
      const now = merged?.find((i) => i.key === item.key);
      if (now?.connected && !now.needsReconnect) {
        showToast(`${item.label}: ${t.connected}.`);
        void pullTasks(token);
        void pullTags(token);
      }
    } catch {
      showToast(networkError, 'error');
    } finally {
      setIntegrationsBusy(null);
    }
  };

  const linkSlack = async () => {
    const token = tokenRef.current;
    if (!token || integrationsBusy || !slackLinkCode.trim()) return;
    setIntegrationsBusy('slack');
    try {
      const { status, data } = await apiFetch('/api/slack/link', {
        method: 'POST', token, body: { code: slackLinkCode.trim() },
      });
      if (status === 401) { await logout(); return; }
      if (status < 200 || status >= 300) {
        showToast(friendlyApiError(data, t.slackLinkFailed), 'error');
        return;
      }
      setSlackLinkCode('');
      showToast(t.slackLinked);
      await loadIntegrations();
    } catch {
      showToast(networkError, 'error');
    } finally {
      setIntegrationsBusy(null);
    }
  };


  const loadNotionDatabases = async (token: string) => {
    try {
      const { status, data } = await apiFetch('/api/integrations/notion/databases', { token });
      if (tokenRef.current !== token) return;
      if (status >= 200 && status < 300 && Array.isArray(data?.databases)) {
        setNotionDatabases(
          data.databases
            .filter((d: any) => d && typeof d.id === 'string')
            .map((d: any) => ({ id: d.id, name: typeof d.name === 'string' && d.name ? d.name : 'Untitled database' })),
        );
      } else if (status !== 409) {
        setNotionDatabases([]);
      }
    } catch {
      setNotionDatabases([]);
    }
  };

  const selectNotionDatabase = async (database: NotionDatabaseOption) => {
    const token = tokenRef.current;
    if (!token || integrationsBusy) return;
    setIntegrationsBusy('notion');
    try {
      const { status, data } = await apiFetch('/api/integrations/notion/database', {
        method: 'PUT', token, body: { databaseId: database.id },
      });
      if (status === 401) { await logout(); return; }
      if (status < 200 || status >= 300) {
        showToast(friendlyApiError(data, t.notionDatabaseFailed), 'error');
        return;
      }
      showToast(t.notionDatabaseSet);
      await loadIntegrations();
    } catch {
      showToast(networkError, 'error');
      return;
    } finally {
      setIntegrationsBusy(null);
    }
    const notion = integrationsRef.current.find((i) => i.key === 'notion');
    if (notion) await syncIntegration(notion);
  };

  const disconnectIntegration = async (item: IntegrationState) => {
    const token = tokenRef.current;
    if (!token || integrationsBusy) return;
    connectPollRef.current += 1;
    setIntegrationsBusy(item.key);
    setIntegrationsError(null);
    try {
      const { status, data } = await apiFetch(
        `/api/integrations/${encodeURIComponent(item.providerId)}`,
        { method: 'DELETE', token },
      );
      if (status === 401) {
        await logout();
        return;
      }
      if (status < 200 || status >= 300) {
        showToast(friendlyApiError(data, t.disconnectFailed), 'error');
        return;
      }
      if (item.key === 'notion') setNotionDatabases(null);
      setIntegrations((v) =>
        v.map((i) =>
          i.key === item.key
            ? { ...i, connected: false, needsReconnect: false, lastError: undefined, account: undefined, notionDatabaseId: undefined, notionDatabaseName: undefined }
            : i,
        ),
      );
      showToast(`${item.label}: ${t.disconnected}`);
      await loadIntegrations();
    } catch {
      showToast(networkError, 'error');
    } finally {
      setIntegrationsBusy(null);
    }
  };

  // Manual "Sync now" only — background/job sync never reaches here and
  // stays silent. Result (or failure) is a bottom-right toast.
  const syncIntegration = async (item: IntegrationState) => {
    const token = tokenRef.current;
    if (!token || integrationsBusy) return;
    setIntegrationsBusy(item.key);
    setIntegrationsError(null);
    try {
      const { status, data } = await apiFetch(
        `/api/integrations/${encodeURIComponent(item.providerId)}/sync`,
        { method: 'POST', token, body: {} },
      );
      if (status === 401) {
        await logout();
        return;
      }
      if (isNotConfigured(status, data)) {
        setIntegrations((v) =>
          v.map((i) => (i.key === item.key ? { ...i, configured: false } : i)),
        );
        showToast(`${item.label}: ${t.notConfigured}.`, 'error');
        return;
      }
      if (status < 200 || status >= 300) {
        showToast(
          `${item.label}: ${friendlyApiError(data, t.syncFailed)}`,
          'error',
        );
        return;
      }
      const imported = [data?.imported, data?.count, data?.synced, data?.tasksImported].find(
        (value): value is number => typeof value === 'number',
      );
      showToast(
        imported != null
          ? t.syncedTasks
              .replace('{label}', item.label)
              .replace('{count}', String(imported))
          : typeof data?.message === 'string' && data.message
            ? data.message
            : t.syncedLabel.replace('{label}', item.label),
      );
      await loadIntegrations();
      void pullTasks(token);
      void pullTags(token);
    } catch {
      showToast(`${item.label}: ${networkError}`, 'error');
    } finally {
      setIntegrationsBusy(null);
    }
  };

  /** Open an app's detail sub-screen, seeding its text-option drafts. */
  const openIntegrationDetail = (item: IntegrationState) => {
    setJiraProjectFilterDraft(item.options.projectFilter ?? '');
    setSlackDefaultTagDraft(item.options.defaultTag ?? 'slack');
    setIntegrationDetailKey(item.key);
  };

  /**
   * Auto-save one options change: optimistic local update, then
   * PUT /api/integrations/:provider/options {options: partial}. The
   * response's options/integration (when sent) replace the optimistic
   * values; on failure the previous options are restored. Toast either way.
   */
  const saveIntegrationOptions = async (
    item: IntegrationState,
    partial: IntegrationOptions,
  ) => {
    const token = tokenRef.current;
    if (!token || optionsBusy) return;
    const previous =
      integrationsRef.current.find((i) => i.key === item.key)?.options ?? item.options;
    // No-op (e.g. blur right after submit, or tapping the selected chip).
    const entries = Object.entries(partial) as [keyof IntegrationOptions, unknown][];
    if (entries.every(([key, value]) => previous[key] === value)) return;
    const optimistic = { ...previous, ...partial };
    const applyOptions = (options: IntegrationOptions) => {
      setIntegrations((v) =>
        v.map((i) => (i.key === item.key ? { ...i, options } : i)),
      );
      integrationsRef.current = integrationsRef.current.map((i) =>
        i.key === item.key ? { ...i, options } : i,
      );
    };
    applyOptions(optimistic);
    setOptionsBusy(item.key);
    try {
      const { status, data } = await apiFetch(
        `/api/integrations/${encodeURIComponent(item.providerId)}/options`,
        { method: 'PUT', token, body: { options: partial } },
      );
      if (tokenRef.current !== token) return;
      if (status === 401) {
        await logout();
        return;
      }
      if (status < 200 || status >= 300) {
        applyOptions(previous);
        showToast(friendlyApiError(data, t.optionsSaveFailed), 'error');
        return;
      }
      if (data?.integration && typeof data.integration === 'object') {
        const merged = mergeIntegrations(integrationsRef.current, data);
        integrationsRef.current = merged;
        setIntegrations(merged);
      } else if (data?.options && typeof data.options === 'object') {
        applyOptions(normalizeIntegrationOptions(item.key, data.options));
      }
      showToast(t.optionsSaved);
    } catch {
      if (tokenRef.current === token) {
        applyOptions(previous);
        showToast(networkError, 'error');
      }
    } finally {
      setOptionsBusy(null);
    }
  };

  const selectedTasks = sortDayTasks(tasks.filter((task) => task.date === selectedDate));
  const todayTasks = sortDayTasks(tasks.filter((task) => task.date === todayKey));
  // Lock preview mirrors the wallpaper: today's tasks, done included
  // (ticked stay visible, dimmed), capped so the card fits the lock
  // screen; the "+N more" line counts only today's hidden tasks.
  const lockPreviewTasks = [...todayTasks].sort(compareTaskTime).slice(0, 8);
  const lockPreviewHidden = todayTasks.length - lockPreviewTasks.length;
  const done = selectedTasks.filter((task) => task.done).length;
  const today = formatDateLabel(lang);
  const sortedNotes = sortNotes(notes);
  const sortedCountdowns = sortCountdowns(countdowns, todayKey);
  const previewCountdownLabel = lockCountdownLabel(countdowns, t, todayKey);
  const previewPinnedNote = lockPinnedNote(notes);
  const integrationDetail = integrationDetailKey
    ? integrations.find((i) => i.key === integrationDetailKey)
    : undefined;
  const detailTask = detailId ? tasks.find((task) => task.id === detailId) : undefined;
  /** Parsed detail time entry: 'HH:mm', null = all-day, undefined = invalid. */
  const parsedDetailTime = parseTimeInput(detailTimeDraft);
  const moveTaskItem = moveId ? tasks.find((task) => task.id === moveId) : undefined;
  const sortedTagDefs = sortTagDefs(tagDefs);
  // Task count per tag name, across all tasks (filter row + Tags screen).
  const tagCounts = new Map<string, number>();
  const tagDoneCounts = new Map<string, number>();
  for (const task of tasks) {
    for (const tag of task.tags) {
      tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
      if (task.done) tagDoneCounts.set(tag, (tagDoneCounts.get(tag) ?? 0) + 1);
    }
  }
  const allDoneCount = tasks.filter((task) => task.done).length;
  // Filter options: registry tags plus orphan task tags, alphabetical.
  const filterTagNames = [
    ...new Set([...sortedTagDefs.map((def) => def.name), ...tagCounts.keys()]),
  ].sort((a, b) => a.localeCompare(b));
  const matchesTagFilter = (task: Task) =>
    !tagFilter || task.tags.includes(tagFilter);
  const visibleSelectedTasks = selectedTasks.filter(matchesTagFilter);
  const visibleDone = visibleSelectedTasks.filter((task) => task.done).length;
  // A filter whose tag vanished (deleted/renamed on another device, and
  // no task carries it anymore) clears instead of showing an empty list
  // with no filter row to undo it.
  const tagFilterValid = !tagFilter || filterTagNames.includes(tagFilter);
  useEffect(() => {
    if (!tagFilterValid) setTagFilter(null);
  }, [tagFilterValid]);

  /**
   * Tap a tag on the Tags screen: land on the Day list filtered by it,
   * on the nearest day that actually has such a task (today if any,
   * else the next upcoming, else the most recent past) so the filtered
   * list is never empty when the tag has tasks.
   */
  const openTagTasks = (name: string) => {
    const dates = tasks
      .filter((task) => task.tags.includes(name))
      .map((task) => task.date)
      .sort();
    const target =
      dates.find((date) => date >= todayKey) ?? dates[dates.length - 1];
    if (target) setSelectedDate(target);
    setViewMode('day');
    setTagFilter(name);
    setPage('today');
  };

  const integrationStatusOf = (item: IntegrationState) => {
    const notConfigured = item.configured === false || integrationsUnavailable;
    if (item.needsReconnect) {
      return { notConfigured, label: t.needsReconnect, dotStyle: styles.statusDotAmber };
    }
    if (item.connected) {
      return { notConfigured, label: t.connected, dotStyle: styles.statusDotGreen };
    }
    if (notConfigured) {
      return { notConfigured, label: t.notConfigured, dotStyle: styles.statusDotGray };
    }
    return { notConfigured, label: t.notConnected, dotStyle: styles.statusDotGray };
  };

  return {
    name,
    tagDefs,
    tagFilter,
    setTagFilter,
    setMoveId,
    t,
    styles,
    toggleTask,
    openDetail,
    c,
    tagCounts,
    filterTagNames,
    lang,
    tasks,
    selectedDate,
    todayKey,
    openDay,
    matchesTagFilter,
    setPage,
    notes,
    notesSectionOpen,
    setNotesSectionOpen,
    tagsSectionOpen,
    setTagsSectionOpen,
    openNoteEditor,
    sortedNotes,
    openTagTasks,
    openIntegrationDetail,
    integrationStatusOf,
    integrationsBusy,
    integrationsError,
    slackLinkCode,
    setSlackLinkCode,
    notionDatabases,
    setIntegrationDetailKey,
    busy,
    connectIntegration,
    linkSlack,
    selectNotionDatabase,
    disconnectIntegration,
    syncIntegration,
    showInfo,
    optionsBusy,
    jiraProjectFilterDraft,
    setJiraProjectFilterDraft,
    slackDefaultTagDraft,
    setSlackDefaultTagDraft,
    saveIntegrationOptions,
    done,
    today,
    setLang,
    authState,
    user,
    authView,
    authName,
    setAuthName,
    email,
    setEmail,
    password,
    setPassword,
    code,
    setCode,
    devCode,
    authError,
    setAuthError,
    authInfo,
    logout,
    refreshMe,
    switchAuthView,
    oauthLogin,
    signIn,
    signUp,
    verifySignUp,
    requestPasswordReset,
    replaceDevice,
    settings,
    draft,
    setDraft,
    viewMode,
    setViewMode,
    setSelectedDate,
    viewAnim,
    add,
    shiftPeriod,
    selectedTasks,
    visibleSelectedTasks,
    shiftMonth,
    visibleDone,
    togglePinNote,
    openCountdownEditor,
    sortedCountdowns,
    setTagNameDraft,
    setTagColorDraft,
    openTagEditor,
    sortedTagDefs,
    tagDoneCounts,
    allDoneCount,
    setNameDraft,
    integrations,
    webhook,
    webhookUrl,
    webhookBusy,
    webhookExpanded,
    setWebhookExpanded,
    webhookDevExpanded,
    setWebhookDevExpanded,
    nativeBusy,
    nativeAvailable,
    webhookSummary,
    webhookCurl,
    webhookCurlExample,
    flip,
    toggleScreensaver,
    applyWallpaper,
    createWebhook,
    confirmRotateWebhook,
    confirmRevokeWebhook,
    shareWebhookText,
    nameDraft,
    profileBusy,
    devices,
    devicesBusy,
    devicesError,
    saveName,
    loadDevices,
    deviceLabel,
    isCurrentDevice,
    disconnectDevice,
    page,
    todayTasks,
    lockPreviewTasks,
    lockPreviewHidden,
    previewCountdownLabel,
    previewPinnedNote,
    setDetailId,
    detailTitle,
    setDetailTitle,
    detailDate,
    setDetailDate,
    detailTimeDraft,
    setDetailTimeDraft,
    detailTags,
    setDetailTags,
    tagDraft,
    setTagDraft,
    deleteTask,
    addDetailTag,
    saveDetail,
    moveChips,
    detailTask,
    parsedDetailTime,
    moveTask,
    moveTaskItem,
    noteEditor,
    setNoteEditor,
    noteTitle,
    setNoteTitle,
    noteBody,
    setNoteBody,
    noteDate,
    setNoteDate,
    notePinned,
    setNotePinned,
    saveNote,
    deleteNote,
    editorDateChips,
    countdownEditor,
    setCountdownEditor,
    countdownTitle,
    setCountdownTitle,
    countdownDate,
    setCountdownDate,
    saveCountdown,
    deleteCountdown,
    tagEditor,
    setTagEditor,
    tagNameDraft,
    tagColorDraft,
    saveTag,
    deleteTag,
    confirmDialog,
    setConfirmDialog,
    infoDialog,
    setInfoDialog,
    toasts,
    dismissToast,
    integrationDetail,
  };
}

export type YoloDayApp = ReturnType<typeof useYoloDayApp>;
