import { describe, expect, it } from 'vitest';
import type { FieldDef } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

const address: FieldDef[] = [
  { uid: 'street', displayName: 'Street', type: 'text' },
  { uid: 'city', displayName: 'City', type: 'text' },
];
const office: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'address', displayName: 'Address', type: 'global_field', globalFieldUid: 'address' },
];

// A team admin who owns project A (where things are saved) and B (where they're added);
// an editor of A; and a member of another team.
async function setup() {
  const admin = await createUser();
  const editor = await createUser();
  const team = await createTeam([[admin, 'team_admin']]);
  const a = await createProject(team._id, [[admin, 'owner'], [editor, 'editor']]);
  const b = await createProject(team._id, [[admin, 'owner']]);
  const as = async (u: { _id: unknown }) => {
    const cookie = await cookieFor(u as never);
    return {
      get: (p: string) => api().get(p).set('Cookie', cookie),
      post: (p: string, body: object = {}) => api().post(p).set('Cookie', cookie).send(body),
      put: (p: string, body: object) => api().put(p).set('Cookie', cookie).send(body),
      del: (p: string) => api().delete(p).set('Cookie', cookie),
    };
  };
  const ad = await as(admin);
  const A = `/api/projects/${a._id}`;
  const B = `/api/projects/${b._id}`;
  await ad.post(`${A}/global-fields`, { title: 'Address', schema: address }).expect(201);
  await ad.post(`${A}/content-types`, { title: 'Office', schema: office }).expect(201);
  await ad.post(`${A}/templates`, { contentType: 'office', name: 'Brochure' }).expect(201);
  return { admin: ad, editor: await as(editor), team, A, B, as };
}

describe('the team library', () => {
  it('takes a content type with its templates and global fields, from team admins only', async () => {
    const { admin, editor, team, A } = await setup();
    expect((await editor.post(`${A}/library`, { kind: 'content_type', uid: 'office' })).status).toBe(403);
    expect((await admin.post(`${A}/library`, { kind: 'content_type', uid: 'nope' })).status).toBe(404);

    const saved = await admin.post(`${A}/library`, { kind: 'content_type', uid: 'office' });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ kind: 'content_type', uid: 'office', title: 'Office', version: 1, fieldCount: 2, templateCount: 1, globalFieldCount: 1, sourceProject: 'Project' });

    // Saving again replaces the copy and bumps its version.
    await admin.put(`${A}/content-types/office`, { title: 'Branch office', titleField: 'title', schema: office, version: 1 }).expect(200);
    expect((await admin.post(`${A}/library`, { kind: 'content_type', uid: 'office' })).body).toMatchObject({ title: 'Branch office', version: 2 });
    expect(await collections().teamBlueprints.countDocuments({ teamId: team._id })).toBe(1);

    // Team members can see it.
    expect((await editor.get(`/api/teams/${team._id}/library`)).body).toEqual([expect.objectContaining({ uid: 'office', version: 2 })]);
  });

  it('is added to the team\'s other projects as a copy, through the usual checks', async () => {
    const { admin, A, B } = await setup();
    const { id } = (await admin.post(`${A}/library`, { kind: 'content_type', uid: 'office' })).body;
    expect((await admin.get(`${B}/blueprints`)).body).toEqual([
      expect.objectContaining({ id: 'boss', source: 'built_in' }),
      expect.objectContaining({ id, source: 'team', kind: 'content_type', uid: 'office', version: 1 }),
    ]);

    expect((await admin.post(`${B}/blueprints/${id}`)).body).toEqual({ kind: 'content_type', uid: 'office' });
    expect((await admin.get(`${B}/content-types/office`)).body).toMatchObject({ title: 'Office', version: 1, schema: office });
    expect((await admin.get(`${B}/global-fields/address`)).body).toMatchObject({ schema: address });
    expect((await admin.get(`${B}/templates?contentType=office`)).body).toEqual([expect.objectContaining({ name: 'Brochure' })]);
    expect((await admin.post(`${B}/blueprints/${id}`)).status).toBe(409);
    expect((await admin.get(`${B}/audit`)).body.map((e: { action: string }) => e.action)).toEqual(expect.arrayContaining(['blueprint.installed', 'global_field.created']));
  });

  it('keeps a project\'s own global field of the same uid', async () => {
    const { admin, A, B } = await setup();
    const { id } = (await admin.post(`${A}/library`, { kind: 'content_type', uid: 'office' })).body;
    const mine: FieldDef[] = [{ uid: 'line', displayName: 'Line', type: 'text' }];
    await admin.post(`${B}/global-fields`, { title: 'Address', schema: mine }).expect(201);
    await admin.post(`${B}/blueprints/${id}`).expect(201);
    expect((await admin.get(`${B}/global-fields/address`)).body.schema).toEqual(mine);
  });

  it('takes global fields on their own', async () => {
    const { admin, editor, A, B } = await setup();
    const { id } = (await admin.post(`${A}/library`, { kind: 'global_field', uid: 'address' })).body;
    expect((await editor.post(`${A}/blueprints/${id}`)).status).toBe(403);   // needs global_fields.manage
    expect((await admin.post(`${A}/blueprints/${id}`)).status).toBe(409);    // A has it already
    expect((await admin.post(`${B}/blueprints/${id}`)).body).toEqual({ kind: 'global_field', uid: 'address' });
    expect((await admin.get(`${B}/global-fields/address`)).body).toMatchObject({ title: 'Address', schema: address });
  });

  it('refuses content types that link to ones the project doesn\'t have', async () => {
    const { admin, A, B } = await setup();
    await admin.post(`${A}/content-types`, {
      title: 'Person',
      schema: [{ uid: 'title', displayName: 'Name', type: 'text', required: true }, { uid: 'office', displayName: 'Office', type: 'reference', refTo: ['office', 'person'] }],
    }).expect(201);
    const { id } = (await admin.post(`${A}/library`, { kind: 'content_type', uid: 'person' })).body;
    const res = await admin.post(`${B}/blueprints/${id}`);
    expect(res.status).toBe(400);
    expect(res.body.details).toEqual({ code: 'missing_content_types', uids: ['office'] });
    expect(await collections().contentTypes.countDocuments({ projectId: { $ne: null }, uid: 'person' })).toBe(1);   // nothing half-added
  });

  it('is private to its team', async () => {
    const { admin, A } = await setup();
    const { id } = (await admin.post(`${A}/library`, { kind: 'content_type', uid: 'office' })).body;
    const outsider = await createUser();
    const other = await createProject((await createTeam([[outsider, 'team_admin']]))._id, [[outsider, 'owner']]);
    const o = await cookieFor(outsider);
    expect((await api().post(`/api/projects/${other._id}/blueprints/${id}`).set('Cookie', o)).status).toBe(404);
    expect((await api().get(`/api/projects/${other._id}/blueprints`).set('Cookie', o)).body).toHaveLength(1);
  });

  it('is cleaned up by team admins; projects keep their copies', async () => {
    const { admin, editor, team, A, B } = await setup();
    const { id } = (await admin.post(`${A}/library`, { kind: 'content_type', uid: 'office' })).body;
    await admin.post(`${B}/blueprints/${id}`).expect(201);
    expect((await editor.del(`/api/teams/${team._id}/library/${id}`)).status).toBe(403);
    await admin.del(`/api/teams/${team._id}/library/${id}`).expect(204);
    expect((await admin.get(`/api/teams/${team._id}/library`)).body).toEqual([]);
    expect((await admin.get(`${B}/content-types/office`)).status).toBe(200);
  });
});