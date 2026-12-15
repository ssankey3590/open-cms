// Signing in, sessions and passwords; user administration, preferences and personal
// access tokens.
import { createHmac } from 'node:crypto';
import { Given, Then, When, type DataTable } from '@cucumber/cucumber';
import { CSRF_COOKIE, csrfTokenIn } from '@opencms/shared';
import { ObjectId } from 'mongodb';
import request, { type Response } from 'supertest';
import { collections } from '../../server/src/db/mongo';
import { newPersonalToken } from '../../server/src/services/personalTokens';
import { topBarLinks } from '../../client/src/utils/topBar';
import { insertUser, PASSWORD } from '../support/fixtures';
import { earlier } from '../support/clock';
import { assert } from '../support/expect';
import { app, type OpenCMSWorld, type Method, type SendOptions } from '../support/world';

function setCookies(res: Response): string[] {
  return ([] as string[]).concat(res.headers['set-cookie'] ?? []);
}

async function signIn(world: OpenCMSWorld, email: string, password: string) {
  const res = await world.send(null, 'POST', '/api/auth/login', { email, password });
  const attempts = (world.vars.get('sign-in attempts') as Response[] | undefined) ?? [];
  world.vars.set('sign-in attempts', [...attempts, res]);
  return res;
}

When('{string} signs in with email {string} and the right password', async function (this: OpenCMSWorld, _name: string, email: string) {
  await signIn(this, email, PASSWORD);
});

When('someone signs in with email {string} and the right password', async function (this: OpenCMSWorld, email: string) {
  await signIn(this, email, PASSWORD);
});

When('{string} signs in with email {string} and password {string}', async function (this: OpenCMSWorld, _name: string, email: string, password: string) {
  await signIn(this, email, password);
});

Then('both sign-ins are refused with status {int} and the same message', function (this: OpenCMSWorld, status: number) {
  const [a, b] = this.vars.get('sign-in attempts') as Response[];
  assert.equal(a!.status, status);
  assert.equal(b!.status, status);
  assert.equal(a!.body.error, b!.body.error);
});

Then('a session cookie that scripts can\'t read is set', function (this: OpenCMSWorld) {
  const cookie = setCookies(this.lastResponse()).find(c => c.startsWith('token='));
  assert.ok(cookie, 'No token cookie was set');
  assert.match(cookie, /HttpOnly/i);
});

Then('the response doesn\'t include the password hash', function (this: OpenCMSWorld) {
  assert.doesNotMatch(JSON.stringify(this.lastResponse().body), /passwordHash|\$2[aby]\$/);
});

// A session in "the browser", which World.send uses for any named person.
Given('{string} is signed in', async function (this: OpenCMSWorld, name: string) {
  await this.cookie(name);
});

When('an org admin deactivates {string}', async function (this: OpenCMSWorld, name: string) {
  if (!this.users.has('An Admin')) this.users.set('An Admin', await insertUser('An Admin', { orgRole: 'org_admin' }));
  await this.must('An Admin', 'PATCH', `/api/users/${this.user(name)._id.toHexString()}`, { isActive: false });
});

When('an anonymous visitor with the session cookie {string} asks who they are', async function (this: OpenCMSWorld, token: string) {
  await this.send(null, 'GET', '/api/auth/me', undefined, { headers: { Cookie: `token=${token}` } });
});

When('{string} changes the password to {string} giving the current one', async function (this: OpenCMSWorld, name: string, password: string) {
  await this.send(name, 'PATCH', '/api/auth/password', { currentPassword: PASSWORD, newPassword: password });
});

When('{string} changes the password to {string} giving {string} as the current one', async function (this: OpenCMSWorld, name: string, password: string, current: string) {
  await this.send(name, 'PATCH', '/api/auth/password', { currentPassword: current, newPassword: password });
});

Then('{string} can sign in with {string}', async function (this: OpenCMSWorld, name: string, password: string) {
  const res = await this.send(null, 'POST', '/api/auth/login', { email: this.user(name).email, password });
  assert.equal(res.status, 200, JSON.stringify(res.body));
});

When('{string} signs out', async function (this: OpenCMSWorld, name: string) {
  await this.send(name, 'POST', '/api/auth/logout');
});

Then('the session cookie is cleared', function (this: OpenCMSWorld) {
  const cookie = setCookies(this.lastResponse()).find(c => c.startsWith('token='));
  assert.ok(cookie, 'The token cookie wasn\'t touched');
  assert.match(cookie, /Expires=Thu, 01 Jan 1970/);
});

