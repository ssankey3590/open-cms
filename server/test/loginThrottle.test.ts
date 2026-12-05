import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { collections } from '../src/db/mongo';
import { trustProxySetting } from '../src/http/trustProxy';
import { LOGIN_THROTTLE, clearSignInFailures, signInLocks, signInWait, unlockSignIn, waitMessage } from '../src/services/loginThrottle';
import { PASSWORD, api, cookieFor, createUser } from './helpers';

const signIn = (email: string, password: string, address = '198.51.100.1') =>
  api().post('/api/auth/login').set('X-Forwarded-For', address).send({ email, password });

async function failures(email: string, count: number, address = '198.51.100.1') {
  for (let i = 0; i < count; i++) expect((await signIn(email, 'wrong', address)).status).toBe(401);
}

// Moves every recorded failure back in time, as if they happened that long ago.
async function age(ms: number) {
  const all = await collections().loginFailures.find().toArray();
  for (const f of all) await collections().loginFailures.updateOne({ _id: f._id }, { $set: { at: new Date(f.at.getTime() - ms) } });
}

describe('login throttling', () => {
  it('pauses an account from one address after 5 wrong passwords, even for the right one', async () => {
    const user = await createUser();
    await failures(user.email, LOGIN_THROTTLE.perAccountAndAddress);

    const res = await signIn(user.email, PASSWORD);
    expect(res.status).toBe(429);
    expect(res.body.details).toMatchObject({ code: 'too_many_attempts' });
    expect(res.body.error).toBe('Too many sign-in attempts. Try again in 15 minutes.');
    const retryAfter = Number(res.headers['retry-after']);
    expect(retryAfter).toBeGreaterThan(14 * 60);
    expect(retryAfter).toBeLessThanOrEqual(15 * 60);
    expect(res.body.details.retryAfter).toBe(retryAfter);

    // Another address isn't paused.
    expect((await signIn(user.email, PASSWORD, '198.51.100.2')).status).toBe(200);
  });

  it("doesn't record attempts refused while paused, so they don't extend the pause", async () => {
    const user = await createUser();
    await failures(user.email, LOGIN_THROTTLE.perAccountAndAddress);
    for (let i = 0; i < 3; i++) expect((await signIn(user.email, 'wrong')).status).toBe(429);
    expect(await collections().loginFailures.countDocuments()).toBe(LOGIN_THROTTLE.perAccountAndAddress);

    await age(LOGIN_THROTTLE.windowMs);
    expect((await signIn(user.email, PASSWORD)).status).toBe(200);
  });

  it("throttles unknown emails the same way, so accounts can't be probed", async () => {
    await failures('nobody@example.com', LOGIN_THROTTLE.perAccountAndAddress);
    const res = await signIn('Nobody@Example.com', 'whatever');
    expect(res.status).toBe(429);
    expect(res.body.details.code).toBe('too_many_attempts');
  });

  it('pauses an account everywhere after 20 wrong passwords from any addresses', async () => {
    const user = await createUser();
    for (let i = 0; i < LOGIN_THROTTLE.perAccount; i++) {
      expect((await signIn(user.email, 'wrong', `203.0.113.${i}`)).status).toBe(401);
    }
    expect((await signIn(user.email, PASSWORD, '192.0.2.200')).status).toBe(429);
  });

  it('pauses an address for every account after 50 wrong passwords from it', async () => {
    const user = await createUser();
    for (let i = 0; i < LOGIN_THROTTLE.perAddress; i++) {
      expect((await signIn(`guess-${i}@example.com`, 'wrong', '192.0.2.7')).status).toBe(401);
    }
    expect((await signIn(user.email, PASSWORD, '192.0.2.7')).status).toBe(429);
    expect((await signIn(user.email, PASSWORD, '192.0.2.8')).status).toBe(200);
  });

  it('starts counting again after a successful sign-in', async () => {
    const user = await createUser();
    await failures(user.email, LOGIN_THROTTLE.perAccountAndAddress - 1);
    expect((await signIn(user.email, PASSWORD)).status).toBe(200);
    await failures(user.email, LOGIN_THROTTLE.perAccountAndAddress - 1);
    expect((await signIn(user.email, PASSWORD)).status).toBe(200);
  });

  it("doesn't count a deactivated account's refused sign-ins", async () => {
    const user = await createUser({ isActive: false });
    for (let i = 0; i < LOGIN_THROTTLE.perAccountAndAddress + 1; i++) expect((await signIn(user.email, PASSWORD)).status).toBe(403);
    expect(await collections().loginFailures.countDocuments()).toBe(0);
  });

  it('lets people in again once the window has passed', async () => {
    const user = await createUser();
    await failures(user.email, LOGIN_THROTTLE.perAccountAndAddress);
    await age(LOGIN_THROTTLE.windowMs - 60_000);
    expect((await signIn(user.email, PASSWORD)).status).toBe(429);
    await age(60_000);
    expect((await signIn(user.email, PASSWORD)).status).toBe(200);
  });
});

