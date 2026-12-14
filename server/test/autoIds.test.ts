// Auto IDs: the server numbers the items of a list with an Auto ID field on every save path
// (create, save, import), keeps the IDs items already have, never gives a number out twice
// (or recounts on removal when the list asks for it), checks Parent IDs and writes Child IDs.
// Content type saves number existing items, and prefix or digits changes rewrite existing IDs.
import { describe, expect, it } from 'vitest';
import { ObjectId } from 'mongodb';
import type { FieldDef } from '@opencms/shared';
import { tableToSpreadsheet } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

const title: FieldDef = { uid: 'title', displayName: 'Title', type: 'text', required: true };
const name: FieldDef = { uid: 'name', displayName: 'Name', type: 'text' };
const tasks = (options: object = { prefix: 'CAD-' }, withLinks = true) => ({
  uid: 'tasks', displayName: 'Tasks', type: 'group', multiple: true, fields: [
    { uid: 'id', displayName: 'ID', type: 'auto_id', options },
    ...(withLinks ? [{ uid: 'parent', displayName: 'Parent', type: 'parent_id' }, { uid: 'children', displayName: 'Children', type: 'child_ids' }] : []),
    name,
  ],
}) as unknown as FieldDef;
const plain = { uid: 'tasks', displayName: 'Tasks', type: 'group', multiple: true, fields: [name] } as FieldDef;

type Entry = { id: string; version: number; fields: { tasks: Record<string, unknown>[] }; idCounters?: Record<string, number>; workflowStage: string };

async function setup(schema: FieldDef[] = [title, tasks()]) {
  const owner = await createUser();
  const subscriber = await createUser();
  const project = await createProject((await createTeam())._id, [[owner, 'owner'], [subscriber, 'subscriber']]);
  const base = `/api/projects/${project._id}`;
  const client = (cookie: string) => ({
    get: (p: string) => api().get(base + p).set('Cookie', cookie),
    post: (p: string, b: object = {}) => api().post(base + p).set('Cookie', cookie).send(b),
    put: (p: string, b: object) => api().put(base + p).set('Cookie', cookie).send(b),
    upload: (p: string, data: Buffer, filename: string) =>
      api().post(base + p).set('Cookie', cookie).set('Content-Type', 'application/octet-stream').set('X-Filename', encodeURIComponent(filename)).send(data),
  });
  const as = client(await cookieFor(owner));
  const reader = client(await cookieFor(subscriber));
  await as.post('/content-types', { title: 'Plan', schema }).expect(201);
  const create = (fields: object) => as.post('/entries', { contentType: 'plan', fields });
  const created = async (fields: object) => (await create(fields).expect(201)).body as Entry;
  const save = (e: { id: string; version: number }, fields: object) => as.put(`/entries/${e.id}`, { fields, version: e.version });
  const saved = async (e: { id: string; version: number }, fields: object) => (await save(e, fields).expect(200)).body as Entry;
  const recount = (e: { id: string; version: number }, body: object = {}) => as.post(`/entries/${e.id}/recount-ids`, { field: 'tasks', version: e.version, ...body });
  let ctVersion = 1;
  const saveType = async (next: FieldDef[], extra: object = {}) => {
    const res = await as.put('/content-types/plan', { title: 'Plan', titleField: 'title', schema: next, version: ctVersion, ...extra });
    if (res.status === 200) ctVersion = res.body.version;
    return res;
  };
  return { as, reader, create, created, save, saved, recount, saveType };
}

const ids = (e: Entry) => e.fields.tasks.map(t => t.id);

