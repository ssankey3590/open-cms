import JSZip from 'jszip';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FieldDef } from '@opencms/shared';
import { runDueJobs } from '../src/services/jobs';
import { memoryStore, setStore } from '../src/services/storage';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

vi.mock('../src/services/render/pdf', () => ({
  htmlToPdf: vi.fn(async (html: string) => Buffer.from(html)),
  svgToPng: vi.fn(async () => Buffer.alloc(0)),
  closeBrowser: vi.fn(),
}));
const pdf = await import('../src/services/render/pdf');

let store: ReturnType<typeof memoryStore>;
beforeEach(() => { store = memoryStore(); setStore(store); });
afterEach(() => { setStore(null); vi.mocked(pdf.htmlToPdf).mockClear(); });

const image = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#1a5276' } }).png().toBuffer();

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'photo', displayName: 'Photo', type: 'asset', options: { kind: 'image' } },
  { uid: 'body', displayName: 'Body', type: 'rich_text' },
];
const richImage = (assetId: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'See:' }] }, { type: 'image', attrs: { assetId, alt: 'Inline' } }] });

async function setup() {
  const owner = await createUser();
  const project = await createProject((await createTeam())._id, [[owner, 'owner']]);
  const base = `/api/projects/${project._id}`;
  const cookie = await cookieFor(owner);
  const as = {
    get: (p: string) => api().get(base + p).set('Cookie', cookie),
    post: (p: string, b: object = {}) => api().post(base + p).set('Cookie', cookie).send(b),
    del: (p: string) => api().delete(base + p).set('Cookie', cookie),
    upload: async (data: Buffer, name: string, type: string) =>
      (await api().post(`${base}/assets`).set('Cookie', cookie).set('Content-Type', type).set('X-Filename', name).send(data)).body as { id: string },
  };
  await as.post('/content-types', { title: 'Page', schema }).expect(201);
  const big = await as.upload(await image(2400, 1200), 'big.png', 'image/png');
  const small = await as.upload(await image(40, 30), 'small.png', 'image/png');
  return { as, owner, project, big, small };
}

describe('images in exported documents', () => {
  it('are embedded in PDFs, scaled down, never fetched', async () => {
    const { as, big, small } = await setup();
    const { id } = (await as.post('/entries', { contentType: 'page', fields: { title: 'Home', photo: big.id, body: richImage(small.id) } })).body;
    await as.post(`/entries/${id}/exports`, { format: 'pdf' }).expect(202);
    await runDueJobs();

    const html = vi.mocked(pdf.htmlToPdf).mock.calls[0]![0];
    const srcs = [...html.matchAll(/<img src="([^"]+)"/g)].map(m => m[1]!);
    expect(srcs).toHaveLength(2);
    expect(srcs.every(s => s.startsWith('data:image/png;base64,'))).toBe(true);
    // The 2400 px photo is embedded at most 1600 px wide.
    expect(await sharp(Buffer.from(srcs[0]!.split(',')[1]!, 'base64')).metadata()).toMatchObject({ width: 1600, height: 800 });
    expect(html).toContain('img-src data:">');
  });

  it('are embedded in Word documents', async () => {
    const { as, big, small } = await setup();
    const { id } = (await as.post('/entries', { contentType: 'page', fields: { title: 'Home', photo: big.id, body: richImage(small.id) } })).body;
    await as.post(`/entries/${id}/exports`, { format: 'docx' }).expect(202);
    await runDueJobs();

    const docx = [...store.files.entries()].find(([k]) => k.endsWith('.docx'))![1];
    const zip = await JSZip.loadAsync(docx);
    expect(Object.keys(zip.files).filter(f => f.startsWith('word/media/') && !f.endsWith('/'))).toHaveLength(2);
    expect((await zip.file('word/document.xml')!.async('string')).match(/<w:drawing>/g)).toHaveLength(2);
  });
});

describe('images in rich text', () => {
  it('must be image assets of this project, and count as used', async () => {
    const { as, owner, project, small } = await setup();
    const pdfAsset = await as.upload(Buffer.from('%PDF-1.7'), 'a.pdf', 'application/pdf');
    expect((await as.post('/entries', { contentType: 'page', fields: { title: 'x', body: richImage(pdfAsset.id) } })).body.details.errors).toEqual({ body: 'Choose an image' });

    const other = await createProject(project.teamId, [[owner, 'owner']]);
    const foreign = (await api().post(`/api/projects/${other._id}/assets`).set('Cookie', await cookieFor(owner)).set('Content-Type', 'image/png').set('X-Filename', 'f.png').send(await image(4, 4))).body;
    expect((await as.post('/entries', { contentType: 'page', fields: { title: 'x', body: richImage(foreign.id) } })).body.details.errors).toEqual({ body: 'That file no longer exists' });

    const { id } = (await as.post('/entries', { contentType: 'page', fields: { title: 'x', body: richImage(small.id) } })).body;
    expect((await as.get(`/assets/${small.id}`)).body.usedBy).toEqual([{ id, title: 'x' }]);
    await as.post(`/entries/${id}/publish`, { environments: ['production'], version: 1 }).expect(200);
    expect((await as.del(`/assets/${small.id}`)).status).toBe(409);
  });

  it('come with a public URL and size in the Delivery API', async () => {
    const { as, small } = await setup();
    const { id } = (await as.post('/entries', { contentType: 'page', fields: { title: 'x', body: richImage(small.id) } })).body;
    await as.post(`/entries/${id}/publish`, { environments: ['production'], version: 1 }).expect(200);
    const token = (await as.post('/tokens', { name: 'Site', environment: 'production' })).body.token as string;
    const entry = (await api().get(`/v1/delivery/content-types/page/entries/${id}`).set('Authorization', `Bearer ${token}`)).body.entry;
    expect(entry.fields.body.content[1]).toEqual({
      type: 'image', attrs: { assetId: small.id, alt: 'Inline', url: expect.stringMatching(new RegExp(`^/v1/assets/${small.id}/1/`)), width: 40, height: 30 },
    });
  });
});