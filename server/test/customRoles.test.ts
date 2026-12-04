import { describe, expect, it } from 'vitest';
import { DEFAULT_ROLE_PERMISSIONS, type FieldDef } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { addTeamMember, api, cookieFor, createProject, createTeam, createUser } from './helpers';

const schema: FieldDef[] = [{ uid: 'title', displayName: 'Title', type: 'text', required: true }];

async function setup() {
  const owner = await createUser();
  const editor = await createUser();
  const newcomer = await createUser();
  const team = await createTeam();
  const project = await createProject(team._id, [[owner, 'owner'], [editor, 'editor']]);
  await addTeamMember(team._id, newcomer);
  const base = `/api/projects/${project._id}`;
  const as = async (u: { _id: unknown }) => {
    const cookie = await cookieFor(u as never);
    return {
      get: (p: string) => api().get(base + p).set('Cookie', cookie),
      post: (p: string, b: object = {}) => api().post(base + p).set('Cookie', cookie).send(b),
      put: (p: string, b: object) => api().put(base + p).set('Cookie', cookie).send(b),
      patch: (p: string, b: object) => api().patch(base + p).set('Cookie', cookie).send(b),
      del: (p: string) => api().delete(base + p).set('Cookie', cookie),
    };
  };
  const o = await as(owner);
  await o.post('/content-types', { title: 'Contract', schema }).expect(201);
  await o.post('/content-types', { title: 'Memo', schema }).expect(201);
  const version = async () => (await o.get('/roles')).body.permissionsVersion as number;
  const create = async (name: string, from: string) => o.post('/roles', { name, from, permissionsVersion: await version() });
  return { owner: o, editor: await as(editor), newcomer: await as(newcomer), newcomerId: newcomer._id.toHexString(), project, team, version, create };
}

