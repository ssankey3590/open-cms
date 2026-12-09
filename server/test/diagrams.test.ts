import JSZip from 'jszip';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FieldDef } from '@opencms/shared';
import * as diagram from '../src/services/render/diagram';
import * as pdf from '../src/services/render/pdf';
import { runDueJobs } from '../src/services/jobs';
import { memoryStore, setStore } from '../src/services/storage';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

vi.mock('../src/services/render/pdf', () => ({
  htmlToPdf: vi.fn(async (html: string) => Buffer.from(html)),
  svgToPng: vi.fn(async () => Buffer.alloc(0)),
  closeBrowser: vi.fn(),
}));

// draw.io itself runs in the e2e tests; here a render is a small PNG of a fixed size, and
// XML containing "broken" can't be drawn.
vi.mock('../src/services/render/diagram', async importOriginal => {
  const real = await importOriginal<typeof diagram>();
  return {
    ...real,
    renderDiagramPng: vi.fn(async (xml: string) => {
      if (xml.includes('broken')) throw new real.DiagramRenderError('draw.io couldn’t read this diagram');
      return { png: await sharp({ create: { width: 240, height: 160, channels: 3, background: '#ffffff' } }).png().toBuffer(), width: 120, height: 80 };
    }),
  };
});

const xml = (label: string) =>
  `<mxfile><diagram id="d" name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="s" value="${label}" vertex="1" parent="1"><mxGeometry width="120" height="60" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>`;

let store: ReturnType<typeof memoryStore>;
beforeEach(() => { store = memoryStore(); setStore(store); });
afterEach(() => { setStore(null); vi.mocked(diagram.renderDiagramPng).mockClear(); vi.mocked(pdf.htmlToPdf).mockClear(); });

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'flow', displayName: 'Flow', type: 'diagram' },
];

async function setup() {
  const owner = await createUser();
  const reader = await createUser();
  const project = await createProject((await createTeam())._id, [[owner, 'owner'], [reader, 'subscriber']]);
  const base = `/api/projects/${project._id}`;
  const cookie = await cookieFor(owner);
  const as = {
    base, cookie,
    get: (path: string, c = cookie) => api().get(base + path).set('Cookie', c),
    post: (path: string, b: object = {}) => api().post(base + path).set('Cookie', cookie).send(b),
    put: (path: string, b: object) => api().put(base + path).set('Cookie', cookie).send(b),
    render: (body: string, c = cookie) => api().post(`${base}/diagrams`).set('Cookie', c).set('Content-Type', 'text/plain').send(body),
  };
  await as.post('/content-types', { title: 'Process', schema }).expect(201);
  return { as, reader: await cookieFor(reader), projectId: project._id.toHexString() };
}

const lastFile = async () => JSZip.loadAsync([...store.files.entries()].filter(([k]) => k.includes('/exports/')).at(-1)![1]);

