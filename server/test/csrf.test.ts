import { ObjectId } from 'mongodb';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { CSRF_HEADER } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { newPersonalToken } from '../src/services/personalTokens';
import { PASSWORD, api, app, cookieFor, createUser } from './helpers';

// What a page on another site can make the browser send: the cookies, but no X-CSRF-Token
// (it can't read the csrf_token cookie). `api()` sends requests as the app's own pages do.
const fromAnotherSite = () => request(app);

const setCookies = (res: request.Response) => ([] as string[]).concat(res.headers['set-cookie'] ?? []);
const setCookie = (res: request.Response, name: string) => setCookies(res).find(c => c.startsWith(`${name}=`));
const csrfOf = (cookie: string) => /(?:^|; )csrf_token=([^;]+)/.exec(cookie)![1]!;
const signInCookieOf = (cookie: string) => /(?:^|; )token=[^;]+/.exec(cookie)![0].replace(/^; /, '');

describe('CSRF protection', () => {
  it.each([
    ['POST', '/api/account/tokens', { name: 'Stolen' }],
    ['PATCH', '/api/account/preferences', { colorScheme: 'dark' }],
    ['PATCH', '/api/auth/password', { currentPassword: PASSWORD, newPassword: 'N3w-Password!' }],
    ['DELETE', '/api/account/sessions?others=true', undefined],
    ['POST', '/api/teams', { name: 'Stolen' }],
  ] as const)('refuses %s %s signed in with the cookie but without the token', async (method, path, body) => {
    const user = await createUser({ orgRole: 'org_admin' });
    const cookie = await cookieFor(user);
    const req = fromAnotherSite()[method.toLowerCase() as 'post'](path).set('Cookie', cookie);
    const res = body ? await req.send(body) : await req;

    expect(res.status).toBe(403);
    expect(res.body.details).toEqual({ code: 'csrf_failed' });
    expect(res.body.error).toMatch(/Reload the page/);
  });

  it('changes nothing when it refuses', async () => {
    const user = await createUser();
    const cookie = await cookieFor(user);
    await fromAnotherSite().post('/api/account/tokens').set('Cookie', cookie).send({ name: 'Stolen' });
    expect(await collections().personalTokens.countDocuments({ userId: user._id })).toBe(0);
  });

  it('lets the change through with the token of the csrf_token cookie, as the app sends it', async () => {
    const user = await createUser();
    const cookie = await cookieFor(user);
    const res = await fromAnotherSite().post('/api/account/tokens').set('Cookie', cookie).set(CSRF_HEADER, csrfOf(cookie)).send({ name: 'Laptop' });
    expect(res.status).toBe(201);
    expect((await api().post('/api/account/tokens').set('Cookie', cookie).send({ name: 'Phone' })).status).toBe(201);
  });

  it("refuses another session's token, and a header that doesn't match the cookie", async () => {
    const user = await createUser();
    const mine = await cookieFor(user);
    const other = await cookieFor(user);
    const send = (cookie: string, token: string) =>
      fromAnotherSite().post('/api/account/tokens').set('Cookie', cookie).set(CSRF_HEADER, token).send({ name: 'Stolen' });

    // A token cookie planted from another site (a sibling subdomain can set cookies here).
    expect((await send(`${signInCookieOf(mine)}; csrf_token=${csrfOf(other)}`, csrfOf(other))).status).toBe(403);
    expect((await send(mine, csrfOf(other))).status).toBe(403);
    expect((await send(signInCookieOf(mine), csrfOf(mine))).status).toBe(403);
    expect((await send(mine, 'not-the-token')).status).toBe(403);
  });

  it('needs no token to read', async () => {
    const user = await createUser();
    const res = await fromAnotherSite().get('/api/account/sessions').set('Cookie', await cookieFor(user));
    expect(res.status).toBe(200);
  });

  it('needs no token with a personal access token, whatever cookies come along', async () => {
    const user = await createUser();
    const { token, hash, display } = newPersonalToken();
    await collections().personalTokens.insertOne({ _id: new ObjectId(), userId: user._id, name: 'Script', hash, display, createdAt: new Date() });
    const res = await fromAnotherSite().patch('/api/account/preferences')
      .set('Cookie', await cookieFor(user)).set('Authorization', `Bearer ${token}`).send({ colorScheme: 'dark' });
    expect(res.status).toBe(200);
  });

  it('answers 401, not 403, once the session has ended', async () => {
    const user = await createUser();
    const cookie = await cookieFor(user);
    await collections().sessions.deleteMany({ userId: user._id });
    expect((await fromAnotherSite().post('/api/account/tokens').set('Cookie', cookie).send({ name: 'Stolen' })).status).toBe(401);
  });

  it("signing in sets the token in a cookie the app's pages can read, beside the sign-in cookie", async () => {
    const user = await createUser();
    const res = await api().post('/api/auth/login').send({ email: user.email, password: PASSWORD });
    const signIn = setCookie(res, 'token')!;
    const csrf = setCookie(res, 'csrf_token')!;

    expect(signIn).toMatch(/HttpOnly/i);
    expect(csrf).toBeDefined();
    expect(csrf).not.toMatch(/HttpOnly/i);
    expect(csrf).toMatch(/SameSite=Lax/i);
    expect(csrf).toMatch(/Path=\//);
    expect(csrf.match(/Max-Age=\d+/)?.[0]).toBe(signIn.match(/Max-Age=\d+/)?.[0]);
    // Signed in this way, the pair works for changes.
    const cookie = [signIn, csrf].map(c => c.split(';')[0]).join('; ');
    expect((await fromAnotherSite().post('/api/account/tokens').set('Cookie', cookie).set(CSRF_HEADER, csrfOf(cookie)).send({ name: 'Laptop' })).status).toBe(201);
  });

  it('gives a session signed in before the check its token when the app loads', async () => {
    const user = await createUser();
    const before = signInCookieOf(await cookieFor(user));
    const res = await fromAnotherSite().get('/api/auth/me').set('Cookie', before);
    expect(res.status).toBe(200);
    const csrf = setCookie(res, 'csrf_token')!.split(';')[0]!;

    const cookie = `${before}; ${csrf}`;
    expect((await fromAnotherSite().post('/api/account/tokens').set('Cookie', cookie).set(CSRF_HEADER, csrfOf(cookie)).send({ name: 'Laptop' })).status).toBe(201);
  });

  it("doesn't let another site sign you out, and signing out clears both cookies", async () => {
    const user = await createUser();
    const cookie = await cookieFor(user);

    const refused = await fromAnotherSite().post('/api/auth/logout').set('Cookie', cookie);
    expect(refused.status).toBe(403);
    expect(refused.body.details).toEqual({ code: 'csrf_failed' });
    expect((await api().get('/api/auth/me').set('Cookie', cookie)).status).toBe(200);

    const res = await api().post('/api/auth/logout').set('Cookie', cookie);
    expect(res.status).toBe(200);
    expect(setCookie(res, 'token')).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect(setCookie(res, 'csrf_token')).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect((await api().get('/api/auth/me').set('Cookie', cookie)).status).toBe(401);
  });

  it('still signs out a cookie that names no session, without a token', async () => {
    const res = await fromAnotherSite().post('/api/auth/logout').set('Cookie', 'token=not-a-real-jwt');
    expect(res.status).toBe(200);
  });
});
