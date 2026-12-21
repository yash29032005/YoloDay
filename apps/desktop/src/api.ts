// YoloDay API client (desktop).
// Config comes from Vite env — see .env.example. When unset (or empty), both
// URLs fall back to production so a packaged build works with no .env.

export const API_URL = (import.meta.env.VITE_API_URL || 'https://yoloday-api.onrender.com').replace(/\/$/, '');
export const WEB_URL = (import.meta.env.VITE_WEB_URL || 'https://yoloday.onrender.com').replace(/\/$/, '');
// No OAuth client IDs / redirect URIs here: Google/GitHub sign-in runs
// through a backend auth session (see createAuthSession below), so the
// provider secrets and callback live server-side only.

export type Box = 'now' | 'important' | 'later' | 'someday';
export type Provider = 'google' | 'github';

export interface Task {
  id: string;
  title: string;
  box: Box;
  done: boolean;
}

export interface User {
  id?: string;
  email?: string;
  name?: string;
  // Entitlement may arrive in any of these shapes from the backend.
  lifetime?: boolean;
  plan?: string;
  entitlement?: string | { lifetime?: boolean; type?: string; plan?: string; status?: string };
  [key: string]: unknown;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const TOKEN_KEY = 'yoloday.token';
const USER_KEY = 'yoloday.user';
const TASKS_KEY = 'yoloday.tasks';
const TASKS_UPDATED_AT_KEY = 'yoloday.tasksUpdatedAt';
const DEVICE_KEY = 'yoloday.deviceId';

export const storage = {
  getToken: () => localStorage.getItem(TOKEN_KEY),
  getUser: (): User | null => {
    try {
      const raw = localStorage.getItem(USER_KEY);
      return raw ? (JSON.parse(raw) as User) : null;
    } catch {
      return null;
    }
  },
  setSession: (token: string, user: User | null) => {
    localStorage.setItem(TOKEN_KEY, token);
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
  },
  setUser: (user: User) => localStorage.setItem(USER_KEY, JSON.stringify(user)),
  clearSession: () => {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(TASKS_UPDATED_AT_KEY);
  },
  getTasks: (): Task[] => {
    try {
      const raw = localStorage.getItem(TASKS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.map(normalizeTask).filter(Boolean) as Task[] : [];
    } catch {
      return [];
    }
  },
  setTasks: (tasks: Task[]) => localStorage.setItem(TASKS_KEY, JSON.stringify(tasks)),
  // Server timestamp (epoch ms) of the last task state we applied or pushed.
  // Lets realtime/poll updates ignore stale or echoed states (last-write-wins)
  // across restarts. Cleared on logout so another account never inherits it.
  getTasksUpdatedAt: (): number | null => {
    const raw = localStorage.getItem(TASKS_UPDATED_AT_KEY);
    const value = raw == null ? NaN : Number(raw);
    return Number.isFinite(value) && value > 0 ? value : null;
  },
  setTasksUpdatedAt: (updatedAt: number | null) => {
    if (updatedAt == null) localStorage.removeItem(TASKS_UPDATED_AT_KEY);
    else localStorage.setItem(TASKS_UPDATED_AT_KEY, String(updatedAt));
  },
  getDeviceId: (): string => {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id =
        typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID()
          : `desktop-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  },
};

export function isLifetime(user: User | null): boolean {
  if (!user) return false;
  if (user.lifetime === true) return true;
  if (user.plan === 'lifetime') return true;
  const e = user.entitlement;
  if (e === 'lifetime') return true;
  if (e && typeof e === 'object') {
    if (e.lifetime === true || e.type === 'lifetime' || e.plan === 'lifetime') return true;
  }
  return false;
}

const BOXES: Box[] = ['now', 'important', 'later', 'someday'];

export function normalizeTask(raw: unknown): Task | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as Record<string, unknown>;
  const title = typeof t.title === 'string' ? t.title : typeof t.text === 'string' ? t.text : '';
  if (!title) return null;
  const boxRaw = (t.box ?? t.category) as string;
  return {
    id: String(t.id ?? t._id ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`),
    title,
    box: BOXES.includes(boxRaw as Box) ? (boxRaw as Box) : 'now',
    done: Boolean(t.done ?? t.completed ?? false),
  };
}

/** A task list plus the server timestamp of that state, when provided. */
export interface TasksSnapshot {
  tasks: Task[];
  /** Epoch ms, or null when the backend did not send a timestamp. */
  updatedAt: number | null;
  /** Device that produced this state, when the backend reports it. */
  originDeviceId?: string;
  /** False for metadata-only payloads (e.g. a push ack): tasks is then []. */
  tasksIncluded: boolean;
}

/** Parse an updatedAt value (ISO string, epoch ms, or epoch seconds). */
export function parseUpdatedAt(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    // Values below ~2001 in ms are really epoch seconds.
    return raw < 1e11 ? Math.round(raw * 1000) : Math.round(raw);
  }
  if (typeof raw === 'string' && raw) {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
    const numeric = Number(raw);
    if (Number.isFinite(numeric) && numeric > 0) return parseUpdatedAt(numeric);
  }
  return null;
}

