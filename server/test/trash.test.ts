import { describe, expect, it } from 'vitest';
import { ObjectId } from 'mongodb';
import { TRASH_RETENTION_DAYS, type FieldDef } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { runDueJobs } from '../src/services/jobs';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

const DAY = 24 * 60 * 60 * 1000;

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'related', displayName: 'Related', type: 'reference', refTo: ['brief'] },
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
    contributor: await createUser({ name: 'Cora Contributor' }),
    contributor2: await createUser({ name: 'Carl Contributor' }),
    editor: await createUser({ name: 'Eddie Editor' }),
    subscriber: await createUser({ name: 'Sam Subscriber' }),
  };
  const team = await createTeam();
  const project = await createProject(team._id, [
    [users.owner, 'owner'], [users.contributor, 'contributor'], [users.contributor2, 'contributor'],
    [users.editor, 'editor'], [users.subscriber, 'subscriber'],
  ]);
  const base = `/api/projects/${project._id}`;
  const as = Object.fromEntries(await Promise.all(Object.entries(users).map(async ([k, u]) => [k, await actor(u, base)]))) as Record<keyof typeof users, Actor>;
  await as.owner.post('/content-types', { title: 'Brief', schema }).expect(201);
  const create = async (who: Actor, fields: object) => {
    const res = await who.post('/entries', { contentType: 'brief', fields });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };
  return { as, users, project, create };
}

// Time passes: everything trashed, and every job queued, happened `days` earlier.
async function daysPass(days: number) {
  const { entries, jobs } = collections();
  for (const e of await entries.find({ deletedAt: { $exists: true } }).toArray()) {
    await entries.updateOne({ _id: e._id }, { $set: { deletedAt: new Date(e.deletedAt!.getTime() - days * DAY) } });
  }
  for (const j of await jobs.find({ status: 'queued' }).toArray()) {
    await jobs.updateOne({ _id: j._id }, { $set: { runAt: new Date(j.runAt.getTime() - days * DAY) } });
  }
}

describe('deleting an entry', () => {
  it('moves it to the Trash, keeping its history, and leaves it out of the entries list', async () => {
    const { as, create } = await setup();
    const id = await create(as.contributor, { title: 'Kickoff' });
    await create(as.contributor, { title: 'Wrap-up' });

    const before = Date.now();
    await as.contributor.del(`/entries/${id}`).expect(204);

    expect((await as.contributor.get(`/entries/${id}`)).status).toBe(404);
    expect((await as.contributor.get(`/entries/${id}/versions`)).status).toBe(404);
    const list = (await as.contributor.get('/entries')).body;
    expect(list.items.map((e: { title: string }) => e.title)).toEqual(['Wrap-up']);
    expect(list.total).toBe(1);
    expect((await as.contributor.get('/entries?q=kick')).body.total).toBe(0);
    expect((await as.contributor.get(`/entries?ids=${id}`)).body.total).toBe(0);
    expect(await collections().entryVersions.countDocuments({ entryId: new ObjectId(id) })).toBe(1);

    const trash = (await as.contributor.get('/trash')).body;
    expect(trash).toMatchObject({ total: 1, retentionDays: TRASH_RETENTION_DAYS, canEmpty: false });
    const [item] = trash.items;
    expect(item).toMatchObject({
      id, title: 'Kickoff', contentType: { uid: 'brief', title: 'Brief' }, deletedBy: { name: 'Cora Contributor' },
      canRestore: true, canDeleteForever: false,
    });
    const deletedAt = new Date(item.deletedAt).getTime();
    expect(deletedAt).toBeGreaterThanOrEqual(before - 1000);
    expect(new Date(item.purgeAt).getTime()).toBe(deletedAt + TRASH_RETENTION_DAYS * DAY);
  });

  it('takes it off every environment', async () => {
    const { as, create } = await setup();
    const id = await create(as.owner, { title: 'Mug' });
    await as.owner.post(`/entries/${id}/publish`, { environments: ['production', 'staging'], version: 1 }).expect(200);

    await as.owner.del(`/entries/${id}`).expect(204);
    expect(await collections().publishedEntries.countDocuments({})).toBe(0);
  });

  it('can only be done once', async () => {
    const { as, create } = await setup();
    const id = await create(as.owner, { title: 'Mug' });
    await as.owner.del(`/entries/${id}`).expect(204);
    expect((await as.owner.del(`/entries/${id}`)).status).toBe(404);
  });

  it('makes links to it show as missing until it is restored', async () => {
    const { as, create } = await setup();
    const target = await create(as.owner, { title: 'Target' });
    const linking = await create(as.owner, { title: 'Linking', related: target });
    expect((await as.owner.get(`/entries/${linking}`)).body.referenced).toHaveProperty(target);

    await as.owner.del(`/entries/${target}`).expect(204);
    expect((await as.owner.get(`/entries/${linking}`)).body.referenced).toEqual({});
    const added = await as.owner.post('/entries', { contentType: 'brief', fields: { title: 'New', related: target } });
    expect(added.status).toBe(400);
    expect(added.body.details.errors).toEqual({ related: 'That entry no longer exists' });

    await as.owner.post(`/entries/${target}/restore`).expect(200);
    expect((await as.owner.get(`/entries/${linking}`)).body.referenced).toHaveProperty(target);
  });

  it('leaves it out of spreadsheets', async () => {
    const { as, create } = await setup();
    const id = await create(as.owner, { title: 'Mug' });
    await as.owner.del(`/entries/${id}`).expect(204);
    const res = await as.owner.post('/entries/spreadsheet', { contentType: 'brief', entryIds: [id] });
    expect(res.status).toBe(400);
    expect(res.body.details.code).toBe('entries_not_found');
  });
});

