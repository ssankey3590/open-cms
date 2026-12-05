import { describe, expect, it } from 'vitest';
import { ObjectId } from 'mongodb';
import type { FieldDef } from '@opencms/shared';
import { collections } from '../src/db/mongo';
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
    put: (path: string, body: object) => api().put(base + path).set('Cookie', cookie).send(body),
    del: (path: string) => api().delete(base + path).set('Cookie', cookie),
  };
}

async function setup() {
  const users = {
    owner: await createUser({ name: 'Olive Owner' }),
    publisher: await createUser({ name: 'Pia Publisher' }),
    author: await createUser({ name: 'Andy Author' }),
    author2: await createUser({ name: 'Ann Author' }),
    contributor: await createUser({ name: 'Cora Contributor' }),
  };
  const team = await createTeam();
  const project = await createProject(team._id, [
    [users.owner, 'owner'], [users.publisher, 'publisher'], [users.author, 'author'], [users.author2, 'author'], [users.contributor, 'contributor'],
  ]);
  const base = `/api/projects/${project._id}`;
  const as = Object.fromEntries(await Promise.all(Object.entries(users).map(async ([k, u]) => [k, await actor(u, base)]))) as Record<keyof typeof users, Actor>;
  await as.owner.post('/content-types', { title: 'Product', schema }).expect(201);
  const create = async (who: Actor, fields: object) => {
    const res = await who.post('/entries', { contentType: 'product', fields });
    expect(res.status).toBe(201);
    return { id: res.body.id as string, version: res.body.version as number };
  };
  return { as, users, project, create };
}

const inHours = (h: number) => new Date(Date.now() + h * HOUR).toISOString();

// Time passes: every queued job and scheduled action falls due `hours` sooner; then due jobs run.
async function hoursPass(hours: number) {
  const { jobs, scheduledActions } = collections();
  for (const j of await jobs.find({ status: 'queued' }).toArray()) {
    await jobs.updateOne({ _id: j._id }, { $set: { runAt: new Date(j.runAt.getTime() - hours * HOUR) } });
  }
  for (const s of await scheduledActions.find({ status: 'scheduled' }).toArray()) {
    await scheduledActions.updateOne({ _id: s._id }, { $set: { at: new Date(s.at.getTime() - hours * HOUR) } });
  }
  await runDueJobs();
}

it('waits for its own time if its job runs early', async () => {
  const { as, create } = await setup();
  const { id } = await create(as.owner, { title: 'Mug', price: 5 });
  await as.owner.post(`/entries/${id}/schedule`, { action: 'publish', environment: 'production', at: inHours(2) }).expect(201);
  await collections().jobs.updateMany({}, { $set: { runAt: new Date() } });
  await runDueJobs();
  expect((await as.owner.get('/scheduled')).body.upcoming).toHaveLength(1);
  expect(await collections().jobs.countDocuments({ type: 'scheduled_action', status: 'queued' })).toBe(1);
});

const liveIn = async (who: Actor, id: string) =>
  ((await who.get(`/entries/${id}`)).body.published as { environment: string; version: number }[]).map(p => p.environment).sort();

