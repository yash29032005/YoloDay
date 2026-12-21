import { Response } from 'express';
import { randomUUID } from 'crypto';
import { DEFAULT_ENTITLEMENT, DEFAULT_SETTINGS, DEFAULT_TIMEZONE, User, loadUsers, publicUser, saveUsers } from '../models/store';
import { getJwtSecret, signJwt } from './auth';
import { fail } from '../utils/http';
import { sendResultPage } from '../utils/resultPage';
import { validateAvatarUrl, validateName } from '../utils/validation';

export function newUser(partial: Partial<User> & { email: string | null; name: string }): User {
  const now = new Date().toISOString();
  return {
    id: randomUUID(),
    avatarUrl: null,
    googleId: null,
    githubId: null,
    passwordHash: null,
    emailVerified: false,
    passwordResetTokenHash: null,
    passwordResetExpiresAt: null,
    language: 'en',
    theme: 'cream',
    timezone: DEFAULT_TIMEZONE,
    settings: { ...DEFAULT_SETTINGS },
    entitlement: { ...DEFAULT_ENTITLEMENT },
    devices: [],
    createdAt: now,
    updatedAt: now,
    lastSeenAt: now,
    ...partial,
  };
}

export function authResponse(
  res: Response,
  user: User,
  isNewUser: boolean,
  extra: Record<string, unknown> = {},
) {
  const secret = getJwtSecret();
  if (!secret) {
    return fail(res, 503, 'AUTH_NOT_CONFIGURED', 'JWT_SECRET is not configured.');
  }
  return res.json({
    ...extra,
    token: signJwt(user, secret),
    user: publicUser(user),
    entitlement: user.entitlement,
    devices: user.devices,
    isNewUser,
  });
}


/** Professional black/light-yellow page shown after OAuth (resultPage.ts). */
export function oauthResultPage(res: Response, status: number, title: string, message: string) {
  return sendResultPage(res, status, title, message);
}

/** Error with an HTTP status + API error code, for provider exchanges. */
export class AuthFlowError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Find-or-create an account for a verified identity. Matching order:
 * provider id first, then email (links the provider to the existing
 * account).
 */
export async function upsertIdentityUser(identity: {
  email: string;
  name?: string | null;
  avatarUrl?: string | null;
  googleId?: string;
  githubId?: string;
}): Promise<{ user: User; isNewUser: boolean }> {
  const users = await loadUsers();
  let user =
    (identity.googleId && users.find((u) => u.googleId === identity.googleId)) ||
    (identity.githubId && users.find((u) => u.githubId === identity.githubId)) ||
    users.find((u) => u.email === identity.email) ||
    undefined;

  const now = new Date().toISOString();
  if (!user) {
    user = newUser({
      email: identity.email,
      name: validateName(identity.name) ?? identity.email.split('@')[0],
      avatarUrl: validateAvatarUrl(identity.avatarUrl ?? null) ?? null,
      googleId: identity.googleId ?? null,
      githubId: identity.githubId ?? null,
      // Callers only pass verified emails (code / provider-verified).
      emailVerified: true,
    });
    users.push(user);
    await saveUsers();
    return { user, isNewUser: true };
  }

  if (identity.googleId) user.googleId = identity.googleId;
  if (identity.githubId) user.githubId = identity.githubId;
  if (!user.email) user.email = identity.email;
  if (user.email === identity.email) user.emailVerified = true;
  // Replace a placeholder name (email prefix) with the provider name;
  // never overwrite a name the user set themselves.
  const providerName = validateName(identity.name);
  if (providerName && user.name === identity.email.split('@')[0]) user.name = providerName;
  if (!user.avatarUrl && identity.avatarUrl) {
    user.avatarUrl = validateAvatarUrl(identity.avatarUrl) ?? null;
  }
  user.updatedAt = now;
  user.lastSeenAt = now;
  await saveUsers();
  return { user, isNewUser: false };
}

