import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FieldDef } from '@opencms/shared';
import { resetRateLimits } from '../src/routes/delivery';
import { memoryStore, setStore } from '../src/services/storage';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

vi.mock('../src/services/render/pdf', () => ({
  htmlToPdf: vi.fn(async (html: string) => Buffer.from(`%PDF-stub\n${html}`)),
  svgToPng: vi.fn(async () => Buffer.alloc(0)),
  closeBrowser: vi.fn(),
}));

beforeEach(() => { setStore(memoryStore()); resetRateLimits(); });
afterEach(() => { setStore(null); });

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'summary', displayName: 'Summary', type: 'multiline' },
  { uid: 'price', displayName: 'Price', type: 'number' },
  { uid: 'secret_notes', displayName: 'Secret notes', type: 'text' },
];

async function setup() {
  const owner = await createUser();
  const team = await createTeam();
  const project = await createProject(team._id, [[owner, 'owner']]);
  const cookie = await cookieFor(owner);
  const base = `/api/projects/${project._id}`;
  const asOwner = {
    get: (path: string) => api().get(base + path).set('Cookie', cookie),
    post: (path: string, body: object = {}) => api().post(base + path).set('Cookie', cookie).send(body),
    put: (path: string, body: object) => api().put(base + path).set('Cookie', cookie).send(body),
    del: (path: string) => api().delete(base + path).set('Cookie', cookie),
  };

  await asOwner.post('/content-types', { title: 'Product', schema }).expect(201);
  const prodTok = (await asOwner.post('/tokens', { name: 'Prod', environment: 'production' }).expect(201)).body.token as string;
  const stageTok = (await asOwner.post('/tokens', { name: 'Stage', environment: 'staging' }).expect(201)).body.token as string;
  const previewTok = (await asOwner.post('/tokens', { name: 'Prev', environment: 'production', preview: true }).expect(201)).body.token as string;

  const deliv = (token: string) => ({
    get: (path: string) => api().get(`/v1/delivery${path}`).set('Authorization', `Bearer ${token}`),
    post: (path: string, body: object = {}) => api().post(`/v1/delivery${path}`).set('Authorization', `Bearer ${token}`).send(body),
  });
  const preview = (token: string) => ({
    get: (path: string) => api().get(`/v1/preview${path}`).set('Authorization', `Bearer ${token}`),
    post: (path: string, body: object = {}) => api().post(`/v1/preview${path}`).set('Authorization', `Bearer ${token}`).send(body),
  });

  return { asOwner, prod: deliv(prodTok), stage: deliv(stageTok), prev: preview(previewTok) };
}

