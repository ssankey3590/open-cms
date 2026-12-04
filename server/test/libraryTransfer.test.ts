import { describe, expect, it } from 'vitest';
import { BUILT_IN_SECTIONS, type FieldDef } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { seedTeamSections } from '../src/services/sections';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

const address: FieldDef[] = [{ uid: 'city', displayName: 'City', type: 'text', required: true }];
const office: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'address', displayName: 'Address', type: 'global_field', globalFieldUid: 'address' },
];

// Two teams standing in for two installations: "here" saves and exports, "there" imports.
async function setup() {
  const admin = await createUser();
  const member = await createUser();
  const here = await createTeam([[admin, 'team_admin'], [member, 'member']]);
  const there = await createTeam([[admin, 'team_admin'], [member, 'member']]);
  const source = await createProject(here._id, [[admin, 'owner']]);
  const target = await createProject(there._id, [[admin, 'owner']]);
  const as = async (u: { _id: unknown }) => {
    const cookie = await cookieFor(u as never);
    return {
      get: (p: string) => api().get(p).set('Cookie', cookie),
      post: (p: string, b: object = {}) => api().post(p).set('Cookie', cookie).send(b),
      put: (p: string, b: object) => api().put(p).set('Cookie', cookie).send(b),
      send: (p: string, body: string) => api().post(p).set('Cookie', cookie).set('Content-Type', 'text/plain').send(body),
    };
  };
  const a = await as(admin);
  const S = `/api/projects/${source._id}`;
  await a.post(`${S}/global-fields`, { title: 'Address', schema: address }).expect(201);
  await a.post(`${S}/content-types`, { title: 'Office', schema: office }).expect(201);
  await a.post(`${S}/templates`, { contentType: 'office', name: 'Brochure' }).expect(201);
  await a.post(`${S}/library`, { kind: 'content_type', uid: 'office' }).expect(200);
  await a.post(`${S}/library`, { kind: 'global_field', uid: 'address' }).expect(200);
  return { admin: a, member: await as(member), here, there, S, T: `/api/projects/${target._id}` };
}

