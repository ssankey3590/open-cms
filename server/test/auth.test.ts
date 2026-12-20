import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFERENCES } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { PASSWORD, api, cookieFor, createUser } from './helpers';

describe('POST /api/auth/login', () => {
  it('rejects a request missing email or password', async () => {
    const res = await api().post('/api/auth/login').send({ email: 'user@example.com' });
    expect(res.status).toBe(400);
  });

  it('rejects an unknown email and a wrong password with the same message', async () => {
    const user = await createUser();
    const unknown = await api().post('/api/auth/login').send({ email: 'nobody@example.com', password: PASSWORD });
    const wrong = await api().post('/api/auth/login').send({ email: user.email, password: 'wrong' });
    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(unknown.body.error).toBe(wrong.body.error);
  });

  it('rejects a deactivated account', async () => {
    const user = await createUser({ isActive: false });
    const res = await api().post('/api/auth/login').send({ email: user.email, password: PASSWORD });
    expect(res.status).toBe(403);
  });

  it('matches email case-insensitively', async () => {
    await createUser({ email: 'mixed@example.com' });
    const res = await api().post('/api/auth/login').send({ email: '  Mixed@Example.COM ', password: PASSWORD });
    expect(res.status).toBe(200);
  });

  it('sets an httpOnly token cookie and never returns the password hash', async () => {
    const user = await createUser({ name: 'Ada' });
    const res = await api().post('/api/auth/login').send({ email: user.email, password: PASSWORD });

    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({ id: user._id.toHexString(), email: user.email, name: 'Ada', orgRole: 'member', mustChangePassword: false, mfaEnabled: false, preferences: DEFAULT_PREFERENCES });
    const cookie = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find(c => c.startsWith('token='));
    expect(cookie).toMatch(/HttpOnly/i);
  });
});

describe('GET /api/auth/me', () => {
  it('returns 401 without a token, or with a tampered one', async () => {
    expect((await api().get('/api/auth/me')).status).toBe(401);
    expect((await api().get('/api/auth/me').set('Cookie', 'token=not-a-real-jwt')).status).toBe(401);
  });

  it('returns the current user', async () => {
    const user = await createUser({ orgRole: 'org_admin' });
    const res = await api().get('/api/auth/me').set('Cookie', await cookieFor(user));
    expect(res.status).toBe(200);
    expect(res.body.user.orgRole).toBe('org_admin');
  });

  it('rejects a valid token once the user is deactivated', async () => {
    const user = await createUser();
    const cookie = await cookieFor(user);
    await collections().users.updateOne({ _id: user._id }, { $set: { isActive: false } });
    expect((await api().get('/api/auth/me').set('Cookie', cookie)).status).toBe(401);
  });
});

describe('PATCH /api/auth/password', () => {
  it('requires the current password and enforces the password rules', async () => {
    const user = await createUser();
    const cookie = await cookieFor(user);

    const wrong = await api().patch('/api/auth/password').set('Cookie', cookie)
      .send({ currentPassword: 'nope', newPassword: 'N3w-Password!' });
    expect(wrong.status).toBe(401);

    const weak = await api().patch('/api/auth/password').set('Cookie', cookie)
      .send({ currentPassword: PASSWORD, newPassword: 'short' });
    expect(weak.status).toBe(400);

    const ok = await api().patch('/api/auth/password').set('Cookie', cookie)
      .send({ currentPassword: PASSWORD, newPassword: 'N3w-Password!' });
    expect(ok.status).toBe(200);

    const login = await api().post('/api/auth/login').send({ email: user.email, password: 'N3w-Password!' });
    expect(login.status).toBe(200);
  });
});