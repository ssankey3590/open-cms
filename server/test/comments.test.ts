import { describe, expect, it } from 'vitest';
import { ObjectId } from 'mongodb';
import type { FieldDef } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'summary', displayName: 'Summary', type: 'multiline' },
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
  const users = {
    owner: await createUser({ name: 'Olive Owner' }),
    author: await createUser({ name: 'Ava Author' }),
    subscriber: await createUser({ name: 'Sam Subscriber' }),
    outsider: await createUser({ name: 'Nina Outsider' }),
  };
  const team = await createTeam();
  const project = await createProject(team._id, [[users.owner, 'owner'], [users.author, 'author'], [users.subscriber, 'subscriber']]);
  const base = `/api/projects/${project._id}`;
  const as = Object.fromEntries(await Promise.all(Object.entries(users).map(async ([k, u]) => [k, await actor(u, base)]))) as Record<keyof typeof users, Actor>;
  await as.owner.post('/content-types', { title: 'Brief', schema }).expect(201);
  const entry = (await as.author.post('/entries', { contentType: 'brief', fields: { title: 'Kickoff' } }).expect(201)).body.id as string;
  return { users, as, entry, project, path: `/entries/${entry}/comments` };
}

describe('entry comments', () => {
  it('starts threads, replies, and lists them oldest first with the open count', async () => {
    const { as, path } = await setup();
    const started = await as.author.post(path, { body: 'Is the date final?', field: 'summary' }).expect(201);
    expect(started.body).toMatchObject({ field: 'summary', fieldName: 'Summary', resolved: false, comments: [{ body: 'Is the date final?', author: { name: 'Ava Author' }, mine: true }] });
    const root = started.body.comments[0].id as string;
    const replied = await as.subscriber.post(path, { body: 'Yes', replyTo: root }).expect(201);
    expect(replied.body.comments.map((c: { body: string }) => c.body)).toEqual(['Is the date final?', 'Yes']);
    // A reply to a reply goes into the same thread.
    await as.owner.post(path, { body: 'Thanks', replyTo: replied.body.comments[1].id }).expect(201);
    const list = await as.subscriber.get(path).expect(200);
    expect(list.body).toMatchObject({ open: 1, total: 1 });
    expect(list.body.threads[0].comments.map((c: { mine: boolean }) => c.mine)).toEqual([false, true, false]);
  });

  it('refuses empty comments, unknown fields and unknown threads', async () => {
    const { as, path } = await setup();
    expect((await as.author.post(path, { body: ' ' })).body.details).toMatchObject({ code: 'invalid_comment' });
    expect((await as.author.post(path, { body: 'Hi', field: 'nope' })).body.details).toMatchObject({ code: 'unknown_field' });
    await as.author.post(path, { body: 'Hi', replyTo: new ObjectId().toHexString() }).expect(404);
  });

  it('lets only the author edit or delete a comment', async () => {
    const { as, path } = await setup();
    const id = (await as.author.post(path, { body: 'Draft' }).expect(201)).body.comments[0].id;
    expect((await as.owner.patch(`${path}/${id}`, { body: 'Mine now' })).body.details).toMatchObject({ code: 'not_your_comment' });
    await as.owner.del(`${path}/${id}`).expect(403);
    const edited = await as.author.patch(`${path}/${id}`, { body: 'Draft 2' }).expect(200);
    expect(edited.body.comments[0]).toMatchObject({ body: 'Draft 2' });
    expect(edited.body.comments[0].editedAt).toBeTruthy();
    await as.author.del(`${path}/${id}`).expect(204);
    expect((await as.author.get(path)).body.threads).toEqual([]);
  });

  it('keeps a deleted first comment while its thread has replies', async () => {
    const { as, path } = await setup();
    const root = (await as.author.post(path, { body: 'Who?' }).expect(201)).body.comments[0].id;
    const reply = (await as.owner.post(path, { body: 'Me', replyTo: root }).expect(201)).body.comments[1].id;
    await as.author.del(`${path}/${root}`).expect(204);
    const [thread] = (await as.author.get(path)).body.threads;
    expect(thread.comments[0]).toMatchObject({ deleted: true, body: '', mentions: [] });
    await as.owner.del(`${path}/${reply}`).expect(204);
    expect((await as.author.get(path)).body.threads).toEqual([]);
  });

  it('resolves and reopens threads from any of their comments', async () => {
    const { as, path } = await setup();
    const root = (await as.author.post(path, { body: 'Venue?' }).expect(201)).body.comments[0].id;
    const reply = (await as.owner.post(path, { body: 'Town hall', replyTo: root }).expect(201)).body.comments[1].id;
    const resolved = await as.subscriber.post(`${path}/${reply}/resolve`).expect(200);
    expect(resolved.body).toMatchObject({ resolved: true, resolvedBy: { name: 'Sam Subscriber' } });
    expect((await as.author.get(path)).body.open).toBe(0);
    expect((await as.author.post(`${path}/${root}/reopen`).expect(200)).body).toMatchObject({ resolved: false, resolvedBy: null });
  });

  it('notifies mentioned project members once, not the writer or outsiders', async () => {
    const { as, users, path } = await setup();
    const res = await as.author.post(path, { body: '@Olive Owner @Ava Author @Nina Outsider look' }).expect(201);
    expect(res.body.comments[0].mentions).toEqual([{ id: users.owner._id.toHexString(), name: 'Olive Owner' }]);
    const { notifications } = collections();
    expect(await notifications.countDocuments({ userId: users.owner._id, type: 'mentioned' })).toBe(1);
    expect(await notifications.countDocuments({ userId: { $in: [users.author._id, users.outsider._id] } })).toBe(0);
    // Editing tells only people mentioned for the first time.
    await as.author.patch(`${path}/${res.body.comments[0].id}`, { body: '@Olive Owner @Sam Subscriber look' }).expect(200);
    expect(await notifications.countDocuments({ userId: users.owner._id, type: 'mentioned' })).toBe(1);
    expect(await notifications.countDocuments({ userId: users.subscriber._id, type: 'mentioned' })).toBe(1);
  });

  it('lists the people who can be mentioned and hides comments from non-members', async () => {
    const { as, path } = await setup();
    const people = await as.subscriber.get(`${path}/people`).expect(200);
    expect(people.body.map((p: { name: string }) => p.name)).toEqual(['Ava Author', 'Olive Owner', 'Sam Subscriber']);
    await as.outsider.get(path).expect(404);
    await as.outsider.post(path, { body: 'Hi' }).expect(404);
  });

  it('hides comments of entries in the Trash and deletes them with the entry', async () => {
    const { as, path, entry, project } = await setup();
    await as.author.post(path, { body: 'Bye' }).expect(201);
    await as.owner.del(`/entries/${entry}`).expect(204);
    await as.author.get(path).expect(404);
    await as.owner.del(`/trash/${entry}`).expect(204);
    expect(await collections().entryComments.countDocuments({ projectId: project._id })).toBe(0);
  });
});
