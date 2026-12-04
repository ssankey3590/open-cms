import type { NextFunction, Request, Response } from 'express';
import { MongoServerError } from 'mongodb';
import { z } from 'zod';

// Throw from a handler (Express 5 forwards async errors) to send a JSON error.
export class HttpError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
  }
}

export const badRequest = (msg: string, details?: unknown) => new HttpError(400, msg, details);
export const forbidden = (msg = 'Forbidden') => new HttpError(403, msg);
export const notFound = (msg = 'Not found') => new HttpError(404, msg);
export const conflict = (msg: string) => new HttpError(409, msg);
// Someone else saved it since the caller loaded it (a stale `version`).
export const stale = (msg: string) => new HttpError(409, msg, { code: 'stale_version' });

export function errorHandler(err: unknown, _req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) return next(err);

  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, ...(err.details ? { details: err.details } : {}) });
    return;
  }
  // The core class covers both zod and zod/mini (which @opencms/shared uses).
  if (err instanceof z.core.$ZodError) {
    res.status(400).json({ error: 'Invalid request', details: err.issues });
    return;
  }
  if (err instanceof MongoServerError && err.code === 11000) {
    res.status(409).json({ error: 'Already exists' });
    return;
  }
  // A request body over express.json() / express.raw()'s limit
  if (err instanceof Error && 'type' in err && err.type === 'entity.too.large') {
    res.status(413).json({ error: 'The request is too large' });
    return;
  }
  // express.json() parse failures
  if (err instanceof SyntaxError && 'status' in err && err.status === 400) {
    res.status(400).json({ error: 'Malformed JSON body' });
    return;
  }

  console.error('[error]', err);
  res.status(500).json({ error: 'Internal server error' });
}