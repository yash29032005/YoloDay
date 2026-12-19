// Shared browser auth client for the YoloDay website.
// Mirrors the mobile/desktop auth flows against the same API:
// email+password sign-in, signup with a 6-digit verification code,
// and Google/GitHub via a backend auth session that we poll
// (the API only supports platform=mobile|desktop, so the website
// uses the desktop session-poll flow: POST /api/auth/session, open
// the returned start URL in a new tab, poll GET /api/auth/session/:id).

const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};

// Default to the production API so auth + checkout work with no env set.
// PUBLIC_API_URL still overrides (e.g. http://localhost:4000 in dev).
export const API_URL = (env.PUBLIC_API_URL || 'https://yoloday-api.onrender.com').replace(/\/$/, '');

export const TOKEN_KEY = 'yoloday-token';

export function getToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
}

export function storeToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    // Private mode etc. — auth still succeeded for this page load.
  }
}

export function clearToken(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore
  }
}

export interface ApiError extends Error {
  status?: number;
  code?: string;
  data?: Record<string, unknown>;
}

export async function api(
  path: string,
  { method = 'POST', body, token }: { method?: string; body?: unknown; token?: string } = {},
): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    // Network failure (offline, DNS, CORS, API down) — name the URL attempted.
    const err = new Error(
      `Could not reach the YoloDay server at ${API_URL}. Check your connection and try again.`,
    ) as ApiError;
    err.status = 0;
    throw err;
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const err = new Error(
      (typeof data.error === 'string' && data.error) ||
        (typeof data.message === 'string' && data.message) ||
        `Request failed (${res.status}). Please try again.`,
    ) as ApiError;
    err.status = res.status;
    err.code = typeof data.code === 'string' ? data.code : undefined;
    err.data = data;
    throw err;
  }
  return data;
}

export function pickToken(data: Record<string, unknown> | null | undefined): string {
  if (!data) return '';
  const nested = data.data as Record<string, unknown> | undefined;
  const token = data.token || data.jwt || data.accessToken || nested?.token;
  return typeof token === 'string' ? token : '';
}

/** Safe post-auth destination: ?next=/path, default /pricing. */
export function nextUrl(fallback = '/pricing'): string {
  const next = new URLSearchParams(window.location.search).get('next') ?? '';
  // Same-site paths only — never an open redirect.
  if (next.startsWith('/') && !next.startsWith('//')) return next;
  return fallback;
}

