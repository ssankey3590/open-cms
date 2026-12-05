import { Collection } from 'mongodb';
import { describe, expect, it, vi } from 'vitest';
import { collections } from '../src/db/mongo';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

describe('teams', () => {
  it('lets only org admins create teams, deriving the slug from the name, with a first owner', async () => {
    const orgAdmin = await createUser({ orgRole: 'org_admin' });
    const member = await createUser();

    expect((await api().post('/api/teams').set('Cookie', await cookieFor(member)).send({ name: 'Ops' })).status).toBe(403);

    const res = await api().post('/api/teams').set('Cookie', await cookieFor(orgAdmin))
      .send({ name: 'Federal Programs!', ownerId: member._id.toHexString() });
    expect(res.status).toBe(201);
    expect(res.body.slug).toBe('federal-programs');

    const mine = await api().get('/api/teams').set('Cookie', await cookieFor(member));
    expect(mine.body).toEqual([expect.objectContaining({ slug: 'federal-programs', myRole: 'team_owner' })]);

    const dup = await api().post('/api/teams').set('Cookie', await cookieFor(orgAdmin)).send({ name: 'Federal Programs' });
    expect(dup.status).toBe(409);
  });

  it('hides teams from non-members with a 404', async () => {
    const outsider = await createUser();
    const team = await createTeam();
    expect((await api().get(`/api/teams/${team._id}`).set('Cookie', await cookieFor(outsider))).status).toBe(404);
    expect((await api().get('/api/teams').set('Cookie', await cookieFor(outsider))).body).toEqual([]);
  });

  it('makes the creator the first owner by default, listed with the members', async () => {
    const orgAdmin = await createUser({ orgRole: 'org_admin' });
    const res = await api().post('/api/teams').set('Cookie', await cookieFor(orgAdmin)).send({ name: 'Ops' });
    expect(res.status).toBe(201);
    const members = await api().get(`/api/teams/${res.body.id}/members`).set('Cookie', await cookieFor(orgAdmin));
    expect(members.body).toEqual([expect.objectContaining({ user: expect.objectContaining({ id: orgAdmin._id.toHexString() }), teamRole: 'team_owner' })]);
  });

  it('lets org admins act as owner of any team', async () => {
    const orgAdmin = await createUser({ orgRole: 'org_admin' });
    const team = await createTeam();
    const res = await api().get(`/api/teams/${team._id}`).set('Cookie', await cookieFor(orgAdmin));
    expect(res.body.myRole).toBe('team_owner');
  });

  it('leaves the owner role to owners: admins manage admins and members only', async () => {
    const owner = await createUser();
    const admin = await createUser();
    const member = await createUser();
    const newcomer = await createUser();
    const team = await createTeam([[owner, 'team_owner'], [admin, 'team_admin'], [member, 'member']]);
    const as = (u: { _id: unknown }) => ({
      add: async (userId: unknown, teamRole: string) => api().post(`/api/teams/${team._id}/members`).set('Cookie', await cookieFor(u as never)).send({ userId: String(userId), teamRole }),
      set: async (userId: unknown, teamRole: string) => api().patch(`/api/teams/${team._id}/members/${userId}`).set('Cookie', await cookieFor(u as never)).send({ teamRole }),
      remove: async (userId: unknown) => api().delete(`/api/teams/${team._id}/members/${userId}`).set('Cookie', await cookieFor(u as never)),
    });

    expect((await as(admin).add(newcomer._id, 'team_owner')).status).toBe(403);
    expect((await as(admin).set(admin._id, 'team_owner')).status).toBe(403);
    expect((await as(admin).set(owner._id, 'member')).status).toBe(403);
    expect((await as(admin).remove(owner._id)).status).toBe(403);
    expect((await as(admin).set(member._id, 'team_admin')).status).toBe(200);
    expect((await as(admin).add(newcomer._id, 'member')).status).toBe(201);

    expect((await as(owner).set(admin._id, 'team_owner')).status).toBe(200);
    expect((await as(owner).set(admin._id, 'team_admin')).status).toBe(200);
    expect((await as(owner).remove(newcomer._id)).status).toBe(204);
    expect((await as(owner).add(newcomer._id, 'team_owner')).status).toBe(201);
    expect((await as(owner).remove(newcomer._id)).status).toBe(204);
  });

  it('lets team admins manage members; members cannot', async () => {
    const admin = await createUser();
    const member = await createUser();
    const newcomer = await createUser();
    const team = await createTeam([[admin, 'team_admin'], [member, 'member']]);

    const denied = await api().post(`/api/teams/${team._id}/members`).set('Cookie', await cookieFor(member))
      .send({ userId: newcomer._id.toHexString() });
    expect(denied.status).toBe(403);

    const added = await api().post(`/api/teams/${team._id}/members`).set('Cookie', await cookieFor(admin))
      .send({ userId: newcomer._id.toHexString() });
    expect(added.status).toBe(201);

    const list = await api().get(`/api/teams/${team._id}/members`).set('Cookie', await cookieFor(member));
    expect(list.body).toHaveLength(3);
  });
});

