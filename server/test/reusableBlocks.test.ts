// Reusable blocks: versions, content types holding one version's fields, and updating
// them past several versions with the values of moved fields moving along, in entries,
// their history and their published copies.
import { describe, expect, it } from 'vitest';
import type { BlocksField, FieldDef } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

const text = (uid: string, displayName = uid): FieldDef => ({ uid, displayName, type: 'text' });
const v1: FieldDef[] = [text('caption', 'Caption'), text('credit', 'Credit')];
// Version 2 puts the caption in a new group; version 3 renames the group by moving it.
const v2: FieldDef[] = [{ uid: 'details', displayName: 'Details', type: 'group', fields: [text('caption', 'Caption')] }, text('credit', 'Credit')];
const v3: FieldDef[] = [{ uid: 'info', displayName: 'Info', type: 'group', fields: [text('caption', 'Caption')] }, text('credit', 'Credit')];

async function setup() {
  const owner = await createUser();
  const project = await createProject((await createTeam())._id, [[owner, 'owner']]);
  const cookie = await cookieFor(owner);
  const base = `/api/projects/${project._id}`;
  const as = {
    get: (p: string) => api().get(base + p).set('Cookie', cookie),
    post: (p: string, b: object = {}) => api().post(base + p).set('Cookie', cookie).send(b),
    put: (p: string, b: object) => api().put(base + p).set('Cookie', cookie).send(b),
  };
  await as.post('/reusable-blocks', { title: 'Media', fields: v1 }).expect(201);
  const schema: FieldDef[] = [
    { uid: 'title', displayName: 'Title', type: 'text', required: true },
    { uid: 'body', displayName: 'Body', type: 'blocks', blocks: [{ uid: 'media', displayName: 'Media', type: 'group', fields: [], source: { uid: 'media', version: 1 } }] },
  ];
  await as.post('/content-types', { title: 'Story', schema }).expect(201);
  return { as, project };
}

const blockOf = (ct: { schema: FieldDef[] }) => (ct.schema[1] as BlocksField).blocks[0]!;