describe('scheduling a publish', () => {
  it('records it, lists it as upcoming and publishes the entry as saved when the time comes', async () => {
    const { as, create } = await setup();
    const { id } = await create(as.author, { title: 'Mug', price: 5 });

    const res = await as.author.post(`/entries/${id}/schedule`, { action: 'publish', environment: 'production', at: inHours(2) });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      action: 'publish', environment: 'production', status: 'scheduled', canCancel: true,
      entry: { id, title: 'Mug', contentType: { uid: 'product', title: 'Product' } },
      scheduledBy: { name: 'Andy Author' },
    });

    const list = (await as.owner.get('/scheduled')).body;
    expect(list.upcoming.map((s: { entry: { title: string } }) => s.entry.title)).toEqual(['Mug']);
    expect(list.recent).toEqual([]);
    expect((await as.owner.get(`/scheduled?entry=${id}`)).body.upcoming).toHaveLength(1);

    // Edited after scheduling: what's saved when the time comes is what goes live.
    await as.author.put(`/entries/${id}`, { fields: { title: 'Mug', price: 6 }, version: 1 }).expect(200);
    await hoursPass(1);
    expect(await liveIn(as.owner, id)).toEqual([]);
    await hoursPass(1);
    expect(await liveIn(as.owner, id)).toEqual(['production']);
    const published = await collections().publishedEntries.findOne({ entryId: new ObjectId(id) });
    expect(published).toMatchObject({ entryVersion: 2, fields: { price: 6 } });

    const after = (await as.owner.get('/scheduled')).body;
    expect(after.upcoming).toEqual([]);
    expect(after.recent).toMatchObject([{ status: 'done', action: 'publish', entry: { title: 'Mug' } }]);
    expect(after.recent[0].finishedAt).toBeTruthy();

    const audit = await collections().auditLog.findOne({ action: 'entry.published' });
    expect(audit).toMatchObject({ details: { scheduled: true, environments: ['production'] } });
    expect(audit!.actorId.toHexString()).toBe((await collections().users.findOne({ name: 'Andy Author' }))!._id.toHexString());
  });

  it('unpublishes when the time comes', async () => {
    const { as, create } = await setup();
    const { id, version } = await create(as.publisher, { title: 'Mug', price: 5 });
    await as.publisher.post(`/entries/${id}/publish`, { environments: ['staging', 'production'], version }).expect(200);
    await as.publisher.post(`/entries/${id}/schedule`, { action: 'unpublish', environment: 'production', at: inHours(24) }).expect(201);
    await hoursPass(24);
    expect(await liveIn(as.owner, id)).toEqual(['staging']);
    const audit = await collections().auditLog.findOne({ action: 'entry.unpublished' });
    expect(audit).toMatchObject({ details: { scheduled: true } });
  });

  it('refuses times in the past, environments that don\'t exist and people who couldn\'t do it now', async () => {
    const { as, create } = await setup();
    const { id } = await create(as.author, { title: 'Mug', price: 5 });
    const past = await as.author.post(`/entries/${id}/schedule`, { action: 'publish', environment: 'production', at: inHours(-1) });
    expect(past.status).toBe(400);
    expect(past.body.error).toBe('Pick a time in the future');
    const moon = await as.author.post(`/entries/${id}/schedule`, { action: 'publish', environment: 'moon', at: inHours(1) });
    expect(moon.status).toBe(400);
    expect(moon.body.error).toContain('No such environment: moon');
    expect((await as.author2.post(`/entries/${id}/schedule`, { action: 'publish', environment: 'production', at: inHours(1) })).status).toBe(403);
    expect((await as.contributor.post(`/entries/${id}/schedule`, { action: 'publish', environment: 'production', at: inHours(1) })).status).toBe(403);
    expect((await as.publisher.post(`/entries/${id}/schedule`, { action: 'publish', environment: 'production', at: inHours(1) })).status).toBe(201);
    expect(await collections().scheduledActions.countDocuments()).toBe(1);
  });
});

describe('when a scheduled action can\'t run', () => {
  it('fails with a reason instead of publishing an incomplete entry', async () => {
    const { as, create } = await setup();
    const { id } = await create(as.author, { title: 'Half done' });
    await as.author.post(`/entries/${id}/schedule`, { action: 'publish', environment: 'production', at: inHours(1) }).expect(201);
    await hoursPass(1);
    expect(await liveIn(as.owner, id)).toEqual([]);
    const [failed] = (await as.owner.get('/scheduled')).body.recent;
    expect(failed).toMatchObject({ status: 'failed' });
    expect(failed.error).toContain('Fill in the required fields');
    expect(failed.error).toContain('price: Required');
  });

  it('checks the scheduler\'s rights again', async () => {
    const { as, users, project, create } = await setup();
    const { id } = await create(as.author, { title: 'Mug', price: 5 });
    await as.author.post(`/entries/${id}/schedule`, { action: 'publish', environment: 'production', at: inHours(1) }).expect(201);
    await collections().projectMembers.updateOne({ projectId: project._id, userId: users.author._id }, { $set: { role: 'contributor' } });
    await hoursPass(1);
    expect(await liveIn(as.owner, id)).toEqual([]);
    expect((await as.owner.get('/scheduled')).body.recent[0]).toMatchObject({ status: 'failed', error: 'Andy Author may no longer publish this entry' });
  });

  it('fails when the scheduler is no longer in the project or their account is off', async () => {
    const { as, users, project, create } = await setup();
    const a = await create(as.publisher, { title: 'Mug', price: 5 });
    const b = await create(as.author, { title: 'Lamp', price: 40 });
    await as.publisher.post(`/entries/${a.id}/schedule`, { action: 'publish', environment: 'production', at: inHours(1) }).expect(201);
    await as.author.post(`/entries/${b.id}/schedule`, { action: 'publish', environment: 'production', at: inHours(1) }).expect(201);
    await collections().projectMembers.deleteOne({ projectId: project._id, userId: users.publisher._id });
    await collections().users.updateOne({ _id: users.author._id }, { $set: { isActive: false } });
    await hoursPass(1);
    const errors = ((await as.owner.get('/scheduled')).body.recent as { entry: { title: string }; error: string }[])
      .map(s => [s.entry.title, s.error]).sort();
    expect(errors).toEqual([
      ['Lamp', 'Andy Author’s account has been deactivated'],
      ['Mug', 'Pia Publisher is no longer in the project'],
    ]);
  });

  it('fails when the environment has been deleted', async () => {
    const { as, create } = await setup();
    const { id } = await create(as.owner, { title: 'Mug', price: 5 });
    await as.owner.post(`/entries/${id}/schedule`, { action: 'publish', environment: 'staging', at: inHours(1) }).expect(201);
    await as.owner.del('/environments/staging').expect(204);
    await hoursPass(1);
    expect((await as.owner.get('/scheduled')).body.recent[0]).toMatchObject({ status: 'failed', error: 'The environment “staging” no longer exists' });
  });
});

