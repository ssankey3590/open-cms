import JSZip from 'jszip';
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

let store: ReturnType<typeof memoryStore>;
beforeEach(() => { store = memoryStore(); setStore(store); });
afterEach(() => setStore(null));

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'body', displayName: 'Body', type: 'rich_text', required: true },
];
const text = (t: string, marks?: object[]) => ({ type: 'text', text: t, ...(marks && { marks }) });
const doc = (...content: object[]) => ({ type: 'doc', content });
const p = (...content: object[]) => ({ type: 'paragraph', content });

async function setup() {
  const owner = await createUser();
  const project = await createProject((await createTeam())._id, [[owner, 'owner']]);
  const base = `/api/projects/${project._id}`;
  const cookie = await cookieFor(owner);
  const as = {
    get: (path: string) => api().get(base + path).set('Cookie', cookie),
    post: (path: string, b: object = {}) => api().post(base + path).set('Cookie', cookie).send(b),
  };
  await as.post('/content-types', { title: 'Article', schema }).expect(201);
  return { as };
}

describe('rich text over the API', () => {
  it('stores what the editor sends, rebuilt from the allowlist', async () => {
    const { as } = await setup();
    const res = await as.post('/entries', {
      contentType: 'article',
      fields: { title: 'Hello', body: doc(p(text('Hi', [{ type: 'bold' }, { type: 'link', attrs: { href: 'javascript:alert(1)' } }])), { type: 'paragraph', attrs: { onload: 'x' } }) },
    });
    expect(res.status).toBe(201);
    expect(res.body.fields.body).toEqual(doc(p(text('Hi', [{ type: 'bold' }])), { type: 'paragraph' }));
    const stored = await collections().entries.findOne({});
    expect(JSON.stringify(stored!.fields)).not.toMatch(/javascript|onload/);
  });

  it('refuses content the editor can\'t produce', async () => {
    const { as } = await setup();
    const res = await as.post('/entries', { contentType: 'article', fields: { title: 'x', body: doc({ type: 'iframe', attrs: { src: 'https://evil.example' } }) } });
    expect(res.status).toBe(400);
    expect(res.body.details.errors).toEqual({ body: 'Unsupported content in rich text: iframe' });
  });

  it('is delivered as JSON, and can\'t be queried', async () => {
    const { as } = await setup();
    const body = doc({ type: 'heading', attrs: { level: 2 }, content: [text('Intro')] }, p(text('Text')));
    const { id } = (await as.post('/entries', { contentType: 'article', fields: { title: 'Hello', body } })).body;
    await as.post(`/entries/${id}/publish`, { environments: ['production'], version: 1 }).expect(200);
    const token = (await as.post('/tokens', { name: 'Site', environment: 'production' })).body.token as string;
    const get = (path: string) => api().get(`/v1/delivery${path}`).set('Authorization', `Bearer ${token}`);

    expect((await get(`/content-types/article/entries/${id}`)).body.entry.fields.body).toEqual(body);
    const q = await get(`/content-types/article/entries?where=${encodeURIComponent('{"body":"Intro"}')}`);
    expect(q.status).toBe(400);
    expect(q.body.error).toBe('"body" is rich text, which can\'t be queried');
  });

  it('keeps formatting and links in Word exports', async () => {
    const { as } = await setup();
    const body = doc(
      p(text('Bold', [{ type: 'bold' }]), text(' and '), text('a link', [{ type: 'link', attrs: { href: 'https://opencms.dev/' } }])),
      { type: 'orderedList', attrs: { start: 1 }, content: [{ type: 'listItem', content: [p(text('first'))] }] },
    );
    const { id } = (await as.post('/entries', { contentType: 'article', fields: { title: 'Hello', body } })).body;
    const exp = (await as.post(`/entries/${id}/exports`, { format: 'docx' })).body;
    await runDueJobs();
    expect((await as.get(`/exports/${exp.id}`)).body.status).toBe('done');

    const file = [...store.files.values()][0]!;
    const zip = await JSZip.loadAsync(file);
    const xml = await zip.file('word/document.xml')!.async('string');
    const rels = await zip.file('word/_rels/document.xml.rels')!.async('string');
    expect(xml).toMatch(/<w:b\/>[\s\S]*?<w:t[^>]*>Bold<\/w:t>/);
    expect(xml).toContain('<w:hyperlink');
    expect(rels).toContain('Target="https://opencms.dev/"');
    expect(xml).toMatch(/<w:numPr>[\s\S]*?first/);
  });
});