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

const png = (width = 64, height = 48) => sharp({ create: { width, height, channels: 3, background: '#1a5276' } }).png().toBuffer();

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'photo', displayName: 'Photo', type: 'asset', options: { kind: 'image' } },
  { uid: 'files', displayName: 'Files', type: 'asset', multiple: true },
];

async function setup() {
  const users = { owner: await createUser(), author: await createUser(), author2: await createUser(), subscriber: await createUser() };
  const team = await createTeam();
  const project = await createProject(team._id, [[users.owner, 'owner'], [users.author, 'author'], [users.author2, 'author'], [users.subscriber, 'subscriber']]);
  const base = `/api/projects/${project._id}`;
  const as = async (u: { _id: unknown }) => {
    const cookie = await cookieFor(u as never);
    return {
      get: (p: string) => api().get(base + p).set('Cookie', cookie),
      post: (p: string, b: object = {}) => api().post(base + p).set('Cookie', cookie).send(b),
      put: (p: string, b: object) => api().put(base + p).set('Cookie', cookie).send(b),
      patch: (p: string, b: object) => api().patch(base + p).set('Cookie', cookie).send(b),
      del: (p: string) => api().delete(base + p).set('Cookie', cookie),
      upload: (data: Buffer, filename: string, type: string, path = '/assets', method: 'post' | 'put' = 'post') =>
        api()[method](base + path).set('Cookie', cookie).set('Content-Type', type).set('X-Filename', encodeURIComponent(filename)).send(data),
    };
  };
  const owner = await as(users.owner);
  await owner.post('/content-types', { title: 'Article', schema }).expect(201);
  return { owner, author: await as(users.author), author2: await as(users.author2), subscriber: await as(users.subscriber), users, project };
}

describe('uploading', () => {
  it('stores images with their size, named after the file', async () => {
    const { author } = await setup();
    const res = await author.upload(await png(), 'Team photo.png', 'image/png');
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ filename: 'Team photo.png', title: 'Team photo', kind: 'image', contentType: 'image/png', width: 64, height: 48, version: 1 });
    expect(res.body.publicUrl).toMatch(new RegExp(`^/v1/assets/${res.body.id}/1/[A-Za-z0-9_-]{32}/Team%20photo\\.png$`));
  });

  it('checks the content, not just the declared type', async () => {
    const { author } = await setup();
    expect((await author.upload(Buffer.from('<svg onload="alert(1)"/>'), 'x.svg', 'image/svg+xml')).status).toBe(400);
    expect((await author.upload(Buffer.from('<script>alert(1)</script>'), 'x.png', 'image/png')).body.error).toMatch(/isn't a valid PNG/);
    expect((await author.upload(await png(), 'x.jpg', 'image/jpeg')).body.error).toMatch(/isn't a JPEG/);
    // A good header with broken image data after it (bytes flipped inside the IDAT chunk).
    const broken = Buffer.from(await png());
    for (let i = broken.length - 30; i < broken.length - 16; i++) broken[i] = broken[i]! ^ 0xff;
    expect((await author.upload(broken, 'broken.png', 'image/png')).body.error).toMatch(/damaged/);
    expect((await author.upload(Buffer.from('not a pdf'), 'x.pdf', 'application/pdf')).status).toBe(400);
    expect((await author.upload(Buffer.from('%PDF-1.7\n…'), 'Report.pdf', 'application/octet-stream')).body).toMatchObject({ kind: 'document', contentType: 'application/pdf' });
  });

  it('needs assets.upload', async () => {
    const { subscriber } = await setup();
    expect((await subscriber.upload(await png(), 'a.png', 'image/png')).status).toBe(403);
  });

  it('lists newest first, filtered by kind or text', async () => {
    const { author } = await setup();
    await author.upload(await png(), 'logo.png', 'image/png');
    await author.upload(Buffer.from('%PDF-1.7'), 'handbook.pdf', 'application/pdf');
    expect((await author.get('/assets')).body.items.map((a: { filename: string }) => a.filename)).toEqual(['handbook.pdf', 'logo.png']);
    expect((await author.get('/assets?kind=image')).body.total).toBe(1);
    expect((await author.get('/assets?q=HAND')).body.items[0].filename).toBe('handbook.pdf');
  });
});

