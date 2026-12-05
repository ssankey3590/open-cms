import { Document, Footer, Packer, Paragraph, TextRun } from 'docx';
import PizZip from 'pizzip';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FieldDef } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { runDueJobs } from '../src/services/jobs';
import { memoryStore, setStore } from '../src/services/storage';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

let store: ReturnType<typeof memoryStore>;
beforeEach(() => { store = memoryStore(); setStore(store); });
afterEach(() => setStore(null));

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true, localized: true },
  { uid: 'notes', displayName: 'Notes', type: 'multiline' },
  { uid: 'price', displayName: 'Price', type: 'number' },
  { uid: 'urgent', displayName: 'Urgent', type: 'boolean' },
  { uid: 'stage', displayName: 'Stage', type: 'select', options: { choices: [{ value: 'live', label: 'Live' }, { value: 'old', label: 'Old' }] } },
  { uid: 'tags', displayName: 'Tags', type: 'text', multiple: true },
  { uid: 'owner', displayName: 'Owner', type: 'reference', refTo: ['person'] },
  { uid: 'specs', displayName: 'Specs', type: 'group', fields: [{ uid: 'weight', displayName: 'Weight', type: 'number' }] },
  { uid: 'contacts', displayName: 'Contacts', type: 'group', multiple: true, fields: [{ uid: 'email', displayName: 'Email', type: 'text', required: true }] },
  {
    uid: 'sections', displayName: 'Sections', type: 'blocks', blocks: [
      { uid: 'quote', displayName: 'Quote', type: 'group', fields: [{ uid: 'text', displayName: 'Text', type: 'multiline', required: true }] },
      { uid: 'note', displayName: 'Note', type: 'group', fields: [{ uid: 'text', displayName: 'Text', type: 'text' }] },
    ],
  },
];

// A .docx whose paragraphs are `lines`; a line given as an array is split into runs,
// as Word does when formatting changes mid-placeholder.
const docx = (lines: (string | string[])[], footer?: string) => Packer.toBuffer(new Document({
  sections: [{
    ...(footer && { footers: { default: new Footer({ children: [new Paragraph(footer)] }) } }),
    children: lines.map(l => new Paragraph({ children: (Array.isArray(l) ? l : [l]).map(t => new TextRun(t)) })),
  }],
}));
const text = (file: Buffer, part = 'word/document.xml') =>
  new PizZip(file).file(part)!.asText().replace(/<w:br\/>/g, '\n').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '').trim();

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
      upload: (file: Buffer, query: string, filename = 'Brief.docx', method: 'post' | 'put' = 'post', path = '/templates/docx') =>
        api()[method](`${base}${path}?${query}`).set('Cookie', cookie).set('Content-Type', DOCX).set('X-Filename', encodeURIComponent(filename)).send(file),
      file: (p: string) => api().get(base + p).set('Cookie', cookie).buffer(true).parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      }),
    };
  };
  const o = await as(owner);
  await o.post('/content-types', { title: 'Person', schema: [{ uid: 'title', displayName: 'Name', type: 'text', required: true }] }).expect(201);
  await o.post('/content-types', { title: 'Brief', schema }).expect(201);
  return { owner: o, editor: await as(editor) };
}

const exportFile = async (as: Awaited<ReturnType<typeof setup>>['owner'], entryId: string, templateId: string, extra: object = {}) => {
  const exp = await as.post(`/entries/${entryId}/exports`, { format: 'docx', templateId, ...extra });
  expect(exp.status).toBe(202);
  await runDueJobs();
  const done = (await as.get(`/exports/${exp.body.id}`)).body;
  expect(done).toMatchObject({ status: 'done' });
  return (await as.file(`/exports/${exp.body.id}/download`)).body as Buffer;
};

