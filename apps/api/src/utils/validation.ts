import { Language, Settings, Theme, User } from '../models/store';
import { isPlainObject, unknownKeys } from './http';

export function validateName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  return name.length >= 1 && name.length <= 60 ? name : null;
}

/** Returns normalized email, null for explicit null, undefined if invalid. */
export function validateEmail(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== 'string') return undefined;
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return undefined;
  return email;
}

export function validateAvatarUrl(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== 'string' || value.length > 2048) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? value : undefined;
  } catch {
    return undefined;
  }
}

export function validateTimezone(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 64) return null;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: value });
    return value;
  } catch {
    return null;
  }
}

export const BOOLEAN_SETTINGS = [
  'autoUpdateWallpaper',
  'widget',
  'screensaver',
  'morningSummary',
  'taskReminders',
] as const;

export function validateSettings(
  value: unknown,
): { patch: Partial<Settings> } | { error: string } {
  if (value === undefined) return { patch: {} };
  if (!isPlainObject(value)) return { error: 'settings must be an object.' };
  const unknown = unknownKeys(
    value,
    [...BOOLEAN_SETTINGS, 'morningSummaryTime', 'weekStartsOn'],
    'settings',
  );
  if (unknown) return { error: unknown };
  const patch: Partial<Settings> = {};
  for (const key of BOOLEAN_SETTINGS) {
    const v = value[key];
    if (v !== undefined) {
      if (typeof v !== 'boolean') return { error: `settings.${key} must be a boolean.` };
      patch[key] = v;
    }
  }
  if (value.morningSummaryTime !== undefined) {
    const t = value.morningSummaryTime;
    if (typeof t !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) {
      return { error: 'settings.morningSummaryTime must be "HH:MM" (24-hour), e.g. "08:00".' };
    }
    patch.morningSummaryTime = t;
  }
  if (value.weekStartsOn !== undefined) {
    if (value.weekStartsOn !== 'monday' && value.weekStartsOn !== 'sunday') {
      return { error: "settings.weekStartsOn must be 'monday' or 'sunday'." };
    }
    patch.weekStartsOn = value.weekStartsOn;
  }
  return { patch };
}

/**
 * Validate shared profile fields for POST /api/profile, PUT /api/profile/:id
 * and PUT /api/me. `entitlement` is rejected: it is granted only by verified
 * payment.
 */
export function validateProfileFields(
  body: Record<string, unknown>,
  opts: { requireName: boolean; allowEmail: boolean },
): { patch: Partial<User> } | { error: string } {
  if (body.entitlement !== undefined) {
    return {
      error:
        'entitlement cannot be set by clients; it is granted after verified payment.',
    };
  }
  const allowed = [
    'name',
    'avatarUrl',
    'language',
    'theme',
    'timezone',
    'settings',
    ...(opts.allowEmail ? ['email'] : []),
  ];
  const unknown = unknownKeys(body, allowed, 'profile');
  if (unknown) return { error: unknown };
  const patch: Partial<User> = {};

  if (body.name !== undefined || opts.requireName) {
    const name = validateName(body.name);
    if (!name) return { error: 'name is required (1-60 characters).' };
    patch.name = name;
  }
  if (opts.allowEmail && body.email !== undefined) {
    const email = validateEmail(body.email);
    if (email === undefined) return { error: 'email must be a valid email address or null.' };
    patch.email = email;
  }
  if (body.avatarUrl !== undefined) {
    const avatarUrl = validateAvatarUrl(body.avatarUrl);
    if (avatarUrl === undefined) return { error: 'avatarUrl must be an http(s) URL or null.' };
    patch.avatarUrl = avatarUrl;
  }
  if (body.language !== undefined) {
    if (body.language !== 'en' && body.language !== 'hi') {
      return { error: "language must be 'en' or 'hi'." };
    }
    patch.language = body.language as Language;
  }
  if (body.theme !== undefined) {
    if (body.theme !== 'cream' && body.theme !== 'ink') {
      return { error: "theme must be 'cream' or 'ink'." };
    }
    patch.theme = body.theme as Theme;
  }
  if (body.timezone !== undefined) {
    const timezone = validateTimezone(body.timezone);
    if (!timezone) {
      return { error: 'timezone must be a valid IANA timezone, e.g. "Asia/Kolkata".' };
    }
    patch.timezone = timezone;
  }
  if (body.settings !== undefined) {
    const result = validateSettings(body.settings);
    if ('error' in result) return result;
    patch.settings = result.patch as Settings; // deep-merged by caller
  }
  return { patch };
}

export function applyProfilePatch(user: User, patch: Partial<User>): void {
  if (patch.settings) user.settings = { ...user.settings, ...patch.settings };
  const { settings, ...rest } = patch;
  Object.assign(user, rest);
  const now = new Date().toISOString();
  user.updatedAt = now;
  user.lastSeenAt = now;
}


/** Passwords: 8-128 characters. Returns the password or null. */
export function validatePassword(value: unknown): string | null {
  return typeof value === 'string' && value.length >= 8 && value.length <= 128
    ? value
    : null;
}
