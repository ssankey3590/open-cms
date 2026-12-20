// Headless delivery: environments, delivery tokens, publishing, the Delivery API (REST
// and GraphQL), TypeScript types and webhooks. The delivery token and plain delivery
// requests come from common.steps.ts ("a delivery token for the … environment",
// "the website requests …").
import { createHmac } from 'node:crypto';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Given, Then, When, type DataTable } from '@cucumber/cucumber';
import { Collection } from 'mongodb';
import sharp from 'sharp';
import request, { type Response } from 'supertest';
import { toUid } from '@opencms/shared';
import { reloadAfterEnvironmentDeleted, webhookCaption } from '../../client/src/utils/delivery';
import { collections } from '../../server/src/db/mongo';
import { hashToken, resetRateLimits } from '../../server/src/routes/delivery';
import { runDueJobs } from '../../server/src/services/jobs';
import { passTime } from '../support/clock';
import { assert, expectSubset, valueAt } from '../support/expect';
import { app, type OpenCMSWorld, type Method } from '../support/world';

function describeResponse(res: Response): string {
  return `${res.status} ${res.text?.slice(0, 500) ?? JSON.stringify(res.body)}`;
}

// ── Environments ────────────────────────────────────────────────────────────────────

When('{string} lists the project\'s environments', async function (this: OpenCMSWorld, actor: string) {
  await this.sendInProject(actor, 'GET', '/environments');
});

When('{string} adds the environment {string} named {string}', async function (this: OpenCMSWorld, actor: string, uid: string, name: string) {
  await this.sendInProject(actor, 'POST', '/environments', { uid, name });
});

When('{string} renames the environment {string} to {string}', async function (this: OpenCMSWorld, actor: string, uid: string, name: string) {
  await this.sendInProject(actor, 'PATCH', `/environments/${uid}`, { name });
});

When('{string} deletes the environment {string}', async function (this: OpenCMSWorld, actor: string, uid: string) {
  await this.sendInProject(actor, 'DELETE', `/environments/${uid}`);
});

// | uid | name | published |   (published: how many entries are published to it)
Then('the environments are:', function (this: OpenCMSWorld, table: DataTable) {
  const res = this.lastResponse();
  assert.equal(res.status, 200, describeResponse(res));
  const actual = (res.body as { uid: string; name: string; publishedCount: number }[]).map(e => ({ uid: e.uid, name: e.name, published: String(e.publishedCount) }));
  assert.deepStrictEqual(actual, table.hashes());
});

// ── Publishing ──────────────────────────────────────────────────────────────────────

// The entry's environments, as the entry editor shows them ("staging, production"),
// checked as one of the project's owners sees the entry.
async function liveIn(world: OpenCMSWorld, title: string): Promise<string[]> {
  const res = await world.must(await world.ownerOf(), 'GET', world.projectPath(`/entries/${world.entryId(title)}`));
  return (res.body.published as { environment: string }[]).map(p => p.environment).sort();
}

Then('the entry {string} is live in {string}', async function (this: OpenCMSWorld, title: string, environments: string) {
  assert.deepStrictEqual(await liveIn(this, title), environments.split(',').map(e => e.trim()).sort());
});

Then('the entry {string} isn\'t live anywhere', async function (this: OpenCMSWorld, title: string) {
  assert.deepStrictEqual(await liveIn(this, title), []);
});

// Publishes the version given, whatever the entry's current one is.
When('{string} publishes version {int} of the entry {string} to {string}', async function (this: OpenCMSWorld, actor: string, version: number, title: string, environments: string) {
  await this.sendInProject(actor, 'POST', `/entries/${this.entryId(title)}/publish`, { environments: environments.split(',').map(e => e.trim()), version });
});

When('{string} unpublishes {string} from the {string} environment', async function (this: OpenCMSWorld, actor: string, title: string, environment: string) {
  await this.sendInProject(actor, 'POST', `/entries/${this.entryId(title)}/unpublish`, { environments: [environment] });
});

// A JSON array of entries' fields, each created and then published by the actor, in
// order: an entry can refer to one listed before it ({entry:Title}).
Given('{string} has published these {string} entries to {string}:', async function (this: OpenCMSWorld, actor: string, contentType: string, environments: string, json: string) {
  for (const item of JSON.parse(json) as unknown[]) {
    const fields = this.json(JSON.stringify(item));
    const created = await this.must(actor, 'POST', this.projectPath('/entries'), { contentType: toUid(contentType), fields });
    this.entries.set(created.body.title, created.body.id);
    await this.must(actor, 'POST', this.projectPath(`/entries/${created.body.id}/publish`), { environments: environments.split(',').map(e => e.trim()), version: created.body.version });
  }
});

// ── Locales and translations ────────────────────────────────────────────────────────

// | code | name | fallback |   (fallback optional). The first one listed stays the default (en-us).
Given('the project delivers content in the locales:', async function (this: OpenCMSWorld, table: DataTable) {
  const locales = table.hashes().map(row => ({ code: row.code, name: row.name, ...(row.fallback?.trim() && { fallback: row.fallback.trim() }) }));
  await this.must(await this.ownerOf(), 'PUT', this.projectPath('/locales'), { locales });
});

