import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FieldDef } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { runDueJobs } from '../src/services/jobs';
import { memoryStore, setStore } from '../src/services/storage';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

vi.mock('../src/services/render/pdf', () => ({
  htmlToPdf: vi.fn(async (html: string) => Buffer.from(html)),
  svgToPng: vi.fn(async () => Buffer.alloc(0)),
  closeBrowser: vi.fn(),
}));
const pdf = await import('../src/services/render/pdf');

beforeEach(() => setStore(memoryStore()));
afterEach(() => { setStore(null); vi.mocked(pdf.htmlToPdf).mockClear(); });

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true, localized: true },
  { uid: 'summary', displayName: 'Summary', type: 'multiline', localized: true },
  { uid: 'price', displayName: 'Price', type: 'number' },
  { uid: 'banner', displayName: 'Banner', type: 'asset', options: { kind: 'image' }, localized: true },
  { uid: 'maker', displayName: 'Maker', type: 'reference', refTo: ['maker'] },
];
const LOCALES = [
  { code: 'en-us', name: 'English' },
  { code: 'fr-fr', name: 'French' },
  { code: 'fr-ca', name: 'Canadian French', fallback: 'fr-fr' },
];

async function setup() {
  const owner = await createUser();
  const editor = await createUser();
  const project = await createProject((await createTeam())._id, [[owner, 'owner'], [editor, 'editor']]);
  const base = `/api/projects/${project._id}`;
  const as = async (u: { _id: unknown }) => {
    const cookie = await cookieFor(u as never);
    return {
      get: (p: string) => api().get(base + p).set('Cookie', cookie),
      post: (p: string, b: object = {}) => api().post(base + p).set('Cookie', cookie).send(b),
      put: (p: string, b: object) => api().put(base + p).set('Cookie', cookie).send(b),
      del: (p: string) => api().delete(base + p).set('Cookie', cookie),
    };
  };
  const o = await as(owner);
  await o.put('/locales', { locales: LOCALES }).expect(200);
  await o.post('/content-types', { title: 'Maker', schema: [{ uid: 'title', displayName: 'Title', type: 'text', required: true, localized: true }] }).expect(201);
  await o.post('/content-types', { title: 'Product', schema }).expect(201);
  const upload = async (data: Buffer, name: string) =>
    (await api().post(`${base}/assets`).set('Cookie', await cookieFor(owner)).set('Content-Type', 'image/png').set('X-Filename', name).send(data)).body as { id: string };
  return { owner: o, editor: await as(editor), project, upload };
}

describe('project locales', () => {
  it('start as English, and are set with settings.manage', async () => {
    const owner = await createUser();
    const editor = await createUser();
    const project = await createProject((await createTeam())._id, [[owner, 'owner'], [editor, 'editor']]);
    const base = `/api/projects/${project._id}`;
    expect((await api().get(base).set('Cookie', await cookieFor(owner))).body).toMatchObject({ defaultLocale: 'en-us', locales: [{ code: 'en-us', name: 'English' }] });
    expect((await api().put(`${base}/locales`).set('Cookie', await cookieFor(editor)).send({ locales: LOCALES })).status).toBe(403);

    const bad = await api().put(`${base}/locales`).set('Cookie', await cookieFor(owner)).send({ locales: [...LOCALES, { code: 'de-de', name: 'German', fallback: 'nl-nl' }] });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('"de-de" falls back to "nl-nl", which isn\'t in the list');
    // The default stays: dropping it is refused.
    expect((await api().put(`${base}/locales`).set('Cookie', await cookieFor(owner)).send({ locales: LOCALES.slice(1) })).body.error).toMatch(/default locale "en-us" must be in the list/);
  });
});