describe('reusable blocks', () => {
  it('keeps every version, and the content type the one it was given', async () => {
    const { as } = await setup();
    await as.put('/reusable-blocks/media', { title: 'Media', fields: v2, version: 1, moves: [{ from: ['caption'], to: ['details', 'caption'] }] }).expect(200);
    const versions = await collections().reusableBlockVersions.find({ blockUid: 'media' }).sort({ version: 1 }).toArray();
    expect(versions.map(v => [v.version, v.fields.map(f => f.uid), v.moves])).toEqual([
      [1, ['caption', 'credit'], []],
      [2, ['details', 'credit'], [{ from: ['caption'], to: ['details', 'caption'] }]],
    ]);
    const ct = (await as.get('/content-types/story').expect(200)).body;
    expect(blockOf(ct)).toMatchObject({ fields: v1, source: { uid: 'media', version: 1 } });
  });

  it('moves values past several versions at once, everywhere the entry keeps them', async () => {
    const { as } = await setup();
    const entry = (await as.post('/entries', { contentType: 'story', fields: { title: 'Launch', body: [{ _block: 'media', caption: 'Office', credit: 'Ann' }] } }).expect(201)).body;
    await as.post(`/entries/${entry.id}/publish`, { environments: ['production'], version: entry.version }).expect(200);
    await as.put('/reusable-blocks/media', { title: 'Media', fields: v2, version: 1, moves: [{ from: ['caption'], to: ['details', 'caption'] }] }).expect(200);
    await as.put('/reusable-blocks/media', { title: 'Media', fields: v3, version: 2, moves: [{ from: ['details'], to: ['info'] }] }).expect(200);

    const res = await as.post('/reusable-blocks/media/apply', { contentTypes: ['story'] }).expect(200);
    expect(res.body).toEqual({ uid: 'media', version: 3, updated: [{ uid: 'story', title: 'Story', version: 2 }] });

    const moved = [{ _block: 'media', info: { caption: 'Office' }, credit: 'Ann' }];
    expect((await as.get(`/entries/${entry.id}`).expect(200)).body.fields.body).toEqual(moved);
    const published = await collections().publishedEntries.findOne({ entryId: (await collections().entries.findOne({ title: 'Launch' }))!._id });
    expect(published?.fields.body).toEqual(moved);
    expect(blockOf((await as.get('/content-types/story').expect(200)).body)).toMatchObject({ fields: v3, source: { uid: 'media', version: 3 } });
  });

  it('takes a later version in a content type save too, with the same moves', async () => {
    const { as } = await setup();
    const entry = (await as.post('/entries', { contentType: 'story', fields: { title: 'Launch', body: [{ _block: 'media', caption: 'Office' }] } }).expect(201)).body;
    await as.put('/reusable-blocks/media', { title: 'Media', fields: v2, version: 1, moves: [{ from: ['caption'], to: ['details', 'caption'] }] }).expect(200);
    const ct = (await as.get('/content-types/story').expect(200)).body;
    const schema = structuredClone(ct.schema);
    (schema[1] as BlocksField).blocks[0]!.source = { uid: 'media', version: 2 };
    await as.put('/content-types/story', { title: 'Story', titleField: 'title', schema, version: ct.version }).expect(200);
    expect((await as.get(`/entries/${entry.id}`).expect(200)).body.fields.body).toEqual([{ _block: 'media', details: { caption: 'Office' } }]);
  });

  it('reports a content type the new version would make invalid, and updates nothing', async () => {
    const { as } = await setup();
    // A version 2 that no block type can hold (saves refuse it, so it's put in directly).
    await as.put('/reusable-blocks/media', { title: 'Media', fields: v1, version: 1 }).expect(200);
    await collections().reusableBlockVersions.updateOne({ blockUid: 'media', version: 2 }, { $set: { fields: [{ uid: 'x', displayName: 'X', type: 'blocks', blocks: [] }] } });
    await collections().reusableBlocks.updateOne({ uid: 'media' }, { $set: { fields: [{ uid: 'x', displayName: 'X', type: 'blocks', blocks: [] }] as FieldDef[] } });
    const updates = (await as.get('/reusable-blocks/media/updates').expect(200)).body;
    expect(updates.contentTypes).toMatchObject([{ uid: 'story', changes: [], problem: expect.stringContaining('blocks field') }]);
    const res = await as.post('/reusable-blocks/media/apply', {}).expect(400);
    expect(res.body.details.code).toBe('invalid_update');
    expect((await as.get('/content-types/story').expect(200)).body.version).toBe(1);
  });

  it('refuses a content type that doesn’t use the block', async () => {
    const { as } = await setup();
    await as.post('/content-types', { title: 'Page' }).expect(201);
    const res = await as.post('/reusable-blocks/media/apply', { contentTypes: ['page'] }).expect(400);
    expect(res.body.details).toEqual({ code: 'not_used', contentType: 'page' });
  });

  it('keeps reusable blocks to their own project', async () => {
    const { project } = await setup();
    const other = await createUser();
    const elsewhere = await createProject((await createTeam())._id, [[other, 'owner']]);
    const cookie = await cookieFor(other);
    await api().get(`/api/projects/${elsewhere._id}/reusable-blocks/media`).set('Cookie', cookie).expect(404);
    const schema = [{ uid: 'title', displayName: 'Title', type: 'text', required: true },
      { uid: 'body', displayName: 'Body', type: 'blocks', blocks: [{ uid: 'media', displayName: 'Media', type: 'group', fields: [text('x')], source: { uid: 'media', version: 1 } }] }];
    const res = await api().post(`/api/projects/${elsewhere._id}/content-types`).set('Cookie', cookie).send({ title: 'Story', schema }).expect(400);
    expect(res.body.details.issues).toEqual([{ path: [1, 'blocks', 0, 'source'], message: 'There’s no version 1 of the reusable block "media"' }]);
    expect(await collections().reusableBlocks.countDocuments({ projectId: project._id })).toBe(1);
  });
});