Given('{string} has translated the entry {string} into {string} with:', async function (this: OpenCMSWorld, actor: string, title: string, locale: string, fields: string) {
  const path = this.projectPath(`/entries/${this.entryId(title)}`);
  const { version } = (await this.must(actor, 'GET', path)).body as { version: number };
  await this.must(actor, 'PUT', `${path}/translations/${locale}`, { fields: this.json(fields), version });
});

// ── Files ───────────────────────────────────────────────────────────────────────────

// A PNG of that size, uploaded by the actor; its id is remembered as {var:<filename>}.
Given('{string} has uploaded a {int}×{int} picture {string}', async function (this: OpenCMSWorld, actor: string, width: number, height: number, filename: string) {
  const png = await sharp({ create: { width, height, channels: 3, background: '#336699' } }).png().toBuffer();
  const res = await this.must(actor, 'POST', this.projectPath('/assets'), undefined, { raw: png, headers: { 'Content-Type': 'image/png', 'X-Filename': filename } });
  this.vars.set(filename, res.body.id);
});

// ── Delivery tokens ─────────────────────────────────────────────────────────────────

async function deliver(world: OpenCMSWorld, method: Method, path: string, opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const token = opts.token ?? String(world.vars.get('delivery token'));
  return world.send(null, method, path, opts.body, { headers: { Authorization: `Bearer ${token}`, ...opts.headers } });
}

// The new token becomes the one "the website" uses.
async function createToken(world: OpenCMSWorld, actor: string, name: string, environment: string, expiresAt?: string) {
  const res = await world.sendInProject(actor, 'POST', '/tokens', { name, environment, ...(expiresAt && { expiresAt }) });
  if (res.status === 201) {
    world.vars.set('delivery token', res.body.token);
    world.vars.set(name, res.body.token);
  }
}

When('{string} creates a delivery token {string} for the {string} environment', async function (this: OpenCMSWorld, actor: string, name: string, environment: string) {
  await createToken(this, actor, name, environment);
});

When('{string} creates a delivery token {string} for the {string} environment expiring {string}', async function (this: OpenCMSWorld, actor: string, name: string, environment: string, expiresAt: string) {
  await createToken(this, actor, name, environment, expiresAt);
});

When('{string} creates a delivery token {string} for the {string} environment expiring in {int} days', async function (this: OpenCMSWorld, actor: string, name: string, environment: string, days: number) {
  await createToken(this, actor, name, environment, new Date(Date.now() + days * 86_400_000).toISOString());
});

// Remembered by name, for "the website using <name> requests …".
Given('a delivery token {string} for the {string} environment', async function (this: OpenCMSWorld, name: string, environment: string) {
  const res = await this.must(await this.ownerOf(), 'POST', this.projectPath('/tokens'), { name, environment });
  this.vars.set(name, res.body.token);
});

When('{string} lists the delivery tokens', async function (this: OpenCMSWorld, actor: string) {
  await this.sendInProject(actor, 'GET', '/tokens');
});

Then('the new token starts with {string} and is shown only this once', async function (this: OpenCMSWorld, prefix: string) {
  const { token, name } = this.lastResponse().body as { token: string; name: string };
  assert.ok(token?.startsWith(prefix), `The token is "${token}"`);
  assert.match(token, /^gdt_[A-Za-z0-9_-]{43}$/);
  const list = await this.must(await this.ownerOf(), 'GET', this.projectPath('/tokens'));
  assert.ok(!JSON.stringify(list.body).includes(token), 'The token list shows the whole token');
  const listed = (list.body as { name: string; display: string }[]).find(t => t.name === name);
  assert.equal(listed?.display, `${token.slice(0, 12)}…`);
  this.response = list;
});

// In the last response (the token list).
Then('the delivery token is listed as last used just now', function (this: OpenCMSWorld) {
  const token = String(this.vars.get('delivery token'));
  const listed = (this.lastResponse().body as { display: string; lastUsedAt?: string }[]).find(t => t.display === `${token.slice(0, 12)}…`);
  assert.ok(listed, `The token isn't listed: ${describeResponse(this.lastResponse())}`);
  assert.ok(listed.lastUsedAt && Date.now() - Date.parse(listed.lastUsedAt) < 60_000, `Last used: ${listed.lastUsedAt}`);
});

// The remembered token (from "a delivery token for the … environment" or the last one created).
When('{string} revokes the delivery token', async function (this: OpenCMSWorld, actor: string) {
  const doc = await collections().deliveryTokens.findOne({ hash: hashToken(String(this.vars.get('delivery token'))) });
  assert.ok(doc, 'The delivery token isn\'t in the database');
  await this.sendInProject(actor, 'DELETE', `/tokens/${doc._id.toHexString()}`);
});

// Expiry dates are set in the future; this moves it to yesterday.
Given('the delivery token has expired', async function (this: OpenCMSWorld) {
  const result = await collections().deliveryTokens.updateOne(
    { hash: hashToken(String(this.vars.get('delivery token'))) },
    { $set: { expiresAt: new Date(Date.now() - 86_400_000) } },
  );
  assert.equal(result.matchedCount, 1);
});

When('the website requests {string} with the token {string}', async function (this: OpenCMSWorld, path: string, token: string) {
  await deliver(this, 'GET', `/v1/delivery${path}`, { token });
});