describe('numbering items as entries are saved', () => {
  it('numbers the items of a new entry in list order and remembers the highest number', async () => {
    const { created } = await setup();
    const e = await created({ title: 'Harbor', tasks: [{ name: 'Dig' }, { id: null, name: 'Pour' }, { id: '', name: 'Paint' }] });
    expect(e.fields.tasks).toEqual([
      { id: 'CAD-1', parent: null, children: [], name: 'Dig' },
      { id: 'CAD-2', parent: null, children: [], name: 'Pour' },
      { id: 'CAD-3', parent: null, children: [], name: 'Paint' },
    ]);
    expect(e.idCounters).toEqual({ tasks: 3 });
  });

  it('keeps well-formed IDs it’s given and goes on after the highest', async () => {
    const { created } = await setup();
    const e = await created({ title: 'Harbor', tasks: [{ id: 'CAD-7', name: 'Dig' }, { name: 'Pour' }] });
    expect(ids(e)).toEqual(['CAD-7', 'CAD-8']);
    expect(e.idCounters).toEqual({ tasks: 8 });
  });

  it('numbers items added later and never gives out a removed item’s number again', async () => {
    const { created, saved } = await setup();
    const e = await created({ title: 'Harbor', tasks: [{ name: 'A' }, { name: 'B' }, { name: 'C' }] });
    const fewer = await saved(e, { title: 'Harbor', tasks: e.fields.tasks.slice(0, 2) });
    expect(ids(fewer)).toEqual(['CAD-1', 'CAD-2']);
    expect(fewer.idCounters).toEqual({ tasks: 3 });
    const more = await saved(fewer, { title: 'Harbor', tasks: [...fewer.fields.tasks, { name: 'D' }] });
    expect(ids(more)).toEqual(['CAD-1', 'CAD-2', 'CAD-4']);
    expect(more.idCounters).toEqual({ tasks: 4 });
  });

  it('numbers each entry’s list on its own, from the start number', async () => {
    const { created } = await setup([title, tasks({ prefix: 'CAD-', digits: 3, start: 100 })]);
    expect(ids(await created({ title: 'A', tasks: [{ name: 'x' }] }))).toEqual(['CAD-100']);
    expect(ids(await created({ title: 'B', tasks: [{ name: 'y' }, { name: 'z' }] }))).toEqual(['CAD-100', 'CAD-101']);
  });

  it('refuses IDs without the list’s prefix and IDs two items share', async () => {
    const { create } = await setup();
    const res = await create({ title: 'Harbor', tasks: [{ id: 'CAD-1', name: 'a' }, { id: 'X-2', name: 'b' }, { id: 'CAD-1', name: 'c' }] });
    expect(res.status).toBe(400);
    expect(res.body.details).toEqual({ code: 'invalid_entry', errors: {
      'tasks.1.id': 'Should look like CAD-1',
      'tasks.2.id': 'Already used by item 1',
    } });
  });

  it('checks Parent IDs and writes each item’s Child IDs', async () => {
    const { create, created } = await setup();
    const e = await created({ title: 'Harbor', tasks: [
      { id: 'CAD-1', name: 'Site' },
      { id: 'CAD-2', parent: 'CAD-1', children: ['CAD-9'], name: 'Dig' },
      { parent: 'CAD-1', name: 'Pour' },
    ] });
    expect(e.fields.tasks).toEqual([
      { id: 'CAD-1', parent: null, children: ['CAD-2', 'CAD-3'], name: 'Site' },
      { id: 'CAD-2', parent: 'CAD-1', children: [], name: 'Dig' },
      { id: 'CAD-3', parent: 'CAD-1', children: [], name: 'Pour' },
    ]);
    const res = await create({ title: 'Loops', tasks: [
      { id: 'CAD-1', parent: 'CAD-2', name: 'a' },
      { id: 'CAD-2', parent: 'CAD-1', name: 'b' },
      { id: 'CAD-3', parent: 'CAD-3', name: 'c' },
      { id: 'CAD-4', parent: 'CAD-8', name: 'd' },
    ] });
    expect(res.status).toBe(400);
    expect(res.body.details.errors).toEqual({
      'tasks.0.parent': 'This makes a loop: CAD-1 → CAD-2 → CAD-1',
      'tasks.1.parent': 'This makes a loop: CAD-2 → CAD-1 → CAD-2',
      'tasks.2.parent': 'An item can’t be its own parent',
      'tasks.3.parent': 'No item has the ID CAD-8',
    });
  });

  it('closes gaps on every save when the list recounts automatically, updating parents and children', async () => {
    const { created, saved } = await setup([title, tasks({ prefix: 'CAD-', recount: 'on_remove' })]);
    const e = await created({ title: 'Harbor', tasks: [{ name: 'A' }, { name: 'B' }, { parent: 'CAD-1', name: 'C' }, { parent: 'CAD-3', name: 'D' }] });
    const after = await saved(e, { title: 'Harbor', tasks: [e.fields.tasks[0], e.fields.tasks[2], e.fields.tasks[3], { name: 'E' }] });
    expect(after.fields.tasks).toEqual([
      { id: 'CAD-1', parent: null, children: ['CAD-2'], name: 'A' },
      { id: 'CAD-2', parent: 'CAD-1', children: ['CAD-3'], name: 'C' },
      { id: 'CAD-3', parent: 'CAD-2', children: [], name: 'D' },
      { id: 'CAD-4', parent: null, children: [], name: 'E' },
    ]);
    expect(after.idCounters).toEqual({ tasks: 4 });
  });

  it('numbers items of imported rows, keeping the IDs a spreadsheet gives', async () => {
    const { as } = await setup();
    const csv = Buffer.from(tableToSpreadsheet({ header: ['Title', 'Tasks › ID', 'Tasks › Name'], rows: [
      ['Harbor', 'CAD-7\n', 'Dig\nPour'],
    ] }, 'csv', 'Plans'));
    const result = (await as.upload('/entries/import?contentType=plan', csv, 'plans.csv').expect(200)).body;
    expect(result).toMatchObject({ created: 1, skipped: 0 });
    const e = (await as.get(`/entries/${result.rows[0].id}`).expect(200)).body as Entry;
    expect(ids(e)).toEqual(['CAD-7', 'CAD-8']);
    expect(e.idCounters).toEqual({ tasks: 8 });
  });
});

