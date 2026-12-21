import { API_URL } from '../config';

export interface ApiResult {
  status: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any;
}

/** Throws only on network failure / timeout; HTTP errors come back as status. */
export async function apiFetch(
  path: string,
  opts: { method?: string; body?: unknown; token?: string | null } = {},
): Promise<ApiResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(`${API_URL}${path}`, {
      method: opts.method ?? 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: controller.signal,
    });
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      // Empty / non-JSON body is fine; status carries the meaning.
    }
    return { status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

export function apiErrorMessage(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const obj = data as Record<string, unknown>;
  if (typeof obj.error === 'string') return obj.error;
  if (typeof obj.message === 'string') return obj.message;
  return null;
}

/** Machine-readable error code, e.g. PASSWORD_NOT_SET (in `code` or `error`). */
export function apiErrorCode(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const obj = data as Record<string, unknown>;
  if (typeof obj.code === 'string') return obj.code;
  if (typeof obj.error === 'string' && /^[A-Z][A-Z0-9_]+$/.test(obj.error)) return obj.error;
  return null;
}

/** Server message if it reads like prose; bare error codes fall back. */
export function friendlyApiError(data: unknown, fallback: string): string {
  const message = apiErrorMessage(data);
  return message && !/^[A-Z][A-Z0-9_]+$/.test(message) ? message : fallback;
}


/** True when the server says integrations (or this provider) aren't set up. */
export function isNotConfigured(status: number, data: unknown): boolean {
  if (status === 404 || status === 501) return true;
  const code = apiErrorCode(data) ?? '';
  const message = apiErrorMessage(data) ?? '';
  return /NOT_CONFIGURED|NOT_IMPLEMENTED/.test(code) || /not configured/i.test(message);
}