describe('moving a team library between installations', () => {
  it('exports the library as a file any team member can download', async () => {
    const { member, here } = await setup();
    const res = await member.get(`/api/teams/${here._id}/library/export`);
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toMatch(new RegExp(`^attachment; filename="${here.slug}-library-\\d{4}-\\d\\d-\\d\\d\\.json"$`));
    expect(res.body).toMatchObject({ format: 'opencms-team-library', formatVersion: 1, team: 'Team' });
    expect(res.body.items.map((i: { kind: string; uid: string }) => `${i.kind}:${i.uid}`)).toEqual(['content_type:office', 'global_field:address']);
    expect(res.body.items[0]).toMatchObject({ title: 'Office', version: 1, sourceProject: 'Project', templates: [{ name: 'Brochure' }], globalFields: [{ uid: 'address' }] });
    expect(JSON.stringify(res.body)).not.toMatch(/[0-9a-f]{24}/);   // no ids from this installation

    const one = (await member.get(`/api/teams/${here._id}/library/export?ids=${(await collections().teamBlueprints.findOne({ uid: 'address' }))!._id}`)).body;
    expect(one.items).toHaveLength(1);
  });

  it('previews, imports, and the imported items install into projects', async () => {
    const { admin, member, here, there, T } = await setup();
    const file = JSON.stringify((await admin.get(`/api/teams/${here._id}/library/export`)).body);

    expect((await member.send(`/api/teams/${there._id}/library/import/preview`, file)).status).toBe(403);
    const preview = await admin.send(`/api/teams/${there._id}/library/import/preview`, file);
    expect(preview.body.items.map((i: { key: string; status: string }) => [i.key, i.status])).toEqual([['content_type:office', 'new'], ['global_field:address', 'new']]);
    expect(await collections().teamBlueprints.countDocuments({ teamId: there._id })).toBe(0);   // a preview changes nothing

    expect((await admin.send(`/api/teams/${there._id}/library/import`, file)).status).toBe(200);
    const library = (await admin.get(`/api/teams/${there._id}/library`)).body;
    expect(library).toEqual(expect.arrayContaining([expect.objectContaining({ uid: 'office', version: 1, templateCount: 1, sourceProject: 'Project', importedFrom: expect.objectContaining({ team: 'Team' }) })]));

    const id = library.find((i: { uid: string }) => i.uid === 'office').id;
    await admin.post(`${T}/blueprints/${id}`).expect(201);
    expect((await admin.get(`${T}/content-types/office`)).body.schema).toEqual(office);
    expect((await admin.get(`${T}/templates?contentType=office`)).body).toEqual([expect.objectContaining({ name: 'Brochure' })]);
  });

  it('replaces changed items, bumping their version, and leaves the same ones alone', async () => {
    const { admin, here, there, S } = await setup();
    const exportFrom = async () => JSON.stringify((await admin.get(`/api/teams/${here._id}/library/export`)).body);
    await admin.send(`/api/teams/${there._id}/library/import`, await exportFrom()).expect(200);
    // Re-exporting from the importing team gives the same content back.
    const roundTrip = JSON.stringify((await admin.get(`/api/teams/${there._id}/library/export`)).body);
    expect((await admin.send(`/api/teams/${there._id}/library/import/preview`, roundTrip)).body.items.every((i: { status: string }) => i.status === 'same')).toBe(true);

    await admin.put(`${S}/content-types/office`, { title: 'Branch office', titleField: 'title', schema: office, version: 1 }).expect(200);
    await admin.post(`${S}/library`, { kind: 'content_type', uid: 'office' }).expect(200);
    const changed = await admin.send(`/api/teams/${there._id}/library/import`, await exportFrom());
    expect(changed.body.items.map((i: { key: string; status: string }) => [i.key, i.status])).toEqual([['content_type:office', 'changed'], ['global_field:address', 'same']]);
    const docs = await collections().teamBlueprints.find({ teamId: there._id }).sort({ uid: -1 }).toArray();
    expect(docs.map(d => [d.uid, d.title, d.version])).toEqual([['office', 'Branch office', 2], ['address', 'Address', 1]]);

    const audit = (await collections().auditLog.find({ teamId: there._id, action: 'library.imported' }).sort({ createdAt: 1, _id: 1 }).toArray()).map(a => a.details);
    expect(audit).toEqual([{ from: 'Team', added: 2, replaced: 0, unchanged: 0 }, { from: 'Team', added: 0, replaced: 1, unchanged: 1 }]);
  });

  it('refuses files that aren\'t right, naming each mistake, and imports nothing', async () => {
    const { admin, here, there } = await setup();
    const url = `/api/teams/${there._id}/library/import`;
    expect((await admin.send(url, 'not json')).body.error).toBe('This isn’t a team library file (it isn’t JSON)');
    expect((await admin.send(url, JSON.stringify({ format: 'other', formatVersion: 1, items: [] }))).body.error).toBe('This isn’t a team library file');
    expect((await admin.send(url, JSON.stringify({ format: 'opencms-team-library', formatVersion: 3, items: [] }))).body.error).toMatch(/newer version/);

    const file = (await admin.get(`/api/teams/${here._id}/library/export`)).body;
    file.items[0].schema[0].type = 'nonsense';
    file.items[0].templates[0].layout = 'not a layout';
    file.items.push({ ...file.items[1] }, { kind: 'global_field', uid: 'Bad Uid', title: 'X', schema: [] });
    const res = await admin.send(url, JSON.stringify(file));
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('The file has 3 mistakes, so nothing was imported');
    expect(res.body.details.errors.map((e: { item: string }) => e.item)).toEqual(['content_type:office', 'global_field:address', 'item 4']);
    expect(res.body.details.errors[1].message).toBe('It’s in the file twice');
    expect(await collections().teamBlueprints.countDocuments({ teamId: there._id })).toBe(0);

    expect((await admin.send(url, 'x'.repeat(6 * 1024 * 1024))).status).toBe(413);
    expect((await admin.send(url, '')).body.error).toBe('Send the library file as the request body');
  });

  it('takes a file sent as JSON too', async () => {
    const { admin, here, there } = await setup();
    const file = (await admin.get(`/api/teams/${here._id}/library/export`)).body;
    expect((await admin.post(`/api/teams/${there._id}/library/import`, file)).status).toBe(200);
    expect(await collections().teamBlueprints.countDocuments({ teamId: there._id })).toBe(2);
  });
});