// ── Requests from other websites (CSRF) ─────────────────────────────────────────────

Then('a security token cookie that OpenCMS\'s pages can read is set', function (this: OpenCMSWorld) {
  const cookie = setCookies(this.lastResponse()).find(c => c.startsWith(`${CSRF_COOKIE}=`));
  assert.ok(cookie, 'No security token cookie was set');
  assert.doesNotMatch(cookie, /HttpOnly/i);
  assert.ok(csrfTokenIn(cookie), 'The security token cookie is empty');
});

// The browser sends the person's cookies, but the page can't read the token to send it too.
When('a page on another website makes the browser of {string} send {word} {string}', async function (this: OpenCMSWorld, name: string, method: Method, path: string) {
  await this.send(name, method, path, undefined, { fromAnotherSite: true });
});

When('a page on another website makes the browser of {string} send {word} {string} with:', async function (this: OpenCMSWorld, name: string, method: Method, path: string, body: string) {
  await this.send(name, method, path, this.json(body), { fromAnotherSite: true });
});

// ── Protection against password guessing ────────────────────────────────────────────

// The address a sign-in comes from, as the reverse proxy in front of the app reports it.
const from = (address: string) => ({ headers: { 'X-Forwarded-For': address } });

async function wrongPasswords(world: OpenCMSWorld, email: string, times: number, address?: string) {
  for (let i = 0; i < times; i++) {
    const res = await world.send(null, 'POST', '/api/auth/login', { email, password: 'not-the-password' }, address ? from(address) : {});
    assert.equal(res.status, 401, JSON.stringify(res.body));
  }
}

Given('{string} has got the password wrong {int} times', async function (this: OpenCMSWorld, name: string, times: number) {
  await wrongPasswords(this, this.user(name).email, times);
});

Given('{string} has got the password wrong {int} times from the address {string}', async function (this: OpenCMSWorld, name: string, times: number, address: string) {
  await wrongPasswords(this, this.user(name).email, times, address);
});

Given('someone has got the password of {string} wrong {int} times from different addresses', async function (this: OpenCMSWorld, name: string, times: number) {
  for (let i = 0; i < times; i++) await wrongPasswords(this, this.user(name).email, 1, `203.0.113.${i + 1}`);
});

Given('someone has got passwords wrong {int} times for different accounts from the address {string}', async function (this: OpenCMSWorld, times: number, address: string) {
  for (let i = 0; i < times; i++) await wrongPasswords(this, `guess-${i}@example.com`, 1, address);
});

Given('someone has got the password for {string} wrong {int} times', async function (this: OpenCMSWorld, email: string, times: number) {
  await wrongPasswords(this, email, times);
});

Given('{string} has signed in with the right password', async function (this: OpenCMSWorld, name: string) {
  await this.must(null, 'POST', '/api/auth/login', { email: this.user(name).email, password: PASSWORD });
});

Given('{string} has tried to sign in {int} times with the right password', async function (this: OpenCMSWorld, name: string, times: number) {
  for (let i = 0; i < times; i++) await this.send(null, 'POST', '/api/auth/login', { email: this.user(name).email, password: PASSWORD });
});

When('{string} signs in with the right password from the address {string}', async function (this: OpenCMSWorld, name: string, address: string) {
  await this.send(null, 'POST', '/api/auth/login', { email: this.user(name).email, password: PASSWORD }, from(address));
});

// Moves the recorded wrong passwords back in time.
Given('{int} minutes have passed since those sign-ins', async function (this: OpenCMSWorld, minutes: number) {
  await collections().loginFailures.updateMany({}, [{ $set: { at: { $subtract: ['$at', minutes * 60_000] } } }]);
});

Then('the response says to wait about {int} minutes before trying again', function (this: OpenCMSWorld, minutes: number) {
  const res = this.lastResponse();
  const seconds = Number(res.headers['retry-after']);
  assert.ok(seconds > (minutes - 1) * 60 && seconds <= minutes * 60, `Retry-After is ${res.headers['retry-after']}`);
  assert.equal(res.body?.details?.retryAfter, seconds);
});

Then('{string} can sign in again', async function (this: OpenCMSWorld, name: string) {
  const res = await this.send(null, 'POST', '/api/auth/login', { email: this.user(name).email, password: PASSWORD });
  assert.equal(res.status, 200, JSON.stringify(res.body));
});

