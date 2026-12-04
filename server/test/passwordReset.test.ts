import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { collections } from '../src/db/mongo';
import { newPersonalToken } from '../src/services/personalTokens';
import { recordSignInFailure, signInLocks } from '../src/services/loginThrottle';
import { PASSWORD, api, cookieFor, createUser } from './helpers';

const TEMPORARY = 'Temp0rary-Pass!';
const CHOSEN = 'Ch0sen-Password!';

const resetPassword = async (admin: { _id: ObjectId }, id: unknown, password = TEMPORARY) =>
  api().post(`/api/users/${String(id)}/password`).set('Cookie', await cookieFor(admin)).send({ password });

const signIn = (email: string, password: string) => api().post('/api/auth/login').send({ email, password });

describe('POST /api/users/:id/password (org admins reset a password)', () => {
  it('sets a temporary password the person must change, signs them out everywhere and audits it', async () => {
    const admin = await createUser({ orgRole: 'org_admin' });
    const person = await createUser();
    await cookieFor(person);
    await cookieFor(person);

    const res = await resetPassword(admin, person._id);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: person._id.toHexString(), mustChangePassword: true, endedSessions: 2 });
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|Temp0rary/);

    expect(await collections().sessions.countDocuments({ userId: person._id })).toBe(0);
    expect((await signIn(person.email, PASSWORD)).status).toBe(401);
    const login = await signIn(person.email, TEMPORARY);
    expect(login.status).toBe(200);
    expect(login.body.user.mustChangePassword).toBe(true);

    const audit = await collections().auditLog.findOne({ action: 'user.password_reset' });
    expect(audit).toMatchObject({ actorId: admin._id, target: { type: 'user', id: person._id }, details: { sessions: 2 } });
    expect(JSON.stringify(audit)).not.toContain(TEMPORARY);
  });

  it('clears a sign-in lock', async () => {
    const admin = await createUser({ orgRole: 'org_admin' });
    const person = await createUser();
    for (let i = 0; i < 5; i++) await recordSignInFailure(person.email, '198.51.100.7');
    expect((await signInLocks([person.email])).size).toBe(1);

    expect((await resetPassword(admin, person._id)).status).toBe(200);
    expect((await signInLocks([person.email])).size).toBe(0);
    const login = await api().post('/api/auth/login').set('X-Forwarded-For', '198.51.100.7').send({ email: person.email, password: TEMPORARY });
    expect(login.status).toBe(200);
  });

  it('is for org admins only, not for your own password, and follows the password rules', async () => {
    const admin = await createUser({ orgRole: 'org_admin' });
    const member = await createUser();
    const person = await createUser();

    expect((await resetPassword(member, person._id)).status).toBe(403);
    const own = await resetPassword(admin, admin._id);
    expect(own.status).toBe(400);
    expect(own.body.error).toMatch(/Settings/);
    expect((await resetPassword(admin, person._id, 'short')).status).toBe(400);
    expect((await resetPassword(admin, 'not-an-id')).status).toBe(404);
    expect((await resetPassword(admin, '0123456789abcdef01234567')).status).toBe(404);
    expect((await signIn(person.email, PASSWORD)).status).toBe(200);
  });
});

describe('a password that must be changed', () => {
  async function mustChange() {
    const person = await createUser();
    await collections().users.updateOne({ _id: person._id }, { $set: { mustChangePassword: true } });
    return person;
  }

  it('blocks everything but /auth/me, changing the password and signing out', async () => {
    const person = await mustChange();
    const cookie = await cookieFor(person);

    const teams = await api().get('/api/teams').set('Cookie', cookie);
    expect(teams.status).toBe(403);
    expect(teams.body.details).toEqual({ code: 'password_change_required' });
    expect((await api().get('/api/account/sessions').set('Cookie', cookie)).status).toBe(403);
    expect((await api().patch('/api/account/preferences').set('Cookie', cookie).send({ colorScheme: 'dark' })).status).toBe(403);

    const me = await api().get('/api/auth/me').set('Cookie', cookie);
    expect(me.status).toBe(200);
    expect(me.body.user.mustChangePassword).toBe(true);
    expect((await api().post('/api/auth/logout').set('Cookie', cookie)).status).toBe(200);
  });

  it('blocks personal access tokens too', async () => {
    const person = await mustChange();
    const { token, hash, display } = newPersonalToken();
    await collections().personalTokens.insertOne({ _id: new ObjectId(), userId: person._id, name: 'Claude', hash, display, createdAt: new Date() });
    const bearer = { Authorization: `Bearer ${token}` };

    const teams = await api().get('/api/teams').set(bearer);
    expect(teams.status).toBe(403);
    expect(teams.body.details).toEqual({ code: 'password_change_required' });
    expect((await api().get('/api/auth/me').set(bearer)).body.user.mustChangePassword).toBe(true);
  });

  it('is cleared by changing the password, which has to be a new one', async () => {
    const person = await mustChange();
    const cookie = await cookieFor(person);

    const same = await api().patch('/api/auth/password').set('Cookie', cookie).send({ currentPassword: PASSWORD, newPassword: PASSWORD });
    expect(same.status).toBe(400);

    const res = await api().patch('/api/auth/password').set('Cookie', cookie).send({ currentPassword: PASSWORD, newPassword: CHOSEN });
    expect(res.status).toBe(200);
    expect((await api().get('/api/auth/me').set('Cookie', cookie)).body.user.mustChangePassword).toBe(false);
    expect((await api().get('/api/teams').set('Cookie', cookie)).status).toBe(200);
    expect(await collections().users.findOne({ _id: person._id })).not.toHaveProperty('mustChangePassword');
  });

  it("isn't set for people who haven't been given a temporary password", async () => {
    const person = await createUser();
    const login = await signIn(person.email, PASSWORD);
    expect(login.body.user.mustChangePassword).toBe(false);
  });

  it('is set for accounts org admins add with a temporary password', async () => {
    const admin = await createUser({ orgRole: 'org_admin' });
    const res = await api().post('/api/users').set('Cookie', await cookieFor(admin))
      .send({ email: 'nina@example.com', name: 'Nina New', password: TEMPORARY });
    expect(res.status).toBe(201);
    expect(res.body.mustChangePassword).toBe(true);

    const login = await signIn('nina@example.com', TEMPORARY);
    expect(login.body.user.mustChangePassword).toBe(true);
    const list = await api().get('/api/users').set('Cookie', await cookieFor(admin));
    expect(list.body.find((u: { email: string }) => u.email === 'nina@example.com').mustChangePassword).toBe(true);
  });
});
