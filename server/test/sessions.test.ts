import jwt from 'jsonwebtoken';
import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { collections } from '../src/db/mongo';
import { newPersonalToken } from '../src/services/personalTokens';
import { PASSWORD, api, createUser } from './helpers';

const CHROME_WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SAFARI_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

const sessions = () => collections().sessions;

// Signs in through the API, as a browser would, and returns the cookies it keeps (the
// session's and its CSRF token).
async function signIn(user: { email: string }, userAgent = CHROME_WINDOWS, address = '198.51.100.20'): Promise<string> {
  const res = await api().post('/api/auth/login').set('User-Agent', userAgent).set('X-Forwarded-For', address)
    .send({ email: user.email, password: PASSWORD });
  expect(res.status).toBe(200);
  return ([] as string[]).concat(res.headers['set-cookie'] ?? []).map(c => c.split(';')[0]!).join('; ');
}

const claims = (cookie: string) => jwt.decode(/(?:^|; )token=([^;]+)/.exec(cookie)![1]!) as { sub: string; sid?: string };
const me = (cookie: string) => api().get('/api/auth/me').set('Cookie', cookie);
const forged = (payload: object, subject: string) => `token=${jwt.sign(payload, process.env.JWT_SECRET!, { subject, expiresIn: '7d' })}`;

