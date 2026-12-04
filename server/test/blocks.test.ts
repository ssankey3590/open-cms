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

beforeEach(() => setStore(memoryStore()));
afterEach(() => { setStore(null); vi.mocked(pdf.htmlToPdf).mockClear(); });

const title: FieldDef = { uid: 'title', displayName: 'Title', type: 'text', required: true };
const page: FieldDef[] = [title, {
  uid: 'sections', displayName: 'Sections', type: 'blocks', required: true,
  blocks: [
    { uid: 'hero', displayName: 'Hero', type: 'group', fields: [
      { uid: 'heading', displayName: 'Heading', type: 'text', required: true },
      { uid: 'author', displayName: 'Author', type: 'reference', refTo: ['person'] },
    ] },
    { uid: 'quote', displayName: 'Quote', type: 'group', fields: [
      { uid: 'heading', displayName: 'Heading', type: 'text' },
      { uid: 'stars', displayName: 'Stars', type: 'number' },
    ] },
    { uid: 'stat', displayName: 'Stat', type: 'group', fields: [{ uid: 'stars', displayName: 'Stars', type: 'text' }] },
  ],
}];

async function setup() {
  const owner = await createUser();
  const project = await createProject((await createTeam())._id, [[owner, 'owner']]);
  const base = `/api/projects/${project._id}`;
  const cookie = await cookieFor(owner);
  const as = {
    get: (p: string) => api().get(base + p).set('Cookie', cookie),
    put: (p: string, b: object) => api().put(base + p).set('Cookie', cookie).send(b),
    post: (p: string, b: object = {}) => api().post(base + p).set('Cookie', cookie).send(b),
  };
  await as.post('/content-types', { title: 'Person', schema: [title] }).expect(201);
  await as.post('/content-types', { title: 'Page', schema: page }).expect(201);
  const create = async (contentType: string, fields: object) => {
    const res = await as.post('/entries', { contentType, fields });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.id as string;
  };
  return { as, create };
}

describe('modular blocks over the API', () => {
  it('saves blocks of each type and validates them by type', async () => {
    const { as, create } = await setup();
    const ada = await create('person', { title: 'Ada' });
    const id = await create('page', { title: 'Home', sections: [{ _block: 'hero', heading: 'Welcome', author: ada }, { _block: 'quote', stars: 5 }] });
    expect((await as.get(`/entries/${id}`)).body).toMatchObject({
      fields: { sections: [{ _block: 'hero', heading: 'Welcome', author: ada }, { _block: 'quote', stars: 5 }] },
      referenced: { [ada]: { title: 'Ada' } },
    });

    const bad = await as.post('/entries', { contentType: 'page', fields: { title: 'x', sections: [{ _block: 'quote', stars: 'five' }, { _block: 'Banner!' }] } });
    expect(bad.body.details.errors).toEqual({ 'sections.0.stars': 'Enter a number', 'sections.1': 'Unknown block type' });
  });

  it('keeps blocks of a removed type in drafts, but not when publishing', async () => {
    const { as, create } = await setup();
    const id = await create('page', { title: 'Home', sections: [{ _block: 'quote', heading: 'Hi' }] });
    await as.post(`/entries/${id}/publish`, { environments: ['production'], version: 1 }).expect(200);

    // Remove the Quote block type.
    const ct = (await as.get('/content-types/page')).body;
    const blocks = ct.schema[1].blocks.filter((b: { uid: string }) => b.uid !== 'quote');
    await as.put('/content-types/page', {
      title: 'Page', titleField: 'title', schema: [title, { ...ct.schema[1], blocks }], version: ct.version, acknowledgeBreakingChanges: true,
    }).expect(200);

    // Drafts still save, keeping the block.
    const edited = await as.put(`/entries/${id}`, { fields: { title: 'Home!', sections: [{ _block: 'quote', heading: 'Hi' }] }, version: 1 });
    expect(edited.status).toBe(200);
    expect(edited.body.fields.sections).toEqual([{ _block: 'quote', heading: 'Hi' }]);

    const publish = await as.post(`/entries/${id}/publish`, { environments: ['production'], version: edited.body.version });
    expect(publish.body.details.errors).toEqual({ 'sections.0': 'This block type no longer exists; remove the block' });
  });

  it('refuses blocks of a type the entry never held, even in drafts', async () => {
    const { as, create } = await setup();
    const made = await as.post('/entries', { contentType: 'page', fields: { title: 'Home', sections: [{ _block: 'banner', text: 'x' }] } });
    expect(made.body.details).toEqual({ code: 'invalid_entry', errors: { 'sections.0': 'Unknown block type' } });

    const id = await create('page', { title: 'Home', sections: [] });
    const added = await as.put(`/entries/${id}`, { fields: { title: 'Home', sections: [{ _block: 'banner', text: 'x' }] }, version: 1 });
    expect(added.body.details.errors).toEqual({ 'sections.0': 'Unknown block type' });
  });

  it('checks references inside blocks', async () => {
    const { as, create } = await setup();
    const other = await create('page', { title: 'Other' });
    const res = await as.post('/entries', { contentType: 'page', fields: { title: 'x', sections: [{ _block: 'hero', heading: 'h', author: other }] } });
    expect(res.body.details.errors).toEqual({ 'sections.0.author': 'That entry is of a content type this field can’t link to' });
  });

  it('exports each block with the default template', async () => {
    const { as, create } = await setup();
    const id = await create('page', { title: 'Home', sections: [{ _block: 'quote', heading: 'Kind words', stars: 4 }] });
    await as.post(`/entries/${id}/exports`, { format: 'pdf' }).expect(202);
    await runDueJobs();
    const html = vi.mocked(pdf.htmlToPdf).mock.calls[0]![0];
    expect(html).toContain('<h3>Quote</h3>');
    expect(html).toContain('Kind words');
  });

  it('can be queried and included through in the Delivery API', async () => {
    const { as, create } = await setup();
    const ada = await create('person', { title: 'Ada' });
    const home = await create('page', { title: 'Home', sections: [{ _block: 'hero', heading: 'Welcome', author: ada }] });
    const about = await create('page', { title: 'About', sections: [{ _block: 'quote', heading: 'Hi', stars: 3 }] });
    for (const id of [ada, home, about]) await as.post(`/entries/${id}/publish`, { environments: ['production'], version: 1 }).expect(200);
    const token = (await as.post('/tokens', { name: 'Site', environment: 'production' })).body.token as string;
    const get = (p: string) => api().get(`/v1/delivery${p}`).set('Authorization', `Bearer ${token}`);
    const where = (w: object) => `/content-types/page/entries?where=${encodeURIComponent(JSON.stringify(w))}`;

    expect((await get(where({ 'sections.heading': 'Welcome' }))).body.entries.map((e: { title: string }) => e.title)).toEqual(['Home']);
    // "stars" is a number in Quote but text in Stat: ambiguous, so refused.
    const ambiguous = await get(where({ 'sections.stars': 3 }));
    expect(ambiguous.status).toBe(400);
    expect(ambiguous.body.error).toMatch(/different kind of field in different block types/);

    const included = await get(`/content-types/page/entries/${home}?include=sections.author`);
    expect(included.body.entry.fields.sections[0]).toMatchObject({ _block: 'hero', author: { title: 'Ada', contentType: 'person' } });
  });
});