When('the website requests {string} with the authorization {string}', async function (this: OpenCMSWorld, path: string, authorization: string) {
  await this.send(null, 'GET', `/v1/delivery${path}`, undefined, { headers: { Authorization: authorization } });
});

When('the website using {string} requests {string}', async function (this: OpenCMSWorld, name: string, path: string) {
  assert.ok(this.vars.has(name), `No delivery token "${name}"`);
  await deliver(this, 'GET', `/v1/delivery${path}`, { token: String(this.vars.get(name)) });
});

// ── The Delivery API ────────────────────────────────────────────────────────────────

// | where | {"price":{"$gt":10}} |   any of where, order, limit, skip, count, include, locale
When('the website lists the {string} entries with:', async function (this: OpenCMSWorld, contentType: string, table: DataTable) {
  const query = Object.entries(table.rowsHash()).map(([k, v]) => `${k}=${encodeURIComponent(this.interpolate(v))}`).join('&');
  await deliver(this, 'GET', `/v1/delivery/content-types/${contentType}/entries?${query}`);
});

When('the website sends POST {string} to the Delivery API with:', async function (this: OpenCMSWorld, path: string, body: string) {
  await deliver(this, 'POST', `/v1/delivery${path}`, { body: this.json(body) });
});

// A URL the API gave (it starts with /v1/delivery).
When('the website follows the link {string}', async function (this: OpenCMSWorld, url: string) {
  await deliver(this, 'GET', url);
});

// Remembered for "… again with the ETag it got".
Then('the response has an ETag', function (this: OpenCMSWorld) {
  const etag = this.lastResponse().headers.etag;
  assert.ok(etag, `No ETag: ${describeResponse(this.lastResponse())}`);
  this.vars.set('etag', etag);
});

When('the website requests {string} again with the ETag it got', async function (this: OpenCMSWorld, path: string) {
  const etag = this.vars.get('etag') as string | undefined;
  assert.ok(etag, 'No ETag has been remembered ("the response has an ETag")');
  await deliver(this, 'GET', `/v1/delivery${path}`, { headers: { 'If-None-Match': etag } });
});

When('a page on {string} requests {string}', async function (this: OpenCMSWorld, origin: string, path: string) {
  await deliver(this, 'GET', `/v1/delivery${path}`, { headers: { Origin: origin } });
});

// The CORS preflight a browser sends before a request with an Authorization header.
When('a browser on {string} asks whether it may send GET {string} with a token', async function (this: OpenCMSWorld, origin: string, path: string) {
  this.response = await request(app).options(`/v1/delivery${path}`)
    .set('Origin', origin).set('Access-Control-Request-Method', 'GET').set('Access-Control-Request-Headers', 'authorization');
});

Then('the delivered entries are {string}', function (this: OpenCMSWorld, titles: string) {
  const res = this.lastResponse();
  assert.equal(res.status, 200, describeResponse(res));
  assert.deepStrictEqual((res.body.entries as { title: string }[]).map(e => e.title), titles ? titles.split(',').map(t => t.trim()) : []);
});

Then('the delivered entries are {string} in any order', function (this: OpenCMSWorld, titles: string) {
  const res = this.lastResponse();
  assert.equal(res.status, 200, describeResponse(res));
  assert.deepStrictEqual((res.body.entries as { title: string }[]).map(e => e.title).sort(), titles ? titles.split(',').map(t => t.trim()).sort() : []);
});

Then('no entries are delivered', function (this: OpenCMSWorld) {
  const res = this.lastResponse();
  assert.equal(res.status, 200, describeResponse(res));
  assert.deepStrictEqual(res.body.entries, []);
});

