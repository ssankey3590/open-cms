import { describe, expect, it } from 'vitest';
import { DEFAULT_NOTIFICATION_SETTINGS } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { PASSWORD, api, cookieFor, createUser } from './helpers';

describe('account preferences', () => {
  it('default to following the system, and come with the signed-in user', async () => {
    const user = await createUser();
    const me = await api().get('/api/auth/me').set('Cookie', await cookieFor(user));
    expect(me.body.user.preferences).toEqual({ colorScheme: 'system', entryView: 'form', entryPageSize: 25, notifications: DEFAULT_NOTIFICATION_SETTINGS, emailNotifications: true });
  });

  it('are saved with the account and only change your own', async () => {
    const user = await createUser();
    const other = await createUser();
    const res = await api().patch('/api/account/preferences').set('Cookie', await cookieFor(user)).send({ colorScheme: 'dark' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ colorScheme: 'dark', entryView: 'form', entryPageSize: 25, notifications: DEFAULT_NOTIFICATION_SETTINGS, emailNotifications: true });

    expect((await api().get('/api/auth/me').set('Cookie', await cookieFor(user))).body.user.preferences).toEqual({ colorScheme: 'dark', entryView: 'form', entryPageSize: 25, notifications: DEFAULT_NOTIFICATION_SETTINGS, emailNotifications: true });
    expect((await collections().users.findOne({ _id: other._id }))!.preferences).toBeUndefined();

    // Signing in returns them too, so the app can apply them straight away.
    const login = await api().post('/api/auth/login').send({ email: user.email, password: PASSWORD });
    expect(login.body.user.preferences).toEqual({ colorScheme: 'dark', entryView: 'form', entryPageSize: 25, notifications: DEFAULT_NOTIFICATION_SETTINGS, emailNotifications: true });
  });

  it('refuse unknown settings and values', async () => {
    const user = await createUser();
    const cookie = await cookieFor(user);
    const send = (body: object) => api().patch('/api/account/preferences').set('Cookie', cookie).send(body);
    expect((await send({ colorScheme: 'sepia' })).status).toBe(400);
    expect((await send({ fontSize: 'huge' })).status).toBe(400);
    expect((await send({ entryView: 'website' })).status).toBe(400);
    expect((await send({ entryPageSize: 30 })).status).toBe(400);
    expect((await send({ entryPageSize: '25' })).status).toBe(400);
    expect((await send({ entryPageSize: 'all' })).body.entryPageSize).toBe('all');
    expect((await api().patch('/api/account/preferences').send({ colorScheme: 'dark' })).status).toBe(401);
  });
});
