export const API_URL = (process.env.EXPO_PUBLIC_API_URL || 'https://yoloday-api.onrender.com').replace(/\/+$/, '');
export const WEB_URL = (process.env.EXPO_PUBLIC_WEB_URL || 'https://yoloday.onrender.com').replace(/\/+$/, '');
// OAuth runs server-side: the API bounces through the provider and redirects
// back to this deep link with a token. No client IDs live in the app.
export const AUTH_REDIRECT = 'yoloday://auth';
export const DEBUG_SYNC = process.env.EXPO_PUBLIC_DEBUG_SYNC === '1';
export const debugSync = (...args: unknown[]) => { if (DEBUG_SYNC) console.log('[sync]', new Date().toISOString(), ...args); };

export const STORAGE_KEY = 'yoloday-state-v1';
export const AUTH_KEY = 'yoloday-auth-v1';
export const DEVICE_KEY = 'yoloday-device-id';
export const SYNC_KEY = 'yoloday-sync-v1';