describe('diagram fields', () => {
  it('are rendered once when saved, and carry the render’s id and size', async () => {
    const { as } = await setup();
    const created = await as.post('/entries', { contentType: 'process', fields: { title: 'Onboarding', flow: { xml: xml('Start') } } });
    expect(created.status).toBe(201);
    const flow = created.body.fields.flow;
    expect(flow).toEqual({ xml: xml('Start'), id: expect.stringMatching(/^[a-f0-9]{64}$/), width: 120, height: 80 });
    expect([...store.files.keys()].filter(k => k.endsWith(`/diagrams/${flow.id}.png`))).toHaveLength(1);

    // The same diagram isn't drawn again; a changed one is. A client can't choose the id.
    await as.put(`/entries/${created.body.id}`, { version: 1, fields: { title: 'Onboarding', flow: { ...flow, id: 'b'.repeat(64) } } }).expect(200);
    const changed = await as.put(`/entries/${created.body.id}`, { version: 2, fields: { title: 'Onboarding', flow: { xml: xml('Begin') } } });
    expect(changed.body.fields.flow.id).not.toBe(flow.id);
    expect(diagram.renderDiagramPng).toHaveBeenCalledTimes(2);
    const again = await as.get(`/entries/${created.body.id}`);
    expect(again.body.fields.flow.id).toBe(changed.body.fields.flow.id);
  });

  it('refuse XML that isn’t draw.io’s, and diagrams draw.io can’t draw, like invalid values', async () => {
    const { as } = await setup();
    const notXml = await as.post('/entries', { contentType: 'process', fields: { title: 'A', flow: { xml: '<svg/>' } } });
    expect(notXml.status).toBe(400);
    expect(notXml.body.details).toEqual({ code: 'invalid_entry', errors: { flow: expect.stringContaining('draw.io') } });
    const broken = await as.post('/entries', { contentType: 'process', fields: { title: 'A', flow: xml('broken') } });
    expect(broken.body.details).toEqual({ code: 'invalid_entry', errors: { flow: 'draw.io couldn’t read this diagram' } });
  });

  it('render for the editor, and serve the picture at a signed URL', async () => {
    const { as, reader, projectId } = await setup();
    const r = await as.render(xml('Start'));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ id: expect.stringMatching(/^[a-f0-9]{64}$/), width: 120, height: 80, url: expect.stringMatching(new RegExp(`^/v1/diagrams/${projectId}/`)) });

    const png = await api().get(r.body.url);
    expect(png.status).toBe(200);
    expect(png.headers['content-type']).toBe('image/png');
    expect(png.headers['cache-control']).toContain('immutable');
    expect((await api().get(r.body.url.replace(/[A-Za-z0-9_-]{8}\.png$/, 'AAAAAAAA.png'))).status).toBe(404);

    // Readers can look renders up, but not make them.
    expect((await as.get(`/diagrams?ids=${r.body.id},nonsense`, reader)).body).toEqual({ [r.body.id]: { url: r.body.url, width: 120, height: 80 } });
    expect((await as.render(xml('Mine'), reader)).status).toBe(403);
    expect((await as.render('<svg/>')).body.error).toContain('draw.io');
    expect((await as.render(xml('broken'))).status).toBe(400);
  });

  it('say so when draw.io isn’t installed', async () => {
    const { as } = await setup();
    vi.mocked(diagram.renderDiagramPng).mockRejectedValueOnce(new diagram.DiagramsUnavailableError());
    const res = await as.post('/entries', { contentType: 'process', fields: { title: 'A', flow: xml('Start') } });
    expect(res.status).toBe(503);
    expect(res.body.error).toContain('DRAWIO_DIR');
  });

  it('print as pictures in PDF and Word exports', async () => {
    const { as } = await setup();
    const { id } = (await as.post('/entries', { contentType: 'process', fields: { title: 'Onboarding', flow: xml('Start') } })).body;

    const pdfExport = (await as.post(`/entries/${id}/exports`, { format: 'pdf' })).body;
    await runDueJobs();
    expect((await as.get(`/exports/${pdfExport.id}`)).body.status).toBe('done');
    expect(vi.mocked(pdf.htmlToPdf).mock.calls[0]![0]).toMatch(/<img src="data:image\/png;base64,[^"]+" alt="" style="width:100%">/);

    const word = (await as.post(`/entries/${id}/exports`, { format: 'docx' })).body;
    await runDueJobs();
    expect((await as.get(`/exports/${word.id}`)).body.status).toBe('done');
    const zip = await lastFile();
    expect(Object.keys(zip.files).filter(n => n.startsWith('word/media/') && !n.endsWith('/'))).toHaveLength(1);
  });

  it('put their picture where a Word template has the placeholder', async () => {
    const { as } = await setup();
    const { id } = (await as.post('/entries', { contentType: 'process', fields: { title: 'Onboarding', flow: xml('Start') } })).body;
    const starter = (await as.get('/templates/starter?contentType=process').buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    })).body as Buffer;
    const t = (await api().post(`${as.base}/templates/docx?contentType=process&name=Starter`).set('Cookie', as.cookie)
      .set('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document').set('X-Filename', 'Starter.docx').send(starter)).body;
    expect(t.warnings ?? []).toEqual([]);

    const exp = (await as.post(`/entries/${id}/exports`, { format: 'docx', templateId: t.id })).body;
    await runDueJobs();
    expect((await as.get(`/exports/${exp.id}`)).body.status).toBe('done');
    const zip = await lastFile();
    const doc = await zip.file('word/document.xml')!.async('string');
    expect(doc).toContain('<w:drawing>');
    expect(doc).not.toContain('opencms-diagram:');
    expect(doc).toMatch(/<wp:extent cx="1143000" cy="762000"\/>/);   // 120 × 80 px
    expect(Object.keys(zip.files)).toContainEqual(expect.stringMatching(/^word\/media\/opencms-diagram-[a-f0-9]{16}\.png$/));
    expect(await zip.file('word/_rels/document.xml.rels')!.async('string')).toContain('media/opencms-diagram-');
    expect(await zip.file('[Content_Types].xml')!.async('string')).toMatch(/Extension="png"/i);
  });

  it('are delivered with their picture’s URL, over REST and GraphQL, and can’t be queried', async () => {
    const { as } = await setup();
    const { id, fields } = (await as.post('/entries', { contentType: 'process', fields: { title: 'Onboarding', flow: xml('Start') } })).body;
    await as.post(`/entries/${id}/publish`, { environments: ['production'], version: 1 }).expect(200);
    const token = (await as.post('/tokens', { name: 'Site', environment: 'production' })).body.token as string;
    const get = (path: string) => api().get(`/v1/delivery${path}`).set('Authorization', `Bearer ${token}`);

    const delivered = (await get(`/content-types/process/entries/${id}`)).body.entry.fields.flow;
    expect(delivered).toEqual({ xml: xml('Start'), caption: '', image: { url: expect.stringContaining(`/${fields.flow.id}/`), width: 120, height: 80 } });
    expect((await api().get(delivered.image.url)).status).toBe(200);
    const q = await get(`/content-types/process/entries?where=${encodeURIComponent('{"flow":"x"}')}`);
    expect(q.body.error).toBe('"flow" is a diagram, which can\'t be queried');

    const gql = await api().post('/v1/delivery/graphql').set('Authorization', `Bearer ${token}`)
      .send({ query: '{ processList { items { fields { flow { xml caption image { url width height } } } } } }' });
    expect(gql.body.errors).toBeUndefined();
    expect(gql.body.data.processList.items).toEqual([{ fields: { flow: delivered } }]);
  });
});

