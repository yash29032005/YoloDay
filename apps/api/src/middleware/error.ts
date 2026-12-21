import { Request, Response, NextFunction } from 'express';
import { fail } from '../utils/http';

export function notFound(_req: Request, res: Response) {
  return fail(res, 404, 'NOT_FOUND', 'Not found.');
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(err: Error, _req: Request, res: Response, _next: NextFunction) {
  if ((err as any)?.type === 'entity.parse.failed' || err instanceof SyntaxError) {
    return fail(res, 400, 'INVALID_JSON', 'Request body is not valid JSON.');
  }
  if (err.message === 'Origin not allowed by CORS.') {
    return fail(res, 403, 'CORS', err.message);
  }
  console.error(err);
  return fail(res, 500, 'INTERNAL', 'Internal server error.');
}
