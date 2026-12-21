import { Router, Request, Response } from 'express';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'crypto';
import { DEFAULT_SETTINGS, DEFAULT_TIMEZONE, DevicePlatform, User, loadTags, loadTasks, loadUsers, publicUser, saveTags, saveTasks, saveUsers } from '../models/store';
import { getJwtSecret, verifyJwt } from '../services/auth';
import { newUser } from '../services/userService';
import { fail, isPlainObject, unknownKeys } from '../utils/http';
import { applyProfilePatch, validateName, validateProfileFields } from '../utils/validation';

import { registerDevice } from '../services/deviceService';

const router = Router();

// --- Legacy profile API (x-device-token), same user store ---
// Kept for existing clients. Differences from the MVP: profiles are users in
// users.json; entitlement is no longer client-settable; an email already
// registered to another account returns 409.

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function tokenMatches(user: User, token: string): boolean {
  if (user.deviceTokenHash) {
    const a = Buffer.from(hashToken(token));
    const b = Buffer.from(user.deviceTokenHash);
    return a.length === b.length && timingSafeEqual(a, b);
  }
  return Boolean(user.deviceToken) && token === user.deviceToken;
}

router.post('/api/profile', async (req, res, next) => {
  try {
    const body = isPlainObject(req.body) ? req.body : {};
    const result = validateProfileFields(body, { requireName: true, allowEmail: true });
    if ('error' in result) return fail(res, 400, 'VALIDATION', result.error);
    const patch = result.patch;

    const users = await loadUsers();
    if (patch.email && users.some((u) => u.email === patch.email)) {
      return fail(
        res,
        409,
        'EMAIL_TAKEN',
        'An account with this email already exists. Log in instead.',
      );
    }
    const deviceToken = randomBytes(32).toString('hex');
    const user = newUser({
      name: patch.name as string,
      email: patch.email ?? null,
      avatarUrl: patch.avatarUrl ?? null,
      language: patch.language ?? 'en',
      theme: patch.theme ?? 'cream',
      timezone: patch.timezone ?? DEFAULT_TIMEZONE,
      settings: { ...DEFAULT_SETTINGS, ...(patch.settings ?? {}) },
      deviceTokenHash: hashToken(deviceToken),
    });
    users.push(user);
    await saveUsers();
    return res.status(201).json({ profile: publicUser(user), deviceToken });
  } catch (err) {
    return next(err);
  }
});

/** Load user by :id and verify x-device-token (or Bearer JWT). Null = error sent. */
async function authorizeProfile(
  req: Request,
  res: Response,
): Promise<{ users: User[]; user: User } | null> {
  const users = await loadUsers();
  const user = users.find((u) => u.id === req.params.id);
  if (!user) {
    fail(res, 404, 'NOT_FOUND', 'Profile not found.');
    return null;
  }
  const token = req.header('x-device-token');
  let authorized = Boolean(token) && tokenMatches(user, token as string);
  if (!authorized) {
    const secret = getJwtSecret();
    const header = req.header('authorization') ?? '';
    const bearer = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const payload = secret && bearer ? verifyJwt(bearer, secret) : null;
    authorized = payload?.sub === user.id;
  }
  if (!authorized) {
    fail(res, 401, 'UNAUTHORIZED', 'Missing or invalid x-device-token header.');
    return null;
  }
  if (!user.deviceTokenHash && user.deviceToken) {
    user.deviceTokenHash = hashToken(user.deviceToken);
    delete user.deviceToken;
    await saveUsers();
  }
  return { users, user };
}

router.get('/api/profile/:id', async (req, res, next) => {
  try {
    const auth = await authorizeProfile(req, res);
    if (!auth) return;
    return res.json({ profile: publicUser(auth.user) });
  } catch (err) {
    return next(err);
  }
});

router.put('/api/profile/:id', async (req, res, next) => {
  try {
    const auth = await authorizeProfile(req, res);
    if (!auth) return;
    const { users, user } = auth;
    const body = isPlainObject(req.body) ? req.body : {};
    const result = validateProfileFields(body, { requireName: false, allowEmail: true });
    if ('error' in result) return fail(res, 400, 'VALIDATION', result.error);
    if (
      result.patch.email &&
      users.some((u) => u.id !== user.id && u.email === result.patch.email)
    ) {
      return fail(res, 409, 'EMAIL_TAKEN', 'That email belongs to another account.');
    }
    applyProfilePatch(user, result.patch);
    await saveUsers();
    return res.json({ profile: publicUser(user) });
  } catch (err) {
    return next(err);
  }
});

const LEGACY_PLATFORM_MAP: Record<string, DevicePlatform> = {
  android: 'mobile',
  ios: 'mobile',
  mobile: 'mobile',
  desktop: 'desktop',
  web: 'desktop',
};

router.post('/api/profile/:id/devices', async (req, res, next) => {
  try {
    const auth = await authorizeProfile(req, res);
    if (!auth) return;
    const { user } = auth;
    const body = isPlainObject(req.body) ? req.body : {};
    const unknown = unknownKeys(body, ['id', 'platform', 'name', 'replace'], 'device');
    if (unknown) return fail(res, 400, 'VALIDATION', unknown);
    const platform =
      typeof body.platform === 'string' ? LEGACY_PLATFORM_MAP[body.platform] : undefined;
    if (!platform) {
      return fail(
        res,
        400,
        'VALIDATION',
        "platform must be one of: mobile, desktop (legacy android/ios/web also accepted).",
      );
    }
    const name = validateName(body.name);
    if (!name) return fail(res, 400, 'VALIDATION', 'name is required (1-60 characters).');
    if (body.id !== undefined && (typeof body.id !== 'string' || body.id.length > 128)) {
      return fail(res, 400, 'VALIDATION', 'id must be a string (max 128 characters).');
    }

    const result = registerDevice(user, {
      id: (body.id as string) || randomUUID(),
      platform,
      name,
      replace: body.replace === true,
    });
    if ('conflict' in result) {
      return res.status(409).json({
        error: `A ${platform} device is already registered on this account. ` +
          'Send replace:true to switch to this device.',
        code: 'DEVICE_LIMIT',
        existing: result.conflict,
      });
    }
    const now = new Date().toISOString();
    user.lastSeenAt = now;
    user.updatedAt = now;
    await saveUsers();
    return res.status(201).json({ device: result.device, profile: publicUser(user) });
  } catch (err) {
    return next(err);
  }
});

router.delete('/api/profile/:id', async (req, res, next) => {
  try {
    const auth = await authorizeProfile(req, res);
    if (!auth) return;
    const remaining = auth.users.filter((u) => u.id !== auth.user.id);
    auth.users.length = 0;
    auth.users.push(...remaining);
    await saveUsers();
    const allTasks = await loadTasks();
    if (allTasks[auth.user.id]) {
      delete allTasks[auth.user.id];
      await saveTasks();
    }
    const allTags = await loadTags();
    if (allTags[auth.user.id]) {
      delete allTags[auth.user.id];
      await saveTags();
    }
    return res.status(204).send();
  } catch (err) {
    return next(err);
  }
});


export default router;
