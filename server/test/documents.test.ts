import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FieldDef } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { MAX_PENDING_EXPORTS } from '../src/routes/exports';
import { exportFilename } from '../src/services/documents';
import { runDueJobs } from '../src/services/jobs';
import { memoryStore, setStore } from '../src/services/storage';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

// Chromium isn't available in CI: PDF rendering and diagram rasterizing are stubbed
// here (the browser tests cover them for real). Word files are rendered for real.
vi.mock('../src/services/render/pdf', () => ({
  htmlToPdf: vi.fn(async (html: string) => Buffer.from(`%PDF-stub\n${html}`)),
  svgToPng: vi.fn(async () => Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64')),
  closeBrowser: vi.fn(),
}));
const pdf = await import('../src/services/render/pdf');

let store: ReturnType<typeof memoryStore>;
beforeEach(() => { store = memoryStore(); setStore(store); });
afterEach(() => { setStore(null); vi.mocked(pdf.htmlToPdf).mockClear(); });

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'summary', displayName: 'Summary', type: 'multiline' },
];

async function setup() {
  const owner = await createUser({ name: 'Olive Owner' });
  const editor = await createUser();
  const subscriber = await createUser();
  const team = await createTeam();
  const project = await createProject(team._id, [[owner, 'owner'], [editor, 'editor'], [subscriber, 'subscriber']]);
  const base = `/api/projects/${project._id}`;
  const as = async (user: { _id: unknown }) => {
    const cookie = await cookieFor(user as never);
    return {
      get: (path: string) => api().get(base + path).set('Cookie', cookie),
      post: (path: string, body: object) => api().post(base + path).set('Cookie', cookie).send(body),
      put: (path: string, body: object) => api().put(base + path).set('Cookie', cookie).send(body),
      del: (path: string) => api().delete(base + path).set('Cookie', cookie),
    };
  };
  const o = await as(owner);
  await o.post('/content-types', { title: 'Brief', schema }).expect(201);
  const entry = (await o.post('/entries', { contentType: 'brief', fields: { title: 'Kickoff <b>', summary: 'Line one\nLine two' } }).expect(201)).body;
  return { owner: o, editor: await as(editor), subscriber: await as(subscriber), users: { owner, editor }, project, entryId: entry.id as string };
}

describe('templates', () => {
  it('generates a default template from the schema', async () => {
    const { subscriber } = await setup();
    const res = await subscriber.get('/templates/default?contentType=brief');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: null, name: 'Default', contentTypeUid: 'brief', version: 0 });
    expect(res.body.layout[0]).toEqual({ type: 'heading', level: 1, text: '{{title|Untitled}}' });
  });

  it('creates a template from the default, saves it with optimistic concurrency, and reports bad paths as warnings', async () => {
    const { owner, editor } = await setup();
    const created = await owner.post('/templates', { contentType: 'brief', name: 'Report' });
    expect(created.status).toBe(201);
    const { id, layout, theme, page } = created.body;

    // Editors can read templates (to export) but not change them.
    expect((await editor.put(`/templates/${id}`, { name: 'x', layout, theme, page, version: 1 })).status).toBe(403);

    const saved = await owner.put(`/templates/${id}`, {
      name: 'Report', theme, page, version: 1,
      layout: [...layout, { type: 'text', text: '{{nope}}' }],
    });
    expect(saved.status).toBe(200);
    expect(saved.body.version).toBe(2);
    expect(saved.body.warnings).toEqual([{ path: [layout.length], message: 'There\'s no field "nope"' }]);

    expect((await owner.put(`/templates/${id}`, { name: 'Report', layout, theme, page, version: 1 })).status).toBe(409);
    expect((await owner.get('/templates?contentType=brief')).body).toEqual([expect.objectContaining({ id, name: 'Report', version: 2 })]);
  });

  it('rejects a malformed template and a duplicate name', async () => {
    const { owner } = await setup();
    const { id, theme, page } = (await owner.post('/templates', { contentType: 'brief', name: 'Report' })).body;
    const bad = await owner.put(`/templates/${id}`, { name: 'Report', layout: [{ type: 'script' }], theme, page, version: 1 });
    expect(bad.status).toBe(400);
    expect(bad.body.details.code).toBe('invalid_template');
    expect((await owner.post('/templates', { contentType: 'brief', name: 'Report' })).status).toBe(409);
  });

  it('copies another template, and goes when its content type is deleted', async () => {
    const { owner, entryId } = await setup();
    const first = (await owner.post('/templates', { contentType: 'brief', name: 'A' })).body;
    await owner.put(`/templates/${first.id}`, { ...first, layout: [{ type: 'text', text: 'Custom' }], version: 1 }).expect(200);
    const copy = await owner.post('/templates', { contentType: 'brief', name: 'B', copyFrom: first.id });
    expect(copy.body.layout).toEqual([{ type: 'text', text: 'Custom' }]);

    await owner.del(`/entries/${entryId}`).expect(204);
    await owner.del(`/trash/${entryId}`).expect(204);
    await owner.del('/content-types/brief').expect(204);
    expect(await collections().documentTemplates.countDocuments({})).toBe(0);
  });
});

