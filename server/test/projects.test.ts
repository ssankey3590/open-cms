import { Collection } from 'mongodb';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_ROLE_PERMISSIONS } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { addTeamMember, api, cookieFor, createProject, createTeam, createUser } from './helpers';

async function setup() {
  const teamAdmin = await createUser();
  const owner = await createUser();
  const admin = await createUser();
  const editor = await createUser();
  const team = await createTeam([[teamAdmin, 'team_admin']]);
  const project = await createProject(team._id, [[owner, 'owner'], [admin, 'admin'], [editor, 'editor']]);
  return { teamAdmin, owner, admin, editor, team, project, base: `/api/projects/${project._id}` };
}

describe('project isolation', () => {
  it("returns 404 for a project in another team, even to that team's own members", async () => {
    const { owner } = await setup();
    const otherTeam = await createTeam([[owner, 'member']]);
    const other = await createProject(otherTeam._id);

    expect((await api().get(`/api/projects/${other._id}`).set('Cookie', await cookieFor(owner))).status).toBe(404);
    expect((await api().get(`/api/projects/${other._id}/members`).set('Cookie', await cookieFor(owner))).status).toBe(404);
  });

  it('lists only this project’s members and audit entries', async () => {
    const { owner, team, base } = await setup();
    const other = await createProject(team._id, [[owner, 'owner'], [await createUser(), 'author']]);
    await api().patch(`/api/projects/${other._id}`).set('Cookie', await cookieFor(owner)).send({ name: 'Other' });

    const members = await api().get(`${base}/members`).set('Cookie', await cookieFor(owner));
    expect(members.body).toHaveLength(3);

    const audit = await api().get(`${base}/audit`).set('Cookie', await cookieFor(owner));
    expect(audit.body).toEqual([]);
  });
});

describe('effective permissions', () => {
  it('reports each member’s role and default permissions', async () => {
    const { editor, base } = await setup();
    const res = await api().get(`${base}/me`).set('Cookie', await cookieFor(editor));
    expect(res.body.role).toBe('editor');
    expect(res.body.permissions).toEqual([...DEFAULT_ROLE_PERMISSIONS.editor].sort());
  });

  it('gives a non-member team admin full project admin permissions (without owner-only permissions)', async () => {
    const { teamAdmin, base } = await setup();
    const res = await api().get(`${base}/me`).set('Cookie', await cookieFor(teamAdmin));
    expect(res.body).toMatchObject({ role: null, isTeamAdmin: true, isTeamOwner: false, isOrgAdmin: false });
    expect(res.body.permissions).toEqual([...DEFAULT_ROLE_PERMISSIONS.admin].sort());
    expect(res.body.permissions).not.toContain('roles.manage');
    expect(res.body.permissions).not.toContain('project.delete');
  });

  it('enforces permissions on settings', async () => {
    const { editor, admin, base } = await setup();
    expect((await api().patch(base).set('Cookie', await cookieFor(editor)).send({ name: 'X' })).status).toBe(403);
    expect((await api().patch(base).set('Cookie', await cookieFor(admin)).send({ name: 'X' })).status).toBe(200);
  });
});

describe('role permissions (owners only)', () => {
  it('lets only owners change role permissions', async () => {
    const { admin, base } = await setup();
    const res = await api().put(`${base}/roles/editor`).set('Cookie', await cookieFor(admin))
      .send({ permissions: ['entries.read'], permissionsVersion: 0 });
    expect(res.status).toBe(403);
  });

  it('applies a change immediately and stores only the difference from defaults', async () => {
    const { owner, editor, base, project } = await setup();
    const permissions = [...DEFAULT_ROLE_PERMISSIONS.editor, 'content_types.manage'];

    const res = await api().put(`${base}/roles/editor`).set('Cookie', await cookieFor(owner))
      .send({ permissions, permissionsVersion: 0 });
    expect(res.status).toBe(200);
    expect(res.body.permissionsVersion).toBe(1);

    const stored = await collections().projects.findOne({ _id: project._id });
    expect(stored!.roleOverrides).toEqual({ editor: { grant: ['content_types.manage'], revoke: [] } });

    const me = await api().get(`${base}/me`).set('Cookie', await cookieFor(editor));
    expect(me.body.permissions).toContain('content_types.manage');
  });

  it('removes the override when reset to defaults', async () => {
    const { owner, base, project } = await setup();
    await api().put(`${base}/roles/author`).set('Cookie', await cookieFor(owner))
      .send({ permissions: ['entries.read'], permissionsVersion: 0 });
    const reset = await api().put(`${base}/roles/author`).set('Cookie', await cookieFor(owner))
      .send({ permissions: DEFAULT_ROLE_PERMISSIONS.author, permissionsVersion: 1 });
    expect(reset.status).toBe(200);

    expect((await collections().projects.findOne({ _id: project._id }))!.roleOverrides).toEqual({});
  });

  it('rejects a stale version, the owner role, owner-only and unknown permissions', async () => {
    const { owner, base } = await setup();
    const cookie = await cookieFor(owner);
    const put = (role: string, body: object) => api().put(`${base}/roles/${role}`).set('Cookie', cookie).send(body);

    expect((await put('editor', { permissions: ['entries.read'], permissionsVersion: 5 })).status).toBe(409);
    expect((await put('owner', { permissions: ['entries.read'], permissionsVersion: 0 })).status).toBe(400);
    expect((await put('admin', { permissions: ['roles.manage'], permissionsVersion: 0 })).status).toBe(400);
    expect((await put('admin', { permissions: ['entries.fly'], permissionsVersion: 0 })).status).toBe(400);
    expect((await put('__proto__', { permissions: [], permissionsVersion: 0 })).status).toBe(404);   // no such role
  });

  it('records permission changes in the audit log', async () => {
    const { owner, base } = await setup();
    await api().put(`${base}/roles/editor`).set('Cookie', await cookieFor(owner))
      .send({ permissions: [...DEFAULT_ROLE_PERMISSIONS.editor, 'templates.manage'], permissionsVersion: 0 });

    const audit = await api().get(`${base}/audit`).set('Cookie', await cookieFor(owner));
    expect(audit.body[0]).toMatchObject({
      action: 'role.permissions_changed',
      details: { granted: ['templates.manage'], revoked: [] },
    });
  });
});

