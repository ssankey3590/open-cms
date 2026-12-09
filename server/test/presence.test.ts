import { describe, expect, it } from 'vitest';
import { ObjectId } from 'mongodb';
import { PRESENCE_LIMITS, type FieldDef } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

const schema: FieldDef[] = [{ uid: 'title', displayName: 'Title', type: 'text', required: true }];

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
    author: await createUser({ name: 'Ava Author' }),
    subscriber: await createUser({ name: 'Sam Subscriber' }),
    outsider: await createUser({ name: 'Nina Outsider' }),
  };
  const team = await createTeam();
  const project = await createProject(team._id, [[users.owner, 'owner'], [users.author, 'author'], [users.subscriber, 'subscriber']]);
  const base = `/api/projects/${project._id}`;
  const as = {
    owner: await actor(users.owner, base),
    author: await actor(users.author, base),
    subscriber: await actor(users.subscriber, base),
    outsider: await actor(users.outsider, base),
  };
  await as.owner.post('/content-types', { title: 'Brief', schema }).expect(201);
  const entry = (await as.author.post('/entries', { contentType: 'brief', fields: { title: 'Kickoff' } }).expect(201)).body.id as string;
  return { users, as, entry, project, path: `/entries/${entry}/presence` };
}

type Person = { name: string; state: string; you: boolean };
const brief = (people: Person[]) => people.map(p => `${p.name}:${p.state}${p.you ? ':you' : ''}`);

describe('edit presence', () => {
  it('tells everyone who else has the entry open, editing first', async () => {
    const { as, path } = await setup();
    await as.subscriber.put(path, { tab: 's1', editing: false }).expect(200);
    const res = await as.author.put(path, { tab: 'a1', editing: true }).expect(200);
    expect(brief(res.body.people)).toEqual(['Ava Author:editing:you', 'Sam Subscriber:viewing']);
    expect(res.body.editing).toBe(0);   // other people editing
    const seen = await as.owner.get(path).expect(200);
    expect(brief(seen.body.people)).toEqual(['Ava Author:editing', 'Sam Subscriber:viewing']);
    expect(seen.body.editing).toBe(1);
  });

  it('shows someone who may not change the entry as viewing', async () => {
    const { as, path } = await setup();
    const res = await as.subscriber.put(path, { tab: 's1', editing: true }).expect(200);
    expect(brief(res.body.people)).toEqual(['Sam Subscriber:viewing:you']);
  });

  it('counts a person once across their tabs, editing if any tab is', async () => {
    const { as, path } = await setup();
    await as.author.put(path, { tab: 'a1', editing: false }).expect(200);
    await as.author.put(path, { tab: 'a2', editing: true }).expect(200);
    expect(brief((await as.owner.get(path)).body.people)).toEqual(['Ava Author:editing']);
    await as.author.del(`${path}?tab=a2`).expect(204);
    expect(brief((await as.owner.get(path)).body.people)).toEqual(['Ava Author:viewing']);
  });

  it('forgets people not heard from for a while', async () => {
    const { as, path, users } = await setup();
    await as.author.put(path, { tab: 'a1', editing: true }).expect(200);
    const earlier = new Date(Date.now() - PRESENCE_LIMITS.timeoutMs - 1000);
    await collections().entryPresence.updateMany({ userId: users.author._id }, { $set: { seenAt: earlier, expiresAt: new Date(earlier.getTime() + PRESENCE_LIMITS.timeoutMs) } });
    expect((await as.owner.get(path)).body.people).toEqual([]);
  });

  it('refuses a bad tab and hides the entry from people outside the project', async () => {
    const { as, path } = await setup();
    await as.author.put(path, { tab: 'no spaces please', editing: false }).expect(400);
    await as.outsider.put(path, { tab: 'n1', editing: false }).expect(404);
    await as.outsider.get(path).expect(404);
  });

  it('goes with the entry when it is deleted for good', async () => {
    const { as, path, entry, project } = await setup();
    await as.author.put(path, { tab: 'a1', editing: false }).expect(200);
    await as.owner.del(`/entries/${entry}`).expect(204);
    await as.author.get(path).expect(404);
    await as.owner.del(`/trash/${entry}`).expect(204);
    expect(await collections().entryPresence.countDocuments({ projectId: project._id })).toBe(0);
  });
});