describe('exports', () => {
  it('queues an export, renders it in the background and serves the file', async () => {
    const { editor, entryId } = await setup();
    const queued = await editor.post(`/entries/${entryId}/exports`, { format: 'pdf' });
    expect(queued.status).toBe(202);
    expect(queued.body).toMatchObject({ status: 'queued', format: 'pdf', templateName: 'Default' });

    expect(await runDueJobs()).toBe(1);
    const done = await editor.get(`/exports/${queued.body.id}`);
    expect(done.body).toMatchObject({ status: 'done', entryVersion: 1, filename: 'Kickoff _b_ - Default.pdf' });

    // Entry values are escaped in the HTML that Chromium prints.
    const html = vi.mocked(pdf.htmlToPdf).mock.calls[0]![0];
    expect(html).toContain('Kickoff &lt;b&gt;');
    expect(html).toContain('Line one<br>Line two');

    const file = await editor.get(`/exports/${queued.body.id}/download`);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('application/pdf');
    expect(file.headers['content-disposition']).toBe(`attachment; filename="Kickoff _b_ - Default.pdf"; filename*=UTF-8''Kickoff%20_b_%20-%20Default.pdf`);
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect(file.body.toString().startsWith('%PDF-stub')).toBe(true);

    expect((await editor.get(`/entries/${entryId}/exports`)).body).toEqual([expect.objectContaining({ id: queued.body.id, status: 'done' })]);
  });

  it('renders Word files with a saved template', async () => {
    const { owner, entryId } = await setup();
    const tpl = (await owner.post('/templates', { contentType: 'brief', name: 'Report' })).body;
    const queued = (await owner.post(`/entries/${entryId}/exports`, { format: 'docx', templateId: tpl.id })).body;
    await runDueJobs();

    const done = (await owner.get(`/exports/${queued.id}`)).body;
    expect(done).toMatchObject({ status: 'done', filename: 'Kickoff _b_ - Report.docx' });
    const file = store.files.get(`projects/${(await collections().exports.findOne({}))!.projectId}/exports/${queued.id}.docx`)!;
    const xml = await (await JSZip.loadAsync(file)).file('word/document.xml')!.async('string');
    expect(xml).toContain('Kickoff &lt;b&gt;');
  });

  it('needs exports.create to export, and entries.read to download', async () => {
    const { subscriber, editor, entryId } = await setup();
    expect((await subscriber.post(`/entries/${entryId}/exports`, { format: 'pdf' })).status).toBe(403);
    const queued = (await editor.post(`/entries/${entryId}/exports`, { format: 'pdf' })).body;
    await runDueJobs();
    expect((await subscriber.get(`/exports/${queued.id}/download`)).status).toBe(200);
  });

  it('keeps exports inside their project', async () => {
    const { editor, users, project, entryId } = await setup();
    const queued = (await editor.post(`/entries/${entryId}/exports`, { format: 'pdf' })).body;
    await runDueJobs();
    const other = await createProject(project.teamId, [[users.editor, 'owner']]);
    const res = await api().get(`/api/projects/${other._id}/exports/${queued.id}/download`).set('Cookie', await cookieFor(users.editor));
    expect(res.status).toBe(404);
  });

  it('limits how many unfinished exports one person can have', async () => {
    const { editor, entryId } = await setup();
    for (let i = 0; i < MAX_PENDING_EXPORTS; i++) await editor.post(`/entries/${entryId}/exports`, { format: 'pdf' }).expect(202);
    expect((await editor.post(`/entries/${entryId}/exports`, { format: 'pdf' })).status).toBe(429);
  });

  it('retries a failed render, then gives up with a readable error', async () => {
    const { editor, entryId } = await setup();
    vi.mocked(pdf.htmlToPdf).mockRejectedValue(new Error('Chromium crashed'));
    try {
      const queued = (await editor.post(`/entries/${entryId}/exports`, { format: 'pdf' })).body;
      for (let attempt = 1; attempt <= 3; attempt++) {
        await runDueJobs();
        await collections().jobs.updateMany({}, { $set: { runAt: new Date(0) } });   // skip the backoff
      }
      expect(vi.mocked(pdf.htmlToPdf)).toHaveBeenCalledTimes(3);
      const failed = (await editor.get(`/exports/${queued.id}`)).body;
      expect(failed.status).toBe('failed');
      expect(failed.error).toMatch(/couldn’t be generated/);
      expect(failed.error).not.toContain('Chromium');
      expect((await editor.get(`/exports/${queued.id}/download`)).status).toBe(404);
    } finally {
      vi.mocked(pdf.htmlToPdf).mockReset().mockImplementation(async (html: string) => Buffer.from(`%PDF-stub\n${html}`));
    }
  });

  it('fails at once, without retrying, when the entry is gone', async () => {
    const { owner, entryId } = await setup();
    const queued = (await owner.post(`/entries/${entryId}/exports`, { format: 'pdf' })).body;
    await owner.del(`/entries/${entryId}`).expect(204);
    await runDueJobs();
    expect((await collections().exports.findOne({}))).toMatchObject({ status: 'failed', error: 'The entry was deleted.' });
    expect((await collections().jobs.findOne({ type: 'export' }))!.status).toBe('done');
    void queued;
  });
});