function lockOf(world: OpenCMSWorld, name: string): string | null {
  const body = world.lastResponse().body as { email: string; signInLockedUntil: string | null }[];
  const person = body.find(p => p.email === world.user(name).email);
  assert.ok(person, `"${name}" isn't listed: ${JSON.stringify(body)}`);
  return person.signInLockedUntil;
}

Then('the response shows the sign-in of {string} is paused for about {int} minutes', function (this: OpenCMSWorld, name: string, minutes: number) {
  const until = lockOf(this, name);
  assert.ok(until, `The sign-in of "${name}" isn't paused`);
  const left = new Date(until).getTime() - Date.now();
  assert.ok(left > (minutes - 1) * 60_000 && left <= minutes * 60_000, `Paused until ${until}`);
});

Then('the response shows the sign-in of {string} isn\'t paused', function (this: OpenCMSWorld, name: string) {
  assert.equal(lockOf(this, name), null);
});

When('{string} unlocks the sign-in of {string}', async function (this: OpenCMSWorld, actor: string, name: string) {
  await this.send(actor, 'DELETE', `/api/users/${this.user(name)._id.toHexString()}/sign-in-lock`);
});

Then('the audit log has {string} unlocking the sign-in of {string}', async function (this: OpenCMSWorld, actor: string, name: string) {
  const entry = await collections().auditLog.findOne({ action: 'user.sign_in_unlocked', 'target.id': this.user(name)._id });
  assert.ok(entry, 'No audit entry for the unlock');
  assert.ok(entry.actorId.equals(this.user(actor)._id), 'The audit entry names someone else');
});

When('an org admin reactivates {string}', async function (this: OpenCMSWorld, name: string) {
  if (!this.users.has('An Admin')) this.users.set('An Admin', await insertUser('An Admin', { orgRole: 'org_admin' }));
  await this.must('An Admin', 'PATCH', `/api/users/${this.user(name)._id.toHexString()}`, { isActive: true });
});

// ── User administration (org admins) ────────────────────────────────────────────────

const ORG_ROLE: Record<string, string> = { 'org admin': 'org_admin', member: 'member' };

function orgRole(label: string): string {
  const role = ORG_ROLE[label.trim().toLowerCase()];
  if (!role) throw new Error(`Unknown org role "${label}" (org admin or member)`);
  return role;
}

const userPath = (world: OpenCMSWorld, name: string) => `/api/users/${world.user(name)._id.toHexString()}`;

When('{string} lists the organization\'s users', async function (this: OpenCMSWorld, actor: string) {
  await this.send(actor, 'GET', '/api/users');
});

// A vertical table: | name | … | email | … | password | … | org role | … |
When('{string} adds a user with:', async function (this: OpenCMSWorld, actor: string, table: DataTable) {
  const row = table.rowsHash();
  await this.send(actor, 'POST', '/api/users', {
    name: row.name, email: row.email, password: row.password, ...(row['org role'] && { orgRole: orgRole(row['org role']) }),
  });
});

When('{string} renames the user {string} to {string}', async function (this: OpenCMSWorld, actor: string, name: string, newName: string) {
  await this.send(actor, 'PATCH', userPath(this, name), { name: newName });
});

// Org roles: "org admin" or "member".
When('{string} changes the org role of {string} to {string}', async function (this: OpenCMSWorld, actor: string, name: string, role: string) {
  await this.send(actor, 'PATCH', userPath(this, name), { orgRole: orgRole(role) });
});

When('{string} deactivates the account of {string}', async function (this: OpenCMSWorld, actor: string, name: string) {
  await this.send(actor, 'PATCH', userPath(this, name), { isActive: false });
});

When('{string} reactivates the account of {string}', async function (this: OpenCMSWorld, actor: string, name: string) {
  await this.send(actor, 'PATCH', userPath(this, name), { isActive: true });
});

Then('someone can sign in as {string} with password {string}', async function (this: OpenCMSWorld, email: string, password: string) {
  const res = await this.send(null, 'POST', '/api/auth/login', { email, password });
  assert.equal(res.status, 200, JSON.stringify(res.body));
});

// The people directory: active users, to add to teams.
When('{string} opens the people directory', async function (this: OpenCMSWorld, actor: string) {
  await this.send(actor, 'GET', '/api/users/directory');
});

When('{string} looks up the email {string}', async function (this: OpenCMSWorld, actor: string, email: string) {
  await this.send(actor, 'GET', `/api/users/lookup?email=${encodeURIComponent(email)}`);
});

