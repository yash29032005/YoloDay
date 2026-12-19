// YoloDay API client (desktop).
// Config comes from Vite env — see .env.example. Defaults target local dev
// (API on :4000, this app on :1420) and the production marketing site.

export const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:4000').replace(/\/$/, '');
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
    throw new ApiError(0, 'Could not reach the YoloDay server. Check your connection.');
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

  forgotPassword: (email: string) =>
    request('/api/auth/password/forgot', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),

  resetPassword: async (email: string, code: string, password: string): Promise<AuthResult> =>
    parseAuth(
      await request('/api/auth/password/reset', {
        method: 'POST',
        body: JSON.stringify({ email, code, password }),
      }),
    ),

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

  pullTasks: async (token: string): Promise<Task[]> => {
    const body = await request<unknown>('/api/tasks', { method: 'GET' }, token);
    const list = Array.isArray(body)
      ? body
      : Array.isArray((body as Record<string, unknown>)?.tasks)
        ? ((body as Record<string, unknown>).tasks as unknown[])
        : [];
    return list.map(normalizeTask).filter(Boolean) as Task[];
  },

  pushTasks: (token: string, tasks: Task[]) =>
    request('/api/tasks', { method: 'PUT', body: JSON.stringify({ tasks }) }, token),
};
