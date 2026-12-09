import sharp from 'sharp';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FieldDef } from '@opencms/shared';
import { memoryStore, setStore } from '../src/services/storage';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

vi.mock('../src/services/render/diagram', async importOriginal => ({
  ...await importOriginal<object>(),
  renderDiagramPng: vi.fn(async () => ({ png: Buffer.from('png'), width: 120, height: 80 })),
}));

beforeEach(() => setStore(memoryStore()));
afterEach(() => setStore(null));

// Type-checks `files` (name → source) together, in memory. Returns the error messages.
// skipLibCheck: TypeScript's own lib files needn't be checked (about half the time), and
// `files` are .ts, so they still are.
function typeErrors(files: Record<string, string>): string[] {
  const options: ts.CompilerOptions = {
    strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    types: [], lib: ['lib.es2022.d.ts'], skipLibCheck: true,
  };
  const host = ts.createCompilerHost(options);
  const read = host.readFile.bind(host);
  const exists = host.fileExists.bind(host);
  const sourceFile = host.getSourceFile.bind(host);
  host.fileExists = f => f in files || exists(f);
  host.readFile = f => files[f] ?? read(f);
  host.getSourceFile = (f, v) => (f in files ? ts.createSourceFile(f, files[f]!, v) : sourceFile(f, v));
  const program = ts.createProgram(Object.keys(files), options, host);
  return ts.getPreEmitDiagnostics(program).map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
}

const article: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true, localized: true },
  { uid: 'summary', displayName: 'Summary', type: 'multiline', localized: true },
  { uid: 'rating', displayName: 'Rating', type: 'number' },
  { uid: 'featured', displayName: 'Featured', type: 'boolean' },
  { uid: 'day', displayName: 'Day', type: 'date' },
  { uid: 'state', displayName: 'State', type: 'select', required: true, options: { choices: [{ value: 'live', label: 'Live' }, { value: 'old', label: 'Old' }] } },
  { uid: 'author', displayName: 'Author', type: 'reference', refTo: ['person'] },
  { uid: 'related', displayName: 'Related', type: 'reference', refTo: ['article', 'person'], multiple: true },
  { uid: 'hero', displayName: 'Hero', type: 'asset', options: { kind: 'image' } },
  { uid: 'files', displayName: 'Files', type: 'asset', multiple: true },
  { uid: 'body', displayName: 'Body', type: 'rich_text' },
  { uid: 'prices', displayName: 'Prices', type: 'table', options: { columns: ['Item', 'Price'] } },
  { uid: 'flow', displayName: 'Flow', type: 'diagram' },
  { uid: 'address', displayName: 'Address', type: 'global_field', globalFieldUid: 'address' },
  { uid: 'contacts', displayName: 'Contacts', type: 'group', multiple: true, fields: [{ uid: 'email', displayName: 'Email', type: 'text', required: true }] },
  {
    uid: 'sections', displayName: 'Sections', type: 'blocks', blocks: [
      { uid: 'quote', displayName: 'Quote', type: 'group', fields: [{ uid: 'text', displayName: 'Text', type: 'multiline', required: true }] },
      { uid: 'picture', displayName: 'Picture', type: 'group', fields: [{ uid: 'image', displayName: 'Image', type: 'asset', required: true }] },
    ],
  },
];

async function setup() {
  const owner = await createUser();
  const editor = await createUser();
  const project = await createProject((await createTeam())._id, [[owner, 'owner'], [editor, 'subscriber']]);
  const base = `/api/projects/${project._id}`;
  const cookie = await cookieFor(owner);
  const as = {
    get: (p: string) => api().get(base + p).set('Cookie', cookie),
    post: (p: string, b: object = {}) => api().post(base + p).set('Cookie', cookie).send(b),
    put: (p: string, b: object) => api().put(base + p).set('Cookie', cookie).send(b),
    upload: (data: Buffer) => api().post(`${base}/assets`).set('Cookie', cookie).set('Content-Type', 'image/png').set('X-Filename', 'a.png').send(data),
  };
  await as.put('/locales', { locales: [{ code: 'en-us', name: 'English' }, { code: 'fr-fr', name: 'French' }] }).expect(200);
  await as.post('/global-fields', { title: 'Address', schema: [{ uid: 'city', displayName: 'City', type: 'text', required: true }] }).expect(201);
  await as.post('/content-types', { title: 'Person', schema: [{ uid: 'title', displayName: 'Name', type: 'text', required: true }] }).expect(201);
  await as.post('/content-types', { title: 'Article', schema: article }).expect(201);
  const token = (await as.post('/tokens', { name: 'Site', environment: 'production' })).body.token as string;
  return { as, project, token, subscriber: await cookieFor(editor) };
}

