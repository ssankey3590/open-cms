import { describe, expect, it } from 'vitest';
import { ObjectId } from 'mongodb';
import type { FieldDef } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { runDueJobs } from '../src/services/jobs';
import { runMaintenance } from '../src/services/retention';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

const DAY = 24 * 60 * 60 * 1000;

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'body', displayName: 'Body', type: 'multiline', required: true },
];

type Person = Awaited<ReturnType<typeof person>>;
async function person(user: { _id: ObjectId }) {
  const cookie = await cookieFor(user);
  return {
    get: (path: string) => api().get(path).set('Cookie', cookie),
    post: (path: string, body: object = {}) => api().post(path).set('Cookie', cookie).send(body),
    patch: (path: string, body: object) => api().patch(path).set('Cookie', cookie).send(body),
  };
}

async function setup() {
  const users = {
    owner: await createUser({ name: 'Olive Owner' }),
    editor: await createUser({ name: 'Eddie Editor' }),
    publisher: await createUser({ name: 'Pia Publisher' }),
    author: await createUser({ name: 'Ava Author' }),
    contributor: await createUser({ name: 'Cora Contributor' }),
  };
  const team = await createTeam([[users.owner, 'team_owner']]);
  const project = await createProject(team._id, [
    [users.owner, 'owner'], [users.editor, 'editor'], [users.publisher, 'publisher'], [users.author, 'author'], [users.contributor, 'contributor'],
  ]);
  const base = `/api/projects/${project._id}`;
  const as = Object.fromEntries(await Promise.all(Object.entries(users).map(async ([k, u]) => [k, await person(u)]))) as Record<keyof typeof users, Person>;
  await as.owner.post(`${base}/content-types`, { title: 'Brief', schema }).expect(201);
  await as.owner.post(`${base}/content-types`, { title: 'Memo', schema }).expect(201);
  const create = async (who: Person, title: string, contentType = 'brief') => {
    const res = await who.post(`${base}/entries`, { contentType, fields: { title, body: 'Text' } });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };
  const move = async (who: Person, id: string, to: string) => {
    const { version } = (await who.get(`${base}/entries/${id}`)).body as { version: number };
    const res = await who.post(`${base}/entries/${id}/workflow`, { to, version });
    expect(res.status).toBe(200);
  };
  const list = async (who: Person, query = '') => (await who.get(`/api/notifications${query}`).expect(200)).body as Notification[];
  const unread = async (who: Person) => ((await who.get('/api/notifications/count').expect(200)).body as { unread: number }).unread;
  return { users, team, project, base, as, create, move, list, unread };
}

interface Notification { id: string; type: string; text: string; count: number; read: boolean; entryId: string | null; entryIds: string[]; projectId: string | null; teamId: string | null }

describe('notifications about the workflow', () => {
  it('tells everyone who may approve the entry that it was submitted for review, but not the one who submitted it', async () => {
    const { as, project, create, move, list, unread } = await setup();
    const id = await create(as.author, 'Kickoff');
    await move(as.author, id, 'in_review');

    for (const who of [as.owner, as.editor, as.publisher]) {
      const [n, ...rest] = await list(who);
      expect(rest).toEqual([]);
      expect(n).toMatchObject({
        type: 'review_requested', text: 'Ava Author submitted “Kickoff” for review', count: 1, read: false,
        entryId: id, entryIds: [id], projectId: project._id.toHexString(),
      });
      expect(await unread(who)).toBe(1);
    }
    expect(await list(as.author)).toEqual([]);
    expect(await list(as.contributor)).toEqual([]);
  });

  it('leaves out reviewers whose role is limited to other content types', async () => {
    const { as, project, create, move, list } = await setup();
    await collections().projects.updateOne({ _id: project._id }, { $set: { 'roleOverrides.editor': { grant: [], revoke: [], contentTypes: ['memo'] } } });
    await move(as.author, await create(as.author, 'Kickoff'), 'in_review');
    expect(await list(as.editor)).toEqual([]);
    await move(as.author, await create(as.author, 'Note', 'memo'), 'in_review');
    expect((await list(as.editor)).map(n => n.text)).toEqual(['Ava Author submitted “Note” for review']);
  });

  it('tells the author when their entry is approved or returned to draft, unless they did it', async () => {
    const { as, create, move, list } = await setup();
    const id = await create(as.author, 'Kickoff');
    await move(as.author, id, 'in_review');
    await move(as.editor, id, 'draft');
    await move(as.author, id, 'in_review');
    await move(as.editor, id, 'approved');
    expect((await list(as.author)).map(n => n.text)).toEqual([
      'Eddie Editor approved “Kickoff”',
      'Eddie Editor returned “Kickoff” to draft',
    ]);

    const own = await create(as.owner, 'Own');
    await move(as.owner, own, 'in_review');
    await move(as.owner, own, 'approved');
    expect((await list(as.owner)).filter(n => n.type === 'approved')).toEqual([]);
  });

  it('groups a bulk action into one notification per person', async () => {
    const { base, as, create, list } = await setup();
    const ids = [await create(as.author, 'One'), await create(as.author, 'Two'), await create(as.author, 'Three')];
    await as.author.post(`${base}/entries/bulk`, { action: 'workflow', to: 'in_review', entryIds: ids }).expect(200);
    const [n, ...rest] = await list(as.editor);
    expect(rest).toEqual([]);
    expect(n).toMatchObject({ type: 'review_requested', text: 'Ava Author submitted 3 entries for review', count: 3, entryId: null });
    expect(n!.entryIds.sort()).toEqual([...ids].sort());

    await as.editor.post(`${base}/entries/bulk`, { action: 'workflow', to: 'approved', entryIds: ids }).expect(200);
    expect((await list(as.author)).map(n => n.text)).toEqual(['Eddie Editor approved 3 of your entries']);
  });
});

