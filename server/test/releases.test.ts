import { describe, expect, it } from 'vitest';
import type { ObjectId } from 'mongodb';
import type { FieldDef } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { forProject } from '../src/db/projectScope';
import { purgeProject } from '../src/services/deletion';
import { runDueJobs } from '../src/services/jobs';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

const HOUR = 60 * 60 * 1000;

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'price', displayName: 'Price', type: 'number', required: true },
];

type Actor = Awaited<ReturnType<typeof actor>>;
async function actor(user: { _id: ObjectId }, base: string) {
  const cookie = await cookieFor(user);
  return {
    get: (path: string) => api().get(base + path).set('Cookie', cookie),
    post: (path: string, body: object = {}) => api().post(base + path).set('Cookie', cookie).send(body),
    patch: (path: string, body: object) => api().patch(base + path).set('Cookie', cookie).send(body),
    del: (path: string) => api().delete(base + path).set('Cookie', cookie),
  };
}

async function setup() {
  const owner = await createUser({ name: 'Olive Owner' });
  const publisher = await createUser({ name: 'Pia Publisher' });
  const reader = await createUser({ name: 'Sam Subscriber' });
  const team = await createTeam();
  const project = await createProject(team._id, [[owner, 'owner'], [publisher, 'publisher'], [reader, 'subscriber']]);
  const base = `/api/projects/${project._id}`;
  const as = { owner: await actor(owner, base), publisher: await actor(publisher, base), reader: await actor(reader, base) };
  await as.owner.post('/content-types', { title: 'Product', schema }).expect(201);
  const create = async (fields: object) => (await as.owner.post('/entries', { contentType: 'product', fields }).expect(201)).body.id as string;
  const release = async (entryIds: string[], action = 'publish') => {
    const { body } = await as.publisher.post('/releases', { name: 'Spring launch', environment: 'production' }).expect(201);
    if (entryIds.length) await as.publisher.post(`/releases/${body.id}/items`, { entryIds, action }).expect(200);
    return body.id as string;
  };
  return { as, project, create, release };
}

const liveIn = async (who: Actor, id: string) =>
  ((await who.get(`/entries/${id}`)).body.published as { environment: string }[]).map(p => p.environment);

describe('content releases', () => {
  it('returns a release with its items, what it will do and what the caller may do', async () => {
    const { as, create, release } = await setup();
    const mug = await create({ title: 'Mug', price: 5 });
    const id = await release([mug]);
    const { body } = await as.reader.get(`/releases/${id}`).expect(200);
    expect(body).toMatchObject({
      id, name: 'Spring launch', description: '', environment: 'production', status: 'open', at: null, summary: '1 to publish',
      items: [{ entry: { id: mug, title: 'Mug', contentType: { uid: 'product', title: 'Product' } }, action: 'publish', state: 'ok', addedBy: { name: 'Pia Publisher' } }],
      createdBy: { name: 'Pia Publisher' }, failure: null, canEdit: false, canRun: false,
    });
    expect((await as.publisher.get(`/releases/${id}`)).body).toMatchObject({ canEdit: true, canRun: true });
  });

  it('publishes every entry in one go and refuses entries that were changed meanwhile by another run', async () => {
    const { as, create, release } = await setup();
    const ids = [await create({ title: 'Mug', price: 5 }), await create({ title: 'Teapot', price: 30 })];
    const id = await release(ids);
    await as.publisher.post(`/releases/${id}/release`).expect(200);
    for (const e of ids) expect(await liveIn(as.owner, e)).toEqual(['production']);
    // A second run (a double click) finds it already out.
    const again = await as.publisher.post(`/releases/${id}/release`);
    expect(again.status).toBe(409);
    expect(again.body.details.code).toBe('already_released');
  });

  it('writes nothing when one entry fails, and keeps the problems for the release view', async () => {
    const { as, create, release } = await setup();
    const mug = await create({ title: 'Mug', price: 5 });
    const half = await create({ title: 'Half done' });
    const id = await release([mug, half]);
    const res = await as.publisher.post(`/releases/${id}/release`);
    expect(res.status).toBe(409);
    expect(res.body.details).toMatchObject({ code: 'release_problems', problems: [{ id: half, title: 'Half done', code: 'invalid_entry' }] });
    expect(await liveIn(as.owner, mug)).toEqual([]);
    expect((await as.owner.get(`/releases/${id}`)).body.failure).toMatchObject({ message: 'Nothing was released: 1 entry needs attention' });
  });

  it('unpublishing an entry that isn’t live is no problem', async () => {
    const { as, create, release } = await setup();
    const id = await release([await create({ title: 'Mug', price: 5 })], 'unpublish');
    await as.publisher.post(`/releases/${id}/release`).expect(200);
  });

  it('refuses more than 100 entries', async () => {
    const { as, create, release } = await setup();
    const id = await release([]);
    const mug = await create({ title: 'Mug', price: 5 });
    const res = await as.publisher.post(`/releases/${id}/items`, { entryIds: Array(101).fill(mug), action: 'publish' });
    expect(res.status).toBe(400);
  });

  it('a scheduled release whose job runs early waits for its own time', async () => {
    const { as, create, release } = await setup();
    const id = await release([await create({ title: 'Mug', price: 5 })]);
    await as.publisher.post(`/releases/${id}/schedule`, { at: new Date(Date.now() + 2 * HOUR).toISOString() }).expect(200);
    await collections().jobs.updateMany({ type: 'release' }, { $set: { runAt: new Date() } });
    await runDueJobs();
    expect((await as.owner.get(`/releases/${id}`)).body.status).toBe('scheduled');
    expect(await collections().jobs.countDocuments({ type: 'release', status: 'queued' })).toBe(1);
    // Cancelling drops its job; deleting a scheduled release does too.
    await as.publisher.del(`/releases/${id}/schedule`).expect(200);
    expect(await collections().jobs.countDocuments({ type: 'release', status: 'queued' })).toBe(0);
  });

  it('deleting a release drops its queued job', async () => {
    const { as, create, release } = await setup();
    const id = await release([await create({ title: 'Mug', price: 5 })]);
    await as.publisher.post(`/releases/${id}/schedule`, { at: new Date(Date.now() + HOUR).toISOString() }).expect(200);
    await as.publisher.del(`/releases/${id}`).expect(204);
    expect(await collections().jobs.countDocuments({ type: 'release', status: 'queued' })).toBe(0);
  });

  it('renames a release and changes its environment, but not once it has gone out', async () => {
    const { as, create, release } = await setup();
    const id = await release([await create({ title: 'Mug', price: 5 })]);
    const { body } = await as.publisher.patch(`/releases/${id}`, { name: 'Summer launch', environment: 'staging', description: 'June' }).expect(200);
    expect(body).toMatchObject({ name: 'Summer launch', environment: 'staging', description: 'June' });
    await as.publisher.patch(`/releases/${id}`, { environment: 'moon' }).expect(400);
    await as.publisher.post(`/releases/${id}/release`).expect(200);
    await as.publisher.patch(`/releases/${id}`, { name: 'Again' }).expect(409);
  });

  it('is purged with its project', async () => {
    const { project, create, release } = await setup();
    await release([await create({ title: 'Mug', price: 5 })]);
    expect(await forProject(project._id).releases.countDocuments()).toBe(1);
    await collections().projects.deleteOne({ _id: project._id });
    await purgeProject(project._id);
    expect(await collections().releases.countDocuments({ projectId: project._id })).toBe(0);
  });
});
