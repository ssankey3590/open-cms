import { describe, expect, it } from 'vitest';
import { ObjectId } from 'mongodb';
import { MAX_PERSONAL_TOKENS } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { newPersonalToken } from '../src/services/personalTokens';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

async function setup() {
  const owner = await createUser();
  const reader = await createUser();
  const project = await createProject((await createTeam())._id, [[owner, 'owner'], [reader, 'subscriber']]);
  const make = async (u: { _id: unknown }, body: object = { name: 'Claude' }) =>
    (await api().post('/api/account/tokens').set('Cookie', await cookieFor(u as never)).send(body));
  return { owner, reader, project, make };
}

const as = (token: string) => ({
  get: (p: string) => api().get(p).set('Authorization', `Bearer ${token}`),
  post: (p: string, b: object = {}) => api().post(p).set('Authorization', `Bearer ${token}`).send(b),
});

describe('personal access tokens', () => {
  it('are created once, from a signed-in session, and act as their owner', async () => {
    const { owner, project, make } = await setup();
    const res = await make(owner, { name: 'Claude Desktop', expiresInDays: 30 });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ name: 'Claude Desktop', token: expect.stringMatching(/^gpat_[A-Za-z0-9_-]{43}$/), display: expect.stringMatching(/^gpat_.{7}…$/) });
    expect(new Date(res.body.expiresAt).getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);
    const token = res.body.token as string;

    // The token itself is never stored or listed.
    expect(JSON.stringify(await collections().personalTokens.find().toArray())).not.toContain(token);
    const list = await api().get('/api/account/tokens').set('Cookie', await cookieFor(owner));
    expect(list.body).toEqual([expect.objectContaining({ name: 'Claude Desktop', lastUsedAt: null })]);
    expect(JSON.stringify(list.body)).not.toContain(token);

    const t = as(token);
    expect((await t.get('/api/auth/me')).body.user).toMatchObject({ id: owner._id.toHexString() });
    expect((await t.post(`/api/projects/${project._id}/content-types`, { title: 'Note', schema: [{ uid: 'title', displayName: 'Title', type: 'text', required: true }] })).status).toBe(201);
    expect((await collections().personalTokens.findOne())!.lastUsedAt).toBeInstanceOf(Date);

    // A token can't make more tokens.
    expect((await t.post('/api/account/tokens', { name: 'More' })).status).toBe(403);
  });

  it('never give more than the owner\'s own permissions', async () => {
    const { reader, project, make } = await setup();
    const t = as((await make(reader)).body.token);
    expect((await t.get(`/api/projects/${project._id}/entries`)).status).toBe(200);
    expect((await t.post(`/api/projects/${project._id}/content-types`, { title: 'X' })).status).toBe(403);
    const outsider = as((await make(await createUser())).body.token);
    expect((await outsider.get(`/api/projects/${project._id}`)).status).toBe(404);
  });

  it('stop working when revoked, expired, or their owner is deactivated', async () => {
    const { owner, make } = await setup();
    const a = (await make(owner)).body;
    expect((await as(a.token).get('/api/auth/me')).status).toBe(200);
    await api().delete(`/api/account/tokens/${a.id}`).set('Cookie', await cookieFor(owner)).expect(204);
    expect((await as(a.token).get('/api/auth/me')).body.error).toBe('Unknown, revoked or expired personal access token');

    const b = (await make(owner)).body;
    await collections().personalTokens.updateOne({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await as(b.token).get('/api/auth/me')).status).toBe(401);

    const c = (await make(owner)).body;
    await collections().users.updateOne({ _id: owner._id }, { $set: { isActive: false } });
    expect((await as(c.token).get('/api/auth/me')).status).toBe(401);
  });

  it('refuse anything else as a bearer token, and are limited per person', async () => {
    const { owner, reader, make } = await setup();
    expect((await as('gdt_not-a-personal-token').get('/api/auth/me')).body.error).toMatch(/personal access token/);
    expect((await as('gpat_madeup').get('/api/auth/me')).status).toBe(401);
    // Someone else's token can't be revoked.
    const mine = (await make(owner)).body;
    expect((await api().delete(`/api/account/tokens/${mine.id}`).set('Cookie', await cookieFor(reader))).status).toBe(404);

    // Up to the limit in the database (one request each would be slow on a busy CI runner),
    // then the last allowed one and one too many through the API.
    await collections().personalTokens.insertMany(Array.from({ length: MAX_PERSONAL_TOKENS - 2 }, (_, i) => {
      const { hash, display } = newPersonalToken();
      return { _id: new ObjectId(), userId: owner._id, name: `t${i}`, hash, display, createdAt: new Date() };
    }));
    expect((await make(owner, { name: 'the last one' })).status).toBe(201);
    expect((await make(owner, { name: 'one too many' })).status).toBe(400);
  });
});