// A signed public URL (assets, diagrams) that anyone can fetch, without a token.
Then('the response\'s {string} is a public link to a(n) {string} file', async function (this: OpenCMSWorld, path: string, contentType: string) {
  const url = valueAt(this.lastResponse().body, path);
  assert.equal(typeof url, 'string', `"${path}" isn't a link: ${describeResponse(this.lastResponse())}`);
  assert.match(url as string, /^\/v1\/(assets|diagrams)\//);
  const file = await request(app).get(url as string);
  assert.equal(file.status, 200, `${url} → ${file.status}`);
  assert.ok(String(file.headers['content-type']).startsWith(contentType), `${url} is ${file.headers['content-type']}`);
});

Then('the delivered file is a {string} file mentioning {string} and not {string}', function (this: OpenCMSWorld, contentType: string, present: string, absent: string) {
  const res = this.lastResponse();
  assert.equal(res.status, 200, describeResponse(res));
  assert.ok(String(res.headers['content-type']).startsWith(contentType), `The file is ${res.headers['content-type']}`);
  const text = Buffer.isBuffer(res.body) ? res.body.toString('utf8') : res.text;
  assert.ok(text.includes(present), `The file doesn't mention "${present}"`);
  assert.ok(!text.includes(absent), `The file mentions "${absent}"`);
});

// ── Rate limit ──────────────────────────────────────────────────────────────────────

Given('the Delivery API allows {int} requests a minute per token', function (this: OpenCMSWorld, limit: number) {
  const before = process.env.DELIVERY_RATE_LIMIT;
  process.env.DELIVERY_RATE_LIMIT = String(limit);
  this.onCleanup(() => {
    if (before === undefined) delete process.env.DELIVERY_RATE_LIMIT;
    else process.env.DELIVERY_RATE_LIMIT = before;
    resetRateLimits();
  });
});

Then('the website is told to retry within a minute', function (this: OpenCMSWorld) {
  const res = this.lastResponse();
  const seconds = Number(res.headers['retry-after']);
  assert.ok(seconds > 0 && seconds <= 60, `Retry-After is "${res.headers['retry-after']}"`);
});

When('the website requests {string} {int} times', async function (this: OpenCMSWorld, path: string, times: number) {
  const statuses: number[] = [];
  for (let i = 0; i < times; i++) statuses.push((await deliver(this, 'GET', `/v1/delivery${path}`)).status);
  this.vars.set('statuses', statuses);
});

Then('every one of those requests succeeded', function (this: OpenCMSWorld) {
  const statuses = this.vars.get('statuses') as number[];
  assert.ok(statuses.every(s => s === 200), `Statuses: ${statuses.join(', ')}`);
});

// ── GraphQL ─────────────────────────────────────────────────────────────────────────

async function graphql(world: OpenCMSWorld, query: string, opts: { token?: string | null; variables?: unknown } = {}) {
  const body = { query, ...(opts.variables !== undefined && { variables: opts.variables }) };
  if (opts.token === null) return world.send(null, 'POST', '/v1/delivery/graphql', body);
  return deliver(world, 'POST', '/v1/delivery/graphql', { token: opts.token, body });
}

// Placeholders ({entry:Title}…) work in the query; keep a space after GraphQL's own braces.
When('the website sends the GraphQL query:', async function (this: OpenCMSWorld, query: string) {
  await graphql(this, this.interpolate(query));
});

When('the website sends the GraphQL query with the variables {string}:', async function (this: OpenCMSWorld, variables: string, query: string) {
  await graphql(this, this.interpolate(query), { variables: this.json(variables) });
});

When('the website using {string} sends the GraphQL query:', async function (this: OpenCMSWorld, name: string, query: string) {
  await graphql(this, this.interpolate(query), { token: String(this.vars.get(name)) });
});

When('someone without a token sends the GraphQL query:', async function (this: OpenCMSWorld, query: string) {
  await graphql(this, query, { token: null });
});

When('the website sends a GraphQL query asking for {int} root fields', async function (this: OpenCMSWorld, n: number) {
  await graphql(this, `{ ${Array.from({ length: n }, (_, i) => `a${i}: defaultLocale`).join(' ')} }`);
});

// productList (1) › items (2) › then "fields › related" for each link, then id.
When('the website sends a GraphQL query following related products {int} links deep', async function (this: OpenCMSWorld, links: number) {
  const open = 'fields { related { ... on ProductEntry { '.repeat(links);
  const close = ' } } }'.repeat(links);
  await graphql(this, `{ productList { items { ${open}id${close} } } }`);
});

// productList and items, plus aliases of id to make up the number.
When('the website sends a GraphQL query selecting {int} fields', async function (this: OpenCMSWorld, n: number) {
  await graphql(this, `{ productList { items { ${Array.from({ length: n - 2 }, (_, i) => `f${i}: id`).join(' ')} } } }`);
});

// Every read of published entries throws, as when the database fails mid-query.
Given('reading published entries fails with the internal error {string}', function (this: OpenCMSWorld, message: string) {
  const proto = Collection.prototype as unknown as { find: (...args: unknown[]) => unknown };
  const find = proto.find;
  proto.find = function (this: Collection, ...args: unknown[]) {
    if (this.collectionName === 'published_entries') throw new Error(message);
    return find.apply(this, args);
  };
  // The server logs the real error; keep it out of the run's output.
  const log = console.error;
  console.error = () => {};
  this.onCleanup(() => {
    proto.find = find;
    console.error = log;
  });
});

Then('the GraphQL data contains:', function (this: OpenCMSWorld, expected: string) {
  const res = this.lastResponse();
  assert.equal(res.status, 200, describeResponse(res));
  assert.equal(res.body.errors, undefined, describeResponse(res));
  expectSubset(res.body.data, this.json(expected));
});

Then('the GraphQL answer has the error {string}', function (this: OpenCMSWorld, message: string) {
  const errors = this.lastResponse().body.errors as { message: string }[] | undefined;
  assert.ok(errors?.length, `No errors: ${describeResponse(this.lastResponse())}`);
  assert.equal(errors[0]!.message, message);
});

Then('the GraphQL answer has an error mentioning {string}', function (this: OpenCMSWorld, text: string) {
  const errors = this.lastResponse().body.errors as { message: string }[] | undefined;
  assert.ok(errors?.some(e => e.message.includes(text)), `No error mentions "${text}": ${describeResponse(this.lastResponse())}`);
});

Then('the GraphQL error is marked as the website\'s mistake', function (this: OpenCMSWorld) {
  const errors = this.lastResponse().body.errors as { extensions?: { code?: string } }[];
  assert.equal(errors?.[0]?.extensions?.code, 'BAD_USER_INPUT', describeResponse(this.lastResponse()));
});

Then('the GraphQL answer doesn\'t mention {string}', function (this: OpenCMSWorld, text: string) {
  assert.ok(!JSON.stringify(this.lastResponse().body).includes(text), describeResponse(this.lastResponse()));
});

Then('the GraphQL schema has the types {string}', function (this: OpenCMSWorld, names: string) {
  const types = (this.lastResponse().body.data.__schema.types as { name: string }[]).map(t => t.name);
  for (const name of names.split(',').map(n => n.trim())) assert.ok(types.includes(name), `No type ${name}`);
});

// ── TypeScript types ────────────────────────────────────────────────────────────────

When('the website downloads its TypeScript types', async function (this: OpenCMSWorld) {
  await deliver(this, 'GET', '/v1/delivery/types');
});

When('{string} downloads the project\'s TypeScript types', async function (this: OpenCMSWorld, actor: string) {
  await this.sendInProject(actor, 'GET', '/types');
});

function typesFile(world: OpenCMSWorld): string {
  const res = world.lastResponse();
  assert.equal(res.status, 200, describeResponse(res));
  assert.equal(res.headers['content-type'], 'text/plain; charset=utf-8');
  return res.text;
}

Then('the types file contains:', function (this: OpenCMSWorld, text: string) {
  const file = typesFile(this);
  assert.ok(file.includes(text), `The types file doesn't contain:\n${text}\n\n${file}`);
});

// One line per declaration, each found on a line of its own (indentation aside).
Then('the types file has the lines:', function (this: OpenCMSWorld, text: string) {
  const lines = new Set(typesFile(this).split('\n').map(l => l.trim()));
  const missing = text.split('\n').map(l => l.trim()).filter(l => l && !lines.has(l));
  assert.deepStrictEqual(missing, [], `Missing lines:\n${missing.join('\n')}\n\n${typesFile(this)}`);
});

Then('the types file doesn\'t mention {string}', function (this: OpenCMSWorld, text: string) {
  assert.ok(!typesFile(this).includes(text), `The types file mentions "${text}"`);
});

// ── Webhooks ────────────────────────────────────────────────────────────────────────

interface Receiver {
  url: string;
  requests: { headers: IncomingHttpHeaders; body: string }[];
  failNext: number;
}

function receiver(world: OpenCMSWorld): Receiver {
  const r = world.vars.get('webhook receiver') as Receiver | undefined;
  if (!r) throw new Error('No webhook receiver in this scenario');
  return r;
}

// A local HTTP server that answers 204 (or 500 while it's told to fail); closed after
// the scenario. Its URL is {var:receiver url}.
Given('a webhook receiver is listening', async function (this: OpenCMSWorld) {
  const r: Receiver = { url: '', requests: [], failNext: 0 };
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', chunk => (body += chunk));
    req.on('end', () => {
      r.requests.push({ headers: req.headers, body });
      res.statusCode = r.failNext-- > 0 ? 500 : 204;
      res.end();
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  this.onCleanup(() => new Promise(resolve => server.close(resolve)));
  r.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/opencms`;
  this.vars.set('webhook receiver', r);
  this.vars.set('receiver url', r.url);
});

Given('the webhook receiver fails the next {int} request(s)', function (this: OpenCMSWorld, n: number) {
  receiver(this).failNext = n;
});

// The app's default here allows them (support/env.ts); this restores the production rule.
Given('webhooks may only call public addresses', function (this: OpenCMSWorld) {
  const before = process.env.WEBHOOK_ALLOW_PRIVATE_URLS;
  process.env.WEBHOOK_ALLOW_PRIVATE_URLS = 'false';
  this.onCleanup(() => {
    if (before === undefined) delete process.env.WEBHOOK_ALLOW_PRIVATE_URLS;
    else process.env.WEBHOOK_ALLOW_PRIVATE_URLS = before;
  });
});

const list = (text: string) => text.split(',').map(s => s.trim()).filter(Boolean);

async function addWebhook(
  world: OpenCMSWorld,
  actor: string,
  name: string,
  url: string,
  events: string,
  environments = '',
  opts: { contentTypes?: string[]; headers?: Record<string, string> } = {},
) {
  const res = await world.sendInProject(actor, 'POST', '/webhooks', {
    name,
    url,
    events: list(events),
    environments: list(environments),
    ...(opts.contentTypes && { contentTypes: opts.contentTypes }),
    ...(opts.headers && { headers: opts.headers }),
  });
  if (res.status === 201) {
    world.vars.set('webhook id', res.body.id);
    world.vars.set('webhook secret', res.body.secret);
  }
}

// Calling the receiver. Events by name, separated by commas: "entry.published, entry.deleted".
When('{string} adds a webhook {string} for {string}', async function (this: OpenCMSWorld, actor: string, name: string, events: string) {
  await addWebhook(this, actor, name, receiver(this).url, events);
});

When('{string} adds a webhook {string} for {string} in {string}', async function (this: OpenCMSWorld, actor: string, name: string, events: string, environments: string) {
  await addWebhook(this, actor, name, receiver(this).url, events, environments);
});

When('{string} adds a webhook {string} for {string} on content types {string}', async function (this: OpenCMSWorld, actor: string, name: string, events: string, contentTypes: string) {
  await addWebhook(this, actor, name, receiver(this).url, events, '', { contentTypes: list(contentTypes) });
});

When('{string} adds a webhook {string} for {string} with headers:', async function (this: OpenCMSWorld, actor: string, name: string, events: string, headersJson: string) {
  await addWebhook(this, actor, name, receiver(this).url, events, '', { headers: this.json(headersJson) as Record<string, string> });
});

When('{string} retries the webhook\'s latest delivery', async function (this: OpenCMSWorld, actor: string) {
  const hookId = String(this.vars.get('webhook id'));
  const listed = await this.must(actor, 'GET', this.projectPath(`/webhooks/${hookId}/deliveries`));
  const deliveries = listed.body as { id: string }[];
  assert.ok(deliveries.length > 0, 'The webhook has no deliveries to retry');
  await this.sendInProject(actor, 'POST', `/webhooks/${hookId}/deliveries/${deliveries[0]!.id}/retry`);
});

Then('the receiver\'s last request has header {string} equal to {string}', function (this: OpenCMSWorld, name: string, expected: string) {
  const { headers } = lastRequest(this);
  assert.equal(headers[name.toLowerCase()], expected);
});

When('{string} adds a webhook {string} calling {string} for {string}', async function (this: OpenCMSWorld, actor: string, name: string, url: string, events: string) {
  await addWebhook(this, actor, name, url, events);
});

Given('{string} has added a webhook {string} for {string}', async function (this: OpenCMSWorld, actor: string, name: string, events: string) {
  await addWebhook(this, actor, name, receiver(this).url, events);
  assert.equal(this.lastResponse().status, 201, describeResponse(this.lastResponse()));
});

When('{string} turns the webhook off', async function (this: OpenCMSWorld, actor: string) {
  const path = this.projectPath('/webhooks');
  const hook = ((await this.must(actor, 'GET', path)).body as { id: string }[]).find(h => h.id === this.vars.get('webhook id'));
  assert.ok(hook, 'The webhook isn\'t listed');
  await this.must(actor, 'PUT', `${path}/${hook.id}`, { ...hook, enabled: false });
});

When('{string} sends the webhook a test', async function (this: OpenCMSWorld, actor: string) {
  await this.sendInProject(actor, 'POST', `/webhooks/${String(this.vars.get('webhook id'))}/test`);
});

When('{string} rotates the webhook\'s secret', async function (this: OpenCMSWorld, actor: string) {
  const res = await this.must(actor, 'POST', this.projectPath(`/webhooks/${String(this.vars.get('webhook id'))}/rotate-secret`));
  this.vars.set('old webhook secret', this.vars.get('webhook secret'));
  this.vars.set('webhook secret', res.body.secret);
});

Then('the webhook secret starts with {string} and is shown only this once', async function (this: OpenCMSWorld, prefix: string) {
  const secret = String(this.lastResponse().body.secret ?? '');
  assert.ok(secret.startsWith(prefix), `The secret is "${secret}"`);
  const listed = await this.must(await this.ownerOf(), 'GET', this.projectPath('/webhooks'));
  assert.ok(!JSON.stringify(listed.body).includes(secret), 'The webhook list shows the secret');
});

// Failed attempts are retried with a growing wait; this skips the wait.
When('the next retry comes due', async function () {
  await collections().jobs.updateMany({ status: 'queued' }, { $set: { runAt: new Date(0) } });
});

When('the job worker keeps retrying until it gives up', async function () {
  for (let i = 0; i < 10; i++) {
    await collections().jobs.updateMany({ status: 'queued' }, { $set: { runAt: new Date(0) } });
    await runDueJobs();
  }
});

Then('the receiver has received {int} request(s)', function (this: OpenCMSWorld, n: number) {
  assert.equal(receiver(this).requests.length, n, JSON.stringify(receiver(this).requests.map(r => r.body)));
});

function lastRequest(world: OpenCMSWorld) {
  const r = receiver(world).requests.at(-1);
  assert.ok(r, 'The receiver has received nothing');
  return r;
}

// JSON the last request's body must contain (only the keys it lists).
Then('the receiver\'s last request is the event {string} with:', function (this: OpenCMSWorld, event: string, expected: string) {
  const { headers, body } = lastRequest(this);
  assert.equal(headers['x-opencms-event'], event);
  assert.equal(headers['content-type'], 'application/json');
  const payload = JSON.parse(body);
  assert.equal(payload.event, event);
  expectSubset(payload, this.json(expected));
});

function signedWith(headers: IncomingHttpHeaders, body: string, secret: string): boolean {
  const match = String(headers['x-opencms-signature'] ?? '').match(/^t=(\d+),v1=([0-9a-f]{64})$/);
  assert.ok(match, `X-OpenCMS-Signature is "${headers['x-opencms-signature']}"`);
  const [, t, v1] = match;
  assert.ok(Math.abs(Date.now() / 1000 - Number(t)) < 300, 'The signature\'s timestamp isn\'t current');
  return createHmac('sha256', secret).update(`${t}.${body}`).digest('hex') === v1;
}

// Checked as a receiving system would: HMAC-SHA256 of "<t>.<body>" with the secret.
Then('the receiver\'s last request is signed with the webhook\'s secret', function (this: OpenCMSWorld) {
  const { headers, body } = lastRequest(this);
  assert.ok(signedWith(headers, body, String(this.vars.get('webhook secret'))), 'The signature doesn\'t match the secret');
});

Then('the receiver\'s last request isn\'t signed with the old secret', function (this: OpenCMSWorld) {
  const { headers, body } = lastRequest(this);
  assert.ok(!signedWith(headers, body, String(this.vars.get('old webhook secret'))), 'The old secret still signs requests');
});

// Newest first. | event | status | attempts | responseStatus | error |   (only the columns given; error: contains)
Then('the webhook\'s deliveries are:', async function (this: OpenCMSWorld, table: DataTable) {
  const res = await this.must(await this.ownerOf(), 'GET', this.projectPath(`/webhooks/${String(this.vars.get('webhook id'))}/deliveries`));
  const deliveries = res.body as Record<string, unknown>[];
  const rows = table.hashes();
  assert.equal(deliveries.length, rows.length, JSON.stringify(deliveries));
  rows.forEach((row, i) => {
    const d = deliveries[i]!;
    for (const [key, want] of Object.entries(row)) {
      if (key === 'error') assert.ok(String(d.error ?? '').includes(want), `Delivery ${i + 1}'s error is "${d.error}"`);
      else assert.equal(String(d[key] ?? ''), want, `Delivery ${i + 1}'s ${key}: ${JSON.stringify(d)}`);
    }
  });
});

