// Content type saves that move fields take the fields' values along: in entries (and
// their translations), their history and their published copies.
import { describe, expect, it } from 'vitest';
import { ObjectId } from 'mongodb';
import type { FieldDef } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

const text = (uid: string, displayName = uid): FieldDef => ({ uid, displayName, type: 'text' });
const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  text('phase', 'Phase'),
  { uid: 'details', displayName: 'Details', type: 'group', localized: true, fields: [text('owner', 'Owner'), { uid: 'more', displayName: 'More', type: 'group', fields: [text('note')] }] },
  { uid: 'contacts', displayName: 'Contacts', type: 'group', multiple: true, fields: [text('name', 'Name'), text('email', 'Email')] },
];
// Phase into Details; Owner into Details › More; Email out of the Contacts list.
const moved: FieldDef[] = [
  schema[0]!,
  { uid: 'details', displayName: 'Details', type: 'group', localized: true, fields: [text('phase', 'Phase'), { uid: 'more', displayName: 'More', type: 'group', fields: [text('note'), text('owner', 'Owner')] }] },
  { uid: 'contacts', displayName: 'Contacts', type: 'group', multiple: true, fields: [text('name', 'Name')] },
  text('email', 'Email'),
];
const moves = [
  { from: ['phase'], to: ['details', 'phase'] },
  { from: ['details', 'owner'], to: ['details', 'more', 'owner'] },
  { from: ['contacts', 'email'], to: ['email'] },
];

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
  await as.put('/locales', { locales: [{ code: 'en-us', name: 'English' }, { code: 'fr-fr', name: 'French' }] }).expect(200);
  await as.post('/content-types', { title: 'Plan', schema }).expect(201);
  const entry = (await as.post('/entries', { contentType: 'plan', fields: {
    title: 'Harbor', phase: 'Build', details: { owner: 'Ada', more: { note: 'n' } },
    contacts: [{ name: 'Grace', email: 'g@x.org' }, { name: 'Alan', email: 'a@x.org' }],
  } }).expect(201)).body;
  const translated = (await as.put(`/entries/${entry.id}/translations/fr-fr`, { fields: { details: { owner: 'Ada (fr)' } }, version: entry.version }).expect(200)).body;
  await as.post(`/entries/${entry.id}/publish`, { environments: ['production'], version: translated.version }).expect(200);
  const save = (extra: object = {}) => as.put('/content-types/plan', { title: 'Plan', titleField: 'title', schema: moved, moves, version: 1, ...extra });
  return { as, entry: translated, save };
}