describe('moving team sections between installations', () => {
  const pages: FieldDef = { uid: 'pages', displayName: 'Pages', type: 'blocks', library: true, blocks: [] };
  const kinds = (items: { kind: string; uid: string }[]) => items.map(i => `${i.kind}:${i.uid}`);

  // "here" has the built-in sections plus "risks"; "there" has none, and a flexible content type.
  async function withSections() {
    const ctx = await setup();
    const { admin, here, T } = ctx;
    await seedTeamSections(here._id, here.createdBy);
    await admin.post(`/api/teams/${here._id}/sections`, { title: 'Risks', description: 'What could go wrong' }).expect(201);
    await admin.post(`${T}/content-types`, { title: 'Report', schema: [{ uid: 'title', displayName: 'Title', type: 'text', required: true }, pages] }).expect(201);
    const exportFrom = async (query = '') => JSON.stringify((await admin.get(`/api/teams/${here._id}/library/export${query}`)).body);
    return { ...ctx, exportFrom };
  }

  it('exports them after the library items, in library order, as format version 2', async () => {
    const { admin, here, exportFrom } = await withSections();
    const file = JSON.parse(await exportFrom());
    expect(file.formatVersion).toBe(2);
    expect(kinds(file.items)).toEqual(['content_type:office', 'global_field:address', ...BUILT_IN_SECTIONS.map(s => `section:${s.uid}`), 'section:risks']);
    expect(file.items.at(-1)).toEqual({
      kind: 'section', uid: 'risks', title: 'Risks', description: 'What could go wrong', titleField: 'title',
      fields: [expect.objectContaining({ uid: 'title' }), expect.objectContaining({ uid: 'body' })], version: 1, sourceProject: null,
    });

    // A selection: some sections, or only library items (then still readable by older installations).
    expect(kinds(JSON.parse(await exportFrom('?sections=risks,text')).items)).toEqual(['section:text', 'section:risks']);
    const id = (await collections().teamBlueprints.findOne({ teamId: here._id, uid: 'office' }))!._id;
    const only = (await admin.get(`/api/teams/${here._id}/library/export?ids=${id}`)).body;
    expect([only.formatVersion, kinds(only.items)]).toEqual([1, ['content_type:office']]);
  });

  it('imports them, and the team’s flexible content types get them', async () => {
    const { admin, there, T, exportFrom } = await withSections();
    const file = await exportFrom('?sections=key_facts,risks');
    const preview = (await admin.send(`/api/teams/${there._id}/library/import/preview`, file)).body;
    expect(preview.items.map((i: { key: string; status: string }) => [i.key, i.status])).toEqual([['section:key_facts', 'new'], ['section:risks', 'new']]);

    await admin.send(`/api/teams/${there._id}/library/import`, file).expect(200);
    expect((await admin.get(`/api/teams/${there._id}/sections`)).body.map((x: { uid: string; version: number }) => [x.uid, x.version])).toEqual([['key_facts', 1], ['risks', 1]]);
    const ct = (await admin.get(`${T}/content-types/report`)).body;
    expect([ct.version, ct.schema[1].blocks.map((b: { uid: string }) => b.uid)]).toEqual([2, ['key_facts', 'risks']]);
    expect((await admin.send(`/api/teams/${there._id}/library/import/preview`, file)).body.items.every((i: { status: string }) => i.status === 'same')).toBe(true);
  });

  it('asks before a replaced section could affect existing pages', async () => {
    const { admin, here, there, T, exportFrom } = await withSections();
    await admin.send(`/api/teams/${there._id}/library/import`, await exportFrom('?sections=risks')).expect(200);
    const risks = (await admin.get(`/api/teams/${here._id}/sections/risks`)).body;
    const owner = { uid: 'owner', displayName: 'Owner', type: 'text', required: true };
    await admin.put(`/api/teams/${here._id}/sections/risks`, { ...risks, fields: [...risks.fields, owner], acknowledgeBreakingChanges: true }).expect(200);

    const file = await exportFrom('?sections=risks');
    const refused = await admin.send(`/api/teams/${there._id}/library/import`, file);
    expect(refused.status).toBe(409);
    expect(refused.body.details).toMatchObject({ code: 'breaking_changes', usedBy: [{ title: 'Project › Report' }] });
    expect((await admin.get(`/api/teams/${there._id}/sections/risks`)).body.version).toBe(1);   // nothing imported

    const done = await admin.send(`/api/teams/${there._id}/library/import?acknowledgeBreakingChanges=true`, file);
    expect(done.body.items).toEqual([expect.objectContaining({ key: 'section:risks', status: 'changed' })]);
    expect((await admin.get(`/api/teams/${there._id}/sections/risks`)).body).toMatchObject({ version: 2, fields: [{}, {}, { uid: 'owner' }] });
    expect((await admin.get(`${T}/content-types/report`)).body.version).toBe(3);
  });

  it('checks each section like a save, and keeps to the team’s limit', async () => {
    const { admin, there, exportFrom } = await withSections();
    const file = JSON.parse(await exportFrom('?sections=risks'));
    file.items.push({ kind: 'section', uid: 'links', title: 'Links', fields: [{ uid: 'to', displayName: 'To', type: 'reference', refTo: ['x'] }] });
    file.items.push({ kind: 'section', uid: 'named', title: 'Named', titleField: 'nope', fields: [{ uid: 'a', displayName: 'A', type: 'text' }] });
    const bad = await admin.send(`/api/teams/${there._id}/library/import`, JSON.stringify(file));
    expect(bad.status).toBe(400);
    expect(bad.body.details.errors.map((e: { item: string }) => e.item)).toEqual(['section:links', 'section:named']);

    const many = { ...file, items: Array.from({ length: 21 }, (_, i) => ({ kind: 'section', uid: `s${i}`, title: `S${i}`, fields: [{ uid: 'a', displayName: 'A', type: 'text' }] })) };
    const over = await admin.send(`/api/teams/${there._id}/library/import`, JSON.stringify(many));
    expect([over.status, over.body.error]).toEqual([400, 'A team can have at most 20 sections; importing these would give it 21']);
    expect(await collections().teamSections.countDocuments({ teamId: there._id })).toBe(0);
  });
});