Given('{string} has added a webhook {string} for {string} in {string}', async function (this: OpenCMSWorld, actor: string, name: string, events: string, environments: string) {
  await addWebhook(this, actor, name, receiver(this).url, events, environments);
  assert.equal(this.lastResponse().status, 201, describeResponse(this.lastResponse()));
});

// ── The Delivery tab's lists (client/src/utils/delivery.ts) ─────────────────────────
// Each list loads from the API as the tab's does; reloads run as the tab's helper calls them.

interface TabList { data: unknown; reload(): void }
interface DeliveryTab { lists: { environments: TabList; tokens: TabList; webhooks: TabList }; loading: Promise<unknown>[] }

const deliveryTab = (world: OpenCMSWorld) => world.vars.get('delivery tab') as DeliveryTab;

Given('{string} has the Delivery tab open', async function (this: OpenCMSWorld, actor: string) {
  const tab: DeliveryTab = { lists: {} as DeliveryTab['lists'], loading: [] };
  for (const name of ['environments', 'tokens', 'webhooks'] as const) {
    const list: TabList = {
      data: null,
      reload: () => {
        tab.loading.push(this.must(actor, 'GET', this.projectPath(`/${name}`)).then(res => { list.data = res.body; }));
      },
    };
    tab.lists[name] = list;
    list.reload();
  }
  await Promise.all(tab.loading);
  this.vars.set('delivery tab', tab);
});

