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
export const notFound = (msg = 'Resource not found') => new HttpError(404, msg);
export const conflict = (msg: string) => new HttpError(409, msg);
// Someone else saved it since the caller loaded it (a stale `version`).
export const stale = (msg: string) => new HttpError(409, msg, { code: 'stale_version' });

// What went wrong, in a line a person can read: the message plus the fields it names, e.g.
// "Fill in the required fields and fix the errors first (price: Required)". Scheduled
// actions and bulk actions report errors this way.
export function readableReason(err: HttpError): string {
  const errors = (err.details as { errors?: Record<string, string> } | undefined)?.errors;
  const fields = errors ? Object.entries(errors).map(([path, message]) => `${path}: ${message}`).join('; ') : '';
  return fields ? `${err.message} (${fields})` : err.message;
}

const STATUS_CODES: Record<number, string> = { 400: 'invalid', 403: 'forbidden', 404: 'not_found', 409: 'conflict' };

// The error's `details.code`, or one for its status ("forbidden", "not_found").
export function errorCode(err: HttpError): string {
  const code = (err.details as { code?: unknown } | undefined)?.code;
  return typeof code === 'string' ? code : STATUS_CODES[err.status] ?? 'error';
}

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