import { describe, expect, it } from 'vitest';
import { ObjectId } from 'mongodb';
import { BULK_LIMIT, type FieldDef } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'code', displayName: 'Code', type: 'text', unique: true },
  { uid: 'body', displayName: 'Body', type: 'multiline', required: true },
];

type Actor = Awaited<ReturnType<typeof actor>>;
async function actor(user: { _id: ObjectId }, base: string) {
  const cookie = await cookieFor(user);
  return {
    get: (path: string) => api().get(base + path).set('Cookie', cookie),
    post: (path: string, body: object = {}) => api().post(base + path).set('Cookie', cookie).send(body),
    del: (path: string) => api().delete(base + path).set('Cookie', cookie),
  };
}

async function setup() {
  const users = {
    owner: await createUser({ name: 'Olive Owner' }),
    contributor: await createUser({ name: 'Cora Contributor' }),
    editor: await createUser({ name: 'Eddie Editor' }),
    author: await createUser({ name: 'Ava Author' }),
  };
  const team = await createTeam();
  const project = await createProject(team._id, [
    [users.owner, 'owner'], [users.contributor, 'contributor'], [users.editor, 'editor'], [users.author, 'author'],
  ]);
  const base = `/api/projects/${project._id}`;
  const as = Object.fromEntries(await Promise.all(Object.entries(users).map(async ([k, u]) => [k, await actor(u, base)]))) as Record<keyof typeof users, Actor>;
  await as.owner.post('/content-types', { title: 'Brief', schema }).expect(201);
  const create = async (who: Actor, fields: object) => {
    const res = await who.post('/entries', { contentType: 'brief', fields });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };
  const bulk = (who: Actor, body: object) => who.post('/entries/bulk', body);
  return { as, users, project, create, bulk };
}

const stageOf = async (id: string) => (await collections().entries.findOne({ _id: new ObjectId(id) }))!.workflowStage;

