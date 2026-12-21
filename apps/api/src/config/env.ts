import { Request } from 'express';

/**
 * Public base URL of this API, used to build the OAuth callback URIs (which
 * must match the single URI registered with each provider exactly).
 */
export function apiPublicUrl(req: Request): string {
  const configured = (process.env.API_PUBLIC_URL ?? '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  return `${req.protocol}://${req.get('host')}`;
}

export type OAuthProvider = 'google' | 'github';

export function oauthCallbackUrl(req: Request, provider: OAuthProvider): string {
  return `${apiPublicUrl(req)}/api/auth/${provider}/callback`;
}

// Mirrors packages/shared/src/constants.ts.
export const DEFAULT_WEB_URL = 'https://yoloday.onrender.com';

/**
 * Public website base URL for emailed links (password reset). WEB_URL may
 * hold a comma-separated CORS origin list — the first entry is the canonical
 * site.
 */
export function webBaseUrl(): string {
  const first = (process.env.WEB_URL ?? '')
    .split(',')[0]
    .trim()
    .replace(/\/+$/, '');
  if (first) {
    try {
      const url = new URL(first);
      if (url.protocol === 'https:' || url.protocol === 'http:') return first;
    } catch {
      // fall through to the default
    }
    console.error(`WEB_URL is not a valid http(s) URL; using ${DEFAULT_WEB_URL} for links.`);
  }
  return DEFAULT_WEB_URL;
}

