// Full-text search: entries store the texts of their text fields (`search`), which every
// change to the content type, its global fields or the project's languages keeps current.
import { describe, expect, it } from 'vitest';
import { ObjectId } from 'mongodb';
import type { FieldDef } from '@opencms/shared';
import { collections, getDb } from '../src/db/mongo';
import { runMigrations } from '../src/db/migrations';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

const title: FieldDef = { uid: 'title', displayName: 'Title', type: 'text', required: true, localized: true };
const summary: FieldDef = { uid: 'summary', displayName: 'Summary', type: 'multiline', localized: true };

async function setup(schema: FieldDef[]) {
  const owner = await createUser();
  const project = await createProject((await createTeam())._id, [[owner, 'owner']]);
  const cookie = await cookieFor(owner);
  const base = `/api/projects/${project._id}`;
  const as = {
    get: (p: string) => api().get(base + p).set('Cookie', cookie),
    post: (p: string, b: object = {}) => api().post(base + p).set('Cookie', cookie).send(b),
    put: (p: string, b: object) => api().put(base + p).set('Cookie', cookie).send(b),
  };
  await as.post('/content-types', { title: 'Report', schema }).expect(201);
  const created = async (fields: object) => (await as.post('/entries', { contentType: 'report', fields }).expect(201)).body as { id: string; version: number };
  const search = async (q: string) => (await as.get(`/entries?q=${encodeURIComponent(q)}`).expect(200)).body as { total: number; items: { title: string; match?: { field: string; text: string } }[] };
  return { as, created, search, projectId: project._id };
}

const partsOf = async (id: string) => (await collections().entries.findOne({ _id: new ObjectId(id) }))?.search;

describe('entry search', () => {
  it('stores no texts for an entry without any', async () => {
    const { created } = await setup([{ ...title, localized: false }, { uid: 'n', displayName: 'N', type: 'number' }]);
    const { id } = await created({ title: '', n: 3 });
    expect(await partsOf(id)).toBeUndefined();
  });

  it('follows a global field: renaming one of its fields renames where entries were found', async () => {
    const address: FieldDef[] = [{ uid: 'street', displayName: 'Street', type: 'text' }];
    const { as, created, search } = await setup([title]);
    await as.post('/global-fields', { title: 'Address', schema: address }).expect(201);
    const ct = (await as.get('/content-types/report').expect(200)).body as { version: number };
    await as.put('/content-types/report', {
      title: 'Report', titleField: 'title', version: ct.version,
      schema: [title, { uid: 'address', displayName: 'Address', type: 'global_field', globalFieldUid: 'address' }],
    }).expect(200);
    await created({ title: 'Harbour', address: { street: 'Quay Lane' } });
    expect((await search('quay')).items[0]?.match).toEqual({ field: 'Address › Street', text: 'Quay Lane' });

    await as.put('/global-fields/address', { title: 'Address', version: 1, schema: [{ ...address[0], displayName: 'Road' }] }).expect(200);
    expect((await search('quay')).items[0]?.match).toEqual({ field: 'Address › Road', text: 'Quay Lane' });
  });

  it('forgets the texts of a language the project no longer has', async () => {
    const { as, created, search } = await setup([title, summary]);
    const locales = [{ code: 'en-us', name: 'English' }, { code: 'fr-fr', name: 'French' }];
    await as.put('/locales', { locales }).expect(200);
    const { id, version } = await created({ title: 'Closed', summary: 'For repairs' });
    await as.put(`/entries/${id}/translations/fr-fr`, { fields: { summary: 'Fermé pour travaux' }, version }).expect(200);
    expect((await search('travaux')).items[0]?.match).toEqual({ field: 'Summary (fr-fr)', text: 'Fermé pour travaux' });

    await as.put('/locales', { locales: locales.slice(0, 1) }).expect(200);
    expect((await search('travaux')).total).toBe(0);
    expect((await search('repairs')).total).toBe(1);
  });

  it('keeps finding values a field move carries to a new place', async () => {
    const note: FieldDef = { uid: 'note', displayName: 'Note', type: 'text' };
    const { as, created, search } = await setup([title, summary, { uid: 'details', displayName: 'Details', type: 'group', fields: [note] }]);
    await created({ title: 'Harbour', summary: 'North pier' });
    const ct = (await as.get('/content-types/report').expect(200)).body as { version: number };
    await as.put('/content-types/report', {
      title: 'Report', titleField: 'title', version: ct.version, acknowledgeBreakingChanges: true,
      schema: [title, { uid: 'details', displayName: 'Details', type: 'group', fields: [note, { uid: 'summary', displayName: 'Summary', type: 'multiline' }] }],
      moves: [{ from: ['summary'], to: ['details', 'summary'] }],
    }).expect(200);
    expect((await search('pier')).items[0]?.match).toEqual({ field: 'Details › Summary', text: 'North pier' });
  });

  it('builds the texts of entries saved before search existed (migration 019)', async () => {
    const { created, search } = await setup([title, summary]);
    const { id } = await created({ title: 'Harbour', summary: 'North pier' });
    await collections().entries.updateOne({ _id: new ObjectId(id) }, { $unset: { search: '' } });
    expect((await search('pier')).total).toBe(0);

    await collections().migrations.deleteOne({ _id: '019-entry-search' });
    await runMigrations(getDb(), () => {});
    expect((await search('pier')).items[0]?.match).toEqual({ field: 'Summary', text: 'North pier' });
  });
});
