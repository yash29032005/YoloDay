import { Request, Response, NextFunction } from 'express';
import { User, loadUsers } from '../models/store';
import { getJwtSecret, verifyJwt } from '../services/auth';
import { fail } from '../utils/http';

// --- JWT auth middleware ---

export interface AuthedRequest extends Request {
  user?: User;
}

/**
 * JWT auth. `allowQueryToken` is ONLY for GET /api/tasks/stream: browser
 * EventSource (and some React Native SSE clients) cannot set an
 * Authorization header, so that one endpoint also accepts `?token=<jwt>`.
 */
export function requireAuthWith(opts: { allowQueryToken?: boolean } = {}) {
  return async (req: AuthedRequest, res: Response, next: NextFunction) => {
    try {
      const secret = getJwtSecret();
      if (!secret) {
        return fail(res, 503, 'AUTH_NOT_CONFIGURED', 'JWT_SECRET is not configured.');
      }
      const header = req.header('authorization') ?? '';
      let token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
      if (!token && opts.allowQueryToken && typeof req.query.token === 'string') {
        token = req.query.token.trim();
      }
      const payload = token ? verifyJwt(token, secret) : null;
      if (!payload) {
        return fail(res, 401, 'UNAUTHORIZED', 'Missing or invalid Bearer token.');
      }
      const users = await loadUsers();
      const user = users.find((u) => u.id === payload.sub);
      if (!user) return fail(res, 401, 'UNAUTHORIZED', 'Account no longer exists.');
      req.user = user;
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

export const requireAuth = requireAuthWith();