/**
 * Normalize any tasks payload shape into a snapshot: a bare array, or
 * { tasks, updatedAt?, originDeviceId? }. Returns null when there is no
 * task list at all (e.g. a push acknowledgement without tasks), so callers
 * can fall back to the list they already have.
 */
export function parseTasksSnapshot(body: unknown): TasksSnapshot | null {
  if (Array.isArray(body)) {
    return {
      tasks: body.map(normalizeTask).filter(Boolean) as Task[],
      updatedAt: null,
      tasksIncluded: true,
    };
  }
  if (!body || typeof body !== 'object') return null;
  const obj = body as Record<string, unknown>;
  const updatedAt = parseUpdatedAt(obj.updatedAt ?? obj.tasksUpdatedAt ?? obj.updated_at);
  const originDeviceId =
    typeof obj.originDeviceId === 'string' && obj.originDeviceId
      ? obj.originDeviceId
      : undefined;
  if (!Array.isArray(obj.tasks)) {
    return updatedAt != null || originDeviceId
      ? { tasks: [], updatedAt, originDeviceId, tasksIncluded: false }
      : null;
  }
  return {
    tasks: obj.tasks.map(normalizeTask).filter(Boolean) as Task[],
    updatedAt,
    originDeviceId,
    tasksIncluded: true,
  };
}

function normalizeUser(raw: unknown): User | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const inner = (obj.user && typeof obj.user === 'object' ? obj.user : obj) as Record<string, unknown>;
  return {
    ...inner,
    id: inner.id != null ? String(inner.id) : inner._id != null ? String(inner._id) : undefined,
    email: typeof inner.email === 'string' ? inner.email : undefined,
    name: typeof inner.name === 'string' ? inner.name : undefined,
  } as User;
}

async function request<T>(path: string, init: RequestInit = {}, token?: string | null): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init.headers || {}),
      },
    });
  } catch {
    throw new ApiError(
      0,
      `Could not reach the YoloDay server (${API_URL}). Check your connection.`,
    );
  }
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | unknown[] | null;
  if (!res.ok) {
    const msg =
      body && !Array.isArray(body) && typeof (body.error ?? body.message) === 'string'
        ? String(body.error ?? body.message)
        : `Request failed (${res.status}).`;
    throw new ApiError(res.status, msg);
  }
  return body as T;
}

interface AuthResult {
  token: string;
  user: User | null;
}

function parseAuth(body: unknown): AuthResult {
  const obj = (body ?? {}) as Record<string, unknown>;
  const token = obj.token ?? obj.accessToken ?? obj.jwt;
  if (typeof token !== 'string' || !token) {
    throw new ApiError(0, 'The server did not return a session token.');
  }
  return { token, user: normalizeUser(body) };
}

export interface AuthSession {
  sessionId: string;
  googleUrl: string;
  githubUrl: string;
}

export type AuthSessionStatus =
  | { status: 'pending' }
  | { status: 'complete'; token: string; user: User | null }
  | { status: 'error'; error: string };

