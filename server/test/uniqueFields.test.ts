// Unique fields: no two live entries of a content type share a value of a unique field.
// The database's unique index on `uniqueKeys` enforces it, so concurrent saves can't both win.
import { describe, expect, it } from 'vitest';
import { ObjectId } from 'mongodb';
import type { FieldDef } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

const title: FieldDef = { uid: 'title', displayName: 'Title', type: 'text', required: true };
const code: FieldDef = { uid: 'code', displayName: 'Code', type: 'text' };
const schema: FieldDef[] = [title, { ...code, unique: true }, { uid: 'rank', displayName: 'Rank', type: 'number', unique: true }];

async function setup(initial: FieldDef[] = schema) {
  const owner = await createUser();
  const project = await createProject((await createTeam())._id, [[owner, 'owner']]);
  const cookie = await cookieFor(owner);
  const base = `/api/projects/${project._id}`;
  const as = {
    get: (p: string) => api().get(base + p).set('Cookie', cookie),
    post: (p: string, b: object = {}) => api().post(base + p).set('Cookie', cookie).send(b),
    put: (p: string, b: object) => api().put(base + p).set('Cookie', cookie).send(b),
    del: (p: string) => api().delete(base + p).set('Cookie', cookie),
  };
  await as.post('/content-types', { title: 'Product', schema: initial }).expect(201);
  const create = (fields: object) => as.post('/entries', { contentType: 'product', fields });
  const created = async (fields: object) => (await create(fields).expect(201)).body as { id: string; version: number };
  let ctVersion = 1;
  const saveType = async (next: FieldDef[], extra: object = {}) => {
    const res = await as.put('/content-types/product', { title: 'Product', titleField: 'title', schema: next, version: ctVersion, ...extra });
    if (res.status === 200) ctVersion = res.body.version;
    return res;
  };
  return { as, create, created, saveType };
}

const keysOf = async (id: string) => {
  const e = await collections().entries.findOne({ _id: new ObjectId(id) });
  return { uniqueKeys: e?.uniqueKeys, trashedUniqueKeys: e?.trashedUniqueKeys };
};

describe('saving entries with unique fields', () => {
  it('refuses a new entry whose value another entry has, naming that entry', async () => {
    const { create, created } = await setup();
    await created({ title: 'Widget', code: 'W-1', rank: 1 });
    const res = await create({ title: 'Gadget', code: 'W-1', rank: 1 });
    expect(res.status).toBe(400);
    expect(res.body.details).toEqual({ code: 'invalid_entry', errors: { code: 'Already used by "Widget"', rank: 'Already used by "Widget"' } });
  });

  it('treats case, surrounding spaces and Unicode forms as the same value', async () => {
    const { create, created } = await setup();
    await created({ title: 'Café', code: 'Caf\u00e9' });
    expect((await create({ title: 'B', code: '  CAFE\u0301 ' })).body.details.errors).toEqual({ code: 'Already used by "Café"' });
  });

  it('checks drafts too, so autosave reports a clash', async () => {
    const { as, created } = await setup();
    await created({ title: 'Widget', code: 'W-1' });
    const other = await created({ title: 'Gadget', code: 'G-1' });
    const res = await as.put(`/entries/${other.id}`, { fields: { title: 'Gadget', code: 'w-1' }, version: other.version });
    expect(res.status).toBe(400);
    expect(res.body.details.errors).toEqual({ code: 'Already used by "Widget"' });
  });

  it('lets an entry keep its own value and leaves empty values free', async () => {
    const { as, create, created } = await setup();
    const w = await created({ title: 'Widget', code: 'W-1' });
    await as.put(`/entries/${w.id}`, { fields: { title: 'Widget 2', code: 'W-1' }, version: w.version }).expect(200);
    await create({ title: 'A' }).expect(201);
    await create({ title: 'B', code: '' }).expect(201);
    expect(await keysOf(w.id)).toEqual({ uniqueKeys: ['code:w-1'], trashedUniqueKeys: undefined });
  });

  it('lets exactly one of two concurrent saves of the same value win', async () => {
    const { create } = await setup();
    const results = await Promise.all([create({ title: 'A', code: 'SAME' }), create({ title: 'B', code: 'SAME' })]);
    expect(results.map(r => r.status).sort()).toEqual([201, 400]);
    const loser = results.find(r => r.status === 400)!;
    expect(loser.body.details.code).toBe('invalid_entry');
    expect(loser.body.details.errors.code).toMatch(/^Already used by "(A|B)"$/);
  });
});