describe('Word templates', () => {
  it('are uploaded with their placeholders, and fill in on export', async () => {
    const { owner, editor } = await setup();
    const file = await docx([
      ['Brief: {{ti', 'tle}} ({{$title}})'],
      'Price: {{price}} Urgent: {{urgent}} Stage: {{stage}} Tags: {{tags}} Owner: {{owner}} Weight: {{specs.weight}}',
      '{{#urgent}}URGENT{{/urgent}}{{^urgent}}not urgent{{/urgent}} {{#stage=Live}}is live{{/stage=Live}}',
      '{{notes}}',
      '{{#contacts}}',
      'Contact: {{email}} for {{title}}',
      '{{/contacts}}',
      '{{#tags}}[{{.}}]{{/tags}}',
      '{{#sections}}{{#$block=quote}}Quote: {{text}}{{/$block=quote}}{{#$block=note}}Note: {{text}}{{/$block=note}}{{/sections}}',
      'Missing: {{nope}}.',
    ], 'Footer {{$date}} {{$locale}}');
    expect((await editor.upload(file, 'contentType=brief&name=Word')).status).toBe(403);
    const created = await owner.upload(file, 'contentType=brief&name=Word%20brief');
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ kind: 'docx', name: 'Word brief', file: { filename: 'Brief.docx', size: file.length }, version: 1 });
    expect(created.body.warnings).toEqual([{ path: [], message: "{{nope}} doesn't match a field" }]);
    expect((await owner.get('/templates?contentType=brief')).body).toEqual([expect.objectContaining({ name: 'Word brief', kind: 'docx' })]);

    const person = (await owner.post('/entries', { contentType: 'person', fields: { title: 'Ann' } })).body.id;
    const entry = (await owner.post('/entries', {
      contentType: 'brief',
      fields: {
        title: 'Roof', notes: 'Line one\nLine two', price: 1200, urgent: true, stage: 'live', tags: ['a', 'b'], owner: person, specs: { weight: 3 },
        contacts: [{ email: 'x@y.co' }, { email: 'z@y.co' }], sections: [{ _block: 'quote', text: 'Q1' }, { _block: 'note', text: 'N1' }],
      },
    })).body.id;
    const out = text(await exportFile(owner, entry, created.body.id));
    expect(out).toBe([
      'Brief: Roof (Roof)',
      'Price: 1200 Urgent: Yes Stage: Live Tags: a, b Owner: Ann Weight: 3',
      'URGENT is live',
      'Line one\nLine two',
      'Contact: x@y.co for Roof',
      'Contact: z@y.co for Roof',
      '[a][b]',
      'Quote: Q1Note: N1',
      'Missing: .',
    ].join('\n'));
    const filled = await exportFile(owner, entry, created.body.id);
    expect(text(filled, 'word/footer1.xml')).toMatch(/^Footer \d{4}-\d\d-\d\d en-us$/);

    // Word only.
    const pdf = await owner.post(`/entries/${entry}/exports`, { format: 'pdf', templateId: created.body.id });
    expect(pdf.body.details).toEqual({ code: 'format_unavailable', formats: ['docx'] });
  });

  it('refuse broken placeholders and files that aren\'t safe Word documents', async () => {
    const { owner } = await setup();
    const broken = await owner.upload(await docx(['{{#contacts}} {{email}', 'no end']), 'contentType=brief&name=X');
    expect(broken.status).toBe(400);
    expect(broken.body).toMatchObject({ error: 'The template’s placeholders have mistakes', details: { code: 'invalid_docx' } });
    expect(broken.body.details.errors.join(' ')).toMatch(/unclosed/i);

    expect((await owner.upload(Buffer.from('not a zip'), 'contentType=brief&name=X')).body.error).toBe('This isn’t a Word document (.docx)');

    const withMacros = new PizZip(await docx(['Hi']));
    withMacros.file('word/vbaProject.bin', 'x');
    expect((await owner.upload(withMacros.generate({ type: 'nodebuffer' }), 'contentType=brief&name=X')).body.error).toMatch(/macros/);

    const linked = new PizZip(await docx(['Hi']));
    const rels = linked.file('word/_rels/document.xml.rels')!.asText()
      .replace('</Relationships>', '<Relationship Id="rX" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="http://evil.example/x.png" TargetMode="External"/></Relationships>');
    linked.file('word/_rels/document.xml.rels', rels);
    expect((await owner.upload(linked.generate({ type: 'nodebuffer' }), 'contentType=brief&name=X')).body.error).toMatch(/links to outside files/);

    const tooBig = await owner.upload(Buffer.alloc(11 * 1024 * 1024), 'contentType=brief&name=X');
    expect(tooBig.status).toBe(413);
    expect(await collections().documentTemplates.countDocuments()).toBe(0);
    expect(store.files.size).toBe(0);
  });

  it('can be renamed, replaced, downloaded and deleted', async () => {
    const { owner } = await setup();
    const first = await docx(['One {{title}}']);
    const t = (await owner.upload(first, 'contentType=brief&name=Brief')).body;
    expect((await owner.upload(await docx(['x']), 'contentType=brief&name=Brief')).status).toBe(409);   // the name is taken
    expect(store.files.size).toBe(1);

    const renamed = await owner.put(`/templates/${t.id}`, { name: 'Renamed', version: 1 });
    expect(renamed.body).toMatchObject({ name: 'Renamed', version: 2, kind: 'docx' });
    expect((await owner.upload(await docx(['Two {{title}}']), 'version=1', 'New.docx', 'put', `/templates/${t.id}/file`)).status).toBe(409);
    const replaced = await owner.upload(await docx(['Two {{title}}']), 'version=2', 'New.docx', 'put', `/templates/${t.id}/file`);
    expect(replaced.body).toMatchObject({ version: 3, file: { filename: 'New.docx' } });
    expect(store.files.size).toBe(1);   // the old file is gone

    const download = await owner.file(`/templates/${t.id}/file`);
    expect(download.headers['content-disposition']).toBe(`attachment; filename="New.docx"; filename*=UTF-8''New.docx`);
    expect(text(download.body as Buffer)).toBe('Two {{title}}');
    expect((await owner.post('/templates', { contentType: 'brief', name: 'Copy', copyFrom: t.id })).status).toBe(400);

    await owner.del(`/templates/${t.id}`).expect(204);
    expect(store.files.size).toBe(0);
  });

  it('start from a generated file that fills in as it is', async () => {
    const { owner } = await setup();
    const starter = await owner.file('/templates/starter?contentType=brief');
    expect(starter.headers['content-type']).toBe(DOCX);
    const t = (await owner.upload(starter.body as Buffer, 'contentType=brief&name=Starter')).body;
    expect(t.warnings).toEqual([]);
    const entry = (await owner.post('/entries', { contentType: 'brief', fields: { title: 'Roof', contacts: [{ email: 'x@y.co' }], sections: [{ _block: 'note', text: 'N' }], tags: ['a'] } })).body.id;
    const out = text(await exportFile(owner, entry, t.id));
    expect(out).toContain('Brief: Roof');
    expect(out).toContain('Email: x@y.co');
    expect(out).toContain('• a');
    expect(out).toContain('Note\nText: N');
    expect(out).not.toContain('{{');
  });

  it('fill in a locale, and render through the Delivery API', async () => {
    const { owner } = await setup();
    await owner.put('/locales', { locales: [{ code: 'en-us', name: 'English' }, { code: 'fr-fr', name: 'French' }] }).expect(200);
    const t = (await owner.upload(await docx(['{{title}} {{$locale}}']), 'contentType=brief&name=Brief')).body;
    const { id } = (await owner.post('/entries', { contentType: 'brief', fields: { title: 'Roof' } })).body;
    await owner.put(`/entries/${id}/translations/fr-fr`, { fields: { title: 'Toit' }, version: 1 }).expect(200);
    expect(text(await exportFile(owner, id, t.id, { locale: 'fr-fr' }))).toBe('Toit fr-fr');

    await owner.post(`/entries/${id}/publish`, { environments: ['production'], version: 2 }).expect(200);
    const token = (await owner.post('/tokens', { name: 'Site', environment: 'production' })).body.token as string;
    const d = (p: string) => api().get(`/v1/delivery${p}`).set('Authorization', `Bearer ${token}`);
    expect((await d('/content-types/brief/templates')).body.templates).toEqual([{ id: t.id, name: 'Brief', formats: ['docx'] }]);
    const pdf = await api().post(`/v1/delivery/content-types/brief/entries/${id}/render`).set('Authorization', `Bearer ${token}`).send({ format: 'pdf', template: t.id });
    expect(pdf.status).toBe(400);
    const render = await api().post(`/v1/delivery/content-types/brief/entries/${id}/render`).set('Authorization', `Bearer ${token}`).send({ format: 'docx', template: t.id });
    expect(render.status).toBe(202);
    await runDueJobs();
    expect((await d(`/renders/${render.body.render.id}`)).body.render.status).toBe('done');
  });
});