describe('translations', () => {
  it('hold only translatable, filled-in fields, saved as an edit of the entry', async () => {
    const { owner } = await setup();
    const { id } = (await owner.post('/entries', { contentType: 'product', fields: { title: 'Mug', summary: 'A mug', price: 5 } })).body;
    const res = await owner.put(`/entries/${id}/translations/fr-fr`, { fields: { title: 'Tasse', summary: '', price: 99 }, version: 1 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ version: 2, translations: { 'fr-fr': { title: 'Tasse' } }, fields: { title: 'Mug', price: 5 }, defaultLocale: 'en-us' });
    expect(res.body.locales.map((l: { code: string }) => l.code)).toEqual(['en-us', 'fr-fr', 'fr-ca']);

    expect((await owner.put(`/entries/${id}/translations/fr-fr`, { fields: { title: 'x' }, version: 1 })).status).toBe(409);
    expect((await owner.put(`/entries/${id}/translations/en-us`, { fields: { title: 'x' }, version: 2 })).status).toBe(400);
    expect((await owner.put(`/entries/${id}/translations/de-de`, { fields: { title: 'x' }, version: 2 })).body.details.code).toBe('unknown_locale');

    const removed = await owner.del(`/entries/${id}/translations/fr-fr?version=2`);
    expect(removed.body).toMatchObject({ version: 3, translations: {} });
  });

  it('keep the default locale workflow stage intact when editing a translation', async () => {
    const { owner, editor } = await setup();
    const { id } = (await owner.post('/entries', { contentType: 'product', fields: { title: 'Mug' } })).body;
    await owner.post(`/entries/${id}/workflow`, { to: 'in_review', version: 1 }).expect(200);
    await editor.post(`/entries/${id}/workflow`, { to: 'approved', version: 2 }).expect(200);
    const res = await editor.put(`/entries/${id}/translations/fr-fr`, { fields: { title: 'Tasse' }, version: 3 }).expect(200);
    expect(res.body.workflowStage).toBe('approved');
    expect(res.body.version).toBe(4);
  });

  it('count files used only in a translation as used', async () => {
    const { owner, upload } = await setup();
    const asset = await upload(await sharp({ create: { width: 4, height: 4, channels: 3, background: '#000' } }).png().toBuffer(), 'fr.png');
    const { id } = (await owner.post('/entries', { contentType: 'product', fields: { title: 'Mug' } })).body;
    await owner.put(`/entries/${id}/translations/fr-fr`, { fields: { title: 'Tasse', banner: asset.id }, version: 1 }).expect(200);
    expect((await owner.get(`/assets/${asset.id}`)).body.usedBy).toEqual([{ id, title: 'Mug' }]);
  });

  it('are removed with their locale', async () => {
    const { owner } = await setup();
    const { id } = (await owner.post('/entries', { contentType: 'product', fields: { title: 'Mug' } })).body;
    await owner.put(`/entries/${id}/translations/fr-ca`, { fields: { title: 'Tasse' }, version: 1 }).expect(200);
    await owner.post(`/entries/${id}/publish`, { environments: ['production'], version: 2 }).expect(200);
    await owner.put('/locales', { locales: LOCALES.slice(0, 2) }).expect(200);
    expect((await owner.get(`/entries/${id}`)).body.translations).toEqual({});
    expect((await collections().publishedEntries.findOne({}))!.translations).toEqual({});
  });

  it('export in a locale', async () => {
    const { owner } = await setup();
    const { id } = (await owner.post('/entries', { contentType: 'product', fields: { title: 'Mug', summary: 'A mug' } })).body;
    await owner.put(`/entries/${id}/translations/fr-fr`, { fields: { title: 'Tasse' }, version: 1 }).expect(200);
    const exp = (await owner.post(`/entries/${id}/exports`, { format: 'pdf', locale: 'fr-fr' })).body;
    await runDueJobs();
    const html = vi.mocked(pdf.htmlToPdf).mock.calls[0]![0];
    expect(html).toContain('Tasse');
    expect(html).toContain('A mug');   // not translated: the default locale's
    expect((await owner.get(`/exports/${exp.id}`)).body.filename).toBe('Mug (fr-fr) - Default.pdf');
  });
});