describe('the Trash and unique fields', () => {
  it('frees a trashed entry’s values', async () => {
    const { as, create, created } = await setup();
    const w = await created({ title: 'Widget', code: 'W-1' });
    await as.del(`/entries/${w.id}`).expect(204);
    expect(await keysOf(w.id)).toEqual({ uniqueKeys: undefined, trashedUniqueKeys: ['code:w-1'] });
    await create({ title: 'New widget', code: 'W-1' }).expect(201);
  });

  it('refuses to restore an entry whose value was taken meanwhile', async () => {
    const { as, created } = await setup();
    const w = await created({ title: 'Widget', code: 'W-1' });
    await as.del(`/entries/${w.id}`).expect(204);
    await created({ title: 'New widget', code: 'w-1' });
    const res = await as.post(`/entries/${w.id}/restore`);
    expect(res.status).toBe(409);
    expect(res.body.details).toMatchObject({ code: 'unique_conflict', field: 'code', entry: { title: 'New widget' } });
    expect(res.body.error).toBe('Its Code "W-1" is now used by "New widget". Change one of them first.');
    expect((await as.get('/trash')).body.total).toBe(1);
  });

  it('gives a restored entry its values back', async () => {
    const { as, create, created } = await setup();
    const w = await created({ title: 'Widget', code: 'W-1' });
    await as.del(`/entries/${w.id}`).expect(204);
    await as.post(`/entries/${w.id}/restore`).expect(200);
    expect(await keysOf(w.id)).toEqual({ uniqueKeys: ['code:w-1'], trashedUniqueKeys: undefined });
    expect((await create({ title: 'Other', code: 'W-1' })).status).toBe(400);
  });
});

describe('changing which fields are unique', () => {
  it('refuses to make a field unique while entries share a value', async () => {
    const { created, saveType } = await setup([title, code]);
    await created({ title: 'A', code: 'x' });
    await created({ title: 'B', code: 'X ' });
    await created({ title: 'C', code: 'y' });
    const res = await saveType([title, { ...code, unique: true }], { acknowledgeBreakingChanges: true });
    expect(res.status).toBe(409);
    expect(res.body.details).toEqual({ code: 'duplicate_values', duplicates: [{ field: 'code', value: 'x', entries: ['A', 'B'] }] });
    expect(res.body.error).toBe('Code can’t be unique yet: some entries share a value. Change them first: "x" (A, B).');
  });

  it('makes a field unique, ignoring entries in the Trash', async () => {
    const { as, create, created, saveType } = await setup([title, code]);
    const a = await created({ title: 'A', code: 'x' });
    const b = await created({ title: 'B', code: 'x' });
    await as.del(`/entries/${b.id}`).expect(204);
    await saveType([title, { ...code, unique: true }]).then(r => expect(r.status).toBe(200));
    expect(await keysOf(a.id)).toEqual({ uniqueKeys: ['code:x'], trashedUniqueKeys: undefined });
    expect(await keysOf(b.id)).toEqual({ uniqueKeys: undefined, trashedUniqueKeys: ['code:x'] });
    expect((await create({ title: 'C', code: 'X' })).status).toBe(400);
    expect((await as.post(`/entries/${b.id}/restore`)).body.details.code).toBe('unique_conflict');
  });

  it('frees the values when a field stops being unique', async () => {
    const { create, created, saveType } = await setup();
    const a = await created({ title: 'A', code: 'x', rank: 1 });
    await saveType([title, code, schema[2]!]).then(r => expect(r.status).toBe(200));
    expect(await keysOf(a.id)).toEqual({ uniqueKeys: ['rank:1'], trashedUniqueKeys: undefined });
    await create({ title: 'B', code: 'x' }).expect(201);
  });

  it('keeps the values reserved under a field’s new uid when it’s renamed', async () => {
    const { create, created, saveType } = await setup([title, { ...code, unique: true }]);
    const a = await created({ title: 'A', code: 'x' });
    const res = await saveType([title, { uid: 'sku', displayName: 'SKU', type: 'text', unique: true }], { moves: [{ from: ['code'], to: ['sku'] }] });
    expect(res.status).toBe(200);
    expect(await keysOf(a.id)).toEqual({ uniqueKeys: ['sku:x'], trashedUniqueKeys: undefined });
    expect((await create({ title: 'B', sku: 'X' })).body.details.errors).toEqual({ sku: 'Already used by "A"' });
  });

  it('frees the values of a unique field that’s removed', async () => {
    const { create, created, saveType } = await setup([title, { ...code, unique: true }]);
    const a = await created({ title: 'A', code: 'x' });
    await saveType([title], { acknowledgeBreakingChanges: true }).then(r => expect(r.status).toBe(200));
    expect(await keysOf(a.id)).toEqual({ uniqueKeys: undefined, trashedUniqueKeys: undefined });
    await saveType([title, code], {}).then(r => expect(r.status).toBe(200));
    await create({ title: 'B', code: 'x' }).expect(201);
  });
});
