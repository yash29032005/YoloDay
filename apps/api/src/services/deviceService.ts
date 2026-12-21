import { Device, DevicePlatform, User } from '../models/store';

/**
 * Register/refresh a device enforcing the 1-mobile + 1-desktop limit.
 * Returns an error payload instead of mutating when a different device of
 * the same platform is registered and `replace` is not set.
 */
export function registerDevice(
  user: User,
  input: { id: string; platform: DevicePlatform; name: string; replace?: boolean },
): { device: Device } | { conflict: Device } {
  const now = new Date().toISOString();
  const sameId = user.devices.find((d) => d.id === input.id);
  const samePlatformOther = user.devices.find(
    (d) => d.platform === input.platform && d.id !== input.id,
  );
  if (samePlatformOther && !input.replace) return { conflict: samePlatformOther };
  if (samePlatformOther) {
    user.devices = user.devices.filter((d) => d.id !== samePlatformOther.id);
  }
  if (sameId) {
    sameId.platform = input.platform;
    sameId.name = input.name;
    sameId.lastSeenAt = now;
    return { device: sameId };
  }
  const device: Device = {
    id: input.id,
    platform: input.platform,
    name: input.name,
    lastSeenAt: now,
  };
  user.devices.push(device);
  return { device };
}