When('{string} deletes the environment {string} on the Delivery tab', async function (this: OpenCMSWorld, actor: string, uid: string) {
  const tab = deliveryTab(this);
  await this.must(actor, 'DELETE', this.projectPath(`/environments/${uid}`));
  tab.loading = [];
  reloadAfterEnvironmentDeleted(tab.lists);
  await Promise.all(tab.loading);
});

Then('the Delivery tab lists the delivery token {string}', function (this: OpenCMSWorld, name: string) {
  const tokens = deliveryTab(this).lists.tokens.data as { name: string }[];
  assert.deepStrictEqual(tokens.map(t => t.name), [name]);
});

Then('the Delivery tab lists no delivery tokens', function (this: OpenCMSWorld) {
  const tokens = deliveryTab(this).lists.tokens.data as { name: string }[];
  assert.deepStrictEqual(tokens.map(t => t.name), []);
});

Then('the Delivery tab shows the webhook {string} for {string}', function (this: OpenCMSWorld, name: string, caption: string) {
  const hooks = deliveryTab(this).lists.webhooks.data as { name: string; events: string[]; environments: string[] }[];
  const hook = hooks.find(h => h.name === name);
  assert.ok(hook, `The webhook "${name}" isn't listed`);
  assert.equal(webhookCaption(hook), caption);
});

