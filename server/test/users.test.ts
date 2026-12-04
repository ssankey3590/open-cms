import { describe, expect, it } from 'vitest';
import { api, cookieFor, createTeam, createUser } from './helpers';

const newUser = { email: 'New@Example.com', name: 'New Person', password: 'Str0ng-Password!' };

describe('/api/users (org admin)', () => {
  it('forbids non-admins', async () => {
    const member = await createUser();
    expect((await api().get('/api/users').set('Cookie', await cookieFor(member))).status).toBe(403);
    expect((await api().post('/api/users').set('Cookie', await cookieFor(member)).send(newUser)).status).toBe(403);
  });

  it('creates a user with a lowercased email and no password hash in the response', async () => {
    const admin = await createUser({ orgRole: 'org_admin' });
    const res = await api().post('/api/users').set('Cookie', await cookieFor(admin)).send(newUser);

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ email: 'new@example.com', name: 'New Person', orgRole: 'member', isActive: true });
    expect(res.body).not.toHaveProperty('passwordHash');

    const dup = await api().post('/api/users').set('Cookie', await cookieFor(admin)).send(newUser);
    expect(dup.status).toBe(409);
  });

  it('enforces the password rules', async () => {
    const admin = await createUser({ orgRole: 'org_admin' });
    const res = await api().post('/api/users').set('Cookie', await cookieFor(admin)).send({ ...newUser, password: 'short' });
    expect(res.status).toBe(400);
  });

  it('deactivates a user, and stops admins changing their own role or status', async () => {
    const admin = await createUser({ orgRole: 'org_admin' });
    const other = await createUser();

    const res = await api().patch(`/api/users/${other._id}`).set('Cookie', await cookieFor(admin)).send({ isActive: false });
    expect(res.status).toBe(200);
    expect(res.body.isActive).toBe(false);

    const self = await api().patch(`/api/users/${admin._id}`).set('Cookie', await cookieFor(admin)).send({ orgRole: 'member' });
    expect(self.status).toBe(400);
  });

  it('returns 404 for a malformed or unknown id', async () => {
    const admin = await createUser({ orgRole: 'org_admin' });
    expect((await api().patch('/api/users/not-an-id').set('Cookie', await cookieFor(admin)).send({ name: 'x' })).status).toBe(404);
    expect((await api().patch('/api/users/0123456789abcdef01234567').set('Cookie', await cookieFor(admin)).send({ name: 'x' })).status).toBe(404);
  });
});

describe('GET /api/users/lookup', () => {
  it('is available to team admins but not ordinary members', async () => {
    const teamAdmin = await createUser();
    const member = await createUser();
    await createTeam([[teamAdmin, 'team_admin'], [member, 'member']]);
    const target = await createUser({ email: 'find-me@example.com' });

    const ok = await api().get('/api/users/lookup?email=Find-Me@example.com').set('Cookie', await cookieFor(teamAdmin));
    expect(ok.status).toBe(200);
    expect(ok.body.id).toBe(target._id.toHexString());

    const denied = await api().get('/api/users/lookup?email=find-me@example.com').set('Cookie', await cookieFor(member));
    expect(denied.status).toBe(403);
  });
});
describe('GET /api/users/directory', () => {
  it('lists active users for team admins and owners, not ordinary members', async () => {
    const teamOwner = await createUser({ name: 'Bea Owner' });
    const teamAdmin = await createUser({ name: 'Al Admin' });
    const member = await createUser({ name: 'Cy Member' });
    await createUser({ name: 'Gone', isActive: false });
    await createTeam([[teamOwner, 'team_owner'], [teamAdmin, 'team_admin'], [member, 'member']]);

    for (const who of [teamOwner, teamAdmin]) {
      const res = await api().get('/api/users/directory').set('Cookie', await cookieFor(who));
      expect(res.status).toBe(200);
      expect(res.body.map((u: { name: string }) => u.name)).toEqual(['Al Admin', 'Bea Owner', 'Cy Member']);
      expect(Object.keys(res.body[0]).sort()).toEqual(['email', 'id', 'name', 'orgRole']);
    }
    expect((await api().get('/api/users/directory').set('Cookie', await cookieFor(member))).status).toBe(403);
  });
});