describe('Delivery DX: search, projection, and sync', () => {
  it('supports safe full-text search (?q=) on Delivery REST, Preview REST, and GraphQL', async () => {
    const { asOwner, prod, prev } = await setup();

    const a = (await asOwner.post('/entries', {
      contentType: 'product',
      fields: { title: 'Ceramic Mug', summary: 'Handcrafted stoneware (special+edition)', price: 18, secret_notes: 'internal' },
    }).expect(201)).body;
    const b = (await asOwner.post('/entries', {
      contentType: 'product',
      fields: { title: 'Floor Lamp', summary: 'Warm brass lighting for living rooms', price: 120, secret_notes: 'internal' },
    }).expect(201)).body;
    // Draft-only entry
    await asOwner.post('/entries', {
      contentType: 'product',
      fields: { title: 'Draft Kettle', summary: 'Gooseneck pour-over kettle', price: 65 },
    }).expect(201);

    await asOwner.post(`/entries/${a.id}/publish`, { environments: ['production'], version: a.version }).expect(200);
    await asOwner.post(`/entries/${b.id}/publish`, { environments: ['production'], version: b.version }).expect(200);

    // Search matches summary text case-insensitively and escapes regex metacharacters
    const res1 = await prod.get('/content-types/product/entries?q=stoneware').expect(200);
    expect(res1.body.entries.map((e: { title: string }) => e.title)).toEqual(['Ceramic Mug']);

    const resRegex = await prod.get(`/content-types/product/entries?q=${encodeURIComponent('(special+edition)')}`).expect(200);
    expect(resRegex.body.entries.map((e: { title: string }) => e.title)).toEqual(['Ceramic Mug']);

    // Draft is NOT returned by delivery, IS returned by preview
    const resDraftDelivery = await prod.get('/content-types/product/entries?q=gooseneck').expect(200);
    expect(resDraftDelivery.body.entries).toHaveLength(0);

    const resDraftPreview = await prev.get('/content-types/product/entries?q=gooseneck').expect(200);
    expect(resDraftPreview.body.entries.map((e: { title: string }) => e.title)).toEqual(['Draft Kettle']);

    // GraphQL q argument
    const gql = await prod.post('/graphql', {
      query: '{ productList(q: "brass") { total items { title } } }',
    }).expect(200);
    expect(gql.body.errors).toBeUndefined();
    expect(gql.body.data.productList.total).toBe(1);
    expect(gql.body.data.productList.items).toEqual([{ title: 'Floor Lamp' }]);

    // Rejects overly long q
    await prod.get(`/content-types/product/entries?q=${'a'.repeat(201)}`).expect(400);
  });

  it('supports REST field projection (?only= and ?except=) and validates paths', async () => {
    const { asOwner, prod, prev } = await setup();
    const a = (await asOwner.post('/entries', {
      contentType: 'product',
      fields: { title: 'Ceramic Mug', summary: 'Stoneware', price: 18, secret_notes: 'sku-99' },
    }).expect(201)).body;
    await asOwner.post(`/entries/${a.id}/publish`, { environments: ['production'], version: a.version }).expect(200);

    const onlyList = await prod.get('/content-types/product/entries?only=title,price').expect(200);
    expect(onlyList.body.entries[0].fields).toEqual({ title: 'Ceramic Mug', price: 18 });

    const exceptSingle = await prod.get(`/content-types/product/entries/${a.id}?except=secret_notes,summary`).expect(200);
    expect(exceptSingle.body.entry.fields).toEqual({ title: 'Ceramic Mug', price: 18 });

    const prevOnly = await prev.get(`/content-types/product/entries/${a.id}?only=title`).expect(200);
    expect(prevOnly.body.entry.fields).toEqual({ title: 'Ceramic Mug' });

    // Rejects both only and except together
    const bothErr = await prod.get('/content-types/product/entries?only=title&except=price').expect(400);
    expect(bothErr.body.details.code).toBe('invalid_query');

    // Rejects unknown field uids
    const unknownErr = await prod.get('/content-types/product/entries?only=title,nonexistent').expect(400);
    expect(unknownErr.body.details.code).toBe('invalid_query');
  });

  it('supports Sync / Delta API initial pagination, incremental upserts & tombstones, and token validation', async () => {
    const { asOwner, prod, stage } = await setup();

    const e1 = (await asOwner.post('/entries', { contentType: 'product', fields: { title: 'Item 1', price: 10 } }).expect(201)).body;
    const e2 = (await asOwner.post('/entries', { contentType: 'product', fields: { title: 'Item 2', price: 20 } }).expect(201)).body;
    const e3 = (await asOwner.post('/entries', { contentType: 'product', fields: { title: 'Item 3', price: 30 } }).expect(201)).body;
    await asOwner.post(`/entries/${e1.id}/publish`, { environments: ['production'], version: e1.version }).expect(200);
    await asOwner.post(`/entries/${e2.id}/publish`, { environments: ['production'], version: e2.version }).expect(200);
    await asOwner.post(`/entries/${e3.id}/publish`, { environments: ['production'], version: e3.version }).expect(200);

    // Initial sync with limit=2 paginates via nextPageToken
    const p1 = await prod.get('/sync?initial=true&limit=2').expect(200);
    expect(p1.body.items).toHaveLength(2);
    expect(p1.body.items.every((i: { type: string }) => i.type === 'entry')).toBe(true);
    expect(p1.body.hasMore).toBe(true);
    expect(typeof p1.body.nextPageToken).toBe('string');
    expect(typeof p1.body.syncToken).toBe('string');

    const p2 = await prod.get(`/sync?nextPageToken=${encodeURIComponent(p1.body.nextPageToken)}&limit=2`).expect(200);
    expect(p2.body.items).toHaveLength(1);
    expect(p2.body.hasMore).toBe(false);
    expect(p2.body.nextPageToken).toBeUndefined();
    const syncToken = p2.body.syncToken as string;

    // No changes yet -> empty delta
    const emptyDelta = await prod.get(`/sync?syncToken=${encodeURIComponent(syncToken)}`).expect(200);
    expect(emptyDelta.body.items).toEqual([]);
    expect(emptyDelta.body.hasMore).toBe(false);

    // Publish a new entry and unpublish an existing one
    const e4 = (await asOwner.post('/entries', { contentType: 'product', fields: { title: 'Item 4', price: 40 } }).expect(201)).body;
    await asOwner.post(`/entries/${e4.id}/publish`, { environments: ['production'], version: e4.version }).expect(200);
    await asOwner.post(`/entries/${e1.id}/unpublish`, { environments: ['production'] }).expect(200);

    const delta = await prod.get(`/sync?syncToken=${encodeURIComponent(syncToken)}`).expect(200);
    expect(delta.body.items).toHaveLength(2);
    const upserted = delta.body.items.find((i: { type: string; id: string }) => i.type === 'entry' && i.id === e4.id);
    const deleted = delta.body.items.find((i: { type: string; id: string }) => i.type === 'deleted_entry' && i.id === e1.id);
    expect(upserted?.title).toBe('Item 4');
    expect(deleted?.contentType).toBe('product');
    expect(typeof deleted?.deletedAt).toBe('string');

    // Trashing a published entry also emits a deleted_entry tombstone
    await asOwner.del(`/entries/${e2.id}`).expect(204);
    const deltaTrash = await prod.get(`/sync?syncToken=${encodeURIComponent(delta.body.syncToken)}`).expect(200);
    expect(deltaTrash.body.items).toHaveLength(1);
    expect(deltaTrash.body.items[0].type).toBe('deleted_entry');
    expect(deltaTrash.body.items[0].id).toBe(e2.id);

    // Wrong environment token is rejected with 400 invalid_sync_token
    const wrongEnv = await stage.get(`/sync?syncToken=${encodeURIComponent(syncToken)}`).expect(400);
    expect(wrongEnv.body.details.code).toBe('invalid_sync_token');

    // Tampered token is rejected with 400 invalid_sync_token
    const tampered = await prod.get(`/sync?syncToken=${encodeURIComponent(syncToken + 'x')}`).expect(400);
    expect(tampered.body.details.code).toBe('invalid_sync_token');

    // Missing initial / syncToken is rejected
    await prod.get('/sync').expect(400);
  });
});