describe('other notifications', () => {
  it('tells the person who scheduled an action that it failed, and why', async () => {
    const { base, as, list } = await setup();
    const res = await as.author.post(`${base}/entries`, { contentType: 'brief', fields: { title: 'Half done' } });
    const id = res.body.id as string;
    await as.author.post(`${base}/entries/${id}/schedule`, { action: 'publish', environment: 'production', at: new Date(Date.now() + DAY).toISOString() }).expect(201);
    await collections().jobs.updateMany({}, { $set: { runAt: new Date() } });
    await collections().scheduledActions.updateMany({}, { $set: { at: new Date(Date.now() - 1000) } });
    await runDueJobs();
    const [n] = await list(as.author);
    expect(n).toMatchObject({ type: 'schedule_failed', entryId: id });
    expect(n!.text).toMatch(/^Scheduled publishing of “Half done” failed: .*body: Required/);
  });

  it('tells people they were added to a team or a project', async () => {
    const { team, project, as, list } = await setup();
    const newcomer = await createUser({ name: 'Nina New' });
    await as.owner.post(`/api/teams/${team._id}/members`, { userId: newcomer._id.toHexString() }).expect(201);
    await as.owner.post(`/api/projects/${project._id}/members`, { userId: newcomer._id.toHexString(), role: 'editor' }).expect(201);
    const nina = await person(newcomer);
    expect((await list(nina)).map(n => [n.type, n.text])).toEqual([
      ['added_to_project', 'Olive Owner added you to the project “Project”'],
      ['added_to_team', 'Olive Owner added you to the team “Team”'],
    ]);
  });
});

describe('reading notifications', () => {
  it('marks some or all as read, and lists only unread ones on request', async () => {
    const { as, create, move, list, unread } = await setup();
    await move(as.author, await create(as.author, 'One'), 'in_review');
    await move(as.author, await create(as.author, 'Two'), 'in_review');
    const [two, one] = await list(as.editor);
    expect((await as.editor.post('/api/notifications/read', { ids: [one!.id] }).expect(200)).body).toEqual({ marked: 1 });
    expect(await unread(as.editor)).toBe(1);
    expect((await list(as.editor, '?unread=true')).map(n => n.id)).toEqual([two!.id]);
    // Someone else's notification can't be marked.
    await as.owner.post('/api/notifications/read', { ids: [two!.id] }).expect(200);
    expect(await unread(as.editor)).toBe(1);
    await as.editor.post('/api/notifications/read', { all: true }).expect(200);
    expect(await unread(as.editor)).toBe(0);
    expect((await list(as.editor)).every(n => n.read)).toBe(true);
    expect((await as.editor.post('/api/notifications/read', {})).status).toBe(400);
  });

  it('hides notifications about a project the person can no longer see', async () => {
    const { users, project, as, create, move, list, unread } = await setup();
    await move(as.author, await create(as.author, 'Secret plan'), 'in_review');
    expect(await unread(as.editor)).toBe(1);
    await collections().projectMembers.deleteOne({ projectId: project._id, userId: users.editor._id });
    expect(await list(as.editor)).toEqual([]);
    expect(await unread(as.editor)).toBe(0);
  });

  it('needs a signed-in person', async () => {
    expect((await api().get('/api/notifications')).status).toBe(401);
  });
});

describe('notification settings', () => {
  it('turns off one kind of notification, keeping the others', async () => {
    const { as, create, move, list } = await setup();
    const res = await as.author.patch('/api/account/preferences', { notifications: { approved: false } }).expect(200);
    expect(res.body.notifications).toMatchObject({ approved: false, returned_to_draft: true, review_requested: true });
    const id = await create(as.author, 'Kickoff');
    await move(as.author, id, 'in_review');
    await move(as.editor, id, 'approved');
    await move(as.editor, id, 'draft');
    expect((await list(as.author)).map(n => n.type)).toEqual(['returned_to_draft']);
    expect((await as.author.patch('/api/account/preferences', { notifications: { nonsense: true } })).status).toBe(400);
  });
});

it('the daily clean-up deletes notifications after 90 days', async () => {
  const { as, create, move, list } = await setup();
  await move(as.author, await create(as.author, 'Kickoff'), 'in_review');
  await collections().notifications.updateMany({}, [{ $set: { createdAt: { $subtract: ['$createdAt', 89 * DAY] } } }]);
  expect((await runMaintenance()).notifications).toBe(0);
  await collections().notifications.updateMany({}, [{ $set: { createdAt: { $subtract: ['$createdAt', 2 * DAY] } } }]);
  expect((await runMaintenance()).notifications).toBe(3);
  expect(await list(as.editor)).toEqual([]);
});