// ── Scheduled publishing ────────────────────────────────────────────────────────────

const HOUR = 60 * 60 * 1000;

interface ScheduledItem {
  id: string;
  action: 'publish' | 'unpublish';
  environment: string;
  at: string;
  status: string;
  error?: string;
  entry: { id: string; title: string };
  scheduledBy: { name: string };
  canCancel: boolean;
}
interface ScheduledList { upcoming: ScheduledItem[]; recent: ScheduledItem[] }

async function schedule(world: OpenCMSWorld, actor: string, action: 'publish' | 'unpublish', title: string, environment: string, hours: number) {
  const at = new Date(Date.now() + hours * HOUR).toISOString();
  const res = await world.sendInProject(actor, 'POST', `/entries/${world.entryId(title)}/schedule`, { action, environment, at });
  if (res.status === 201) world.vars.set('last scheduled action', res.body.id);
  return res;
}

When('{string} schedules publishing the entry {string} to {string} in {int} hour(s)', async function (this: OpenCMSWorld, actor: string, title: string, environment: string, hours: number) {
  await schedule(this, actor, 'publish', title, environment, hours);
});

When('{string} schedules unpublishing the entry {string} from {string} in {int} hour(s)', async function (this: OpenCMSWorld, actor: string, title: string, environment: string, hours: number) {
  await schedule(this, actor, 'unpublish', title, environment, hours);
});

Given('{string} has scheduled publishing the entry {string} to {string} in {int} hour(s)', async function (this: OpenCMSWorld, actor: string, title: string, environment: string, hours: number) {
  const res = await schedule(this, actor, 'publish', title, environment, hours);
  assert.equal(res.status, 201, describeResponse(res));
});