describe('moving fields with their values', () => {
  it('asks first when a move leaves a list (only its first item’s value moves)', async () => {
    const { save } = await setup();
    const res = await save();
    expect(res.status).toBe(409);
    expect(res.body.details.changes).toEqual([expect.objectContaining({ path: 'Email', breaking: true, message: expect.stringContaining('out of the list Contacts') })]);
  });

  it('moves the values of every entry, its translations, history and published copies', async () => {
    const { as, entry, save } = await setup();
    const res = await save({ acknowledgeBreakingChanges: true });
    expect(res.status).toBe(200);

    const after = (await as.get(`/entries/${entry.id}`)).body;
    expect(after.fields).toEqual({
      title: 'Harbor', email: 'g@x.org',
      details: { phase: 'Build', more: { note: 'n', owner: 'Ada' } },
      contacts: [{ name: 'Grace' }, { name: 'Alan', email: 'a@x.org' }],   // the other items' values stay, hidden
    });
    expect(after.translations).toEqual({ 'fr-fr': { details: { more: { owner: 'Ada (fr)' } } } });
    expect(after.version).toBe(entry.version + 1);
    expect(after.hiddenFields).toEqual([]);

    // Its history: the earlier snapshots in the new shape, and one for the move.
    const versions = (await as.get(`/entries/${entry.id}/versions`)).body;
    expect(versions[0]).toMatchObject({ version: entry.version + 1, reason: 'moved' });
    const first = (await as.get(`/entries/${entry.id}/versions/1`)).body;
    expect(first.fields.details).toEqual({ phase: 'Build', more: { note: 'n', owner: 'Ada' } });

    // The published copy: the Delivery API has them where the schema now says, and it's still current.
    const copy = await collections().publishedEntries.findOne({ entryId: new ObjectId(entry.id), environment: 'production' });
    expect(copy!.fields).toMatchObject({ email: 'g@x.org', details: { phase: 'Build', more: { owner: 'Ada' } } });
    expect(copy!.translations).toEqual({ 'fr-fr': { details: { more: { owner: 'Ada (fr)' } } } });
    expect(copy!.entryVersion).toBe(after.version);
    expect(after.published).toEqual([expect.objectContaining({ environment: 'production', version: after.version })]);

    // Someone who had the entry open can't write the old shape back over it.
    expect((await as.put(`/entries/${entry.id}`, { fields: { title: 'Harbor', phase: 'Old' }, version: entry.version })).body.details).toMatchObject({ code: 'stale_version' });
  });

  it('show moves into groups as moves, not as fields removed', async () => {
    const { as } = await setup();
    const res = await as.put('/content-types/plan', { title: 'Plan', titleField: 'title', version: 1,
      schema: [schema[0]!, { ...schema[2]!, fields: [...(schema[2] as { fields: FieldDef[] }).fields, text('phase', 'Phase')] }, schema[3]!],
      moves: [{ from: ['phase'], to: ['details', 'phase'] }] });
    expect(res.status).toBe(200);   // nothing breaking: no confirmation needed
  });

  it('refuse moves that don’t match the schemas', async () => {
    const { save } = await setup();
    const res = await save({ moves: [{ from: ['nope'], to: ['email'] }, { from: ['phase'], to: ['title'] }], acknowledgeBreakingChanges: true });
    expect(res.status).toBe(400);
    expect(res.body.details).toMatchObject({ code: 'invalid_moves', problems: [
      "nope → email: there's no field nope to move",
      'phase → title: title is already a field',   // its values would be lost
    ] });
  });

  it('inside a global field, in the entries of every content type using it, wherever they do', async () => {
    const { as } = await setup();
    const address: FieldDef[] = [text('street'), text('zip'), { uid: 'postal', displayName: 'Postal', type: 'group', fields: [text('box')] }];
    await as.post('/global-fields', { title: 'Address', schema: address }).expect(201);
    await as.post('/content-types', { title: 'Office', schema: [
      { uid: 'title', displayName: 'Title', type: 'text', required: true },
      { uid: 'address', displayName: 'Address', type: 'global_field', globalFieldUid: 'address' },
      { uid: 'branches', displayName: 'Branches', type: 'group', multiple: true, fields: [{ uid: 'where', displayName: 'Where', type: 'global_field', globalFieldUid: 'address' }] },
    ] }).expect(201);
    const office = (await as.post('/entries', { contentType: 'office', fields: {
      title: 'HQ', address: { street: 'Main', zip: '0150' }, branches: [{ where: { zip: '9000' } }, { where: { street: 'S' } }],
    } }).expect(201)).body;
    await as.post(`/entries/${office.id}/publish`, { environments: ['production'], version: office.version }).expect(200);

    const moved: FieldDef[] = [text('street'), { uid: 'postal', displayName: 'Postal', type: 'group', fields: [text('box'), text('zip')] }];
    const res = await as.put('/global-fields/address', { title: 'Address', schema: moved, version: 1, moves: [{ from: ['zip'], to: ['postal', 'zip'] }] });
    expect(res.status).toBe(200);   // a move into a group: nothing to confirm

    const after = (await as.get(`/entries/${office.id}`)).body;
    expect(after.fields).toEqual({
      title: 'HQ', address: { street: 'Main', postal: { zip: '0150' } },
      branches: [{ where: { postal: { zip: '9000' } } }, { where: { street: 'S' } }],
    });
    expect(after.version).toBe(office.version + 1);
    expect((await as.get(`/entries/${office.id}/versions`)).body[0]).toMatchObject({ reason: 'moved' });
    const copy = await collections().publishedEntries.findOne({ entryId: new ObjectId(office.id) });
    expect(copy!.fields).toMatchObject({ address: { postal: { zip: '0150' } } });
    expect(copy!.entryVersion).toBe(after.version);

    // Checked like a content type's moves.
    const bad = await as.put('/global-fields/address', { title: 'Address', schema: moved, version: 2, moves: [{ from: ['nope'], to: ['street'] }] });
    expect(bad.body.details).toMatchObject({ code: 'invalid_moves' });
  });
});
