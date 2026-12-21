import type { ConnectedDevice, User } from '../types';

/** GET /api/devices -> { devices: [{id, platform, name, lastSeenAt}] }. */
export function normalizeDevices(data: unknown): ConnectedDevice[] {
  const raw =
    data && typeof data === 'object' && Array.isArray((data as { devices?: unknown }).devices)
      ? ((data as { devices: unknown[] }).devices)
      : Array.isArray(data)
        ? data
        : [];
  const devices: ConnectedDevice[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    if (typeof obj.id !== 'string' || !obj.id) continue;
    devices.push({
      id: obj.id,
      platform: typeof obj.platform === 'string' ? obj.platform : '',
      name: typeof obj.name === 'string' ? obj.name : '',
      lastSeenAt: typeof obj.lastSeenAt === 'string' ? obj.lastSeenAt : undefined,
      current: obj.current === true || obj.isCurrent === true,
    });
  }
  return devices;
}

export function isLifetime(user: User | null): boolean {
  return Boolean(user?.entitlement?.lifetime ?? user?.lifetime);
}

/** Accepts `{ user }` or a bare user object, per backend response shape. */
export function normalizeUser(raw: unknown): User | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const inner = (obj.user && typeof obj.user === 'object' ? obj.user : obj) as Record<string, unknown>;
  const entitlement =
    inner.entitlement && typeof inner.entitlement === 'object'
      ? (inner.entitlement as Record<string, unknown>)
      : null;
  return {
    id: typeof inner.id === 'string' ? inner.id : typeof inner._id === 'string' ? inner._id : undefined,
    email: typeof inner.email === 'string' ? inner.email : undefined,
    name:
      typeof inner.name === 'string'
        ? inner.name
        : typeof inner.displayName === 'string'
          ? inner.displayName
          : undefined,
    avatarUrl: ['avatarUrl', 'avatar', 'image', 'picture', 'photoUrl', 'photoURL']
      .map((key) => inner[key])
      .find((value): value is string => typeof value === 'string' && value.length > 0),
    entitlement: { lifetime: Boolean(entitlement?.lifetime ?? inner.lifetime) },
  };
}

export function extractToken(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  for (const key of ['token', 'accessToken', 'jwt']) {
    if (typeof obj[key] === 'string' && obj[key]) return obj[key] as string;
  }
  return null;
}


export function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

/** Reads one query param from a deep-link URL without relying on URL support. */
export function deepLinkParam(url: string, key: string): string | null {
  const match = new RegExp(`[?&#]${key}=([^&#]+)`).exec(url);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1].replace(/\+/g, ' '));
  } catch {
    return match[1];
  }
}