describe('signInWait', () => {
  const at = (msAgo: number, ip = '10.0.0.1', email = 'a@example.com') => ({ _id: new ObjectId(), email, ip, at: new Date(Date.now() - msAgo) });

  it('waits until enough failures have left the window', async () => {
    // Five failures 1–5 minutes ago: the pause ends when the oldest of them (5 minutes ago) leaves the window.
    await collections().loginFailures.insertMany([1, 2, 3, 4, 5].map(m => at(m * 60_000)));
    const wait = await signInWait('a@example.com', '10.0.0.1');
    expect(wait).toBeGreaterThan(9 * 60);
    expect(wait).toBeLessThanOrEqual(10 * 60);
    expect(await signInWait('a@example.com', '10.0.0.2')).toBe(0);
  });

  it('ignores failures older than the window', async () => {
    await collections().loginFailures.insertMany([1, 2, 3, 4].map(m => at(m * 60_000)).concat(at(LOGIN_THROTTLE.windowMs + 1000)));
    expect(await signInWait('a@example.com', '10.0.0.1')).toBe(0);
  });

  it('compares the email and address as values, never as query operators', async () => {
    await collections().loginFailures.insertMany([1, 2, 3, 4, 5].map(m => at(m * 60_000)));
    const operator = { $ne: '' } as unknown as string;
    expect(await signInWait(operator, operator)).toBe(0);
    await clearSignInFailures(operator, operator);
    await unlockSignIn(operator);
    expect(await collections().loginFailures.countDocuments()).toBe(5);
  });
});

describe('waitMessage', () => {
  it('rounds up to whole minutes', () => {
    expect(waitMessage(1)).toBe('Too many sign-in attempts. Try again in 1 minute.');
    expect(waitMessage(61)).toBe('Too many sign-in attempts. Try again in 2 minutes.');
    expect(waitMessage(900)).toBe('Too many sign-in attempts. Try again in 15 minutes.');
  });
});

describe('signInLocks', () => {
  it('gives the time each paused account can sign in again', async () => {
    const user = await createUser();
    await failures(user.email, LOGIN_THROTTLE.perAccountAndAddress);
    await failures('someone@example.com', 2);
    const locks = await signInLocks();
    expect([...locks.keys()]).toEqual([user.email]);
    expect(locks.get(user.email)!.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
  });
});

describe('sign-in locks for org admins', () => {
  it('shows a locked account in the user list, and unlocks it', async () => {
    const admin = await createUser({ orgRole: 'org_admin' });
    const user = await createUser();
    await failures(user.email, LOGIN_THROTTLE.perAccountAndAddress);

    const list = await api().get('/api/users').set('Cookie', await cookieFor(admin));
    const row = list.body.find((u: { id: string }) => u.id === user._id.toHexString());
    expect(row.signInLockedUntil).toEqual(expect.any(String));
    expect(list.body.find((u: { id: string }) => u.id === admin._id.toHexString()).signInLockedUntil).toBeNull();

    const res = await api().delete(`/api/users/${user._id}/sign-in-lock`).set('Cookie', await cookieFor(admin));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: user._id.toHexString(), signInLockedUntil: null });
    expect((await signIn(user.email, PASSWORD)).status).toBe(200);

    const audit = await collections().auditLog.findOne({ action: 'user.sign_in_unlocked' });
    expect(audit).toMatchObject({ actorId: admin._id, target: { type: 'user', id: user._id } });
  });

  it('is for org admins only, and 404s for an unknown user', async () => {
    const admin = await createUser({ orgRole: 'org_admin' });
    const member = await createUser();
    expect((await api().delete(`/api/users/${admin._id}/sign-in-lock`).set('Cookie', await cookieFor(member))).status).toBe(403);
    expect((await api().delete('/api/users/0123456789abcdef01234567/sign-in-lock').set('Cookie', await cookieFor(admin))).status).toBe(404);
  });
});

describe('trustProxySetting', () => {
  it('defaults to private-network proxies and reads booleans, hop counts and lists', () => {
    expect(trustProxySetting(undefined)).toBe('loopback, linklocal, uniquelocal');
    expect(trustProxySetting('')).toBe('loopback, linklocal, uniquelocal');
    expect(trustProxySetting('true')).toBe(true);
    expect(trustProxySetting('false')).toBe(false);
    expect(trustProxySetting('2')).toBe(2);
    expect(trustProxySetting('10.0.0.0/8, loopback')).toBe('10.0.0.0/8, loopback');
  });
});
