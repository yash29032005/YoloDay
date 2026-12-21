import { Request, Response } from 'express';
import { AuthSessionStore, CodePurpose, EmailCodeStore, sendEmailCode } from './auth';
import { fail } from '../utils/http';

export const emailCodes = new EmailCodeStore();
export const authSessions = new AuthSessionStore();

/** Pending password signups awaiting email-code verification. */
export interface PendingSignup {
  name: string;
  passwordHash: string;
  expiresAt: number;
}
export const pendingSignups = new Map<string, PendingSignup>();

/** Map an EmailCodeStore.verify failure to the API error response. */
export function codeVerifyError(
  res: Response,
  result: { ok: false; reason: 'expired' | 'invalid' | 'too_many_attempts' },
) {
  const messages = {
    expired: 'Code expired or not requested. Request a new code.',
    invalid: 'Incorrect code.',
    too_many_attempts: 'Too many incorrect attempts. Request a new code.',
  } as const;
  return fail(
    res,
    result.reason === 'too_many_attempts' ? 429 : 401,
    result.reason === 'expired'
      ? 'CODE_EXPIRED'
      : result.reason === 'too_many_attempts'
        ? 'TOO_MANY_ATTEMPTS'
        : 'INVALID_CODE',
    messages[result.reason],
  );
}

export type IssueCodeResult =
  | { kind: 'sent' }
  | { kind: 'dev'; code: string }
  | { kind: 'rate_limited' | 'not_configured' | 'send_failed' };

/**
 * Issue + email a 6-digit code for a purpose. The stored code is discarded
 * when sending fails / email is unconfigured.
 */
export async function issueCode(
  req: Request,
  email: string,
  purpose: CodePurpose,
): Promise<IssueCodeResult> {
  const result = emailCodes.request(email, req.ip ?? 'unknown', purpose);
  if ('rateLimited' in result) return { kind: 'rate_limited' };
  let sent: Awaited<ReturnType<typeof sendEmailCode>>;
  try {
    sent = await sendEmailCode(email, result.code, purpose);
  } catch (err) {
    emailCodes.discard(email, purpose);
    console.error(err);
    return { kind: 'send_failed' };
  }
  if (sent === 'not_configured') {
    emailCodes.discard(email, purpose);
    return { kind: 'not_configured' };
  }
  if (sent === 'dev') {
    console.log(`[dev] YoloDay ${purpose} code for ${email}: ${result.code}`);
    return { kind: 'dev', code: result.code };
  }
  return { kind: 'sent' };
}

/** Map an issueCode failure to an API error; null when the code went out. */
export function issueCodeError(res: Response, result: IssueCodeResult) {
  if (result.kind === 'rate_limited') {
    return fail(res, 429, 'RATE_LIMITED', 'Too many code requests. Try again later.');
  }
  if (result.kind === 'send_failed') {
    return fail(res, 502, 'EMAIL_SEND_FAILED', 'Could not send the code email.');
  }
  if (result.kind === 'not_configured') {
    return fail(res, 503, 'EMAIL_NOT_CONFIGURED', 'Email login is not configured.');
  }
  return null;
}