describe('bulk actions on entries', () => {
  it('publishes each entry it can and says why it skipped the rest', async () => {
    const { as, create, bulk } = await setup();
    const a = await create(as.owner, { title: 'Alpha', body: 'Text' });
    const b = await create(as.owner, { title: 'Beta', body: 'Text' });
    const incomplete = await create(as.owner, { title: 'Gamma' });
    const missing = new ObjectId().toHexString();

    const res = await bulk(as.owner, { action: 'publish', entryIds: [a, b, incomplete, missing], environments: ['production'] });
    expect(res.status).toBe(200);
    expect(res.body.results).toEqual([
      { id: a, title: 'Alpha', ok: true },
      { id: b, title: 'Beta', ok: true },
      { id: incomplete, title: 'Gamma', ok: false, error: { code: 'invalid_entry', message: expect.stringContaining('body: Required') } },
      { id: missing, title: '', ok: false, error: { code: 'not_found', message: 'Entry not found' } },
    ]);
    const live = await collections().publishedEntries.find({ environment: 'production' }).toArray();
    expect(live.map(p => p.title).sort()).toEqual(['Alpha', 'Beta']);
  });

  it('checks each entry with the same rights as doing it one at a time', async () => {
    const { as, create, bulk } = await setup();
    const own = await create(as.author, { title: 'Mine', body: 'Text' });
    const other = await create(as.owner, { title: 'Theirs', body: 'Text' });

    const res = await bulk(as.author, { action: 'publish', entryIds: [own, other], environments: ['production'] });
    expect(res.body.results).toEqual([
      { id: own, title: 'Mine', ok: true },
      { id: other, title: 'Theirs', ok: false, error: { code: 'forbidden', message: 'You can’t publish this entry' } },
    ]);
  });

  it('moves entries through the workflow, validating each like a single move', async () => {
    const { as, create, bulk } = await setup();
    const a = await create(as.contributor, { title: 'Alpha', body: 'Text' });
    const b = await create(as.contributor, { title: 'Beta' });

    const submitted = await bulk(as.contributor, { action: 'workflow', to: 'in_review', entryIds: [a, b] });
    expect(submitted.body.results.map((r: { ok: boolean }) => r.ok)).toEqual([true, false]);
    expect(submitted.body.results[1].error.code).toBe('invalid_entry');
    expect(await stageOf(a)).toBe('in_review');

    const refused = await bulk(as.contributor, { action: 'workflow', to: 'approved', entryIds: [a] });
    expect(refused.body.results[0]).toMatchObject({ ok: false, error: { code: 'forbidden' } });

    await bulk(as.editor, { action: 'workflow', to: 'approved', entryIds: [a] }).expect(200);
    expect(await stageOf(a)).toBe('approved');
    const wrongStage = await bulk(as.editor, { action: 'workflow', to: 'approved', entryIds: [b] });
    expect(wrongStage.body.results[0]).toMatchObject({ ok: false, error: { code: 'invalid_move', message: "An entry can't move from draft to approved" } });

    await bulk(as.editor, { action: 'workflow', to: 'draft', entryIds: [a] }).expect(200);
    expect(await stageOf(a)).toBe('draft');
  });

  it('unpublishes, and skips entries that aren’t live there', async () => {
    const { as, create, bulk } = await setup();
    const a = await create(as.owner, { title: 'Alpha', body: 'Text' });
    const b = await create(as.owner, { title: 'Beta', body: 'Text' });
    await bulk(as.owner, { action: 'publish', entryIds: [a], environments: ['production', 'staging'] }).expect(200);

    const res = await bulk(as.owner, { action: 'unpublish', entryIds: [a, b], environments: ['production'] });
    expect(res.body.results).toEqual([
      { id: a, title: 'Alpha', ok: true },
      { id: b, title: 'Beta', ok: false, error: { code: 'not_published', message: 'It isn’t live in production' } },
    ]);
    expect((await collections().publishedEntries.find({}).toArray()).map(p => p.environment)).toEqual(['staging']);
  });

  it('schedules publishing for later, one action per entry and environment', async () => {
    const { as, create, bulk } = await setup();
    const a = await create(as.owner, { title: 'Alpha', body: 'Text' });
    const b = await create(as.owner, { title: 'Beta', body: 'Text' });
    const at = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();

    const res = await bulk(as.owner, { action: 'publish', entryIds: [a, b], environments: ['production', 'staging'], at });
    expect(res.body.results.every((r: { ok: boolean }) => r.ok)).toBe(true);
    expect(await collections().scheduledActions.countDocuments({ status: 'scheduled' })).toBe(4);
    expect(await collections().publishedEntries.countDocuments({})).toBe(0);

    const past = await bulk(as.owner, { action: 'publish', entryIds: [a], environments: ['production'], at: new Date(Date.now() - 1000).toISOString() });
    expect(past.status).toBe(400);
    expect(past.body.error).toBe('Pick a time in the future');
  });

  it('moves entries to the Trash, restores them and deletes them forever', async () => {
    const { as, create, bulk } = await setup();
    const a = await create(as.contributor, { title: 'Alpha' });
    const b = await create(as.owner, { title: 'Beta' });

    const trashed = await bulk(as.contributor, { action: 'trash', entryIds: [a, b] });
    expect(trashed.body.results).toEqual([
      { id: a, title: 'Alpha', ok: true },
      { id: b, title: 'Beta', ok: false, error: { code: 'forbidden', message: 'You can’t delete this entry' } },
    ]);
    await bulk(as.owner, { action: 'trash', entryIds: [b] }).expect(200);
    expect((await as.owner.get('/trash')).body.total).toBe(2);

    // Restoring and deleting forever only apply to entries in the Trash.
    const live = await create(as.owner, { title: 'Live' });
    const restored = await bulk(as.contributor, { action: 'restore', entryIds: [a, b, live] });
    expect(restored.body.results).toEqual([
      { id: a, title: 'Alpha', ok: true },
      { id: b, title: 'Beta', ok: false, error: { code: 'forbidden', message: 'You can’t restore this entry' } },
      { id: live, title: '', ok: false, error: { code: 'not_found', message: 'That entry isn’t in the Trash' } },
    ]);
    expect(await stageOf(a)).toBe('draft');

    const refused = await bulk(as.contributor, { action: 'delete_forever', entryIds: [b] });
    expect(refused.body.results[0]).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    const deleted = await bulk(as.editor, { action: 'delete_forever', entryIds: [b] });
    expect(deleted.body.results[0]).toMatchObject({ ok: true });
    expect(await collections().entries.countDocuments({ _id: new ObjectId(b) })).toBe(0);
  });

  it('says which entries couldn’t be restored because another entry took a unique value', async () => {
    const { as, create, bulk } = await setup();
    const a = await create(as.owner, { title: 'Alpha', code: 'A-1' });
    await bulk(as.owner, { action: 'trash', entryIds: [a] }).expect(200);
    await create(as.owner, { title: 'Alpha again', code: 'a-1' });

    const res = await bulk(as.owner, { action: 'restore', entryIds: [a] });
    expect(res.body.results[0]).toMatchObject({ id: a, ok: false, error: { code: 'unique_conflict' } });
    expect(res.body.results[0].error.message).toContain('Alpha again');
  });

  it('audits and sends webhooks per entry, marking the audit records as bulk', async () => {
    const { as, project, create, bulk } = await setup();
    await as.owner.post('/webhooks', { name: 'Site', url: 'https://hooks.example.com/opencms', events: ['entry.published'] }).expect(201);
    const a = await create(as.owner, { title: 'Alpha', body: 'Text' });
    const b = await create(as.owner, { title: 'Beta', body: 'Text' });

    await bulk(as.owner, { action: 'publish', entryIds: [a, b], environments: ['production'] }).expect(200);
    await bulk(as.owner, { action: 'workflow', to: 'in_review', entryIds: [a] }).expect(200);
    await bulk(as.owner, { action: 'trash', entryIds: [b] }).expect(200);

    const audit = await collections().auditLog.find({ projectId: project._id, action: { $in: ['entry.published', 'entry.workflow_changed', 'entry.trashed'] } }).toArray();
    expect(audit).toHaveLength(4);
    expect(audit.every(r => (r.details as { bulk?: boolean }).bulk === true)).toBe(true);
    expect(await collections().webhookDeliveries.countDocuments({ event: 'entry.published' })).toBe(2);

    // One at a time, the audit record doesn't say bulk.
    await as.owner.post(`/entries/${a}/workflow`, { to: 'approved', version: 2 }).expect(200);
    const single = await collections().auditLog.findOne({ action: 'entry.workflow_changed', 'details.to': 'approved' });
    expect(single!.details).not.toHaveProperty('bulk');
  });

  it('refuses requests that don’t say enough, or name too many entries', async () => {
    const { as, create, bulk } = await setup();
    const a = await create(as.owner, { title: 'Alpha', body: 'Text' });

    const noEnv = await bulk(as.owner, { action: 'publish', entryIds: [a] });
    expect(noEnv.status).toBe(400);
    expect(noEnv.body.error).toBe('Choose the environments to publish to');
    const badEnv = await bulk(as.owner, { action: 'publish', entryIds: [a], environments: ['moon'] });
    expect(badEnv.status).toBe(400);
    expect(badEnv.body.error).toBe('No such environment: moon');
    expect((await bulk(as.owner, { action: 'workflow', entryIds: [a] })).status).toBe(400);
    expect((await bulk(as.owner, { action: 'trash', entryIds: [] })).status).toBe(400);
    const tooMany = Array.from({ length: BULK_LIMIT + 1 }, () => new ObjectId().toHexString());
    expect((await bulk(as.owner, { action: 'trash', entryIds: tooMany })).status).toBe(400);
    expect(await stageOf(a)).toBe('draft');
  });

  it('is only for people who can read the project’s entries', async () => {
    const { create, as, project } = await setup();
    const a = await create(as.owner, { title: 'Alpha', body: 'Text' });
    const outsider = await actor(await createUser({ name: 'Otto Outsider' }), `/api/projects/${project._id}`);
    expect((await outsider.post('/entries/bulk', { action: 'trash', entryIds: [a] })).status).toBe(404);
  });
});
