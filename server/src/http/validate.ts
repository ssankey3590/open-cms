import type { Request } from 'express';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { badRequest, notFound } from './errors';

// The file an upload route's express.raw() read as the body; nothing else (no body, an
// empty one) is a 400. The typeof check also shows CodeQL it's never a string or array.
export function fileBody(req: Request, what = 'the file'): Buffer {
  const body: unknown = req.body;
  if (typeof body !== 'object' || !Buffer.isBuffer(body) || body.length === 0) throw badRequest(`Send ${what} as the request body`);
  return body;
}

// Parses a request body; a ZodError becomes a 400 in errorHandler.
export function parseBody<S extends z.ZodType>(schema: S, body: unknown): z.infer<S> {
  return schema.parse(body ?? {});
}

// An id in a URL that isn't a valid ObjectId can't match anything, so it's a 404
// (the same response as a real id the caller can't see).
export function parseId(value: string | undefined, what = 'Resource'): ObjectId {
  if (!value || !ObjectId.isValid(value) || value.length !== 24) throw notFound(`${what} not found`);
  return new ObjectId(value);
}

// For ids inside request bodies, where a bad value is a client error.
export const objectIdString = z
  .string()
  .refine(v => ObjectId.isValid(v) && v.length === 24, 'Invalid id')
  .transform(v => new ObjectId(v));