describe('custom roles', () => {
  it('are created by owners as a copy of another role', async () => {
    const { owner, editor, version, create } = await setup();
    expect((await editor.post('/roles', { name: 'Legal Reviewer', from: 'editor', permissionsVersion: await version() })).status).toBe(403);
    const res = await create('Legal Reviewer', 'editor');
    expect(res.status).toBe(201);
    expect(res.body.roles.at(-1)).toEqual({
      role: 'custom:legal_reviewer', name: 'Legal Reviewer', custom: true, customizable: true, members: 0, defaults: null,
      effective: [...DEFAULT_ROLE_PERMISSIONS.editor].sort(), contentTypes: null,
    });
    // A copy of the owner role leaves out what only owners can hold.
    const fromOwner = (await create('Deputy', 'owner')).body.roles.at(-1);
    expect(fromOwner.effective).not.toContain('roles.manage');

    expect((await create('legal reviewer', 'editor')).status).toBe(409);
    expect((await create('Editor', 'editor')).status).toBe(409);   // a default role's name
    expect((await create('Ghost', 'custom:nope')).status).toBe(400);
    expect((await owner.post('/roles', { name: 'Late', from: 'editor', permissionsVersion: 0 })).status).toBe(409);   // stale
  });

  it('are given to members, and decide what they can do', async () => {
    const { owner, newcomer, newcomerId, version, create } = await setup();
    await create('Legal Reviewer', 'subscriber');
    const v = await version();
    await owner.put('/roles/custom:legal_reviewer', { permissions: ['entries.read', 'entries.create', 'entries.update.own'], contentTypes: ['contract'], permissionsVersion: v }).expect(200);
    expect((await owner.put('/roles/custom:legal_reviewer', { permissions: ['roles.manage'], permissionsVersion: v + 1 })).status).toBe(400);

    await owner.post('/members', { userId: newcomerId, role: 'custom:legal_reviewer' }).expect(201);
    expect((await owner.post('/members', { userId: newcomerId, role: 'custom:nope' })).status).toBe(400);
    expect((await newcomer.get('/me')).body).toMatchObject({ role: 'custom:legal_reviewer', roleName: 'Legal Reviewer', contentTypes: ['contract'] });
    expect((await newcomer.get('/me')).body.permissions).toEqual(['entries.create', 'entries.read', 'entries.update.own']);
    expect((await newcomer.post('/entries', { contentType: 'contract', fields: { title: 'NDA' } })).status).toBe(201);
    expect((await newcomer.post('/entries', { contentType: 'memo', fields: { title: 'x' } })).status).toBe(403);
    expect((await newcomer.get('/roles')).body.roles.find((r: { role: string }) => r.role === 'custom:legal_reviewer').members).toBe(1);
    const members = (await owner.get('/members')).body;
    expect(members.at(-1)).toMatchObject({ role: 'custom:legal_reviewer', roleName: 'Legal Reviewer' });
  });

  it('can be renamed without changing who holds them', async () => {
    const { owner, newcomer, newcomerId, version, create } = await setup();
    await create('Legal', 'editor');
    await owner.post('/members', { userId: newcomerId, role: 'custom:legal' }).expect(201);
    const res = await owner.patch('/roles/custom:legal', { name: 'Legal Reviewer', permissionsVersion: await version() });
    expect(res.body.roles.at(-1)).toMatchObject({ role: 'custom:legal', name: 'Legal Reviewer', members: 1 });
    expect((await newcomer.get('')).body).toMatchObject({ myRole: 'custom:legal', myRoleName: 'Legal Reviewer' });
    expect((await owner.patch('/roles/editor', { name: 'X', permissionsVersion: await version() })).status).toBe(404);
  });

  it('can only be deleted when nobody holds them', async () => {
    const { owner, newcomer, newcomerId, version, create, team } = await setup();
    await create('Legal', 'editor');
    await owner.post('/members', { userId: newcomerId, role: 'custom:legal' }).expect(201);
    const holder = (await collections().projectMembers.findOne({ role: 'custom:legal' }))!.userId;
    expect((await api().get(`/api/teams/${team._id}/projects`).set('Cookie', await cookieFor({ _id: holder }))).body[0]).toMatchObject({ myRole: 'custom:legal', myRoleName: 'Legal' });
    const blocked = await owner.del(`/roles/custom:legal?permissionsVersion=${await version()}`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.details).toEqual({ code: 'role_in_use', members: 1 });

    await owner.patch(`/members/${newcomerId}`, { role: 'author' }).expect(200);
    const res = await owner.del(`/roles/custom:legal?permissionsVersion=${await version()}`);
    expect(res.status).toBe(200);
    expect(res.body.roles.some((r: { custom: boolean }) => r.custom)).toBe(false);
    expect((await owner.post('/members', { userId: (await createUser())._id.toHexString(), role: 'custom:legal' })).status).toBe(400);
    expect((await newcomer.get('/me')).body).toMatchObject({ role: 'author', roleName: 'Author' });
  });

  it('lose a deleted content type from their restriction', async () => {
    const { owner, version, create } = await setup();
    await create('Legal', 'editor');
    await owner.put('/roles/custom:legal', { permissions: ['entries.read'], contentTypes: ['contract', 'memo'], permissionsVersion: await version() }).expect(200);
    await owner.del('/content-types/memo').expect(204);
    expect((await owner.get('/roles')).body.roles.at(-1).contentTypes).toEqual(['contract']);
  });

  it('are audited', async () => {
    const { owner, version, create } = await setup();
    await create('Legal', 'editor');
    await owner.patch('/roles/custom:legal', { name: 'Legal Reviewer', permissionsVersion: await version() }).expect(200);
    await owner.put('/roles/custom:legal', { permissions: ['entries.read'], permissionsVersion: await version() }).expect(200);
    await owner.del(`/roles/custom:legal?permissionsVersion=${await version()}`).expect(200);
    const audit = (await owner.get('/audit')).body.filter((e: { action: string }) => e.action.startsWith('role.')).reverse();
    expect(audit.map((e: { action: string; details: object }) => [e.action, e.details])).toEqual([
      ['role.created', { name: 'Legal', from: 'Editor' }],
      ['role.renamed', { from: 'Legal', to: 'Legal Reviewer' }],
      ['role.permissions_changed', expect.objectContaining({ name: 'Legal Reviewer', granted: [] })],
      ['role.deleted', { name: 'Legal Reviewer' }],
    ]);
  });
});