describe('the Delivery API in a locale', () => {
  it('falls back field by field, and shares untranslatable fields', async () => {
    const { owner } = await setup();
    const maker = (await owner.post('/entries', { contentType: 'maker', fields: { title: 'Potter' } })).body.id;
    await owner.put(`/entries/${maker}/translations/fr-fr`, { fields: { title: 'Potier' }, version: 1 }).expect(200);
    const { id } = (await owner.post('/entries', { contentType: 'product', fields: { title: 'Mug', summary: 'A mug', price: 5, maker } })).body;
    await owner.put(`/entries/${id}/translations/fr-fr`, { fields: { title: 'Tasse', summary: 'Une tasse' }, version: 1 }).expect(200);
    await owner.put(`/entries/${id}/translations/fr-ca`, { fields: { title: 'Tasse à café' }, version: 2 }).expect(200);
    await owner.post(`/entries/${maker}/publish`, { environments: ['production'], version: 2 }).expect(200);
    await owner.post(`/entries/${id}/publish`, { environments: ['production'], version: 3 }).expect(200);
    const token = (await owner.post('/tokens', { name: 'Site', environment: 'production' })).body.token as string;
    const get = (p: string) => api().get(`/v1/delivery${p}`).set('Authorization', `Bearer ${token}`);

    const ca = (await get(`/content-types/product/entries/${id}?locale=fr-CA&include=maker`)).body.entry;
    expect(ca).toMatchObject({ locale: 'fr-ca', fields: { title: 'Tasse à café', summary: 'Une tasse', price: 5, maker: { title: 'Potter', fields: { title: 'Potier' } } } });
    expect((await get(`/content-types/product/entries/${id}`)).body.entry.fields.title).toBe('Mug');
    expect((await get('/content-types/product/entries?locale=fr-fr')).body.entries[0].fields.title).toBe('Tasse');
    expect((await get(`/content-types/product/entries/${id}?locale=de-de`)).status).toBe(400);
    expect((await get('/locales')).body).toEqual({ defaultLocale: 'en-us', locales: LOCALES });
  });

  it('supports per-locale publishing, unpublishing, delivery fallback, strictLocale, and localized where/order', async () => {
    const { owner } = await setup();
    const a = (await owner.post('/entries', { contentType: 'product', fields: { title: 'Apple', summary: 'Red fruit', price: 3 } })).body.id;
    await owner.put(`/entries/${a}/translations/fr-fr`, { fields: { title: 'Pomme', summary: 'Fruit rouge' }, version: 1 }).expect(200);
    const b = (await owner.post('/entries', { contentType: 'product', fields: { title: 'Zebra', summary: 'Striped', price: 10 } })).body.id;
    await owner.put(`/entries/${b}/translations/fr-fr`, { fields: { title: 'Abricot' }, version: 1 }).expect(200);

    // Publish only fr-fr for entry a, and all locales for entry b
    const pubA = await owner.post(`/entries/${a}/publish`, { environments: ['production'], version: 2, locales: ['fr-fr'] }).expect(200);
    expect(pubA.body.publishedLocales).toEqual({ production: ['fr-fr'] });
    expect(pubA.body.translationStatus).toEqual([
      { locale: 'fr-fr', status: 'partial', filled: 2, total: 3, publishedIn: ['production'] },
      { locale: 'fr-ca', status: 'missing', filled: 0, total: 3, publishedIn: [] },
    ]);
    await owner.post(`/entries/${b}/publish`, { environments: ['production'], version: 2 }).expect(200);

    // Entry list includes publishedLocales & translationStatus
    const list = (await owner.get('/entries')).body;
    const itemA = list.items.find((i: { id: string }) => i.id === a);
    expect(itemA.publishedLocales).toEqual({ production: ['fr-fr'] });
    expect(itemA.translationStatus).toEqual([
      { locale: 'fr-fr', status: 'partial', filled: 2, total: 3, publishedIn: ['production'] },
      { locale: 'fr-ca', status: 'missing', filled: 0, total: 3, publishedIn: [] },
    ]);

    const token = (await owner.post('/tokens', { name: 'Site', environment: 'production' })).body.token as string;
    const get = (p: string) => api().get(`/v1/delivery${p}`).set('Authorization', `Bearer ${token}`);

    // Entry a is NOT published in en-us → 404 on single, excluded from list
    expect((await get(`/content-types/product/entries/${a}`)).status).toBe(404);
    expect((await get('/content-types/product/entries')).body.entries.map((e: { id: string }) => e.id)).toEqual([b]);

    // Entry a IS published in fr-fr; fr-ca falls back to fr-fr unless strictLocale=true
    const frA = (await get(`/content-types/product/entries/${a}?locale=fr-fr`)).body.entry;
    expect(frA).toMatchObject({ locale: 'fr-fr', fields: { title: 'Pomme', summary: 'Fruit rouge' } });
    const caFallback = (await get(`/content-types/product/entries/${a}?locale=fr-ca`)).body.entry;
    expect(caFallback).toMatchObject({ locale: 'fr-fr', fields: { title: 'Pomme' } });
    expect((await get(`/content-types/product/entries/${a}?locale=fr-ca&strictLocale=true`)).status).toBe(404);

    // Localized where & order in fr-fr: Abricot < Pomme (whereas in English Apple < Zebra)
    const orderedFr = (await get('/content-types/product/entries?locale=fr-fr&order=title')).body.entries;
    expect(orderedFr.map((e: { fields: { title: string } }) => e.fields.title)).toEqual(['Abricot', 'Pomme']);
    const whereFr = (await get(`/content-types/product/entries?locale=fr-fr&where=${encodeURIComponent(JSON.stringify({ title: { $startsWith: 'Pom' } }))}`)).body.entries;
    expect(whereFr.map((e: { id: string }) => e.id)).toEqual([a]);

    // Merge-publish en-us onto entry a without clobbering fr-fr
    await owner.post(`/entries/${a}/publish`, { environments: ['production'], version: 2, locales: ['en-us'] }).expect(200);
    expect((await get(`/content-types/product/entries/${a}`)).body.entry.fields.title).toBe('Apple');
    expect((await get(`/content-types/product/entries/${a}?locale=fr-fr`)).body.entry.fields.title).toBe('Pomme');

    // Unpublish only fr-fr from entry a → en-us remains live
    const unpubFr = await owner.post(`/entries/${a}/unpublish`, { environments: ['production'], locales: ['fr-fr'] }).expect(200);
    expect(unpubFr.body.publishedLocales).toEqual({ production: ['en-us'] });
    expect((await get(`/content-types/product/entries/${a}`)).status).toBe(200);
    expect((await get(`/content-types/product/entries/${a}?locale=fr-fr&strictLocale=true`)).status).toBe(404);

    // Unpublish last remaining locale (en-us) → removes PublishedEntryDoc completely
    const unpubEn = await owner.post(`/entries/${a}/unpublish`, { environments: ['production'], locales: ['en-us'] }).expect(200);
    expect(unpubEn.body.published).toEqual([]);
    expect((await get(`/content-types/product/entries/${a}`)).status).toBe(404);
  });
});