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
const company: FieldDef[] = [title];
const person: FieldDef[] = [title, { uid: 'company', displayName: 'Company', type: 'reference', refTo: ['company'] }];
const article: FieldDef[] = [
  title,
  { uid: 'author', displayName: 'Author', type: 'reference', refTo: ['person'] },
  { uid: 'related', displayName: 'Related', type: 'reference', refTo: ['article'], multiple: true },
  { uid: 'sections', displayName: 'Sections', type: 'group', multiple: true, fields: [{ uid: 'owner', displayName: 'Owner', type: 'reference', refTo: ['person'] }] },
];

async function setup() {
  const owner = await createUser();
  const team = await createTeam();
  const project = await createProject(team._id, [[owner, 'owner']]);
  const base = `/api/projects/${project._id}`;
  const cookie = await cookieFor(owner);
  const as = {
    get: (p: string) => api().get(base + p).set('Cookie', cookie),
    post: (p: string, b: object = {}) => api().post(base + p).set('Cookie', cookie).send(b),
    put: (p: string, b: object) => api().put(base + p).set('Cookie', cookie).send(b),
    del: (p: string) => api().delete(base + p).set('Cookie', cookie),
  };
  for (const [t, schema] of [['Company', company], ['Person', person], ['Article', article]] as const) {
    await as.post('/content-types', { title: t, schema }).expect(201);
  }
  const create = async (contentType: string, fields: object) => {
    const res = await as.post('/entries', { contentType, fields });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };
  const publish = (id: string, version = 1) => as.post(`/entries/${id}/publish`, { environments: ['production'], version }).expect(200);
  return { as, owner, project, create, publish };
}

describe('reference fields in schemas', () => {
  it('must link to content types of the project, and may link to their own', async () => {
    const { as } = await setup();
    const bad = await as.post('/content-types', { title: 'Page', schema: [title, { uid: 'x', displayName: 'X', type: 'reference', refTo: ['nope'] }] });
    expect(bad.status).toBe(400);
    expect(bad.body.details.issues).toEqual([{ path: [1, 'refTo', 0], message: 'There\'s no content type "nope"' }]);
    expect((await as.post('/content-types', { title: 'Page', schema: [title, { uid: 'parent', displayName: 'Parent', type: 'reference', refTo: ['page'] }] })).status).toBe(201);
  });

  it('keep a linked-to content type from being deleted', async () => {
    const { as } = await setup();
    const res = await as.del('/content-types/person');
    expect(res.status).toBe(409);
    expect(res.body.details).toEqual({ code: 'referenced', by: ['Article'] });
  });
});

describe('references in entries', () => {
  it('must point at an entry of an allowed content type in the same project', async () => {
    const { as, create, owner, project } = await setup();
    const ada = await create('person', { title: 'Ada' });
    const acme = await create('company', { title: 'Acme' });

    const wrongType = await as.post('/entries', { contentType: 'article', fields: { title: 'A', author: acme } });
    expect(wrongType.body.details).toEqual({ code: 'invalid_entry', errors: { author: 'That entry is of a content type this field can’t link to' } });

    const other = await createProject(project.teamId, [[owner, 'owner']]);
    await api().post(`/api/projects/${other._id}/content-types`).set('Cookie', await cookieFor(owner)).send({ title: 'Person', schema: [title] }).expect(201);
    const foreign = (await api().post(`/api/projects/${other._id}/entries`).set('Cookie', await cookieFor(owner)).send({ contentType: 'person', fields: { title: 'Elsewhere' } })).body.id;
    const crossProject = await as.post('/entries', { contentType: 'article', fields: { title: 'A', sections: [{ owner: foreign }] } });
    expect(crossProject.body.details.errors).toEqual({ 'sections.0.owner': 'That entry no longer exists' });

    const ok = await as.post('/entries', { contentType: 'article', fields: { title: 'A', author: ada } });
    expect(ok.status).toBe(201);
    expect(ok.body.referenced).toEqual({ [ada]: { title: 'Ada', contentTypeUid: 'person' } });
  });

  it('keep links to entries deleted since in drafts, but not new ones, nor at review or publishing', async () => {
    const { as, create } = await setup();
    const ada = await create('person', { title: 'Ada' });
    const grace = await create('person', { title: 'Grace' });
    const id = await create('article', { title: 'A', author: ada });
    await as.del(`/entries/${ada}`).expect(204);
    await as.del(`/entries/${grace}`).expect(204);

    // Saving other changes still works: the link the entry already had stays.
    const saved = await as.put(`/entries/${id}`, { fields: { title: 'A!', author: ada }, version: 1 });
    expect(saved.status).toBe(200);
    expect(saved.body.fields.author).toBe(ada);

    // A link to a deleted entry it didn't have is refused.
    const added = await as.put(`/entries/${id}`, { fields: { title: 'A!', author: ada, related: [], sections: [{ owner: grace }] }, version: 2 });
    expect(added.body.details.errors).toEqual({ 'sections.0.owner': 'That entry no longer exists' });

    // Review and publishing need it gone.
    const removeIt = { code: 'invalid_entry', errors: { author: 'That entry no longer exists; remove the link' } };
    const submit = await as.post(`/entries/${id}/workflow`, { to: 'in_review', version: 2 });
    expect(submit.status).toBe(400);
    expect(submit.body.details).toEqual(removeIt);
    const publish = await as.post(`/entries/${id}/publish`, { environments: ['production'], version: 2 });
    expect(publish.status).toBe(400);
    expect(publish.body.details).toEqual(removeIt);

    await as.put(`/entries/${id}`, { fields: { title: 'A!' }, version: 2 }).expect(200);
    await as.post(`/entries/${id}/workflow`, { to: 'in_review', version: 3 }).expect(200);
  });

  it('keep a restored version\'s links to entries deleted since', async () => {
    const { as, create } = await setup();
    const ada = await create('person', { title: 'Ada' });
    const id = await create('article', { title: 'A', author: ada });
    await as.put(`/entries/${id}`, { fields: { title: 'A' }, version: 1 }).expect(200);
    await as.del(`/entries/${ada}`).expect(204);

    const restored = await as.put(`/entries/${id}`, { fields: { title: 'A', author: ada }, version: 2, restoredFrom: 1 });
    expect(restored.status).toBe(200);
    expect(restored.body.fields.author).toBe(ada);
  });

  it('can be searched for across several content types, or fetched by id', async () => {
    const { as, create } = await setup();
    const ada = await create('person', { title: 'Ada' });
    await create('company', { title: 'Acme' });
    await create('article', { title: 'Engines' });
    expect((await as.get('/entries?contentType=person,company')).body.total).toBe(2);
    expect((await as.get(`/entries?ids=${ada}`)).body.items.map((e: { title: string }) => e.title)).toEqual(['Ada']);
    expect((await as.get('/entries?ids=nope')).status).toBe(400);
  });

  it('print the linked entry\'s title in exports', async () => {
    const { as, create } = await setup();
    const ada = await create('person', { title: 'Ada Lovelace' });
    const id = await create('article', { title: 'Engines', author: ada });
    await as.post(`/entries/${id}/exports`, { format: 'pdf' }).expect(202);
    await runDueJobs();
    expect(vi.mocked(pdf.htmlToPdf).mock.calls[0]![0]).toContain('Ada Lovelace');
  });
});