describe('recounting a list on request', () => {
  const items = [{ id: 'CAD-2', name: 'a' }, { id: 'CAD-5', parent: 'CAD-2', name: 'b' }, { id: 'CAD-4', name: 'c' }];

  it('closes gaps keeping the IDs in order, resets the counter and records it in the history', async () => {
    const { as, created, recount } = await setup();
    const e = await created({ title: 'Harbor', tasks: items });
    const res = await recount(e, { mode: 'gaps' });
    expect(res.status).toBe(200);
    expect(res.body.fields.tasks).toEqual([
      { id: 'CAD-1', parent: null, children: ['CAD-3'], name: 'a' },
      { id: 'CAD-3', parent: 'CAD-1', children: [], name: 'b' },
      { id: 'CAD-2', parent: null, children: [], name: 'c' },
    ]);
    expect(res.body.idCounters).toEqual({ tasks: 3 });
    expect(res.body.version).toBe(e.version + 1);
    expect((await as.get(`/entries/${e.id}/versions`)).body[0]).toMatchObject({ version: e.version + 1, reason: 'ids_recounted' });
  });

  it('numbers the items by their place in the list', async () => {
    const { created, recount } = await setup();
    const e = await created({ title: 'Harbor', tasks: items });
    expect((await recount(e, { mode: 'order' }).expect(200)).body.fields.tasks.map((t: { id: string; parent: string | null }) => [t.id, t.parent]))
      .toEqual([['CAD-1', null], ['CAD-2', 'CAD-1'], ['CAD-3', null]]);
  });

  it('needs the right to edit the entry and its current version, and returns an approved entry to draft', async () => {
    const { as, reader, created, recount } = await setup();
    const e = await created({ title: 'Harbor', tasks: items });
    expect((await reader.post(`/entries/${e.id}/recount-ids`, { field: 'tasks', mode: 'gaps', version: e.version })).status).toBe(403);
    expect((await recount({ ...e, version: e.version - 1 }, { mode: 'gaps' })).body.details).toMatchObject({ code: 'stale_version' });
    expect((await recount(e, { field: 'title', mode: 'gaps' })).status).toBe(400);

    const review = (await as.post(`/entries/${e.id}/workflow`, { to: 'in_review', version: e.version }).expect(200)).body;
    const approved = (await as.post(`/entries/${e.id}/workflow`, { to: 'approved', version: review.version }).expect(200)).body;
    const res = await recount(approved, { mode: 'order' });
    expect(res.body.workflowStage).toBe('draft');
  });
});