describe('restoring an entry from the Trash', () => {
  it('brings it back as a draft with its history, without publishing it again', async () => {
    const { as, create } = await setup();
    const id = await create(as.owner, { title: 'Mug' });
    await as.owner.put(`/entries/${id}`, { fields: { title: 'Mug v2' }, version: 1 }).expect(200);
    await as.owner.post(`/entries/${id}/workflow`, { to: 'in_review', version: 2 }).expect(200);
    await as.owner.post(`/entries/${id}/workflow`, { to: 'approved', version: 3 }).expect(200);
    await as.owner.post(`/entries/${id}/publish`, { environments: ['production'], version: 4 }).expect(200);
    await as.owner.del(`/entries/${id}`).expect(204);

    const res = await as.owner.post(`/entries/${id}/restore`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id, title: 'Mug v2', workflowStage: 'draft', published: [] });

    const history = (await as.owner.get(`/entries/${id}/versions`)).body as { reason: string; workflowStage: string }[];
    expect(history.map(v => v.reason)).toEqual(['restored_from_trash', 'workflow', 'workflow', 'updated', 'created']);
    expect(history[0]!.workflowStage).toBe('draft');
    expect((await as.owner.get('/trash')).body.total).toBe(0);
    expect(await collections().publishedEntries.countDocuments({})).toBe(0);
  });

  it('is refused for entries that aren\'t in the Trash', async () => {
    const { as, create } = await setup();
    const id = await create(as.owner, { title: 'Mug' });
    expect((await as.owner.post(`/entries/${id}/restore`)).status).toBe(404);
  });

  it('follows the rights to delete it: contributors their own, editors anyone\'s', async () => {
    const { as, create } = await setup();
    const mine = await create(as.contributor, { title: 'Mine' });
    await as.contributor.del(`/entries/${mine}`).expect(204);

    expect((await as.contributor2.post(`/entries/${mine}/restore`)).status).toBe(403);
    expect((await as.subscriber.post(`/entries/${mine}/restore`)).status).toBe(403);
    const seen = (await as.contributor2.get('/trash')).body.items[0];
    expect(seen).toMatchObject({ canRestore: false, canDeleteForever: false });
    await as.contributor.post(`/entries/${mine}/restore`).expect(200);

    await as.contributor.del(`/entries/${mine}`).expect(204);
    await as.editor.post(`/entries/${mine}/restore`).expect(200);
  });
});

describe('deleting an entry forever', () => {
  it('removes it and its history, and needs the right to delete anyone\'s entries', async () => {
    const { as, create } = await setup();
    const id = await create(as.contributor, { title: 'Kickoff' });
    await as.contributor.del(`/entries/${id}`).expect(204);

    expect((await as.contributor.del(`/trash/${id}`)).status).toBe(403);
    expect((await as.editor.get('/trash')).body.items[0]).toMatchObject({ canRestore: true, canDeleteForever: true });
    await as.editor.del(`/trash/${id}`).expect(204);

    expect(await collections().entries.countDocuments({})).toBe(0);
    expect(await collections().entryVersions.countDocuments({})).toBe(0);
    expect((await as.editor.post(`/entries/${id}/restore`)).status).toBe(404);
    expect((await as.editor.del(`/trash/${id}`)).status).toBe(404);
  });

  it('only works on entries in the Trash', async () => {
    const { as, create } = await setup();
    const id = await create(as.owner, { title: 'Live' });
    expect((await as.owner.del(`/trash/${id}`)).status).toBe(404);
    expect(await collections().entries.countDocuments({})).toBe(1);
  });

  it('is audited, as are trashing and restoring', async () => {
    const { as, project, create } = await setup();
    const id = await create(as.owner, { title: 'Mug' });
    await as.owner.del(`/entries/${id}`).expect(204);
    await as.owner.post(`/entries/${id}/restore`).expect(200);
    await as.owner.del(`/entries/${id}`).expect(204);
    await as.owner.del(`/trash/${id}`).expect(204);

    const actions = (await collections().auditLog.find({ projectId: project._id, 'target.type': 'entry' }).sort({ _id: 1 }).toArray()).map(a => a.action);
    expect(actions).toEqual(['entry.created', 'entry.trashed', 'entry.restored_from_trash', 'entry.trashed', 'entry.deleted']);
  });
});

