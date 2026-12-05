import { describe, expect, it } from 'vitest';
import { BUILT_IN_SECTIONS, type FieldDef } from '@opencms/shared';
import { collections, getDb } from '../src/db/mongo';
import { runMigrations } from '../src/db/migrations';
import { seedTeamSections } from '../src/services/sections';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

const report: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  // Whatever block types are sent, the team's sections are what's saved.
  { uid: 'pages', displayName: 'Pages', type: 'blocks', library: true, blocks: [] },
];

const as = async (u: { _id: unknown }) => {
  const cookie = await cookieFor(u as never);
  return {
    get: (p: string) => api().get(p).set('Cookie', cookie),
    post: (p: string, body: object = {}) => api().post(p).set('Cookie', cookie).send(body),
    put: (p: string, body: object) => api().put(p).set('Cookie', cookie).send(body),
    del: (p: string) => api().delete(p).set('Cookie', cookie),
  };
};

// A team admin who owns projects A and B (both with a flexible "Report"), an editor of A.
async function setup() {
  const adminUser = await createUser();
  const editorUser = await createUser();
  const team = await createTeam([[adminUser, 'team_admin']]);
  await seedTeamSections(team._id, adminUser._id);
  const a = await createProject(team._id, [[adminUser, 'owner'], [editorUser, 'editor']]);
  const b = await createProject(team._id, [[adminUser, 'owner']]);
  const admin = await as(adminUser);
  const A = `/api/projects/${a._id}`;
  const B = `/api/projects/${b._id}`;
  for (const P of [A, B]) await admin.post(`${P}/content-types`, { title: 'Report', schema: report }).expect(201);
  return { admin, editor: await as(editorUser), team, T: `/api/teams/${team._id}/sections`, A, B };
}

const blockUids = (ct: { schema: FieldDef[] }) => {
  const f = ct.schema.find(x => x.uid === 'pages');
  return f?.type === 'blocks' ? f.blocks.map(b => b.uid) : null;
};