describe('content type saves', () => {
  it('number every entry’s existing items when an Auto ID is added, published copies too', async () => {
    const { as, created, saveType } = await setup([title, plain]);
    const e = await created({ title: 'Harbor', tasks: [{ name: 'Dig' }, { name: 'Pour' }] });
    await as.post(`/entries/${e.id}/publish`, { environments: ['production'], version: e.version }).expect(200);

    expect((await saveType([title, tasks({ prefix: 'CAD-', digits: 3 }, false)])).status).toBe(200);
    const after = (await as.get(`/entries/${e.id}`)).body as Entry;
    expect(after.fields.tasks).toEqual([{ id: 'CAD-001', name: 'Dig' }, { id: 'CAD-002', name: 'Pour' }]);
    expect(after.idCounters).toEqual({ tasks: 2 });
    expect(after.version).toBe(e.version + 1);
    expect((await as.get(`/entries/${e.id}/versions`)).body[0]).toMatchObject({ reason: 'ids_assigned' });
    const copy = await collections().publishedEntries.findOne({ entryId: new ObjectId(e.id), environment: 'production' });
    expect((copy!.fields as Entry['fields']).tasks.map(t => t.id)).toEqual(['CAD-001', 'CAD-002']);
  });

  it('ask before changing the prefix or digits, then rewrite existing IDs and the Parent and Child IDs', async () => {
    const { as, created, saveType } = await setup();
    const e = await created({ title: 'Harbor', tasks: [{ name: 'Site' }, { parent: 'CAD-1', name: 'Dig' }] });

    const asked = await saveType([title, tasks({ prefix: 'T-', digits: 2 })]);
    expect(asked.status).toBe(409);
    expect(asked.body.details.code).toBe('breaking_changes');
    expect(asked.body.details.changes).toEqual(expect.arrayContaining([expect.objectContaining({ breaking: true })]));

    expect((await saveType([title, tasks({ prefix: 'T-', digits: 2 })], { acknowledgeBreakingChanges: true })).status).toBe(200);
    const after = (await as.get(`/entries/${e.id}`)).body as Entry;
    expect(after.fields.tasks).toEqual([
      { id: 'T-01', parent: null, children: ['T-02'], name: 'Site' },
      { id: 'T-02', parent: 'T-01', children: [], name: 'Dig' },
    ]);
  });

  it('ask before changing the start number too', async () => {
    const { created, saveType } = await setup();
    await created({ title: 'Harbor', tasks: [{ name: 'Site' }] });
    expect((await saveType([title, tasks({ prefix: 'CAD-', start: 10 })])).body.details?.code).toBe('breaking_changes');
  });
});

describe('delivery', () => {
  it('returns the IDs and finds entries by an item’s ID or Parent ID', async () => {
    const { as, created } = await setup();
    const e = await created({ title: 'Harbor', tasks: [{ name: 'Site' }, { parent: 'CAD-1', name: 'Dig' }] });
    await created({ title: 'Other', tasks: [{ name: 'x' }] });
    await as.post(`/entries/${e.id}/publish`, { environments: ['production'], version: e.version }).expect(200);
    const token = (await as.post('/tokens', { name: 'Website', environment: 'production' }).expect(201)).body.token as string;
    const delivery = (path: string) => api().get(`/v1/delivery${path}`).set('Authorization', `Bearer ${token}`);

    const one = (await delivery(`/content-types/plan/entries/${e.id}`).expect(200)).body.entry;
    expect(one.fields.tasks).toEqual([
      { id: 'CAD-1', parent: null, children: ['CAD-2'], name: 'Site' },
      { id: 'CAD-2', parent: 'CAD-1', children: [], name: 'Dig' },
    ]);
    const where = (w: object) => delivery(`/content-types/plan/entries?where=${encodeURIComponent(JSON.stringify(w))}`);
    expect((await where({ 'tasks.id': 'CAD-2' }).expect(200)).body.entries.map((x: { title: string }) => x.title)).toEqual(['Harbor']);
    expect((await where({ 'tasks.parent': { $in: ['CAD-1', 'CAD-9'] } }).expect(200)).body.entries).toHaveLength(1);
  });
});
