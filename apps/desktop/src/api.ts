// YoloDay API client (desktop).
// Config comes from Vite env — see .env.example. Defaults target local dev
// (API on :4000, this app on :1420) and the production marketing site.

export const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:4000').replace(/\/$/, '');
export const WEB_URL = (import.meta.env.VITE_WEB_URL || 'https://yoloday.onrender.com').replace(/\/$/, '');
export const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || '';
export const GITHUB_CLIENT_ID = import.meta.env.VITE_GITHUB_CLIENT_ID || '';
export const OAUTH_REDIRECT_URI =
  import.meta.env.VITE_OAUTH_REDIRECT_URI || 'http://localhost:1420/';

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
const OAUTH_STATE_KEY = 'yoloday.oauthState';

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

export const api = {
  requestEmailCode: (email: string) =>
    request('/api/auth/email/request', { method: 'POST', body: JSON.stringify({ email }) }),

  verifyEmailCode: async (email: string, code: string): Promise<AuthResult> =>
    parseAuth(
      await request('/api/auth/email/verify', {
        method: 'POST',
        body: JSON.stringify({ email, code }),
      }),
    ),

  exchangeOAuthCode: async (provider: Provider, code: string): Promise<AuthResult> =>
    parseAuth(
      await request(`/api/auth/${provider}`, {
        method: 'POST',
        body: JSON.stringify({ code, redirectUri: OAUTH_REDIRECT_URI }),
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

// --- OAuth (system-browser / window.open flow) -------------------------------

export function oauthConfigured(provider: Provider): boolean {
  return provider === 'google' ? Boolean(GOOGLE_CLIENT_ID) : Boolean(GITHUB_CLIENT_ID);
}

/** Build the provider authorize URL. Provider is encoded in `state` so the
 *  callback (which only reliably carries ?code&state) can be routed. */
export function buildAuthorizeUrl(provider: Provider): string {
  const nonce = Math.random().toString(36).slice(2);
  const state = `${provider}:${nonce}`;
  localStorage.setItem(OAUTH_STATE_KEY, state);
  const params = new URLSearchParams({
    client_id: provider === 'google' ? GOOGLE_CLIENT_ID : GITHUB_CLIENT_ID,
    redirect_uri: OAUTH_REDIRECT_URI,
    state,
  });
  if (provider === 'google') {
    params.set('response_type', 'code');
    params.set('scope', 'openid email profile');
    params.set('prompt', 'select_account');
    return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
  }
  params.set('scope', 'read:user user:email');
  return `https://github.com/login/oauth/authorize?${params}`;
}

/** Parse an OAuth callback from the current URL, if present. */
export function parseOAuthCallback(): { provider: Provider; code: string } | null {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  if (!code) return null;
  const state = params.get('state') || '';
  const fromState = state.split(':')[0];
  const providerParam = params.get('provider');
  const provider = (providerParam || fromState) as Provider;
  if (provider !== 'google' && provider !== 'github') return null;
  const expected = localStorage.getItem(OAUTH_STATE_KEY);
  if (expected && state && expected !== state) return null;
  localStorage.removeItem(OAUTH_STATE_KEY);
  return { provider, code };
}

export function clearOAuthParamsFromUrl() {
  const url = new URL(window.location.href);
  ['code', 'state', 'provider', 'scope', 'authuser', 'prompt'].forEach((k) =>
    url.searchParams.delete(k),
  );
  window.history.replaceState({}, '', url.toString());
}