describe('TypeScript types', () => {
  it('describe what the Delivery API returns', async () => {
    const { as, token } = await setup();
    const png = await sharp({ create: { width: 8, height: 6, channels: 3, background: '#000' } }).png().toBuffer();
    const img = (await as.upload(png)).body as { id: string };
    const publish = async (id: string, version = 1) => as.post(`/entries/${id}/publish`, { environments: ['production'], version }).expect(200);

    const person = (await as.post('/entries', { contentType: 'person', fields: { title: 'Ann' } })).body.id;
    await publish(person);
    const full = (await as.post('/entries', {
      contentType: 'article',
      fields: {
        title: 'Hello', summary: 'Hi', rating: 4, featured: true, day: '2026-10-30', state: 'live', author: person, related: [person], hero: { assetId: img.id, caption: 'The hero' }, files: [img.id],
        body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hi', marks: [{ type: 'bold' }] }] }, { type: 'image', attrs: { assetId: img.id, alt: '', caption: 'Inline' } }] },
        prices: { header: ['Item', 'Price'], rows: [['Tea', '2.50']] },
        flow: { xml: '<mxfile><diagram id="d"><mxGraphModel><root><mxCell id="0"/></root></mxGraphModel></diagram></mxfile>', caption: 'The flow' },
        address: { city: 'Oslo' }, contacts: [{ email: 'a@b.co' }], sections: [{ _block: 'quote', text: 'Q' }, { _block: 'picture', image: img.id }],
      },
    })).body.id;
    await as.put(`/entries/${full}/translations/fr-fr`, { fields: { title: 'Bonjour' }, version: 1 }).expect(200);
    await publish(full, 2);
    // Everything optional left empty.
    const empty = (await as.post('/entries', { contentType: 'article', fields: { title: 'Bare', summary: '', rating: null, state: 'old', author: '', body: null, prices: null } })).body.id;
    await publish(empty);

    const get = async (p: string) => (await api().get(`/v1/delivery${p}`).set('Authorization', `Bearer ${token}`).expect(200)).body as unknown;
    const types = await api().get('/v1/delivery/types').set('Authorization', `Bearer ${token}`);
    expect(types.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(types.text).toContain("export type ArticleEntry = Entry<'article', ArticleFields>;");

    const responses = {
      list: await get('/content-types/article/entries?count=true'),
      included: await get(`/content-types/article/entries/${full}?include=author,related&locale=fr-fr`),
      people: await get('/content-types/person/entries'),
    };
    const usage = `
      import type { EntriesResponse, EntryResponse } from './opencms';
      export const list: EntriesResponse<'article'> = ${JSON.stringify(responses.list)};
      export const included: EntryResponse<'article'> = ${JSON.stringify(responses.included)};
      export const people: EntriesResponse<'person'> = ${JSON.stringify(responses.people)};
    `;
    expect(typeErrors({ '/opencms.ts': types.text, '/usage.ts': usage })).toEqual([]);
  });

  it('download from the admin UI for anyone who can read the content model', async () => {
    const { project, subscriber } = await setup();
    const res = await api().get(`/api/projects/${project._id}/types`).set('Cookie', subscriber);
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toBe(`attachment; filename="${project.slug}-types.ts"`);
    expect(res.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(res.text).toContain('export interface Address {');
    expect((await api().get('/v1/delivery/types')).status).toBe(401);
  });
});