/** Keep ?next= when hopping between /signin and /create-account. */
export function preserveNextInLinks(): void {
  const next = new URLSearchParams(window.location.search).get('next');
  if (!next || !next.startsWith('/') || next.startsWith('//')) return;
  document.querySelectorAll<HTMLAnchorElement>('a[data-preserve-next]').forEach((a) => {
    const url = new URL(a.getAttribute('href') ?? '', window.location.origin);
    url.searchParams.set('next', next);
    a.href = `${url.pathname}${url.search}`;
  });
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

/** Status line helper: error = light yellow, notice = white. */
export function createStatus(el: HTMLElement | null) {
  return (message: string, isError = true): void => {
    if (!el) return;
    el.textContent = message;
    el.classList.toggle('hidden', !message);
    el.classList.toggle('text-yellow', Boolean(message) && isError);
  };
}

export function setBusy(button: HTMLButtonElement | null, isBusy: boolean, label?: string): void {
  if (!button) return;
  button.disabled = isBusy;
  button.classList.toggle('opacity-60', isBusy);
  if (label) button.textContent = label;
}

/** Store the token from an auth response and go to ?next= / /pricing. */
export function finishAuth(data: Record<string, unknown>): void {
  const token = pickToken(data);
  if (!token) {
    throw new Error('Sign-in succeeded but no session was returned. Please try again.');
  }
  storeToken(token);
  window.location.assign(nextUrl());
}

// --- Google / GitHub (session poll, same as desktop) -----------------------

type Provider = 'google' | 'github';

const providerLabel = (p: Provider) => (p === 'google' ? 'Google' : 'GitHub');
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Wire the [data-oauth-provider] buttons rendered by OAuthButtons.astro.
 * Opens the provider start URL in a new tab, polls the auth session,
 * and calls onSuccess(token) once the backend callback completes it.
 */
export function initOAuth({
  onSuccess,
  onError,
}: {
  onSuccess: (token: string) => void;
  onError: (message: string) => void;
}): void {
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-oauth-provider]'));
  const waiting = document.querySelector<HTMLElement>('[data-oauth-waiting]');
  const waitingTitle = document.querySelector<HTMLElement>('[data-oauth-waiting-title]');
  const reopen = document.querySelector<HTMLAnchorElement>('[data-oauth-reopen]');
  const cancel = document.querySelector<HTMLButtonElement>('[data-oauth-cancel]');
  if (!buttons.length) return;

  let cancelled = false;
  let tab: Window | null = null;

  function setWaiting(provider: Provider | null, startUrl = ''): void {
    waiting?.classList.toggle('hidden', !provider);
    buttons.forEach((b) => {
      b.disabled = Boolean(provider);
      b.classList.toggle('opacity-60', Boolean(provider));
    });
    if (provider && waitingTitle) {
      waitingTitle.textContent = `Waiting for ${providerLabel(provider)} sign-in…`;
    }
    if (reopen) {
      reopen.href = startUrl || '#';
      reopen.classList.toggle('hidden', !startUrl);
    }
  }

  cancel?.addEventListener('click', () => {
    cancelled = true;
    tab?.close();
    setWaiting(null);
  });

  async function start(provider: Provider): Promise<void> {
    cancelled = false;
    // Open the tab synchronously inside the click so popup blockers allow it,
    // then point it at the start URL once the session exists.
    tab = window.open('about:blank', '_blank');
    setWaiting(provider);
    try {
      const session = await api('/api/auth/session', { body: { platform: 'desktop' } });
      const sessionId = typeof session.sessionId === 'string' ? session.sessionId : '';
      if (!sessionId) throw new Error('The server did not return a sign-in session. Try again.');
      const returnedUrl = provider === 'google' ? session.googleUrl : session.githubUrl;
      const startUrl =
        typeof returnedUrl === 'string' && returnedUrl
          ? returnedUrl
          : `${API_URL}/api/auth/${provider}/start?platform=desktop&sessionId=${encodeURIComponent(sessionId)}`;
      setWaiting(provider, startUrl);
      if (tab && !tab.closed) {
        tab.location.href = startUrl;
      }
      // If the tab was blocked, the "Open browser again" link in the
      // waiting box points at the same start URL.

      const expiresInSeconds =
        typeof session.expiresInSeconds === 'number' ? session.expiresInSeconds : 600;
      const deadline = Date.now() + expiresInSeconds * 1000;
      let networkFailures = 0;
      while (!cancelled && Date.now() < deadline) {
        await sleep(2000);
        if (cancelled) return;
        let status: Record<string, unknown>;
        try {
          status = await api(`/api/auth/session/${encodeURIComponent(sessionId)}`, {
            method: 'GET',
          });
          networkFailures = 0;
        } catch (err) {
          const apiErr = err as ApiError;
          if (apiErr.status === 404) {
            throw new Error('This sign-in session expired. Please try again.');
          }
          // Transient network trouble — keep polling a few times, then
          // surface the error (which names the API URL attempted).
          networkFailures += 1;
          if (networkFailures >= 5) throw err;
          continue;
        }
        if (status.status === 'complete') {
          const token = pickToken(status);
          if (!token) throw new Error('Sign-in succeeded but no session was returned. Please try again.');
          tab?.close();
          setWaiting(null);
          onSuccess(token);
          return;
        }
        if (status.status === 'error') {
          throw new Error(
            typeof status.error === 'string' && status.error
              ? `${providerLabel(provider)} sign-in failed (${status.error}). Please try again.`
              : `${providerLabel(provider)} sign-in failed. Please try again.`,
          );
        }
        // status: 'pending' — keep polling.
      }
      if (!cancelled) {
        throw new Error('This sign-in session expired. Please try again.');
      }
    } catch (err) {
      if (cancelled) return;
      tab?.close();
      setWaiting(null);
      onError(err instanceof Error ? err.message : 'Sign-in failed. Please try again.');
    }
  }

  buttons.forEach((button) => {
    button.addEventListener('click', () => {
      const provider = button.dataset.oauthProvider;
      if (provider === 'google' || provider === 'github') void start(provider);
    });
  });
}