describe('serving files', () => {
  it('sends images inline and documents as downloads, never as runnable pages', async () => {
    const { author } = await setup();
    const img = (await author.upload(await png(), 'a.png', 'image/png')).body;
    const doc = (await author.upload(Buffer.from('%PDF-1.7'), 'b.pdf', 'application/pdf')).body;
    const imgRes = await author.get(`/assets/${img.id}/file`);
    expect(imgRes.headers).toMatchObject({ 'content-type': 'image/png', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" });
    expect(imgRes.headers['content-disposition']).toMatch(/^inline/);
    expect((await author.get(`/assets/${doc.id}/file`)).headers['content-disposition']).toMatch(/^attachment/);
  });

  it('resizes and converts images, and keeps each size', async () => {
    const { author } = await setup();
    const img = (await author.upload(await png(400, 300), 'a.png', 'image/png')).body;
    const res = await author.get(`/assets/${img.id}/file?w=100&format=webp`).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(res.headers['content-type']).toBe('image/webp');
    expect(await sharp(res.body as Buffer).metadata()).toMatchObject({ format: 'webp', width: 100, height: 75 });
    await author.get(`/assets/${img.id}/file?w=100&format=webp`).expect(200);
    expect((await collections().assets.findOne({}))!.variants).toEqual(['w100_webp']);
    expect((await author.get(`/assets/${img.id}/file?w=99999`)).status).toBe(400);
  });

  it('serves signed public URLs without a login, until the file is replaced', async () => {
    const { author } = await setup();
    const img = (await author.upload(await png(), 'a.png', 'image/png')).body;
    const pub = await api().get(img.publicUrl).set('Origin', 'https://site.example');
    expect(pub.status).toBe(200);
    expect(pub.headers).toMatchObject({ 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=31536000, immutable' });
    expect((await api().get(img.publicUrl.replace(/\/[^/]{32}\//, '/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/'))).status).toBe(404);

    const replaced = (await author.upload(await png(10, 10), 'b.png', 'image/png', `/assets/${img.id}/file`, 'put')).body;
    expect(replaced).toMatchObject({ version: 2, width: 10, filename: 'b.png' });
    expect((await api().get(img.publicUrl)).status).toBe(404);
    expect((await api().get(replaced.publicUrl)).status).toBe(200);
    expect((await author.upload(Buffer.from('%PDF-1.7'), 'c.pdf', 'application/pdf', `/assets/${img.id}/file`, 'put')).status).toBe(400);
  });
});

describe('asset fields', () => {
  it('take this project\'s assets, images only where the field says so', async () => {
    const { owner, author, users, project } = await setup();
    const img = (await author.upload(await png(), 'a.png', 'image/png')).body;
    const doc = (await author.upload(Buffer.from('%PDF-1.7'), 'b.pdf', 'application/pdf')).body;
    const wrongKind = await owner.post('/entries', { contentType: 'article', fields: { title: 'x', photo: doc.id } });
    expect(wrongKind.body.details.errors).toEqual({ photo: 'Choose an image' });

    const other = await createProject(project.teamId, [[users.owner, 'owner']]);
    const foreign = (await api().post(`/api/projects/${other._id}/assets`).set('Cookie', await cookieFor(users.owner)).set('Content-Type', 'image/png').set('X-Filename', 'f.png').send(await png())).body;
    expect((await owner.post('/entries', { contentType: 'article', fields: { title: 'x', photo: foreign.id } })).body.details.errors).toEqual({ photo: 'That file no longer exists' });

    const ok = await owner.post('/entries', { contentType: 'article', fields: { title: 'x', photo: img.id, files: [doc.id] } });
    expect(ok.status).toBe(201);
    expect(Object.keys(ok.body.assets).sort()).toEqual([img.id, doc.id].sort());
    expect((await owner.get(`/assets/${img.id}`)).body.usedBy).toEqual([{ id: ok.body.id, title: 'x' }]);
  });

  it('keep a file from being deleted while published content uses it', async () => {
    const { owner, author, author2 } = await setup();
    const img = (await author.upload(await png(), 'a.png', 'image/png')).body;
    expect((await author2.del(`/assets/${img.id}`)).status).toBe(403);   // not theirs

    const { id } = (await owner.post('/entries', { contentType: 'article', fields: { title: 'x', photo: img.id } })).body;
    await owner.post(`/entries/${id}/publish`, { environments: ['production'], version: 1 }).expect(200);
    const blocked = await author.del(`/assets/${img.id}`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.details).toEqual({ code: 'asset_in_use', published: 1 });

    await owner.post(`/entries/${id}/unpublish`, { environments: ['production'] }).expect(200);
    expect((await author.del(`/assets/${img.id}`)).status).toBe(204);
    expect((await api().get(img.publicUrl)).status).toBe(404);
  });

  it('print the file\'s title in documents', async () => {
    const { owner, author } = await setup();
    const img = (await author.upload(await png(), 'Site plan.png', 'image/png')).body;
    const { id } = (await owner.post('/entries', { contentType: 'article', fields: { title: 'x', photo: img.id } })).body;
    await owner.post(`/entries/${id}/exports`, { format: 'pdf' }).expect(202);
    await runDueJobs();
    expect(vi.mocked(pdf.htmlToPdf).mock.calls[0]![0]).toContain('Site plan');
  });

  it('come as assets with public URLs in the Delivery API', async () => {
    const { owner, author } = await setup();
    const img = (await author.upload(await png(), 'a.png', 'image/png')).body;
    await author.patch(`/assets/${img.id}`, { title: 'Hero', alt: 'Our team' }).expect(200);
    const { id } = (await owner.post('/entries', { contentType: 'article', fields: { title: 'x', photo: img.id } })).body;
    await owner.post(`/entries/${id}/publish`, { environments: ['production'], version: 1 }).expect(200);
    const token = (await owner.post('/tokens', { name: 'Site', environment: 'production' })).body.token as string;
    const get = (p: string) => api().get(`/v1/delivery${p}`).set('Authorization', `Bearer ${token}`);

    const entry = (await get(`/content-types/article/entries/${id}`)).body.entry;
    expect(entry.fields.photo).toEqual({
      id: img.id, filename: 'a.png', title: 'Hero', alt: 'Our team', contentType: 'image/png', kind: 'image', size: img.size,
      width: 64, height: 48, url: img.publicUrl, caption: '',
    });
    expect((await get(`/assets/${img.id}`)).body.asset.url).toBe(img.publicUrl);
    expect((await api().get(`${entry.fields.photo.url}?w=32`)).status).toBe(200);
  });
});