export const api = {
  // --- Browser (Google / GitHub) sign-in -----------------------------------
  // 1. Create a session, 2. open googleUrl/githubUrl in the system browser,
  // 3. poll until the backend callback completes the session with a token.
  createAuthSession: async (): Promise<AuthSession> => {
    const body = await request<Record<string, unknown>>('/api/auth/session', {
      method: 'POST',
      body: JSON.stringify({ platform: 'desktop' }),
    });
    const sessionId = body?.sessionId ?? body?.id;
    const googleUrl = body?.googleUrl;
    const githubUrl = body?.githubUrl;
    if (
      typeof sessionId !== 'string' ||
      typeof googleUrl !== 'string' ||
      typeof githubUrl !== 'string'
    ) {
      throw new ApiError(0, 'The server did not return a sign-in session. Try again.');
    }
    return { sessionId, googleUrl, githubUrl };
  },

  pollAuthSession: async (sessionId: string): Promise<AuthSessionStatus> => {
    const body = await request<Record<string, unknown>>(
      `/api/auth/session/${encodeURIComponent(sessionId)}`,
      { method: 'GET' },
    );
    if (body?.status === 'complete') {
      const { token, user } = parseAuth(body);
      return { status: 'complete', token, user };
    }
    if (body?.status === 'error') {
      return { status: 'error', error: typeof body.error === 'string' ? body.error : 'OAUTH_FAILED' };
    }
    return { status: 'pending' };
  },

  // --- Email + password ------------------------------------------------------
  signup: (name: string, email: string, password: string) =>
    request('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ name, email, password }),
    }),

  verifySignup: async (email: string, code: string): Promise<AuthResult> =>
    parseAuth(
      await request('/api/auth/signup/verify', {
        method: 'POST',
        body: JSON.stringify({ email, code }),
      }),
    ),

  signin: async (email: string, password: string): Promise<AuthResult> =>
    parseAuth(
      await request('/api/auth/signin', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      }),
    ),

  // Emails a password-reset link. The backend answers with a generic success
  // whether or not the account exists, so callers just show the sent message.
  forgotPassword: (email: string) =>
    request('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),

  me: async (token: string): Promise<User | null> =>
    normalizeUser(await request('/api/me', { method: 'GET' }, token)),

  registerDevice: (token: string, replace = false) =>
    request(
      '/api/devices',
      {
        method: 'POST',
        body: JSON.stringify({
          id: storage.getDeviceId(),
          platform: 'desktop',
          name: 'YoloDay Desktop',
          ...(replace ? { replace: true, force: true } : {}),
        }),
      },
      token,
    ),

  pullTasksSnapshot: async (token: string): Promise<TasksSnapshot> => {
    const body = await request<unknown>('/api/tasks', { method: 'GET' }, token);
    return parseTasksSnapshot(body) ?? { tasks: [], updatedAt: null, tasksIncluded: false };
  },

  pullTasks: async (token: string): Promise<Task[]> =>
    (await api.pullTasksSnapshot(token)).tasks,

  // originDeviceId lets the backend tag the realtime event so this device
  // can ignore its own echo. It is the same stable per-install id used for
  // device registration. The response snapshot carries the server
  // updatedAt when provided; tasks fall back to what was pushed.
  pushTasks: async (token: string, tasks: Task[]): Promise<TasksSnapshot> => {
    const body = await request<unknown>(
      '/api/tasks',
      {
        method: 'PUT',
        body: JSON.stringify({ tasks, originDeviceId: storage.getDeviceId() }),
      },
      token,
    );
    const snapshot = parseTasksSnapshot(body);
    if (!snapshot) return { tasks, updatedAt: null, tasksIncluded: true };
    return snapshot.tasksIncluded ? snapshot : { ...snapshot, tasks, tasksIncluded: true };
  },

  // Server-sent events endpoint. EventSource cannot set an Authorization
  // header, so the JWT goes in the query string (backend also accepts
  // Bearer for non-browser clients).
  tasksStreamUrl: (token: string): string =>
    `${API_URL}/api/tasks/stream?token=${encodeURIComponent(token)}`,
};