// A list of people (users, the directory), in order. Columns: name, and optionally
// email, org role ("org admin" or "member") and active ("yes" or "no").
Then('the response lists these people, in order:', function (this: OpenCMSWorld, table: DataTable) {
  const body = this.lastResponse().body as { name: string; email: string; orgRole: string; isActive?: boolean }[];
  assert.ok(Array.isArray(body), `Expected a list, got ${JSON.stringify(body)}`);
  const rows = table.hashes();
  const pick = (p: (typeof body)[number], row: Record<string, string>) => ({
    name: p.name,
    ...('email' in row && { email: p.email }),
    ...('org role' in row && { orgRole: p.orgRole }),
    ...('active' in row && { isActive: p.isActive }),
  });
  const expected = rows.map(row => ({
    name: row.name,
    ...('email' in row && { email: row.email }),
    ...('org role' in row && { orgRole: orgRole(row['org role']!) }),
    ...('active' in row && { isActive: /^yes$/i.test(row.active!.trim()) }),
  }));
  assert.deepStrictEqual(body.map((p, i) => pick(p, rows[i] ?? rows[0] ?? {})), expected);
});

Then('each person listed shows only their id, name, email and org role', function (this: OpenCMSWorld) {
  const body = this.lastResponse().body as Record<string, unknown>[];
  assert.ok(Array.isArray(body) && body.length > 0, JSON.stringify(body));
  for (const person of body) assert.deepStrictEqual(Object.keys(person).sort(), ['email', 'id', 'name', 'orgRole']);
});

// ── Preferences ─────────────────────────────────────────────────────────────────────

// JSON: some of colorScheme, entryView, entryPageSize.
When('{string} changes their preferences to:', async function (this: OpenCMSWorld, actor: string, body: string) {
  await this.send(actor, 'PATCH', '/api/account/preferences', this.json(body));
});

Given('{string} has changed their preferences to:', async function (this: OpenCMSWorld, actor: string, body: string) {
  await this.must(actor, 'PATCH', '/api/account/preferences', this.json(body));
});

When('an anonymous visitor changes the preferences to:', async function (this: OpenCMSWorld, body: string) {
  await this.send(null, 'PATCH', '/api/account/preferences', this.json(body));
});

// All of them, as the app reads them when it loads (GET /api/auth/me).
Then('the preferences of {string} are:', async function (this: OpenCMSWorld, name: string, expected: string) {
  const res = await this.must(name, 'GET', '/api/auth/me');
  assert.deepStrictEqual(res.body.user.preferences, this.json(expected));
});

Then('the response shows no one\'s preferences', function (this: OpenCMSWorld) {
  assert.doesNotMatch(JSON.stringify(this.lastResponse().body), /preferences|colorScheme/);
});

// ── Personal access tokens ──────────────────────────────────────────────────────────

interface PersonalToken { id: string; token: string }

function rememberToken(world: OpenCMSWorld, res: Response) {
  if (res.status === 201) world.vars.set(`personal token:${res.body.name}`, { id: res.body.id, token: res.body.token } satisfies PersonalToken);
}

function personalToken(world: OpenCMSWorld, name: string): PersonalToken {
  const t = world.vars.get(`personal token:${name}`) as PersonalToken | undefined;
  if (!t) throw new Error(`No personal access token named "${name}" in this scenario`);
  return t;
}

const bearer = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });

When('{string} creates a personal access token named {string}', async function (this: OpenCMSWorld, actor: string, name: string) {
  rememberToken(this, await this.send(actor, 'POST', '/api/account/tokens', { name }));
});

When('{string} creates a personal access token named {string} that expires in {int} days', async function (this: OpenCMSWorld, actor: string, name: string, days: number) {
  rememberToken(this, await this.send(actor, 'POST', '/api/account/tokens', { name, expiresInDays: days }));
});

When('{string} creates a personal access token with:', async function (this: OpenCMSWorld, actor: string, body: string) {
  rememberToken(this, await this.send(actor, 'POST', '/api/account/tokens', this.json(body)));
});

Given('{string} has a personal access token named {string}', async function (this: OpenCMSWorld, actor: string, name: string) {
  rememberToken(this, await this.must(actor, 'POST', '/api/account/tokens', { name }));
});

// Straight into the database: one request each would be slow.
Given('{string} already has {int} personal access tokens', async function (this: OpenCMSWorld, actor: string, count: number) {
  const userId = this.user(actor)._id;
  await collections().personalTokens.insertMany(Array.from({ length: count }, (_, i) => {
    const { hash, display } = newPersonalToken();
    return { _id: new ObjectId(), userId, name: `Script ${i + 1}`, hash, display, createdAt: new Date() };
  }));
});

