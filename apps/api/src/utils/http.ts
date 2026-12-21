import { Response } from 'express';

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function fail(res: Response, status: number, code: string, error: string) {
  return res.status(status).json({ error, code });
}

export function unknownKeys(
  value: Record<string, unknown>,
  allowed: string[],
  label: string,
): string | null {
  const unknown = Object.keys(value).filter((k) => !allowed.includes(k));
  return unknown.length ? `Unknown ${label} field(s): ${unknown.join(', ')}.` : null;
}