describe('cancelling', () => {
  it('stops the action; only the scheduler or someone who may do it to any entry can', async () => {
    const { as, create } = await setup();
    const { id } = await create(as.author, { title: 'Mug', price: 5 });
    const s = (await as.author.post(`/entries/${id}/schedule`, { action: 'publish', environment: 'production', at: inHours(1) })).body;

    expect((await as.author2.get('/scheduled')).body.upcoming[0].canCancel).toBe(false);
    expect((await as.author2.del(`/scheduled/${s.id}`)).status).toBe(403);
    const res = await as.publisher.del(`/scheduled/${s.id}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'cancelled', cancelledBy: { name: 'Pia Publisher' } });

    await hoursPass(1);
    expect(await liveIn(as.owner, id)).toEqual([]);
    const again = await as.author.del(`/scheduled/${s.id}`);
    expect(again.status).toBe(409);
    expect(again.body.details).toMatchObject({ code: 'not_scheduled' });
    expect(await collections().jobs.countDocuments({ type: 'scheduled_action', status: 'queued' })).toBe(0);
  });

  it('happens on its own when the entry is moved to the Trash', async () => {
    const { as, create } = await setup();
    const { id } = await create(as.owner, { title: 'Mug', price: 5 });
    await as.owner.post(`/entries/${id}/schedule`, { action: 'publish', environment: 'production', at: inHours(1) }).expect(201);
    await as.owner.del(`/entries/${id}`).expect(204);
    const list = (await as.owner.get('/scheduled')).body;
    expect(list.upcoming).toEqual([]);
    expect(list.recent[0]).toMatchObject({ status: 'cancelled', error: 'The entry was moved to the Trash' });
    await as.owner.post(`/entries/${id}/restore`).expect(200);
    await hoursPass(1);
    expect(await liveIn(as.owner, id)).toEqual([]);
  });

  it('leaves no trace once the entry is deleted for good', async () => {
    const { as, create } = await setup();
    const { id } = await create(as.owner, { title: 'Mug', price: 5 });
    await as.owner.post(`/entries/${id}/schedule`, { action: 'publish', environment: 'production', at: inHours(1) }).expect(201);
    await as.owner.del(`/entries/${id}`).expect(204);
    await as.owner.del(`/trash/${id}`).expect(204);
    expect((await as.owner.get('/scheduled')).body).toEqual({ upcoming: [], recent: [] });
  });
});

describe('the scheduled list', () => {
  it('keeps upcoming actions soonest first and stays within the project', async () => {
    const { as, create } = await setup();
    const a = await create(as.owner, { title: 'Later', price: 1 });
    const b = await create(as.owner, { title: 'Sooner', price: 1 });
    await as.owner.post(`/entries/${a.id}/schedule`, { action: 'publish', environment: 'production', at: inHours(5) }).expect(201);
    await as.owner.post(`/entries/${b.id}/schedule`, { action: 'publish', environment: 'production', at: inHours(2) }).expect(201);
    expect((await as.contributor.get('/scheduled')).body.upcoming.map((s: { entry: { title: string } }) => s.entry.title)).toEqual(['Sooner', 'Later']);

    // Another project's owner can't reach this project's scheduled actions through their own.
    const strangerUser = await createUser();
    const other = await createProject((await createTeam())._id, [[strangerUser, 'owner']]);
    const stranger = await actor(strangerUser, `/api/projects/${other._id}`);
    const s = (await as.owner.get('/scheduled')).body.upcoming[0];
    expect((await stranger.get('/scheduled')).body.upcoming).toEqual([]);
    expect((await stranger.del(`/scheduled/${s.id}`)).status).toBe(404);
  });
});