describe('sessions', () => {
  it('signing in starts a session, which the cookie names', async () => {
    const user = await createUser();
    const cookie = await signIn(user);

    const [session] = await sessions().find({ userId: user._id }).toArray();
    expect(session).toMatchObject({ userAgent: CHROME_WINDOWS, ip: '198.51.100.20' });
    expect(session!.createdAt).toBeInstanceOf(Date);
    expect(session!.lastSeenAt).toBeInstanceOf(Date);
    expect(session!.expiresAt.getTime()).toBeGreaterThan(Date.now() + 6.9 * 86_400_000);
    expect(claims(cookie)).toMatchObject({ sub: user._id.toHexString(), sid: session!._id.toHexString() });
    expect((await me(cookie)).status).toBe(200);
  });

  it('keeps IPv4 addresses as people know them, not IPv4-mapped', async () => {
    const user = await createUser();
    await api().post('/api/auth/login').send({ email: user.email, password: PASSWORD });
    expect((await sessions().findOne({ userId: user._id }))!.ip).toBe('127.0.0.1');
  });

  it('refuses a cookie whose session has ended, expired, or belongs to someone else', async () => {
    const user = await createUser();
    const other = await createUser();
    const cookie = await signIn(user);
    const otherCookie = await signIn(other);

    // Another person's session id with this user's id
    expect((await me(forged({ sid: claims(otherCookie).sid }, user._id.toHexString()))).status).toBe(401);

    await sessions().updateOne({ userId: user._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await me(cookie)).status).toBe(401);

    await sessions().deleteMany({ userId: other._id });
    expect((await me(otherCookie)).status).toBe(401);
  });

  it('refuses old cookies that name no session, so everyone signs in again once', async () => {
    const user = await createUser();
    const res = await me(forged({}, user._id.toHexString()));
    expect(res.status).toBe(401);
    expect((await me(forged({ sid: 'not-an-id' }, user._id.toHexString()))).status).toBe(401);
  });

  it('updates when a session was last used at most about once a minute', async () => {
    const user = await createUser();
    const cookie = await signIn(user);
    const old = new Date(Date.now() - 30_000);
    await sessions().updateOne({ userId: user._id }, { $set: { lastSeenAt: old } });
    await me(cookie);
    expect((await sessions().findOne({ userId: user._id }))!.lastSeenAt).toEqual(old);

    const older = new Date(Date.now() - 61_000);
    await sessions().updateOne({ userId: user._id }, { $set: { lastSeenAt: older } });
    await me(cookie);
    expect((await sessions().findOne({ userId: user._id }))!.lastSeenAt.getTime()).toBeGreaterThan(Date.now() - 5_000);
  });

  it('signing out ends that session only', async () => {
    const user = await createUser();
    const laptop = await signIn(user);
    const phone = await signIn(user, SAFARI_IPHONE);

    const res = await api().post('/api/auth/logout').set('Cookie', laptop);
    expect(res.status).toBe(200);
    expect((await me(laptop)).status).toBe(401);
    expect((await me(phone)).status).toBe(200);
    expect(await sessions().countDocuments({ userId: user._id })).toBe(1);
  });

  it('lists your own sessions, newest first, marking this one and naming each device', async () => {
    const user = await createUser();
    const laptop = await signIn(user);
    await sessions().updateOne({ userId: user._id }, { $set: { createdAt: new Date(Date.now() - 60_000) } });
    const phone = await signIn(user, SAFARI_IPHONE, '203.0.113.9');
    await signIn(await createUser());

    const res = await api().get('/api/account/sessions').set('Cookie', laptop);
    expect(res.status).toBe(200);
    expect(res.body).toEqual([
      expect.objectContaining({ id: claims(phone).sid, device: 'Safari on iPhone', ip: '203.0.113.9', current: false, userAgent: SAFARI_IPHONE }),
      expect.objectContaining({ id: claims(laptop).sid, device: 'Chrome on Windows', ip: '198.51.100.20', current: true }),
    ]);
    expect(res.body[0]).toEqual({
      id: expect.any(String), device: expect.any(String), userAgent: expect.any(String), ip: expect.any(String), current: false,
      createdAt: expect.any(String), lastSeenAt: expect.any(String), expiresAt: expect.any(String),
    });
  });

  it('ends one of your sessions, but not someone else\'s', async () => {
    const user = await createUser();
    const laptop = await signIn(user);
    const phone = await signIn(user, SAFARI_IPHONE);
    const stranger = await signIn(await createUser());

    expect((await api().delete(`/api/account/sessions/${claims(stranger).sid}`).set('Cookie', laptop)).status).toBe(404);
    expect((await api().delete('/api/account/sessions/not-an-id').set('Cookie', laptop)).status).toBe(404);
    expect((await me(stranger)).status).toBe(200);

    expect((await api().delete(`/api/account/sessions/${claims(phone).sid}`).set('Cookie', laptop)).status).toBe(204);
    expect((await me(phone)).status).toBe(401);
    expect((await me(laptop)).status).toBe(200);
  });

  it('ends all your other sessions, keeping this one', async () => {
    const user = await createUser();
    const laptop = await signIn(user);
    const phone = await signIn(user, SAFARI_IPHONE);
    const tablet = await signIn(user);
    const stranger = await signIn(await createUser());

    expect((await api().delete('/api/account/sessions').set('Cookie', laptop)).status).toBe(400);
    const res = await api().delete('/api/account/sessions?others=true').set('Cookie', laptop);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ended: 2 });
    expect((await me(laptop)).status).toBe(200);
    expect((await me(phone)).status).toBe(401);
    expect((await me(tablet)).status).toBe(401);
    expect((await me(stranger)).status).toBe(200);
  });

  it('changing your password ends your other sessions', async () => {
    const user = await createUser();
    const laptop = await signIn(user);
    const phone = await signIn(user, SAFARI_IPHONE);

    const res = await api().patch('/api/auth/password').set('Cookie', laptop).send({ currentPassword: PASSWORD, newPassword: 'N3w-Password!' });
    expect(res.status).toBe(200);
    expect((await me(laptop)).status).toBe(200);
    expect((await me(phone)).status).toBe(401);
  });

  it('deactivating someone ends all their sessions', async () => {
    const admin = await createUser({ orgRole: 'org_admin' });
    const adminCookie = await signIn(admin);
    const user = await createUser();
    await signIn(user);
    await signIn(user, SAFARI_IPHONE);

    expect((await api().patch(`/api/users/${user._id}`).set('Cookie', adminCookie).send({ isActive: false })).status).toBe(200);
    expect(await sessions().countDocuments({ userId: user._id })).toBe(0);
  });

  it('org admins sign someone out everywhere, which is audited', async () => {
    const admin = await createUser({ orgRole: 'org_admin' });
    const adminCookie = await signIn(admin);
    const user = await createUser();
    const laptop = await signIn(user);
    const phone = await signIn(user, SAFARI_IPHONE);

    expect((await api().delete(`/api/users/${admin._id}/sessions`).set('Cookie', laptop)).status).toBe(403);
    expect((await api().delete(`/api/users/${new ObjectId()}/sessions`).set('Cookie', adminCookie)).status).toBe(404);

    const res = await api().delete(`/api/users/${user._id}/sessions`).set('Cookie', adminCookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ended: 2 });
    expect((await me(laptop)).status).toBe(401);
    expect((await me(phone)).status).toBe(401);
    expect((await me(adminCookie)).status).toBe(200);

    const audit = await collections().auditLog.findOne({ action: 'user.signed_out_everywhere' });
    expect(audit).toMatchObject({ actorId: admin._id, target: { type: 'user', id: user._id }, details: { sessions: 2 } });
  });

  it('personal access tokens work without a session; through one, "other sessions" are all of them', async () => {
    const user = await createUser();
    const { token, hash, display } = newPersonalToken();
    await collections().personalTokens.insertOne({ _id: new ObjectId(), userId: user._id, name: 'Claude', hash, display, createdAt: new Date() });
    const bearer = { Authorization: `Bearer ${token}` };
    expect((await api().get('/api/auth/me').set(bearer)).status).toBe(200);

    const laptop = await signIn(user);
    const list = await api().get('/api/account/sessions').set(bearer);
    expect(list.body).toEqual([expect.objectContaining({ id: claims(laptop).sid, current: false })]);

    const res = await api().delete('/api/account/sessions?others=true').set(bearer);
    expect(res.body).toEqual({ ended: 1 });
    expect((await me(laptop)).status).toBe(401);
    expect((await api().get('/api/auth/me').set(bearer)).status).toBe(200);
  });

  it('the sessions collection expires sessions and finds them by person (migration 013)', async () => {
    const indexes = await sessions().indexes();
    expect(indexes).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: { expiresAt: 1 }, expireAfterSeconds: 0 }),
      expect.objectContaining({ key: { userId: 1, createdAt: -1 } }),
    ]));
  });
});