describe('emptying the Trash', () => {
  it('deletes every entry in it forever', async () => {
    const { as, create } = await setup();
    const live = await create(as.owner, { title: 'Live' });
    for (const title of ['A', 'B']) await as.owner.del(`/entries/${await create(as.contributor, { title })}`).expect(204);

    expect((await as.contributor.del('/trash')).status).toBe(403);
    expect((await as.editor.get('/trash')).body.canEmpty).toBe(true);
    const res = await as.editor.del('/trash');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ deleted: 2 });
    expect((await collections().entries.find({}).toArray()).map(e => e._id.toHexString())).toEqual([live]);
    expect(await collections().entryVersions.countDocuments({})).toBe(1);
  });

  it('leaves the entries of content types the role is limited away from', async () => {
    const { as, users, project, create } = await setup();
    await as.owner.post('/content-types', { title: 'Note', schema: [schema[0]] }).expect(201);
    const note = (await as.owner.post('/entries', { contentType: 'note', fields: { title: 'N' } })).body.id as string;
    await as.owner.del(`/entries/${note}`).expect(204);
    await as.owner.del(`/entries/${await create(as.owner, { title: 'B' })}`).expect(204);
    await collections().projects.updateOne({ _id: project._id }, { $set: { 'roleOverrides.editor': { grant: [], revoke: [], contentTypes: ['brief'] } } });
    void users;

    expect((await as.editor.del('/trash')).body).toEqual({ deleted: 1 });
    expect((await as.owner.get('/trash')).body.items.map((i: { title: string }) => i.title)).toEqual(['N']);
  });
});

describe('the Trash empties itself', () => {
  it(`after ${TRASH_RETENTION_DAYS} days, and not before`, async () => {
    const { as, create } = await setup();
    const id = await create(as.owner, { title: 'Old' });
    await as.owner.del(`/entries/${id}`).expect(204);

    await daysPass(TRASH_RETENTION_DAYS - 1);
    await runDueJobs();
    expect((await as.owner.get('/trash')).body.total).toBe(1);

    await daysPass(1);
    await runDueJobs();
    expect((await as.owner.get('/trash')).body.total).toBe(0);
    expect(await collections().entries.countDocuments({})).toBe(0);
    expect(await collections().entryVersions.countDocuments({})).toBe(0);
    const audit = await collections().auditLog.findOne({ action: 'entry.purged' });
    expect(audit).toMatchObject({ details: { title: 'Old' } });
  });

  it('keeps an entry that was restored meanwhile', async () => {
    const { as, create } = await setup();
    const id = await create(as.owner, { title: 'Back' });
    await as.owner.del(`/entries/${id}`).expect(204);
    await as.owner.post(`/entries/${id}/restore`).expect(200);

    await daysPass(TRASH_RETENTION_DAYS);
    await runDueJobs();
    expect((await as.owner.get(`/entries/${id}`)).status).toBe(200);
  });
});

describe('content types with entries in the Trash', () => {
  it('still can\'t be deleted, and say how many are in the Trash', async () => {
    const { as, create } = await setup();
    const id = await create(as.owner, { title: 'Mug' });
    await as.owner.del(`/entries/${id}`).expect(204);

    const list = (await as.owner.get('/content-types')).body;
    expect(list[0]).toMatchObject({ uid: 'brief', entryCount: 0 });
    const res = await as.owner.del('/content-types/brief');
    expect(res.status).toBe(409);
    expect(res.body.details).toEqual({ code: 'has_entries', entryCount: 1, trashedCount: 1 });
    expect(res.body.error).toMatch(/in the Trash/);

    await as.owner.del(`/trash/${id}`).expect(204);
    await as.owner.del('/content-types/brief').expect(204);
  });
});