Given('the personal access token {string} has expired', async function (this: OpenCMSWorld, name: string) {
  await collections().personalTokens.updateOne({ _id: new ObjectId(personalToken(this, name).id) }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
});

When('{string} lists their personal access tokens', async function (this: OpenCMSWorld, actor: string) {
  await this.send(actor, 'GET', '/api/account/tokens');
});

When('{string} revokes the personal access token {string}', async function (this: OpenCMSWorld, actor: string, name: string) {
  await this.send(actor, 'DELETE', `/api/account/tokens/${personalToken(this, name).id}`);
});

// A script calling the API with the token instead of a session.
When('the token {string} is used to send {word} {string}', async function (this: OpenCMSWorld, name: string, method: Method, path: string) {
  await this.send(null, method, path, undefined, bearer(personalToken(this, name).token));
});

When('the token {string} is used to send {word} {string} with:', async function (this: OpenCMSWorld, name: string, method: Method, path: string, body: string) {
  await this.send(null, method, path, this.json(body), bearer(personalToken(this, name).token));
});

When('the token {string} is used to create a personal access token named {string}', async function (this: OpenCMSWorld, name: string, newName: string) {
  await this.send(null, 'POST', '/api/account/tokens', { name: newName }, bearer(personalToken(this, name).token));
});

When('a script sends GET {string} with the bearer token {string}', async function (this: OpenCMSWorld, path: string, token: string) {
  await this.send(null, 'GET', path, undefined, bearer(token));
});

Then('the new token is shown once, starting with {string}', function (this: OpenCMSWorld, prefix: string) {
  const { token, display } = this.lastResponse().body as { token: string; display: string };
  assert.ok(token.startsWith(prefix) && token.length > prefix.length + 30, `Unexpected token "${token}"`);
  assert.equal(display, `${token.slice(0, 12)}…`);
});

Then('the token expires in {int} days', function (this: OpenCMSWorld, days: number) {
  const { expiresAt, createdAt } = this.lastResponse().body as { expiresAt: string | null; createdAt: string };
  assert.ok(expiresAt, 'The token has no expiry');
  assert.equal(new Date(expiresAt).getTime() - new Date(createdAt).getTime(), days * 86_400_000);
});

Then('the token never expires', function (this: OpenCMSWorld) {
  assert.equal(this.lastResponse().body.expiresAt, null);
});

// Columns: name, and optionally "last used" ("yes" or "no").
Then('the personal access tokens listed are:', function (this: OpenCMSWorld, table: DataTable) {
  const body = this.lastResponse().body as { name: string; lastUsedAt: string | null }[];
  const rows = table.hashes();
  assert.deepStrictEqual(
    body.map((t, i) => ({ name: t.name, ...(rows[i] && 'last used' in rows[i] && { used: t.lastUsedAt !== null }) })),
    rows.map(r => ({ name: r.name, ...('last used' in r && { used: /^yes$/i.test(r['last used']!.trim()) }) })),
  );
});

Then('the list shows only the first characters of each token', function (this: OpenCMSWorld) {
  const body = this.lastResponse().body as { display: string }[];
  const text = JSON.stringify(body);
  for (const [key, value] of this.vars) {
    if (key.startsWith('personal token:')) assert.ok(!text.includes((value as PersonalToken).token), 'A token is listed in full');
  }
  for (const t of body) assert.match(t.display, /^gpat_.{7}…$/);
});

// ── Where you're signed in (sessions) ───────────────────────────────────────────────

// The devices people sign in on, by the browser each one sends. "the browser" is the session
// every other step uses for that person (OpenCMSWorld.cookie, Firefox on Linux).
const DEVICES: Record<string, string> = {
  laptop: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  phone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  tablet: 'Mozilla/5.0 (iPad; CPU OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1',
};

const deviceKey = (name: string, device: string) => `session:${name}:${device}`;

async function deviceCookie(world: OpenCMSWorld, name: string, device: string): Promise<string> {
  if (device === 'browser') return world.cookie(name);
  const cookie = world.vars.get(deviceKey(name, device)) as string | undefined;
  if (!cookie) throw new Error(`"${name}" hasn't signed in on the ${device} in this scenario`);
  return cookie;
}

// The session id inside the cookie's token (its payload's sid).
function sessionId(cookie: string): string {
  const token = /(?:^|; )token=([^;]+)/.exec(cookie)?.[1] ?? '';
  const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString()) as { sid?: string };
  if (!payload.sid) throw new Error('The cookie names no session');
  return payload.sid;
}