describe('team owners', () => {
  it("refuses to demote or remove a team's last owner", async () => {
    const owner = await createUser();
    const orgAdmin = await createUser({ orgRole: 'org_admin' });
    const team = await createTeam([[owner, 'team_owner']]);
    const base = `/api/teams/${team._id}/members/${owner._id}`;

    for (const who of [owner, orgAdmin]) {
      const demote = await api().patch(base).set('Cookie', await cookieFor(who)).send({ teamRole: 'team_admin' });
      expect(demote.status).toBe(409);
      expect(demote.body.error).toBe('A team needs an owner. Appoint another owner first.');
      expect((await api().delete(base).set('Cookie', await cookieFor(who))).status).toBe(409);
    }
    expect(await collections().teamMembers.findOne({ teamId: team._id, userId: owner._id })).toMatchObject({ teamRole: 'team_owner' });
  });

  it('lets two owners demote each other concurrently without losing both', async () => {
    const [a, b] = [await createUser(), await createUser()];
    const team = await createTeam([[a, 'team_owner'], [b, 'team_owner']]);
    const base = `/api/teams/${team._id}/members`;

    // Hold both requests at their first write (the team's membershipVersion) until both are
    // there, so both have been let in as owners: this tests the transaction, not timing.
    let arrived = 0;
    let release!: () => void;
    const bothIn = new Promise<void>(r => { release = r; });
    const write = Collection.prototype.updateOne;
    const hold = vi.spyOn(Collection.prototype, 'updateOne').mockImplementation(async function (this: Collection, ...args: unknown[]) {
      if (this.collectionName === 'teams' && arrived < 2) {
        if (++arrived === 2) release();
        await bothIn;
      }
      return (write as (...x: unknown[]) => unknown).apply(this, args);
    } as never);
    let results;
    try {
      results = await Promise.all([
        api().patch(`${base}/${b._id}`).set('Cookie', await cookieFor(a)).send({ teamRole: 'team_admin' }),
        api().patch(`${base}/${a._id}`).set('Cookie', await cookieFor(b)).send({ teamRole: 'team_admin' }),
      ]);
    } finally {
      hold.mockRestore();
    }

    expect(arrived).toBe(2);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    expect(await collections().teamMembers.countDocuments({ teamId: team._id, teamRole: 'team_owner' })).toBe(1);
  });
});

describe('team projects', () => {
  it('lets team admins create a project, owned by the creator by default', async () => {
    const admin = await createUser();
    const team = await createTeam([[admin, 'team_admin']]);

    const res = await api().post(`/api/teams/${team._id}/projects`).set('Cookie', await cookieFor(admin)).send({ name: 'Website' });
    expect(res.status).toBe(201);

    const me = await api().get(`/api/projects/${res.body.id}/me`).set('Cookie', await cookieFor(admin));
    expect(me.body.role).toBe('owner');
    expect(me.body.permissions).toContain('roles.manage');
  });

  it('requires an appointed owner to be on the team', async () => {
    const admin = await createUser();
    const outsider = await createUser();
    const team = await createTeam([[admin, 'team_admin']]);

    const res = await api().post(`/api/teams/${team._id}/projects`).set('Cookie', await cookieFor(admin))
      .send({ name: 'Website', ownerId: outsider._id.toHexString() });
    expect(res.status).toBe(400);
  });

  it('shows team admins every project but members only their own', async () => {
    const admin = await createUser();
    const member = await createUser();
    const team = await createTeam([[admin, 'team_admin'], [member, 'member']]);
    await createProject(team._id, [[member, 'author']]);
    await createProject(team._id);

    const adminView = await api().get(`/api/teams/${team._id}/projects`).set('Cookie', await cookieFor(admin));
    const memberView = await api().get(`/api/teams/${team._id}/projects`).set('Cookie', await cookieFor(member));
    expect(adminView.body).toHaveLength(2);
    expect(memberView.body).toEqual([expect.objectContaining({ myRole: 'author' })]);
  });

  it('removing someone from a team removes them from its projects', async () => {
    const admin = await createUser();
    const member = await createUser();
    const owner = await createUser();
    const team = await createTeam([[admin, 'team_admin']]);
    const project = await createProject(team._id, [[owner, 'owner'], [member, 'editor']]);

    const res = await api().delete(`/api/teams/${team._id}/members/${member._id}`).set('Cookie', await cookieFor(admin));
    expect(res.status).toBe(204);
    expect(await collections().projectMembers.findOne({ projectId: project._id, userId: member._id })).toBeNull();
  });

  it("refuses to remove a project's only owner from the team", async () => {
    const admin = await createUser();
    const owner = await createUser();
    const team = await createTeam([[admin, 'team_admin']]);
    await createProject(team._id, [[owner, 'owner']]);

    const res = await api().delete(`/api/teams/${team._id}/members/${owner._id}`).set('Cookie', await cookieFor(admin));
    expect(res.status).toBe(409);
    expect(await collections().teamMembers.findOne({ teamId: team._id, userId: owner._id })).not.toBeNull();
  });
});