describe('include in the Delivery API', () => {
  async function site() {
    const ctx = await setup();
    const { as, create, publish } = ctx;
    const acme = await create('company', { title: 'Acme' });
    const ada = await create('person', { title: 'Ada', company: acme });
    const grace = await create('person', { title: 'Grace' });          // never published
    const older = await create('article', { title: 'Older' });
    const draft = await create('article', { title: 'Draft article' });  // never published
    const art = await create('article', { title: 'Engines', author: ada, related: [older, draft], sections: [{ owner: grace }, { owner: ada }] });
    for (const id of [acme, ada, older, art]) await publish(id);
    const token = (await as.post('/tokens', { name: 'Site', environment: 'production' })).body.token as string;
    const get = (path: string) => api().get(`/v1/delivery${path}`).set('Authorization', `Bearer ${token}`);
    return { ...ctx, ids: { acme, ada, grace, older, art }, get };
  }

  it('leaves references as ids unless asked', async () => {
    const { get, ids } = await site();
    const res = await get(`/content-types/article/entries/${ids.art}`);
    expect(res.body.entry.fields.author).toBe(ids.ada);
  });

  it('resolves references to published entries in the same environment', async () => {
    const { get, ids } = await site();
    const { fields } = (await get(`/content-types/article/entries/${ids.art}?include=author,related,sections.owner`)).body.entry;
    expect(fields.author).toMatchObject({ id: ids.ada, contentType: 'person', title: 'Ada', fields: { company: ids.acme } });
    // Unpublished entries are left out of lists, and null where a single value was.
    expect(fields.related.map((e: { title: string }) => e.title)).toEqual(['Older']);
    expect(fields.sections.map((s: { owner: { title: string } | null }) => s.owner?.title ?? null)).toEqual([null, 'Ada']);
  });

  it('follows references across content types, in lists too', async () => {
    const { get } = await site();
    const res = await get('/content-types/article/entries?include=author.company&where=' + encodeURIComponent('{"title":"Engines"}'));
    expect(res.body.entries[0].fields.author.fields.company).toMatchObject({ title: 'Acme', contentType: 'company' });
  });

  it('refuses paths that aren\'t references', async () => {
    const { get, ids } = await site();
    for (const include of ['title', 'sections', 'nope', 'author.title', 'Author']) {
      const res = await get(`/content-types/article/entries/${ids.art}?include=${include}`);
      expect(res.status, include).toBe(400);
      expect(res.body.details.code).toBe('invalid_query');
    }
  });

  it('can filter on a reference by id', async () => {
    const { get, ids } = await site();
    const where = encodeURIComponent(JSON.stringify({ author: ids.ada }));
    expect((await get(`/content-types/article/entries?where=${where}`)).body.entries.map((e: { title: string }) => e.title)).toEqual(['Engines']);
  });
});