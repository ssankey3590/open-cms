import express from 'express';
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { z } from 'zod';
import { buildEntryValidator } from '@opencms/shared';
import { errorHandler, notFound } from '../src/http/errors';
import { parseId } from '../src/http/validate';
import { parseUid } from '../src/services/schemas';

function appThrowing(err: () => unknown) {
  const app = express();
  app.get('/', () => { throw err(); });
  app.use(errorHandler);
  return app;
}

describe('errorHandler', () => {
  it('turns a Zod validation error into a 400', async () => {
    const res = await request(appThrowing(() => z.string().safeParse(1).error)).get('/');
    expect(res.status).toBe(400);
  });

  // @opencms/shared uses zod/mini, whose errors aren't instances of zod's ZodError.
  it('turns a shared (zod/mini) validation error into a 400', async () => {
    const validator = buildEntryValidator([{ uid: 'name', displayName: 'Name', type: 'text', required: true }]);
    const res = await request(appThrowing(() => validator.safeParse({}).error)).get('/');
    expect(res.status).toBe(400);
    expect(res.body.details[0]).toMatchObject({ path: ['name'], message: 'Required' });
  });

  it('names the missing resource in 404 errors instead of generic "Not found"', async () => {
    const def = await request(appThrowing(() => notFound())).get('/');
    expect(def.status).toBe(404);
    expect(def.body).toEqual({ error: 'Resource not found' });

    const id = await request(appThrowing(() => parseId('bad', 'Project'))).get('/');
    expect(id.status).toBe(404);
    expect(id.body).toEqual({ error: 'Project not found' });

    const uid = await request(appThrowing(() => parseUid('BAD!', 'Content type'))).get('/');
    expect(uid.status).toBe(404);
    expect(uid.body).toEqual({ error: 'Content type not found' });
  });
});