describe('blueprints', () => {
  it('installs BOSS as a content type with its template, once', async () => {
    const { owner, editor } = await setup();
    expect((await owner.get('/blueprints')).body).toEqual([expect.objectContaining({ id: 'boss', source: 'built_in', kind: 'content_type', uid: 'boss' })]);
    expect((await editor.post('/blueprints/boss', {})).status).toBe(403);

    expect((await owner.post('/blueprints/boss', {})).status).toBe(201);
    const ct = await owner.get('/content-types/boss');
    expect(ct.body).toMatchObject({ title: 'BOSS document', titleField: 'project_title', formLayout: { steps: expect.any(Array) } });
    expect((await owner.get('/templates?contentType=boss')).body).toEqual([expect.objectContaining({ name: 'BOSS' })]);

    expect((await owner.post('/blueprints/boss', {})).status).toBe(409);
    expect((await owner.post('/blueprints/nope', {})).status).toBe(404);
  });
});

describe('exportFilename', () => {
  it('keeps letters, numbers and simple punctuation only', () => {
    expect(exportFilename('Q3 plan: "final"/../x', 'Report', 'pdf')).toBe('Q3 plan_ _final_.._x - Report.pdf');
    expect(exportFilename('Résumé', 'Défaut', 'docx')).toBe('Résumé - Défaut.docx');
    expect(exportFilename('', 'Default', 'pdf')).toBe('Untitled - Default.pdf');
  });
});