describe('diagrams in rich text', () => {
  const diagramNode = (attrs: object) => ({ type: 'diagram', attrs });
  const doc = (...content: object[]) => ({ type: 'doc', content });
  const p = (t: string) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] });

  async function richSetup() {
    const s = await setup();
    await s.as.post('/content-types', {
      title: 'Article', schema: [{ uid: 'title', displayName: 'Title', type: 'text', required: true }, { uid: 'body', displayName: 'Body', type: 'rich_text' }],
    }).expect(201);
    return s;
  }

  it('are rendered when saved like diagram fields, and their pictures listed with the entry', async () => {
    const { as } = await richSetup();
    const created = await as.post('/entries', { contentType: 'article', fields: { title: 'News', body: doc(p('Before'), diagramNode({ xml: xml('Start'), id: 'b'.repeat(64), width: 1, height: 1 })) } });
    expect(created.status).toBe(201);
    const attrs = created.body.fields.body.content[1].attrs;
    expect(attrs).toEqual({ xml: xml('Start'), id: expect.stringMatching(/^[a-f0-9]{64}$/), width: 120, height: 80 });
    expect(attrs.id).not.toBe('b'.repeat(64));
    expect(created.body.diagrams).toEqual({ [attrs.id]: { url: expect.stringContaining(`/${attrs.id}/`), width: 120, height: 80 } });

    const broken = await as.post('/entries', { contentType: 'article', fields: { title: 'A', body: doc(diagramNode({ xml: xml('broken') })) } });
    expect(broken.body.details).toEqual({ code: 'invalid_entry', errors: { body: 'draw.io couldn’t read this diagram' } });
    const notXml = await as.post('/entries', { contentType: 'article', fields: { title: 'A', body: doc(diagramNode({ xml: '<svg/>' })) } });
    expect(notXml.body.details.errors.body).toContain('draw.io');
  });

  it('print as pictures in PDF, Word and Word template exports', async () => {
    const { as } = await richSetup();
    const { id } = (await as.post('/entries', { contentType: 'article', fields: { title: 'News', body: doc(p('Before'), diagramNode({ xml: xml('Start') }), p('After')) } })).body;

    await as.post(`/entries/${id}/exports`, { format: 'pdf' }).expect(202);
    await runDueJobs();
    expect(vi.mocked(pdf.htmlToPdf).mock.calls[0]![0]).toMatch(/<div class="rich"><p>Before<\/p><figure class="picture"><img src="data:image\/png;base64,[^"]+" alt="" style="width:100%"><\/figure><p>After<\/p><\/div>/);

    await as.post(`/entries/${id}/exports`, { format: 'docx' }).expect(202);
    await runDueJobs();
    expect(Object.keys((await lastFile()).files).filter(n => n.startsWith('word/media/') && !n.endsWith('/'))).toHaveLength(1);

    const starter = (await as.get('/templates/starter?contentType=article').buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    })).body as Buffer;
    const t = (await api().post(`${as.base}/templates/docx?contentType=article&name=Starter`).set('Cookie', as.cookie)
      .set('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document').set('X-Filename', 'Starter.docx').send(starter)).body;
    const exp = (await as.post(`/entries/${id}/exports`, { format: 'docx', templateId: t.id })).body;
    await runDueJobs();
    expect((await as.get(`/exports/${exp.id}`)).body.status).toBe('done');
    const body = await (await lastFile()).file('word/document.xml')!.async('string');
    // The rich text's lines stay, with the picture on the line between them.
    expect(body).toMatch(/Body: Before<\/w:t><\/w:r><w:r><w:br\/><\/w:r><w:r><w:drawing>.*<wp:extent cx="1143000" cy="762000"\/>.*<\/w:drawing><\/w:r><w:r><w:br\/><\/w:r><w:r><w:t[^>]*>After/s);
    expect(body).not.toContain('opencms-diagram:');
  });

  it('are delivered with their picture’s URL, over REST and GraphQL', async () => {
    const { as } = await richSetup();
    const { id, fields } = (await as.post('/entries', { contentType: 'article', fields: { title: 'News', body: doc(p('Before'), diagramNode({ xml: xml('Start') })) } })).body;
    await as.post(`/entries/${id}/publish`, { environments: ['production'], version: 1 }).expect(200);
    const token = (await as.post('/tokens', { name: 'Site', environment: 'production' })).body.token as string;

    const delivered = (await api().get(`/v1/delivery/content-types/article/entries/${id}`).set('Authorization', `Bearer ${token}`)).body.entry.fields.body;
    const renderId = fields.body.content[1].attrs.id as string;
    expect(delivered.content[1]).toEqual({ type: 'diagram', attrs: { xml: xml('Start'), caption: '', image: { url: expect.stringContaining(`/${renderId}/`), width: 120, height: 80 } } });
    expect((await api().get(delivered.content[1].attrs.image.url)).status).toBe(200);

    const gql = await api().post('/v1/delivery/graphql').set('Authorization', `Bearer ${token}`).send({ query: '{ articleList { items { fields { body } } } }' });
    expect(gql.body.errors).toBeUndefined();
    expect(gql.body.data.articleList.items[0].fields.body).toEqual(delivered);
  });
});
