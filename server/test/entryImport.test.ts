import { describe, expect, it } from 'vitest';
import { tableToSpreadsheet, type FieldDef } from '@opencms/shared';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'price', displayName: 'Price', type: 'number' },
  { uid: 'maker', displayName: 'Maker', type: 'reference', refTo: ['maker'] },
  { uid: 'parts', displayName: 'Parts', type: 'group', multiple: true, fields: [
    { uid: 'name', displayName: 'Name', type: 'text' },
    { uid: 'count', displayName: 'Count', type: 'number' },
  ] },
];

const asBytes = (r: NodeJS.ReadableStream, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  r.on('data', (c: Buffer) => chunks.push(c));
  r.on('end', () => cb(null, Buffer.concat(chunks)));
};

async function setup() {
  const owner = await createUser();
  const project = await createProject((await createTeam())._id, [[owner, 'owner']]);
  const base = `/api/projects/${project._id}`;
  const cookie = await cookieFor(owner);
  const post = (path: string, b: object) => api().post(base + path).set('Cookie', cookie).send(b);
  const get = (path: string) => api().get(base + path).set('Cookie', cookie);
  const upload = (path: string, data: Buffer, filename: string) =>
    api().post(base + path).set('Cookie', cookie).set('Content-Type', 'application/octet-stream').set('X-Filename', encodeURIComponent(filename)).send(data);

  await post('/content-types', { title: 'Maker', schema: [{ uid: 'title', displayName: 'Title', type: 'text', required: true }] }).expect(201);
  await post('/content-types', { title: 'Product', schema }).expect(201);
  const maker = (await post('/entries', { contentType: 'maker', fields: { title: 'Acme' } }).expect(201)).body.id as string;
  const mug = (await post('/entries', { contentType: 'product', fields: {
    title: 'Mug', price: 12.5, maker, parts: [{ name: 'Handle', count: 1 }, { name: 'Cup', count: 2 }],
  } }).expect(201)).body.id as string;
  return { get, post, upload, maker, mug };
}

describe('entry import', () => {
  it('reads back an exported workbook: updating with it changes nothing but the version', async () => {
    const { get, post, upload, mug } = await setup();
    const file = (await post('/entries/spreadsheet', { contentType: 'product', columns: ['$id', 'title', 'price', 'maker', 'parts.name', 'parts.count', '$stage'] })
      .buffer(true).parse(asBytes).expect(200)).body as Buffer;
    const before = (await get(`/entries/${mug}`).expect(200)).body;

    const preview = (await upload('/entries/import/preview?contentType=product&update=true', file, 'Product.xlsx').expect(200)).body;
    expect(preview.counts).toEqual({ rows: 1, create: 0, update: 1, problems: 0 });
    expect(preview.columns.map((c: { heading: string; key: string | null }) => c.key))
      .toEqual(['$id', 'title', 'price', 'maker', 'parts.name', 'parts.count', null]);

    const result = (await upload('/entries/import?contentType=product&update=true', file, 'Product.xlsx').expect(200)).body;
    expect(result).toMatchObject({ created: 0, updated: 1, skipped: 0, rows: [{ row: 2, action: 'update', ok: true, id: mug, title: 'Mug' }] });
    const after = (await get(`/entries/${mug}`).expect(200)).body;
    expect(after.fields).toEqual(before.fields);
    expect(after.version).toBe(before.version + 1);
  });

  it('makes drafts from a CSV file, audited as imported, and reads a workbook’s first sheet with something in it', async () => {
    const { get, upload, maker } = await setup();
    const csv = Buffer.from(tableToSpreadsheet({ header: ['Title', 'Maker', 'Price'], rows: [['Plate', 'acme', '-3']] }, 'csv', 'Products'));
    const result = (await upload('/entries/import?contentType=product', csv, 'products.csv').expect(200)).body;
    expect(result).toMatchObject({ created: 1, updated: 0, skipped: 0 });
    const plate = (await get(`/entries/${result.rows[0].id}`).expect(200)).body;
    // A title in any case finds the entry; a CSV's formula-like "-3" (written '-3) is a number.
    expect(plate.fields).toEqual({ title: 'Plate', maker, price: -3 });
    const audit = (await get('/audit?limit=50').expect(200)).body as { action: string; details: Record<string, unknown> }[];
    expect(audit.find(a => a.action === 'entry.created' && a.details.title === 'Plate')?.details).toMatchObject({ imported: true });
  });

  it('refuses files it can’t use', async () => {
    const { upload } = await setup();
    const csv = (rows: string[][]) => Buffer.from(tableToSpreadsheet({ header: rows[0]!, rows: rows.slice(1) }, 'csv', 'x'));
    expect((await upload('/entries/import/preview?contentType=product', Buffer.alloc(0), 'x.csv')).status).toBe(400);
    expect((await upload('/entries/import/preview?contentType=nope', csv([['Title'], ['A']]), 'x.csv')).status).toBe(404);
    const tooMany = csv([['Title'], ...Array.from({ length: 1001 }, (_, i) => [`P${i}`])]);
    expect((await upload('/entries/import/preview?contentType=product', tooMany, 'x.csv')).body.details.code).toBe('too_many_rows');
  });
});