async function sendOn(world: OpenCMSWorld, name: string, device: string, method: Method, path: string, body?: unknown) {
  return world.send(null, method, path, body, { headers: { Cookie: await deviceCookie(world, name, device) } });
}

async function signedIn(world: OpenCMSWorld, name: string, device: string): Promise<boolean> {
  const res = await request(app).get('/api/auth/me').set('Cookie', await deviceCookie(world, name, device));
  if (res.status !== 200 && res.status !== 401) throw new Error(`GET /api/auth/me → ${res.status}: ${JSON.stringify(res.body)}`);
  return res.status === 200 && res.body.user.email === world.user(name).email;
}

// The cookies a browser keeps from a response, on top of those it had: name=value pairs.
function keepCookies(res: Response, had = ''): string {
  const jar = new Map(had.split('; ').filter(Boolean).map(c => [c.split('=')[0]!, c]));
  for (const c of setCookies(res)) {
    const pair = c.split(';')[0]!;
    jar.set(pair.split('=')[0]!, pair);
  }
  return [...jar.values()].join('; ');
}

async function signInOn(world: OpenCMSWorld, name: string, device: string): Promise<Response> {
  const userAgent = DEVICES[device];
  if (!userAgent) throw new Error(`Unknown device "${device}" (${Object.keys(DEVICES).join(', ')})`);
  const res = await world.send(null, 'POST', '/api/auth/login', { email: world.user(name).email, password: PASSWORD }, { headers: { 'User-Agent': userAgent } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.ok(setCookies(res).some(c => c.startsWith('token=')), 'No token cookie was set');
  return res;
}

Given('{string} has signed in on the {word}', async function (this: OpenCMSWorld, name: string, device: string) {
  this.vars.set(deviceKey(name, device), keepCookies(await signInOn(this, name, device)));
});

// Signed in before OpenCMS had security tokens: the browser has the sign-in cookie only.
Given('{string} signed in on the {word} before security tokens', async function (this: OpenCMSWorld, name: string, device: string) {
  const cookie = setCookies(await signInOn(this, name, device)).find(c => c.startsWith('token='))!;
  this.vars.set(deviceKey(name, device), cookie.split(';')[0]!);
});

// The app asks who is signed in whenever it loads (GET /api/auth/me).
When('{string} opens OpenCMS on the {word}', async function (this: OpenCMSWorld, name: string, device: string) {
  const had = await deviceCookie(this, name, device);
  const res = await sendOn(this, name, device, 'GET', '/api/auth/me');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  this.vars.set(deviceKey(name, device), keepCookies(res, had));
});

When('{string} lists their sessions on the {word}', async function (this: OpenCMSWorld, name: string, device: string) {
  await sendOn(this, name, device, 'GET', '/api/account/sessions');
});

// Columns: device (as the Settings page names it) and "this device" (yes or no).
Then('the sessions listed are, newest first:', function (this: OpenCMSWorld, table: DataTable) {
  const body = this.lastResponse().body as { device: string; current: boolean }[];
  assert.deepStrictEqual(
    body.map(s => ({ device: s.device, current: s.current })),
    table.hashes().map(r => ({ device: r.device!, current: /^yes$/i.test(r['this device']!.trim()) })),
  );
});

When('{string} signs out on the {word}', async function (this: OpenCMSWorld, name: string, device: string) {
  await sendOn(this, name, device, 'POST', '/api/auth/logout');
});

When('{string} ends the session on the {word} from the {word}', async function (this: OpenCMSWorld, name: string, target: string, device: string) {
  const id = sessionId(await deviceCookie(this, name, target));
  await sendOn(this, name, device, 'DELETE', `/api/account/sessions/${id}`);
});

When('{string} ends the session of {string} on the {word} from the {word}', async function (this: OpenCMSWorld, name: string, owner: string, target: string, device: string) {
  const id = sessionId(await deviceCookie(this, owner, target));
  await sendOn(this, name, device, 'DELETE', `/api/account/sessions/${id}`);
});

When('{string} signs out of all other sessions on the {word}', async function (this: OpenCMSWorld, name: string, device: string) {
  await sendOn(this, name, device, 'DELETE', '/api/account/sessions?others=true');
});

When('{string} changes the password to {string} on the {word}', async function (this: OpenCMSWorld, name: string, password: string, device: string) {
  await sendOn(this, name, device, 'PATCH', '/api/auth/password', { currentPassword: PASSWORD, newPassword: password });
});

Then('{string} is signed out on the {word}', async function (this: OpenCMSWorld, name: string, device: string) {
  assert.equal(await signedIn(this, name, device), false, `"${name}" is still signed in on the ${device}`);
});

Then('{string} is still signed in on the {word}', async function (this: OpenCMSWorld, name: string, device: string) {
  assert.equal(await signedIn(this, name, device), true, `"${name}" was signed out on the ${device}`);
});

When('{string} signs {string} out everywhere', async function (this: OpenCMSWorld, actor: string, name: string) {
  await this.send(actor, 'DELETE', `/api/users/${this.user(name)._id.toHexString()}/sessions`);
});

Then('the audit log has {string} signing {string} out everywhere', async function (this: OpenCMSWorld, actor: string, name: string) {
  const entry = await collections().auditLog.findOne({ action: 'user.signed_out_everywhere', 'target.id': this.user(name)._id });
  assert.ok(entry, 'No audit entry for signing out everywhere');
  assert.ok(entry.actorId.equals(this.user(actor)._id), 'The audit entry names someone else');
});

Given('the session of {string} on the {word} is {int} days old', async function (this: OpenCMSWorld, name: string, device: string, days: number) {
  const createdAt = new Date(Date.now() - days * 86_400_000);
  const res = await collections().sessions.updateOne(
    { _id: new ObjectId(sessionId(await deviceCookie(this, name, device))) },
    { $set: { createdAt, lastSeenAt: createdAt, expiresAt: new Date(createdAt.getTime() + 7 * 86_400_000) } },
  );
  assert.equal(res.matchedCount, 1, 'No such session');
});

// A token signed the way OpenCMS signed them before sessions: the user id and nothing else.
When('{string} uses a sign-in cookie from before sessions', async function (this: OpenCMSWorld, name: string) {
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: this.user(name)._id.toHexString(), iat: now, exp: now + 86_400 })}`;
  const signature = createHmac('sha256', process.env.JWT_SECRET!).update(unsigned).digest('base64url');
  await this.send(null, 'GET', '/api/auth/me', undefined, { headers: { Cookie: `token=${unsigned}.${signature}` } });
});

// ── Resetting a password (org admins) ───────────────────────────────────────────────

When('{string} resets the password of {string} to {string}', async function (this: OpenCMSWorld, actor: string, name: string, password: string) {
  await this.send(actor, 'POST', `${userPath(this, name)}/password`, { password });
});

Given('{string} has reset the password of {string} to {string}', async function (this: OpenCMSWorld, actor: string, name: string, password: string) {
  await this.must(actor, 'POST', `${userPath(this, name)}/password`, { password });
});

// Straight into the database, keeping the password they have: what an org admin's reset
// leaves behind, without having to sign in again with a new one.
Given('{string} has been given a temporary password', async function (this: OpenCMSWorld, name: string) {
  await collections().users.updateOne({ _id: this.user(name)._id }, { $set: { mustChangePassword: true } });
});

Then('{string} can no longer sign in with their old password', async function (this: OpenCMSWorld, name: string) {
  const res = await this.send(null, 'POST', '/api/auth/login', { email: this.user(name).email, password: PASSWORD });
  assert.equal(res.status, 401, JSON.stringify(res.body));
});

Then('the audit log has {string} resetting the password of {string}', async function (this: OpenCMSWorld, actor: string, name: string) {
  const entry = await collections().auditLog.findOne({ action: 'user.password_reset', 'target.id': this.user(name)._id });
  assert.ok(entry, 'No audit entry for the password reset');
  assert.ok(entry.actorId.equals(this.user(actor)._id), 'The audit entry names someone else');
});

// ── Limits on how fast the API may be called ────────────────────────────────────────

// Requests the limit lets through (any answer but 429), as someone or as no one.
async function requests(world: OpenCMSWorld, actor: string | null, times: number, opts?: SendOptions) {
  for (let i = 0; i < times; i++) {
    const res = await world.send(actor, 'GET', '/api/auth/me', undefined, opts);
    assert.notEqual(res.status, 429, `Request ${i + 1} of ${times} was already refused`);
  }
}

const tokenFrom = (world: OpenCMSWorld, name: string, address: string): SendOptions =>
  ({ headers: { ...bearer(personalToken(world, name).token).headers, ...from(address).headers } });

Given('{string} has made {int} requests', async function (this: OpenCMSWorld, name: string, times: number) {
  await requests(this, name, times);
});

Given('{string} made {int} requests over a minute ago', async function (this: OpenCMSWorld, name: string, times: number) {
  await earlier(61_000, () => requests(this, name, times));
});

Given('the token {string} has been used for {int} requests from the address {string}', async function (this: OpenCMSWorld, name: string, times: number, address: string) {
  await requests(this, null, times, tokenFrom(this, name, address));
});

Given('someone who isn\'t signed in has made {int} requests from the address {string}', async function (this: OpenCMSWorld, times: number, address: string) {
  await requests(this, null, times, from(address));
});

When('the token {string} is used to send {word} {string} from the address {string}', async function (this: OpenCMSWorld, name: string, method: Method, path: string, address: string) {
  await this.send(null, method, path, undefined, tokenFrom(this, name, address));
});

Then('the response says to try again within a minute', function (this: OpenCMSWorld) {
  const res = this.lastResponse();
  const seconds = Number(res.headers['retry-after']);
  assert.ok(seconds > 0 && seconds <= 60, `Retry-After is "${res.headers['retry-after']}"`);
  assert.equal(res.body?.details?.retryAfter, seconds);
});

// ── Notifications ───────────────────────────────────────────────────────────────────

interface NotificationItem { id: string; text: string; read: boolean }

async function notificationsOf(world: OpenCMSWorld, name: string, query = ''): Promise<NotificationItem[]> {
  return (await world.must(name, 'GET', `/api/notifications${query}`)).body as NotificationItem[];
}

function assertNotifications(list: NotificationItem[], table: DataTable) {
  assert.deepStrictEqual(
    list.map(n => ({ notification: n.text, read: n.read ? 'yes' : 'no' })),
    table.hashes().map(r => ({ notification: r.notification!, read: r.read! })),
  );
}

Then('{string} has {int} unread notification(s)', async function (this: OpenCMSWorld, name: string, count: number) {
  const res = await this.must(name, 'GET', '/api/notifications/count');
  assert.deepStrictEqual(res.body, { unread: count });
});

Then('{string} has no notifications', async function (this: OpenCMSWorld, name: string) {
  assert.deepStrictEqual(await notificationsOf(this, name), []);
});

// | notification | read |   newest first; read: yes or no
Then('the notifications of {string} are:', async function (this: OpenCMSWorld, name: string, table: DataTable) {
  assertNotifications(await notificationsOf(this, name), table);
});

Then('the unread notifications of {string} are:', async function (this: OpenCMSWorld, name: string, table: DataTable) {
  assertNotifications(await notificationsOf(this, name, '?unread=true'), table);
});

Then('the first notification of {string} says {string}', async function (this: OpenCMSWorld, name: string, text: string) {
  const [first] = await notificationsOf(this, name);
  assert.ok(first?.text.startsWith(text), `expected "${first?.text}" to start with "${text}"`);
});

When('{string} marks the notification {string} as read', async function (this: OpenCMSWorld, name: string, text: string) {
  const n = (await notificationsOf(this, name)).find(n => n.text === text);
  assert.ok(n, `no notification "${text}"`);
  await this.must(name, 'POST', '/api/notifications/read', { ids: [n.id] });
});

When('{string} marks all notifications as read', async function (this: OpenCMSWorld, name: string) {
  await this.must(name, 'POST', '/api/notifications/read', { all: true });
});

// ── The top bar (client/src/utils/topBar.ts) ────────────────────────────────────────

When(/^an? (org admin|member) looks at the top bar on (a wider screen|a phone)$/, function (this: OpenCMSWorld, who: string, screen: string) {
  this.vars.set('top bar', topBarLinks(who === 'org admin' ? 'org_admin' : 'member', screen === 'a phone'));
});

const topBar = (world: OpenCMSWorld) => world.vars.get('top bar') as ReturnType<typeof topBarLinks>;
const labelsOf = (links: { label: string }[]) => links.map(l => l.label).join(', ');

Then('the bar links to {string}', function (this: OpenCMSWorld, labels: string) {
  assert.equal(labelsOf(topBar(this).bar), labels);
});

Then('the bar links to nothing', function (this: OpenCMSWorld) {
  assert.deepEqual(topBar(this).bar, []);
});

Then('the account menu holds {string}', function (this: OpenCMSWorld, labels: string) {
  assert.equal(labelsOf(topBar(this).menu), labels);
});
