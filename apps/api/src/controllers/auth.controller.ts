import { Router, Request, Response, NextFunction } from 'express';
import { randomBytes, timingSafeEqual } from 'crypto';
import { OAuthProvider, apiPublicUrl, oauthCallbackUrl, webBaseUrl } from '../config/env';
import { loadUsers, saveUsers } from '../models/store';
import { AuthPlatform, CODE_TTL_MS, RESET_TOKEN_TTL_MS, createResetToken, getJwtSecret, hashPassword, hashResetToken, parseOAuthState, sendPasswordResetEmail, signJwt, signOAuthState, verifyPassword } from '../services/auth';
import { authSessions, codeVerifyError, emailCodes, issueCode, issueCodeError, pendingSignups } from '../services/emailCodeService';
import { AuthFlowError, authResponse, newUser, oauthResultPage, upsertIdentityUser } from '../services/userService';
import { handleIntegrationCallback } from '../services/integrationConnect';
import { parseIntegrationState, resolveProvider } from '../services/integrations';
import { fail, isPlainObject } from '../utils/http';
import { validateEmail, validateName, validatePassword } from '../utils/validation';

const router = Router();

// --- Email code auth ---

router.post('/api/auth/email/request', async (req, res, next) => {
  try {
    const body = isPlainObject(req.body) ? req.body : {};
    const email = validateEmail(body.email);
    if (!email) return fail(res, 400, 'INVALID_EMAIL', 'A valid email is required.');

    const result = await issueCode(req, email, 'login');
    const error = issueCodeError(res, result);
    if (error) return error;
    return res.json({
      ok: true,
      expiresInSeconds: CODE_TTL_MS / 1000,
      // Dev fallback only (never in production): no Brevo key configured.
      ...(result.kind === 'dev' ? { devCode: result.code } : {}),
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/auth/email/verify', async (req, res, next) => {
  try {
    const body = isPlainObject(req.body) ? req.body : {};
    const email = validateEmail(body.email);
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    if (!email) return fail(res, 400, 'INVALID_EMAIL', 'A valid email is required.');
    if (!/^\d{6}$/.test(code)) {
      return fail(res, 400, 'INVALID_CODE', 'code must be the 6-digit code from the email.');
    }
    const result = emailCodes.verify(email, code, 'login');
    if (!result.ok) return codeVerifyError(res, result);
    const { user, isNewUser } = await upsertIdentityUser({
      email,
      name: typeof body.name === 'string' ? body.name : null,
    });
    return authResponse(res, user, isNewUser);
  } catch (err) {
    return next(err);
  }
});

// --- Password auth (signup verified by email code, like CodeTogether) ---

router.post('/api/auth/signup', async (req, res, next) => {
  try {
    const body = isPlainObject(req.body) ? req.body : {};
    const name = validateName(body.name);
    const email = validateEmail(body.email);
    const password = validatePassword(body.password);
    if (!name) return fail(res, 400, 'INVALID_NAME', 'name is required (1-60 characters).');
    if (!email) return fail(res, 400, 'INVALID_EMAIL', 'A valid email is required.');
    if (!password) {
      return fail(res, 400, 'INVALID_PASSWORD', 'password must be 8-128 characters.');
    }

    const users = await loadUsers();
    const existing = users.find((u) => u.email === email);
    if (existing?.passwordHash && existing.emailVerified) {
      return fail(
        res,
        409,
        'EMAIL_TAKEN',
        'An account with this email already exists. Sign in instead.',
      );
    }

    // Hash before issuing the code; the pending signup (never the raw
    // password) lives in memory until the code is verified (10 min, same TTL
    // as the code).
    const passwordHash = await hashPassword(password);
    const result = await issueCode(req, email, 'signup');
    const error = issueCodeError(res, result);
    if (error) return error;
    pendingSignups.set(email, { name, passwordHash, expiresAt: Date.now() + CODE_TTL_MS });
    return res.json({
      ok: true,
      email,
      expiresInSeconds: CODE_TTL_MS / 1000,
      ...(result.kind === 'dev' ? { devCode: result.code } : {}),
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/auth/signup/verify', async (req, res, next) => {
  try {
    const body = isPlainObject(req.body) ? req.body : {};
    const email = validateEmail(body.email);
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    if (!email) return fail(res, 400, 'INVALID_EMAIL', 'A valid email is required.');
    if (!/^\d{6}$/.test(code)) {
      return fail(res, 400, 'INVALID_CODE', 'code must be the 6-digit code from the email.');
    }
    const pending = pendingSignups.get(email);
    if (!pending || pending.expiresAt < Date.now()) {
      pendingSignups.delete(email);
      return fail(res, 401, 'CODE_EXPIRED', 'Signup expired or not started. Sign up again.');
    }
    const result = emailCodes.verify(email, code, 'signup');
    if (!result.ok) return codeVerifyError(res, result);
    pendingSignups.delete(email);

    const users = await loadUsers();
    const now = new Date().toISOString();
    let user = users.find((u) => u.email === email);
    const isNewUser = !user;
    if (!user) {
      user = newUser({
        email,
        name: pending.name,
        passwordHash: pending.passwordHash,
        emailVerified: true,
      });
      users.push(user);
    } else {
      user.passwordHash = pending.passwordHash;
      user.emailVerified = true;
      user.updatedAt = now;
      user.lastSeenAt = now;
    }
    await saveUsers();
    return authResponse(res, user, isNewUser);
  } catch (err) {
    return next(err);
  }
});

// Verified against when the email is unknown, so signin timing does
// not reveal whether an account exists. Lazily generated once.
let dummyPasswordHash: Promise<string> | null = null;

router.post('/api/auth/signin', async (req, res, next) => {
  try {
    const body = isPlainObject(req.body) ? req.body : {};
    const email = validateEmail(body.email);
    const password = typeof body.password === 'string' ? body.password : '';
    if (!email) return fail(res, 400, 'INVALID_EMAIL', 'A valid email is required.');
    if (!password) return fail(res, 400, 'INVALID_PASSWORD', 'password is required.');

    const users = await loadUsers();
    const user = users.find((u) => u.email === email);
    if (!user) {
      dummyPasswordHash ??= hashPassword(randomBytes(24).toString('hex'));
      await verifyPassword(password, await dummyPasswordHash);
      return fail(res, 401, 'INVALID_CREDENTIALS', 'Incorrect email or password.');
    }
    if (!user.passwordHash) {
      // Legacy email-code / OAuth-only account: no password to check.
      return fail(
        res,
        401,
        'PASSWORD_NOT_SET',
        'No password is set for this account. Use "forgot password" to set one.',
      );
    }
    if (!(await verifyPassword(password, user.passwordHash))) {
      return fail(res, 401, 'INVALID_CREDENTIALS', 'Incorrect email or password.');
    }
    user.lastSeenAt = new Date().toISOString();
    await saveUsers();
    return authResponse(res, user, false);
  } catch (err) {
    return next(err);
  }
});

router.post('/api/auth/password/forgot', async (req, res, next) => {
  try {
    const body = isPlainObject(req.body) ? req.body : {};
    const email = validateEmail(body.email);
    if (!email) return fail(res, 400, 'INVALID_EMAIL', 'A valid email is required.');

    // Always ok — never reveal whether the account exists. Rate limits are
    // consumed either way; a code is only issued/emailed when the account
    // exists.
    const users = await loadUsers();
    const exists = users.some((u) => u.email === email);
    if (!exists) {
      if (!emailCodes.consumeRateLimit(email, req.ip ?? 'unknown')) {
        return fail(res, 429, 'RATE_LIMITED', 'Too many code requests. Try again later.');
      }
      return res.json({ ok: true, expiresInSeconds: CODE_TTL_MS / 1000 });
    }
    const result = await issueCode(req, email, 'reset');
    if (result.kind === 'rate_limited') {
      return fail(res, 429, 'RATE_LIMITED', 'Too many code requests. Try again later.');
    }
    if (result.kind === 'send_failed' || result.kind === 'not_configured') {
      // Still ok (no enumeration / provider-state leak); logged server-side.
      console.error(`password reset code for ${email} not sent: ${result.kind}`);
      return res.json({ ok: true, expiresInSeconds: CODE_TTL_MS / 1000 });
    }
    return res.json({
      ok: true,
      expiresInSeconds: CODE_TTL_MS / 1000,
      // Dev only: devCode is returned only for an existing account, so
      // in dev this endpoint does reveal existence. Never in production.
      ...(result.kind === 'dev' ? { devCode: result.code } : {}),
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/auth/password/reset', async (req, res, next) => {
  try {
    const body = isPlainObject(req.body) ? req.body : {};
    const email = validateEmail(body.email);
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    const password = validatePassword(body.password);
    if (!email) return fail(res, 400, 'INVALID_EMAIL', 'A valid email is required.');
    if (!/^\d{6}$/.test(code)) {
      return fail(res, 400, 'INVALID_CODE', 'code must be the 6-digit code from the email.');
    }
    if (!password) {
      return fail(res, 400, 'INVALID_PASSWORD', 'password must be 8-128 characters.');
    }
    const result = emailCodes.verify(email, code, 'reset');
    if (!result.ok) return codeVerifyError(res, result);

    const users = await loadUsers();
    const user = users.find((u) => u.email === email);
    if (!user) return fail(res, 401, 'INVALID_CODE', 'Incorrect code.');
    const now = new Date().toISOString();
    user.passwordHash = await hashPassword(password);
    user.emailVerified = true;
    // A successful reset kills any outstanding reset link too.
    user.passwordResetTokenHash = null;
    user.passwordResetExpiresAt = null;
    user.updatedAt = now;
    user.lastSeenAt = now;
    await saveUsers();
    return authResponse(res, user, false);
  } catch (err) {
    return next(err);
  }
});

// --- Password reset LINK flow ---
// POST /api/auth/forgot-password emails `${WEB_URL}/reset-password?token=…`
// (1-hour, single-use; only the SHA-256 hash is stored on the user).

const FORGOT_PASSWORD_MESSAGE =
  'If an account exists for that email, a password reset link has been sent.';

router.post('/api/auth/forgot-password', async (req, res, next) => {
  try {
    const body = isPlainObject(req.body) ? req.body : {};
    const email = validateEmail(body.email);
    if (!email) return fail(res, 400, 'INVALID_EMAIL', 'A valid email is required.');

    // Generic 200 either way — never reveal whether the account exists
    // (rate limits are consumed identically; 429 reveals nothing).
    const generic = (extra: Record<string, unknown> = {}) =>
      res.json({
        ok: true,
        message: FORGOT_PASSWORD_MESSAGE,
        expiresInSeconds: RESET_TOKEN_TTL_MS / 1000,
        ...extra,
      });

    if (!emailCodes.consumeRateLimit(email, req.ip ?? 'unknown')) {
      return fail(res, 429, 'RATE_LIMITED', 'Too many reset requests. Try again later.');
    }

    const users = await loadUsers();
    const user = users.find((u) => u.email === email);
    if (!user) return generic();

    // Also serves legacy passwordless accounts: resetting is how they
    // set their first password. A new request replaces the old token.
    const { token, tokenHash, expiresAt } = createResetToken();
    user.passwordResetTokenHash = tokenHash;
    user.passwordResetExpiresAt = expiresAt;
    await saveUsers();

    const resetLink = `${webBaseUrl()}/reset-password?token=${encodeURIComponent(token)}`;
    let sent: Awaited<ReturnType<typeof sendPasswordResetEmail>>;
    try {
      sent = await sendPasswordResetEmail(email, resetLink);
    } catch (err) {
      console.error(err);
      sent = 'not_configured'; // handled below: clear + generic 200
    }
    if (sent === 'dev') {
      // Dev only (NODE_ENV != production and no Brevo key): hand the token
      // back for testing. This does reveal existence in dev — never in
      // production, where the response is always generic.
      console.log(`[dev] YoloDay password reset link for ${email}: ${resetLink}`);
      return generic({ devResetToken: token });
    }
    if (sent === 'not_configured') {
      // Email not configured / send failed: don't leave a live token
      // nobody received, and don't leak provider state — still generic.
      console.error(`password reset link for ${email} not sent (email not configured/failed)`);
      user.passwordResetTokenHash = null;
      user.passwordResetExpiresAt = null;
      await saveUsers();
      return generic();
    }
    return generic();
  } catch (err) {
    return next(err);
  }
});

router.post('/api/auth/reset-password', async (req, res, next) => {
  try {
    const body = isPlainObject(req.body) ? req.body : {};
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    const password = validatePassword(body.password);
    if (!token || token.length > 512) {
      return fail(
        res,
        400,
        'INVALID_RESET_TOKEN',
        'This password reset link is invalid. Request a new one.',
      );
    }
    if (!password) {
      // Checked before consuming the token, so a weak password doesn't
      // burn the link — the user can retry from the same email.
      return fail(res, 400, 'INVALID_PASSWORD', 'password must be 8-128 characters.');
    }

    const tokenHash = hashResetToken(token);
    const users = await loadUsers();
    const user = users.find((u) => {
      if (!u.passwordResetTokenHash) return false;
      const expected = Buffer.from(u.passwordResetTokenHash);
      const actual = Buffer.from(tokenHash);
      return expected.length === actual.length && timingSafeEqual(expected, actual);
    });
    if (!user) {
      return fail(
        res,
        400,
        'INVALID_RESET_TOKEN',
        'This password reset link is invalid or has already been used. Request a new one.',
      );
    }
    const expiresAt = user.passwordResetExpiresAt
      ? Date.parse(user.passwordResetExpiresAt)
      : NaN;
    if (Number.isNaN(expiresAt) || expiresAt < Date.now()) {
      user.passwordResetTokenHash = null;
      user.passwordResetExpiresAt = null;
      await saveUsers();
      return fail(
        res,
        400,
        'RESET_TOKEN_EXPIRED',
        'This password reset link has expired. Request a new one.',
      );
    }

    const now = new Date().toISOString();
    user.passwordHash = await hashPassword(password);
    user.emailVerified = true;
    // Single-use: clear the link token (and any outstanding reset code).
    user.passwordResetTokenHash = null;
    user.passwordResetExpiresAt = null;
    if (user.email) emailCodes.discard(user.email, 'reset');
    user.updatedAt = now;
    user.lastSeenAt = now;
    await saveUsers();
    // Auto sign-in: same auth response as signin, plus ok:true.
    return authResponse(res, user, false, { ok: true });
  } catch (err) {
    return next(err);
  }
});

// --- Google / GitHub OAuth ---
// Server-side "bounce": GET /api/auth/<provider>/start, one registered
// callback URI per provider; mobile deep-links back, desktop polls an auth
// session. Legacy POST code-exchange stays.

interface OAuthIdentity {
  email: string;
  name: string | null;
  avatarUrl: string | null;
  googleId?: string;
  githubId?: string;
}

function providerConfig(provider: OAuthProvider): { clientId: string; clientSecret: string } | null {
  const clientId =
    provider === 'google' ? process.env.GOOGLE_CLIENT_ID : process.env.GITHUB_CLIENT_ID;
  const clientSecret =
    provider === 'google' ? process.env.GOOGLE_CLIENT_SECRET : process.env.GITHUB_CLIENT_SECRET;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

function providerNotConfigured(res: Response, provider: OAuthProvider) {
  return fail(
    res,
    503,
    provider === 'google' ? 'GOOGLE_NOT_CONFIGURED' : 'GITHUB_NOT_CONFIGURED',
    `${provider === 'google' ? 'Google' : 'GitHub'} login is not configured.`,
  );
}

async function exchangeGoogleCode(code: string, redirectUri: string): Promise<OAuthIdentity> {
  const config = providerConfig('google');
  if (!config) throw new AuthFlowError(503, 'GOOGLE_NOT_CONFIGURED', 'Google login is not configured.');
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  const tokenData: any = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new AuthFlowError(401, 'GOOGLE_AUTH_FAILED', 'Google code exchange failed.');
  }
  const infoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  const info: any = await infoRes.json().catch(() => ({}));
  const email = validateEmail(info.email);
  if (!infoRes.ok || !info.sub || !email) {
    throw new AuthFlowError(401, 'GOOGLE_AUTH_FAILED', 'Could not read Google profile.');
  }
  if (info.email_verified === false) {
    throw new AuthFlowError(401, 'EMAIL_NOT_VERIFIED', 'Google email is not verified.');
  }
  return {
    email,
    name: info.name ?? null,
    avatarUrl: info.picture ?? null,
    googleId: String(info.sub),
  };
}

async function exchangeGithubCode(
  code: string,
  redirectUri?: string,
): Promise<OAuthIdentity> {
  const config = providerConfig('github');
  if (!config) throw new AuthFlowError(503, 'GITHUB_NOT_CONFIGURED', 'GitHub login is not configured.');
  const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code,
      ...(redirectUri ? { redirect_uri: redirectUri } : {}),
    }),
  });
  const tokenData: any = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new AuthFlowError(401, 'GITHUB_AUTH_FAILED', 'GitHub code exchange failed.');
  }
  const ghHeaders = {
    Authorization: `Bearer ${tokenData.access_token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'YoloDay-API',
  };
  const [userRes, emailsRes] = await Promise.all([
    fetch('https://api.github.com/user', { headers: ghHeaders }),
    fetch('https://api.github.com/user/emails', { headers: ghHeaders }),
  ]);
  const ghUser: any = await userRes.json().catch(() => ({}));
  const ghEmails: any = await emailsRes.json().catch(() => []);
  if (!userRes.ok || !ghUser.id) {
    throw new AuthFlowError(401, 'GITHUB_AUTH_FAILED', 'Could not read GitHub profile.');
  }
  // Only a verified email may identify/link an account.
  const verified = Array.isArray(ghEmails)
    ? ghEmails.filter((e: any) => e && e.verified && validateEmail(e.email))
    : [];
  const primary = verified.find((e: any) => e.primary) ?? verified[0];
  const email = primary ? validateEmail(primary.email) : null;
  if (!email) {
    throw new AuthFlowError(
      401,
      'EMAIL_NOT_VERIFIED',
      'GitHub account has no verified email (request the user:email scope).',
    );
  }
  return {
    email,
    name: ghUser.name ?? ghUser.login ?? null,
    avatarUrl: ghUser.avatar_url ?? null,
    githubId: String(ghUser.id),
  };
}

function exchangeProviderCode(
  provider: OAuthProvider,
  code: string,
  redirectUri: string,
): Promise<OAuthIdentity> {
  return provider === 'google'
    ? exchangeGoogleCode(code, redirectUri)
    : exchangeGithubCode(code, redirectUri);
}

// Legacy direct code exchange (client obtained the code itself).

router.post('/api/auth/google', async (req, res, next) => {
  try {
    if (!providerConfig('google')) return providerNotConfigured(res, 'google');
    const body = isPlainObject(req.body) ? req.body : {};
    const code = typeof body.code === 'string' ? body.code : '';
    const redirectUri = typeof body.redirectUri === 'string' ? body.redirectUri : '';
    if (!code || !redirectUri) {
      return fail(res, 400, 'INVALID_REQUEST', 'code and redirectUri are required.');
    }
    const identity = await exchangeGoogleCode(code, redirectUri);
    const { user, isNewUser } = await upsertIdentityUser(identity);
    return authResponse(res, user, isNewUser);
  } catch (err) {
    if (err instanceof AuthFlowError) return fail(res, err.status, err.code, err.message);
    return next(err);
  }
});

router.post('/api/auth/github', async (req, res, next) => {
  try {
    if (!providerConfig('github')) return providerNotConfigured(res, 'github');
    const body = isPlainObject(req.body) ? req.body : {};
    const code = typeof body.code === 'string' ? body.code : '';
    if (!code) return fail(res, 400, 'INVALID_REQUEST', 'code is required.');
    const redirectUri =
      typeof body.redirectUri === 'string' && body.redirectUri ? body.redirectUri : undefined;
    const identity = await exchangeGithubCode(code, redirectUri);
    const { user, isNewUser } = await upsertIdentityUser(identity);
    return authResponse(res, user, isNewUser);
  } catch (err) {
    if (err instanceof AuthFlowError) return fail(res, err.status, err.code, err.message);
    return next(err);
  }
});

// OAuth bounce: start → provider → callback → deep link / session.

function oauthAuthorizeUrl(
  req: Request,
  provider: OAuthProvider,
  platform: AuthPlatform,
  sessionId: string | null,
  secret: string,
): string {
  const config = providerConfig(provider) as { clientId: string; clientSecret: string };
  const state = signOAuthState({ platform, sessionId }, secret);
  const redirectUri = oauthCallbackUrl(req, provider);
  if (provider === 'google') {
    const params = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      prompt: 'select_account',
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
  }
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: redirectUri,
    scope: 'read:user user:email',
    state,
    allow_signup: 'true',
  });
  return `https://github.com/login/oauth/authorize?${params}`;
}

function oauthStartHandler(provider: OAuthProvider) {
  return (req: Request, res: Response) => {
    const config = providerConfig(provider);
    if (!config) return providerNotConfigured(res, provider);
    const secret = getJwtSecret();
    if (!secret) {
      return fail(res, 503, 'AUTH_NOT_CONFIGURED', 'JWT_SECRET is not configured.');
    }
    const platformParam = typeof req.query.platform === 'string' ? req.query.platform : '';
    if (platformParam && platformParam !== 'mobile' && platformParam !== 'desktop') {
      return fail(res, 400, 'INVALID_PLATFORM', "platform must be 'mobile' or 'desktop'.");
    }
    let platform: AuthPlatform = platformParam === 'mobile' ? 'mobile' : 'desktop';
    const sessionId =
      typeof req.query.sessionId === 'string' && req.query.sessionId
        ? req.query.sessionId
        : null;
    if (sessionId) {
      const session = authSessions.peek(sessionId);
      if (!session) {
        return fail(res, 400, 'INVALID_SESSION', 'Auth session is unknown or expired.');
      }
      platform = session.platform; // session is authoritative
    }
    return res.redirect(302, oauthAuthorizeUrl(req, provider, platform, sessionId, secret));
  };
}

router.get('/api/auth/google/start', oauthStartHandler('google'));
router.get('/api/auth/github/start', oauthStartHandler('github'));

/** Route an OAuth failure back to the client that started the flow. */
function oauthFailure(
  res: Response,
  platform: AuthPlatform,
  sessionId: string | null,
  status: number,
  code: string,
  message: string,
) {
  if (sessionId) authSessions.fail(sessionId, code);
  if (platform === 'mobile') {
    return res.redirect(302, `yoloday://auth?error=${encodeURIComponent(code)}`);
  }
  return oauthResultPage(
    res,
    status,
    'Sign-in failed',
    `${message} You can close this tab and try again in YoloDay.`,
  );
}

function oauthCallbackHandler(provider: OAuthProvider) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const secret = getJwtSecret();
      if (!secret) {
        return oauthResultPage(res, 503, 'Sign-in unavailable', 'Auth is not configured.');
      }
      const stateParam = typeof req.query.state === 'string' ? req.query.state : '';
      // GitHub integration on the sign-in OAuth app shares this single
      // registered callback: an integration-marked state completes the
      // connect instead of a login. Login states never parse as
      // integration states (and vice versa).
      if (provider === 'github' && stateParam) {
        const integrationState = parseIntegrationState(stateParam, secret);
        if (integrationState?.provider === 'github') {
          return await handleIntegrationCallback(
            req,
            res,
            resolveProvider('github')!,
            oauthCallbackUrl(req, 'github'),
            secret,
          );
        }
      }
      const state = stateParam ? parseOAuthState(stateParam, secret) : null;
      if (!state) {
        // Platform unknown (state untrusted) → plain HTML error page.
        return oauthResultPage(
          res,
          400,
          'Sign-in failed',
          'This sign-in link is invalid or expired. You can close this tab and try again in YoloDay.',
        );
      }
      const { platform, sessionId } = state;

      const providerError = typeof req.query.error === 'string' ? req.query.error : '';
      if (providerError) {
        return oauthFailure(
          res,
          platform,
          sessionId,
          401,
          providerError === 'access_denied' ? 'ACCESS_DENIED' : 'OAUTH_FAILED',
          'Sign-in was cancelled or denied.',
        );
      }
      const code = typeof req.query.code === 'string' ? req.query.code : '';
      if (!code) {
        return oauthFailure(res, platform, sessionId, 400, 'OAUTH_FAILED', 'Missing authorization code.');
      }
      if (!providerConfig(provider)) {
        return oauthFailure(
          res,
          platform,
          sessionId,
          503,
          provider === 'google' ? 'GOOGLE_NOT_CONFIGURED' : 'GITHUB_NOT_CONFIGURED',
          'This sign-in provider is not configured.',
        );
      }

      let identity: OAuthIdentity;
      try {
        identity = await exchangeProviderCode(provider, code, oauthCallbackUrl(req, provider));
      } catch (err) {
        if (err instanceof AuthFlowError) {
          return oauthFailure(res, platform, sessionId, err.status, err.code, err.message);
        }
        throw err;
      }
      const { user } = await upsertIdentityUser(identity);
      const token = signJwt(user, secret);

      if (platform === 'mobile') {
        return res.redirect(302, `yoloday://auth?token=${encodeURIComponent(token)}`);
      }
      if (sessionId && !authSessions.complete(sessionId, token)) {
        return oauthResultPage(
          res,
          410,
          'Sign-in expired',
          'This sign-in session expired. You can close this tab and try again in YoloDay.',
        );
      }
      return oauthResultPage(
        res,
        200,
        'Signed in',
        'Signed in — you can close this tab.',
      );
    } catch (err) {
      return next(err);
    }
  };
}

router.get('/api/auth/google/callback', oauthCallbackHandler('google'));
router.get('/api/auth/github/callback', oauthCallbackHandler('github'));

// Auth sessions: desktop (or mobile fallback) creates one, opens a
// start URL in the browser, then polls for the token.

router.post('/api/auth/session', (req, res) => {
  const secret = getJwtSecret();
  if (!secret) {
    return fail(res, 503, 'AUTH_NOT_CONFIGURED', 'JWT_SECRET is not configured.');
  }
  const body = isPlainObject(req.body) ? req.body : {};
  if (body.platform !== undefined && body.platform !== 'mobile' && body.platform !== 'desktop') {
    return fail(res, 400, 'INVALID_PLATFORM', "platform must be 'mobile' or 'desktop'.");
  }
  const platform: AuthPlatform = body.platform === 'mobile' ? 'mobile' : 'desktop';
  const { sessionId, expiresInSeconds } = authSessions.create(platform);
  const startUrl = (provider: OAuthProvider) =>
    `${apiPublicUrl(req)}/api/auth/${provider}/start?platform=${platform}` +
    `&sessionId=${encodeURIComponent(sessionId)}`;
  return res.json({
    sessionId,
    platform,
    googleUrl: startUrl('google'),
    githubUrl: startUrl('github'),
    googleConfigured: Boolean(providerConfig('google')),
    githubConfigured: Boolean(providerConfig('github')),
    expiresInSeconds,
  });
});

router.get('/api/auth/session/:id', (req, res) => {
  const result = authSessions.poll(req.params.id);
  if (!result) {
    return fail(res, 404, 'SESSION_NOT_FOUND', 'Auth session is unknown or expired.');
  }
  // complete/error are consumed by poll(): token is returned once.
  return res.json(result);
});


export default router;