// An ISO time (UTC) for commands and tools to schedule at: {var:<name>}.
Given('the time {int} hour(s) from now is remembered as {string}', function (this: OpenCMSWorld, hours: number, name: string) {
  this.vars.set(name, new Date(Date.now() + hours * HOUR).toISOString());
});

// Time passes (support/clock.ts): scheduled actions and queued jobs come that much nearer.
When('{int} hour(s) go(es) by', async function (this: OpenCMSWorld, hours: number) {
  await passTime(hours * HOUR);
});

When('{string} lists the scheduled actions', async function (this: OpenCMSWorld, actor: string) {
  await this.sendInProject(actor, 'GET', '/scheduled');
  this.vars.set('scheduled reader', actor);
});

// The project's scheduled actions, as the last person who listed them (or an owner) sees them.
async function scheduledList(world: OpenCMSWorld, query = ''): Promise<ScheduledList> {
  const reader = (world.vars.get('scheduled reader') as string | undefined) ?? await world.ownerOf();
  return (await world.must(reader, 'GET', world.projectPath(`/scheduled${query}`))).body as ScheduledList;
}

const hoursFromNow = (at: string) => {
  const h = Math.round((new Date(at).getTime() - Date.now()) / HOUR);
  return `${h} hour${h === 1 ? '' : 's'}`;
};

// | entry | action | environment | scheduled by | in |   soonest first
Then('the upcoming scheduled actions are:', async function (this: OpenCMSWorld, table: DataTable) {
  const { upcoming } = await scheduledList(this);
  assert.deepStrictEqual(
    upcoming.map(s => ({ entry: s.entry.title, action: s.action, environment: s.environment, 'scheduled by': s.scheduledBy.name, in: hoursFromNow(s.at) })),
    table.hashes(),
  );
});

Then('there are no upcoming scheduled actions', async function (this: OpenCMSWorld) {
  assert.deepStrictEqual((await scheduledList(this)).upcoming, []);
});

// | entry | action | environment | status | reason |   newest first
Then('the recent scheduled actions are:', async function (this: OpenCMSWorld, table: DataTable) {
  const { recent } = await scheduledList(this);
  assert.deepStrictEqual(
    recent.map(s => ({ entry: s.entry.title, action: s.action, environment: s.environment, status: s.status, reason: s.error ?? '' })),
    table.hashes(),
  );
});

Then('the entry {string} has {int} upcoming scheduled action(s)', async function (this: OpenCMSWorld, title: string, n: number) {
  assert.equal((await scheduledList(this, `?entry=${this.entryId(title)}`)).upcoming.length, n);
});

When('{string} cancels the scheduled action for the entry {string}', async function (this: OpenCMSWorld, actor: string, title: string) {
  const { upcoming } = (await this.must(await this.ownerOf(), 'GET', this.projectPath(`/scheduled?entry=${this.entryId(title)}`))).body as ScheduledList;
  assert.ok(upcoming[0], `Nothing is scheduled for "${title}"`);
  await this.sendInProject(actor, 'DELETE', `/scheduled/${upcoming[0].id}`);
});

When('{string} cancels the last scheduled action', async function (this: OpenCMSWorld, actor: string) {
  await this.sendInProject(actor, 'DELETE', `/scheduled/${String(this.vars.get('last scheduled action'))}`);
});

// ── Sync / Delta API ────────────────────────────────────────────────────────────────

When('the website starts a delivery sync', async function (this: OpenCMSWorld) {
  const res = await deliver(this, 'GET', '/v1/delivery/sync?initial=true');
  if (res.status === 200 && typeof res.body.syncToken === 'string') {
    this.vars.set('last sync token', res.body.syncToken);
  }
});

When('the website continues the delivery sync with the last sync token', async function (this: OpenCMSWorld) {
  const token = String(this.vars.get('last sync token'));
  const res = await deliver(this, 'GET', `/v1/delivery/sync?syncToken=${encodeURIComponent(token)}`);
  if (res.status === 200 && typeof res.body.syncToken === 'string') {
    this.vars.set('last sync token', res.body.syncToken);
  }
});

Then('the sync returns {int} item(s)', function (this: OpenCMSWorld, n: number) {
  const res = this.lastResponse();
  assert.equal(res.status, 200, describeResponse(res));
  assert.equal((res.body.items as unknown[]).length, n, describeResponse(res));
});

Then('the sync returns a sync token', function (this: OpenCMSWorld) {
  const res = this.lastResponse();
  assert.equal(res.status, 200, describeResponse(res));
  assert.equal(typeof res.body.syncToken, 'string', describeResponse(res));
  assert.ok((res.body.syncToken as string).length > 10);
});

Then('the sync returns a deleted_entry tombstone for {string}', function (this: OpenCMSWorld, title: string) {
  const res = this.lastResponse();
  assert.equal(res.status, 200, describeResponse(res));
  const id = this.entryId(title);
  const found = (res.body.items as { type: string; id: string; deletedAt?: string }[])
    .find(i => i.type === 'deleted_entry' && i.id === id);
  assert.ok(found, `Expected deleted_entry for "${title}" (${id}) in ${describeResponse(res)}`);
  assert.equal(typeof found.deletedAt, 'string');
});
