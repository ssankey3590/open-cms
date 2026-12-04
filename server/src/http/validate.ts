import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { notFound } from './errors';

// Parses a request body; a ZodError becomes a 400 in errorHandler.
export function parseBody<S extends z.ZodType>(schema: S, body: unknown): z.infer<S> {
  return schema.parse(body ?? {});
}

// An id in a URL that isn't a valid ObjectId can't match anything, so it's a 404
// (the same response as a real id the caller can't see).
export function parseId(value: string | undefined): ObjectId {
  if (!value || !ObjectId.isValid(value) || value.length !== 24) throw notFound();
  return new ObjectId(value);
}

// For ids inside request bodies, where a bad value is a client error.
export const objectIdString = z
  .string()
  .refine(v => ObjectId.isValid(v) && v.length === 24, 'Invalid id')
  .transform(v => new ObjectId(v));