describe('members', () => {
  it('only adds users who are on the project’s team', async () => {
    const { admin, team, base } = await setup();
    const outsider = await createUser();
    const res = await api().post(`${base}/members`).set('Cookie', await cookieFor(admin))
      .send({ userId: outsider._id.toHexString(), role: 'author' });
    expect(res.status).toBe(400);

    await addTeamMember(team._id, outsider);
    const ok = await api().post(`${base}/members`).set('Cookie', await cookieFor(admin))
      .send({ userId: outsider._id.toHexString(), role: 'author' });
    expect(ok.status).toBe(201);
  });

  it('stops admins from appointing or demoting owners; owners and team admins can', async () => {
    const { owner, admin, editor, teamAdmin, base } = await setup();

    const promote = async (who: typeof owner) =>
      api().patch(`${base}/members/${editor._id}`).set('Cookie', await cookieFor(who)).send({ role: 'owner' });
    expect((await promote(admin)).status).toBe(403);
    expect((await promote(owner)).status).toBe(200);

    const demote = await api().patch(`${base}/members/${owner._id}`).set('Cookie', await cookieFor(teamAdmin)).send({ role: 'editor' });
    expect(demote.status).toBe(200);
  });

  it('never leaves a project without an owner', async () => {
    const { owner, teamAdmin, base } = await setup();

    const demoteSelf = await api().patch(`${base}/members/${owner._id}`).set('Cookie', await cookieFor(owner)).send({ role: 'admin' });
    expect(demoteSelf.status).toBe(409);

    const remove = await api().delete(`${base}/members/${owner._id}`).set('Cookie', await cookieFor(teamAdmin));
    expect(remove.status).toBe(409);

    const leave = await api().delete(`${base}/members/${owner._id}`).set('Cookie', await cookieFor(owner));
    expect(leave.status).toBe(409);
  });

  it('lets two owners demote each other concurrently without losing both', async () => {
    const { owner, editor, base } = await setup();
    await api().patch(`${base}/members/${editor._id}`).set('Cookie', await cookieFor(owner)).send({ role: 'owner' });

    // Hold both requests at the start of their transactions (changeMembership's first
    // write) until both are there. Both have then been let in as owners, so this tests
    // the transaction, not how fast one request finishes before the other is checked.
    let arrived = 0;
    let release!: () => void;
    const bothIn = new Promise<void>(r => { release = r; });
    const write = Collection.prototype.findOneAndUpdate;
    const hold = vi.spyOn(Collection.prototype, 'findOneAndUpdate').mockImplementation(async function (this: Collection, ...args: unknown[]) {
      if (this.collectionName === 'projects' && arrived < 2) {
        if (++arrived === 2) release();
        await bothIn;
      }
      return (write as (...a: unknown[]) => unknown).apply(this, args);
    } as never);
    let results;
    try {
      results = await Promise.all([
        api().patch(`${base}/members/${editor._id}`).set('Cookie', await cookieFor(owner)).send({ role: 'admin' }),
        api().patch(`${base}/members/${owner._id}`).set('Cookie', await cookieFor(editor)).send({ role: 'admin' }),
      ]);
    } finally {
      hold.mockRestore();
    }

    const members = await api().get(`${base}/members`).set('Cookie', await cookieFor(owner));
    const owners = (members.body as { role: string }[]).filter(m => m.role === 'owner');
    expect(owners).toHaveLength(1);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    expect(results.find(r => r.status === 409)!.body.error).toBe('A project must have at least one owner.');
  });

  it('lets any member leave without members.manage', async () => {
    const { editor, base } = await setup();
    const res = await api().delete(`${base}/members/${editor._id}`).set('Cookie', await cookieFor(editor));
    expect(res.status).toBe(204);
    expect((await api().get(base).set('Cookie', await cookieFor(editor))).status).toBe(404);
  });

  it('stops editors from managing members', async () => {
    const { editor, admin, base } = await setup();
    const res = await api().patch(`${base}/members/${admin._id}`).set('Cookie', await cookieFor(editor)).send({ role: 'subscriber' });
    expect(res.status).toBe(403);
  });
});