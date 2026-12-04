import { describe, expect, it } from 'vitest';
import type { FieldDef } from '@opencms/shared';
import { readSpreadsheet } from '../src/services/spreadsheets';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true, localized: true },
  { uid: 'price', displayName: 'Price', type: 'number' },
  { uid: 'maker', displayName: 'Maker', type: 'reference', refTo: ['maker'] },
  { uid: 'photo', displayName: 'Photo', type: 'asset' },
  { uid: 'specs', displayName: 'Specs', type: 'table' },
  { uid: 'parts', displayName: 'Parts', type: 'group', multiple: true, fields: [
    { uid: 'name', displayName: 'Name', type: 'text' },
    { uid: 'count', displayName: 'Count', type: 'number' },
  ] },
];

async function setup() {
  const owner = await createUser();
  const outsider = await createUser();
  const project = await createProject((await createTeam())._id, [[owner, 'owner']]);
  const base = `/api/projects/${project._id}`;
  const cookie = await cookieFor(owner);
  const get = (path: string, c = cookie) => api().get(base + path).set('Cookie', c);
  const post = (path: string, b: object = {}, c = cookie) => api().post(base + path).set('Cookie', c).send(b);
  const put = (path: string, b: object) => api().put(base + path).set('Cookie', cookie).send(b);
  // The spreadsheet as bytes, read back by the server's own reader.
  const sheet = async (b: object) => {
    const res = await post('/entries/spreadsheet', b).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    return { res, rows: readSpreadsheet(res.body as Buffer, res.headers['content-disposition']!.includes('.csv') ? 'x.csv' : 'x.xlsx')[0]!.rows };
  };

  await put('/locales', { locales: [{ code: 'en-us', name: 'English' }, { code: 'fr-fr', name: 'French' }] }).expect(200);
  await post('/content-types', { title: 'Maker', schema: [{ uid: 'title', displayName: 'Title', type: 'text', required: true }] }).expect(201);
  await post('/content-types', { title: 'Product', schema }).expect(201);
  const maker = (await post('/entries', { contentType: 'maker', fields: { title: 'Acme' } }).expect(201)).body.id as string;
  const mug = (await post('/entries', { contentType: 'product', fields: {
    title: 'Mug', price: 12.5, maker, parts: [{ name: 'Handle', count: 1 }, { name: 'Cup', count: 1 }],
  } }).expect(201)).body.id as string;
  await put(`/entries/${mug}/translations/fr-fr`, { fields: { title: 'Tasse' }, version: 1 }).expect(200);
  const plate = (await post('/entries', { contentType: 'product', fields: { title: 'Plate', price: 8 } }).expect(201)).body.id as string;
  return { get, post, sheet, maker, mug, plate, outsider: await cookieFor(outsider) };
}

describe('entry spreadsheets', () => {
  it('list the columns a content type’s entries can be exported with', async () => {
    const { get } = await setup();
    const res = await get('/entries/spreadsheet-columns?contentType=product').expect(200);
    expect(res.body.contentType).toEqual({ uid: 'product', title: 'Product' });
    expect(res.body.columns.map((c: { key: string }) => c.key)).toEqual(['title', 'price', 'maker', 'parts.name', 'parts.count', '$id', '$stage', '$publishedIn', '$updatedAt']);
    expect(res.body.tree.at(-1)).toMatchObject({ key: 'parts', type: 'group', children: [{ key: 'parts.name', label: 'Parts › Name' }, { key: 'parts.count' }] });
    expect((await get('/entries/spreadsheet-columns?contentType=nope')).status).toBe(404);
  });

  it('export every field’s column by default, a row per entry, newest change first', async () => {
    const { sheet } = await setup();
    const { res, rows } = await sheet({ contentType: 'product' });
    expect(res.headers['content-type']).toContain('spreadsheetml');
    expect(res.headers['content-disposition']).toContain('filename="Product.xlsx"');
    expect(res.headers['x-entry-count']).toBe('2');
    expect(rows).toEqual([
      ['Title', 'Price', 'Maker', 'Parts › Name', 'Parts › Count'],
      ['Plate', '8'],
      ['Mug', '12.5', 'Acme', 'Handle\nCup', '1\n1'],
    ]);
  });

  it('export the entries and columns chosen, in a locale, as CSV', async () => {
    const { sheet, mug } = await setup();
    const { res, rows } = await sheet({ contentType: 'product', entryIds: [mug], columns: ['$id', 'title', '$stage'], format: 'csv', locale: 'fr-fr' });
    expect(res.headers['content-type']).toContain('text/csv');
    expect(rows).toEqual([['Entry ID', 'Title', 'Stage'], [mug, 'Tasse', 'Draft']]);
  });

  it('export every entry that matches the entries list’s filters', async () => {
    const { sheet, post, mug } = await setup();
    expect((await sheet({ contentType: 'product', columns: ['title'], q: 'MU' })).rows).toEqual([['Title'], ['Mug']]);
    expect((await sheet({ contentType: 'product', columns: ['title'], mine: true, stage: 'draft' })).rows).toEqual([['Title'], ['Plate'], ['Mug']]);
    expect((await sheet({ contentType: 'product', columns: ['title'], stage: 'approved' })).rows).toEqual([['Title']]);
    expect((await post('/entries/spreadsheet', { contentType: 'product', entryIds: [mug], q: 'Mug' })).status).toBe(400);
  });

  it('refuse entries of several content types, unknown columns and unknown locales', async () => {
    const { post, maker, mug } = await setup();
    const mixed = await post('/entries/spreadsheet', { contentType: 'product', entryIds: [mug, maker] });
    expect(mixed.status).toBe(400);
    expect(mixed.body.details.code).toBe('mixed_content_types');
    const columns = await post('/entries/spreadsheet', { contentType: 'product', columns: ['title', 'photo', 'specs'] });
    expect(columns.status).toBe(400);
    expect(columns.body.details).toMatchObject({ code: 'unknown_columns', columns: ['photo', 'specs'] });
    expect((await post('/entries/spreadsheet', { contentType: 'product', entryIds: ['0'.repeat(24)] })).body.details.code).toBe('entries_not_found');
    expect((await post('/entries/spreadsheet', { contentType: 'product', locale: 'de-de' })).body.details.code).toBe('unknown_locale');
  });

  it('are hidden from people outside the project', async () => {
    const { get, post, outsider } = await setup();
    expect((await get('/entries/spreadsheet-columns?contentType=product', outsider)).status).toBe(404);
    expect((await post('/entries/spreadsheet', { contentType: 'product' }, outsider)).status).toBe(404);
  });
});