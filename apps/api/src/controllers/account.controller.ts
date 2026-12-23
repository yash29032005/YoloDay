import { Router } from 'express';
import { AuthedRequest, requireAuth } from '../middleware/auth';
import { registerDevice } from '../services/deviceService';
import { User, publicUser, saveUsers } from '../models/store';
import { fail, isPlainObject, unknownKeys } from '../utils/http';
import { applyProfilePatch, validateName, validateProfileFields } from '../utils/validation';

const router = Router();

// --- Current account ---

router.get('/api/me', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user as User;
  return res.json({
    user: publicUser(user),
    entitlement: user.entitlement,
    devices: user.devices,
  });
});

/** Profile sync: name/avatar/language/theme/timezone/settings. */
router.put('/api/me', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = req.user as User;
    const body = isPlainObject(req.body) ? req.body : {};
    const result = validateProfileFields(body, { requireName: false, allowEmail: false });
    if ('error' in result) return fail(res, 400, 'VALIDATION', result.error);
    applyProfilePatch(user, result.patch);
    await saveUsers();
    return res.json({
      user: publicUser(user),
      entitlement: user.entitlement,
      devices: user.devices,
    });
  } catch (err) {
    return next(err);
  }
});

// --- Devices: max 1 mobile + 1 desktop per account ---

router.get('/api/devices', requireAuth, (req: AuthedRequest, res) => {
  return res.json({ devices: (req.user as User).devices });
});

router.post('/api/devices', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = req.user as User;
    const body = isPlainObject(req.body) ? req.body : {};
    // `force` is a legacy alias shipped desktop builds sent alongside
    // `replace`; accept it so installed apps keep working.
    const unknown = unknownKeys(body, ['id', 'platform', 'name', 'replace', 'force'], 'device');
    if (unknown) return fail(res, 400, 'VALIDATION', unknown);
    if (typeof body.id !== 'string' || !body.id.trim() || body.id.length > 128) {
      return fail(res, 400, 'VALIDATION', 'id is required (stable client device id, max 128 chars).');
    }
    if (body.platform !== 'mobile' && body.platform !== 'desktop') {
      return fail(res, 400, 'VALIDATION', "platform must be 'mobile' or 'desktop'.");
    }
    const name = validateName(body.name);
    if (!name) return fail(res, 400, 'VALIDATION', 'name is required (1-60 characters).');
    if (body.replace !== undefined && typeof body.replace !== 'boolean') {
      return fail(res, 400, 'VALIDATION', 'replace must be a boolean.');
    }
    if (body.force !== undefined && typeof body.force !== 'boolean') {
      return fail(res, 400, 'VALIDATION', 'force must be a boolean.');
    }

    const result = registerDevice(user, {
      id: body.id.trim(),
      platform: body.platform,
      name,
      replace: body.replace === true || body.force === true,
    });
    if ('conflict' in result) {
      return res.status(409).json({
        error: `A ${body.platform} device is already registered on this account. ` +
          'Send replace:true to switch to this device.',
        code: 'DEVICE_LIMIT',
        existing: result.conflict,
      });
    }
    const now = new Date().toISOString();
    user.updatedAt = now;
    user.lastSeenAt = now;
    await saveUsers();
    return res.status(201).json({ device: result.device, devices: user.devices });
  } catch (err) {
    return next(err);
  }
});

router.delete('/api/devices/:id', requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const user = req.user as User;
    const before = user.devices.length;
    user.devices = user.devices.filter((d) => d.id !== req.params.id);
    if (user.devices.length === before) {
      return fail(res, 404, 'NOT_FOUND', 'Device not found.');
    }
    user.updatedAt = new Date().toISOString();
    await saveUsers();
    return res.json({ devices: user.devices });
  } catch (err) {
    return next(err);
  }
});


export default router;