describe('team sections', () => {
  it('start with the built-in ones, which content types using the library get', async () => {
    const { admin, editor, T, A } = await setup();
    const list = await editor.get(T).expect(200);
    expect(list.body.map((s: { uid: string }) => s.uid)).toEqual(BUILT_IN_SECTIONS.map(s => s.uid));

    const ct = (await admin.get(`${A}/content-types/report`).expect(200)).body;
    expect(blockUids(ct)).toEqual(['text', 'table', 'diagram', 'image', 'key_facts']);
    expect(ct.schema[1].blocks[0]).toMatchObject({ uid: 'text', displayName: 'Text', titleField: 'title', helpText: expect.any(String) });
    // The project's view of them, for the builder.
    expect((await editor.get(`${A}/sections`).expect(200)).body.map((b: { uid: string }) => b.uid)).toEqual(blockUids(ct));
  });

  it('are changed by team admins only, and checked like a schema', async () => {
    const { admin, editor, T } = await setup();
    expect((await editor.post(T, { title: 'Risks' })).status).toBe(403);
    const bad = await admin.post(T, { title: 'Links', fields: [{ uid: 'to', displayName: 'To', type: 'reference', refTo: ['report'] }] });
    expect(bad.status).toBe(400);
    expect(bad.body.details).toMatchObject({ code: 'invalid_schema', issues: [{ path: [0, 'type'] }] });
    expect((await admin.post(T, { title: 'Notes', titleField: 'nope', fields: [{ uid: 'text', displayName: 'Text', type: 'text' }] })).body.details.issues)
      .toEqual([{ path: ['titleField'], message: 'There\'s no field "nope" in this block' }]);
    expect((await admin.post(T, { title: 'Text' })).status).toBe(409);
  });

  it('update every flexible content type of the team’s projects, with a new version', async () => {
    const { admin, T, A, B } = await setup();
    const created = await admin.post(T, { title: 'Risks', description: 'Risks and what to do about them' }).expect(201);
    expect(created.body).toMatchObject({ uid: 'risks', titleField: 'title', version: 1, fields: [{ uid: 'title' }, { uid: 'body' }] });

    for (const P of [A, B]) {
      const ct = (await admin.get(`${P}/content-types/report`)).body;
      expect(ct.version).toBe(2);
      expect(blockUids(ct)).toContain('risks');
      const versions = (await admin.get(`${P}/content-types/report/versions`)).body;
      expect(versions[0]).toMatchObject({ version: 2, reason: 'sections_updated' });
    }

    // Making a field required could invalidate entries: confirm first.
    const fields = [...created.body.fields, { uid: 'owner', displayName: 'Owner', type: 'text', required: true }];
    const breaking = await admin.put(`${T}/risks`, { title: 'Risks', fields, titleField: 'title', version: 1 });
    expect(breaking.status).toBe(409);
    expect(breaking.body.details).toMatchObject({ code: 'breaking_changes', usedBy: [{ title: 'Project › Report' }, { title: 'Project › Report' }] });
    expect(breaking.body.details.changes[0].path).toBe('Project › Report › Pages › Risks › Owner');
    const saved = await admin.put(`${T}/risks`, { title: 'Risks', fields, titleField: 'title', version: 1, acknowledgeBreakingChanges: true }).expect(200);
    expect(saved.body.version).toBe(2);
    expect((await admin.put(`${T}/risks`, { title: 'Risks', fields, version: 1 })).status).toBe(409);   // stale
    const ct = (await admin.get(`${A}/content-types/report`)).body;
    expect(ct.version).toBe(3);
    expect(ct.schema[1].blocks.find((b: { uid: string }) => b.uid === 'risks').fields.map((f: FieldDef) => f.uid)).toEqual(['title', 'body', 'owner']);

    // Removing one needs the same confirmation.
    expect((await admin.del(`${T}/risks`)).status).toBe(409);
    await admin.del(`${T}/risks?acknowledgeBreakingChanges=true`).expect(204);
    expect(blockUids((await admin.get(`${A}/content-types/report`)).body)).not.toContain('risks');
  });

  it('are what a content type save puts in, and team admins see who uses them', async () => {
    const { admin, editor, T, A } = await setup();
    const ct = (await admin.get(`${A}/content-types/report`)).body;
    const tampered = ct.schema.map((f: FieldDef) => (f.uid === 'pages' ? { ...f, blocks: [{ uid: 'mine', displayName: 'Mine', type: 'group', fields: [{ uid: 'x', displayName: 'X', type: 'text' }] }] } : f));
    const saved = await admin.put(`${A}/content-types/report`, { title: 'Report', titleField: 'title', schema: tampered, version: ct.version }).expect(200);
    expect(blockUids(saved.body)).toEqual(blockUids(ct));

    expect((await admin.get(`${T}/text`)).body.usedBy).toEqual([
      expect.objectContaining({ projectName: 'Project', uid: 'report', title: 'Report' }),
      expect.objectContaining({ projectName: 'Project', uid: 'report', title: 'Report' }),
    ]);
    expect((await editor.get(`${T}/text`)).body.usedBy).toBeNull();
  });

  it('keep pages of entries valid against their section', async () => {
    const { admin, A } = await setup();
    const entry = (await admin.post(`${A}/entries`, { contentType: 'report', fields: { title: 'Q3', pages: [{ _block: 'text', title: 'Intro', body: null }] } }).expect(201)).body;
    const bad = await admin.put(`${A}/entries/${entry.id}`, { fields: { title: 'Q3', pages: [{ _block: 'key_facts', title: 'Facts', facts: [{ item: 1 }] }] }, version: entry.version });
    expect(bad.status).toBe(400);
    expect(bad.body.details.errors).toHaveProperty(['pages.0.facts.0.item']);
  });

  it('refuse a change that would make a content type invalid', async () => {
    const { admin, T } = await setup();
    const many = Array.from({ length: 240 }, (_, i) => ({ uid: `f${i}`, displayName: `F${i}`, type: 'text' }));
    const res = await admin.post(T, { title: 'Huge', fields: many, titleField: null });
    expect(res.status).toBe(400);
    expect(res.body.details).toMatchObject({ code: 'invalid_sections' });
    expect(await collections().teamSections.countDocuments({ uid: 'huge' })).toBe(0);
  });

  it('come with every new team, and the migration gives them to existing ones', async () => {
    const orgAdmin = await createUser({ orgRole: 'org_admin' });
    const created = await (await as(orgAdmin)).post('/api/teams', { name: 'New team' }).expect(201);
    expect((await (await as(orgAdmin)).get(`/api/teams/${created.body.id}/sections`)).body).toHaveLength(BUILT_IN_SECTIONS.length);

    const old = await createTeam();
    await collections().migrations.deleteOne({ _id: '011-team-sections' });
    await runMigrations(getDb(), () => {});
    expect(await collections().teamSections.countDocuments({ teamId: old._id })).toBe(BUILT_IN_SECTIONS.length);
  });

  it('make a fixed content type from a flexible entry, with a copy of it', async () => {
    const { admin, editor, A } = await setup();
    const body = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'It began.' }] }] };
    const entry = (await admin.post(`${A}/entries`, { contentType: 'report', fields: { title: 'Q3', pages: [
      { _block: 'text', title: 'Background', body },
      { _block: 'key_facts', title: 'Numbers', facts: [{ item: 'Budget', detail: '1M' }] },
    ] } }).expect(201)).body;

    // A translated fixed field: its translation goes along.
    await admin.put(`${A}/locales`, { locales: [{ code: 'en-us', name: 'English' }, { code: 'fr-fr', name: 'French' }] }).expect(200);
    const ct = (await admin.get(`${A}/content-types/report`)).body;
    await admin.put(`${A}/content-types/report`, { title: 'Report', titleField: 'title', version: ct.version,
      schema: ct.schema.map((f: FieldDef) => (f.uid === 'title' ? { ...f, localized: true } : f)) }).expect(200);
    await admin.put(`${A}/entries/${entry.id}/translations/fr-fr`, { fields: { title: 'T3' }, version: entry.version }).expect(200);

    expect((await editor.post(`${A}/entries/${entry.id}/content-type`, { title: 'Quarterly report' })).status).toBe(403);
    const made = await admin.post(`${A}/entries/${entry.id}/content-type`, { title: 'Quarterly report' });
    expect(made.status).toBe(201);
    expect(made.body.contentType).toMatchObject({ uid: 'quarterly_report', titleField: 'title', version: 1 });
    expect(made.body.contentType.schema.map((f: FieldDef) => [f.uid, f.type])).toEqual([['title', 'text'], ['background', 'group'], ['numbers', 'group']]);
    expect(made.body.contentType.formLayout.steps.map((x: { title: string }) => x.title)).toEqual(['Details', 'Background', 'Numbers']);
    expect(made.body.skippedPages).toEqual([]);

    const copy = (await admin.get(`${A}/entries/${made.body.entry.id}`)).body;
    expect(copy).toMatchObject({ title: 'Q3', workflowStage: 'draft', fields: { title: 'Q3', background: { body }, numbers: { facts: [{ item: 'Budget', detail: '1M' }] } } });
    expect(copy.translations).toEqual({ 'fr-fr': { title: 'T3' } });
    expect((await admin.get(`${A}/entries/${entry.id}`)).body.fields.pages).toHaveLength(2);   // the original is as it was

    // Only for flexible entries, once per uid, and the copy is optional.
    expect((await admin.post(`${A}/entries/${entry.id}/content-type`, { title: 'Quarterly report' })).status).toBe(409);
    expect((await admin.post(`${A}/entries/${copy.id}/content-type`, { title: 'Again' })).status).toBe(400);
    const typeOnly = await admin.post(`${A}/entries/${entry.id}/content-type`, { title: 'Report shape', copyEntry: false }).expect(201);
    expect(typeOnly.body.entry).toBeNull();
    expect((await admin.get(`${A}/entries?contentType=report_shape`)).body.total).toBe(0);
  });

  it('take their pages’ values along when fields move inside them, in every project', async () => {
    const { admin, T, A, B } = await setup();
    const fields: FieldDef[] = [
      { uid: 'title', displayName: 'Page title', type: 'text', required: true },
      { uid: 'owner', displayName: 'Owner', type: 'text' },
      { uid: 'details', displayName: 'Details', type: 'group', fields: [{ uid: 'note', displayName: 'Note', type: 'text' }] },
    ];
    await admin.post(T, { title: 'Risks', fields, titleField: 'title' }).expect(201);
    const pages = [{ _block: 'risks', title: 'Flood', owner: 'Ada', details: { note: 'n' } }, { _block: 'text', title: 'Intro', body: null }];
    const inA = (await admin.post(`${A}/entries`, { contentType: 'report', fields: { title: 'Q1', pages } }).expect(201)).body;
    const inB = (await admin.post(`${B}/entries`, { contentType: 'report', fields: { title: 'Q2', pages: [{ _block: 'risks', title: 'Fire', owner: 'Grace' }] } }).expect(201)).body;
    await admin.post(`${A}/entries/${inA.id}/publish`, { environments: ['production'], version: inA.version }).expect(200);

    // Owner moves into Details: nothing to confirm.
    const moved: FieldDef[] = [fields[0]!, { ...fields[2]!, fields: [{ uid: 'note', displayName: 'Note', type: 'text' }, fields[1]!] } as FieldDef];
    await admin.put(`${T}/risks`, { title: 'Risks', titleField: 'title', fields: moved, version: 1, moves: [{ from: ['owner'], to: ['details', 'owner'] }] }).expect(200);

    const a = (await admin.get(`${A}/entries/${inA.id}`)).body;
    expect(a.fields.pages).toEqual([{ _block: 'risks', title: 'Flood', details: { note: 'n', owner: 'Ada' } }, { _block: 'text', title: 'Intro', body: null }]);
    expect(a.version).toBe(inA.version + 1);
    expect(a.published).toEqual([expect.objectContaining({ version: a.version })]);
    expect((await admin.get(`${B}/entries/${inB.id}`)).body.fields.pages).toEqual([{ _block: 'risks', title: 'Fire', details: { owner: 'Grace' } }]);
    expect((await admin.get(`${A}/entries/${inA.id}/versions`)).body[0]).toMatchObject({ reason: 'moved' });

    // Checked like any moves.
    expect((await admin.put(`${T}/risks`, { title: 'Risks', fields: moved, version: 2, moves: [{ from: ['nope'], to: ['title'] }] })).body.details)
      .toMatchObject({ code: 'invalid_moves' });
  });
});
