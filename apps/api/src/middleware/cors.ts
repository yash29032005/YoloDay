import cors from 'cors';
import { DEFAULT_WEB_URL } from '../config/env';

const webOrigins = (process.env.WEB_URL ?? '')
  .split(',')
  .map((s) => s.trim().replace(/\/$/, ''))
  .filter(Boolean);

export const corsMiddleware = cors({
    origin(origin, callback) {
      // No Origin = native app / curl. Allowed: WEB_URL origins, the
      // production website, Tauri desktop origins, and localhost dev.
      const allowed =
        !origin ||
        webOrigins.length === 0 ||
        webOrigins.includes(origin) ||
        origin === DEFAULT_WEB_URL ||
        origin === 'tauri://localhost' ||
        origin === 'https://tauri.localhost' ||
        origin === 'http://tauri.localhost' ||
        /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
      if (allowed) {
        callback(null, true);
      } else {
        callback(new Error('Origin not allowed by CORS.'));
      }
  },
});
