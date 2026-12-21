import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FieldDef } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { resetRateLimits } from '../src/routes/delivery';
import { runDueJobs } from '../src/services/jobs';
import { memoryStore, setStore } from '../src/services/storage';
import { isPrivateAddress, signPayload, webhookUrlProblem } from '../src/services/webhooks';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

vi.mock('../src/services/render/pdf', () => ({
  htmlToPdf: vi.fn(async (html: string) => Buffer.from(`%PDF-stub\n${html}`)),
  svgToPng: vi.fn(async () => Buffer.alloc(0)),
  closeBrowser: vi.fn(),
}));

beforeEach(() => { setStore(memoryStore()); resetRateLimits(); });
afterEach(() => { setStore(null); });

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'price', displayName: 'Price', type: 'number', required: true },
  { uid: 'tags', displayName: 'Tags', type: 'text', multiple: true },
];

type Actor = Awaited<ReturnType<typeof actor>>;
async function actor(user: { _id: unknown }, base: string) {
  const cookie = await cookieFor(user as never);
  return {
    get: (path: string) => api().get(base + path).set('Cookie', cookie),
    post: (path: string, body: object = {}) => api().post(base + path).set('Cookie', cookie).send(body),
    put: (path: string, body: object) => api().put(base + path).set('Cookie', cookie).send(body),
    patch: (path: string, body: object) => api().patch(base + path).set('Cookie', cookie).send(body),
    del: (path: string) => api().delete(base + path).set('Cookie', cookie),
  };
}

const delivery = (token: string) => ({
  get: (path: string) => api().get(`/v1/delivery${path}`).set('Authorization', `Bearer ${token}`),
  post: (path: string, body: object = {}) => api().post(`/v1/delivery${path}`).set('Authorization', `Bearer ${token}`).send(body),
});

async function setup() {
  const users = {
    owner: await createUser(), author: await createUser(), contributor: await createUser(), publisher: await createUser(),
  };
  const team = await createTeam();
  const project = await createProject(team._id, [
    [users.owner, 'owner'], [users.author, 'author'], [users.contributor, 'contributor'], [users.publisher, 'publisher'],
  ]);
  const base = `/api/projects/${project._id}`;
  const as = Object.fromEntries(await Promise.all(Object.entries(users).map(async ([k, u]) => [k, await actor(u, base)]))) as Record<keyof typeof users, Actor>;
  await as.owner.post('/content-types', { title: 'Product', schema }).expect(201);
  return { as, project };
}

async function entry(who: Actor, fields: object) {
  const res = await who.post('/entries', { contentType: 'product', fields });
  expect(res.status).toBe(201);
  return res.body as { id: string; version: number };
}

async function token(who: Actor, environment = 'production') {
  const res = await who.post('/tokens', { name: 'Website', environment });
  expect(res.status).toBe(201);
  return res.body.token as string;
}

describe('environments', () => {
  it('start as development, staging and production', async () => {
    const { as } = await setup();
    expect((await as.author.get('/environments')).body.map((e: { uid: string }) => e.uid)).toEqual(['development', 'staging', 'production']);
  });

  it('are managed with environments.manage; deleting one unpublishes from it and revokes its tokens', async () => {
    const { as } = await setup();
    expect((await as.publisher.post('/environments', { uid: 'qa', name: 'QA' })).status).toBe(403);
    expect((await as.owner.post('/environments', { uid: 'qa', name: 'QA' })).status).toBe(201);
    expect((await as.owner.post('/environments', { uid: 'QA!', name: 'x' })).status).toBe(400);

    const e = await entry(as.publisher, { title: 'Mug', price: 5 });
    await as.publisher.post(`/entries/${e.id}/publish`, { environments: ['qa'], version: 1 }).expect(200);
    const t = await token(as.owner, 'qa');

    await as.owner.del('/environments/qa').expect(204);
    expect(await collections().publishedEntries.countDocuments({})).toBe(0);
    expect((await delivery(t).get('/content-types')).status).toBe(401);
  });
});

describe('publishing', () => {
  it('copies the saved version into the environments; later edits stay unpublished', async () => {
    const { as } = await setup();
    const e = await entry(as.author, { title: 'Mug', price: 5 });

    const res = await as.author.post(`/entries/${e.id}/publish`, { environments: ['staging', 'production'], version: 1 });
    expect(res.status).toBe(200);
    expect(res.body.published.map((p: { environment: string; version: number }) => [p.environment, p.version]).sort()).toEqual([['production', 1], ['staging', 1]]);

    await as.author.put(`/entries/${e.id}`, { fields: { title: 'Mug (draft change)', price: 6 }, version: 1 }).expect(200);
    const live = await collections().publishedEntries.findOne({ environment: 'production' });
    expect(live).toMatchObject({ title: 'Mug', entryVersion: 1, fields: { title: 'Mug', price: 5 } });

    const list = await as.author.get('/entries');
    expect(list.body.items[0].publishedIn.sort()).toEqual(['production', 'staging']);
  });

  it('needs the publish permission: authors their own entries, publishers anyone\'s', async () => {
    const { as } = await setup();
    const mine = await entry(as.contributor, { title: 'Mug', price: 5 });
    expect((await as.contributor.post(`/entries/${mine.id}/publish`, { environments: ['production'], version: 1 })).status).toBe(403);
    expect((await as.author.post(`/entries/${mine.id}/publish`, { environments: ['production'], version: 1 })).status).toBe(403);
    expect((await as.publisher.post(`/entries/${mine.id}/publish`, { environments: ['production'], version: 1 })).status).toBe(200);
    expect((await as.author.post(`/entries/${mine.id}/unpublish`, { environments: ['production'] })).status).toBe(403);
    expect((await as.publisher.post(`/entries/${mine.id}/unpublish`, { environments: ['production'] })).body.published).toEqual([]);
  });

  it('needs a complete entry, the current version and existing environments', async () => {
    const { as } = await setup();
    const e = await entry(as.author, { title: 'Draft only' });
    const incomplete = await as.author.post(`/entries/${e.id}/publish`, { environments: ['production'], version: 1 });
    expect(incomplete.status).toBe(400);
    expect(incomplete.body.details).toEqual({ code: 'invalid_entry', errors: { price: 'Required' } });

    await as.author.put(`/entries/${e.id}`, { fields: { title: 'Done', price: 1 }, version: 1 }).expect(200);
    expect((await as.author.post(`/entries/${e.id}/publish`, { environments: ['production'], version: 1 })).status).toBe(409);
    expect((await as.author.post(`/entries/${e.id}/publish`, { environments: ['moon'], version: 2 })).status).toBe(400);
  });

  it('removes the published copies when the entry is deleted, and counts them in breaking-change warnings', async () => {
    const { as } = await setup();
    const e = await entry(as.owner, { title: 'Mug', price: 5 });
    await as.owner.post(`/entries/${e.id}/publish`, { environments: ['production'], version: 1 }).expect(200);

    const res = await as.owner.put('/content-types/product', { title: 'Product', titleField: 'title', schema: schema.slice(0, 1), version: 1 });
    expect(res.body.details).toMatchObject({ code: 'breaking_changes', entryCount: 1, publishedCount: 1 });

    await as.owner.del(`/entries/${e.id}`).expect(204);
    expect(await collections().publishedEntries.countDocuments({})).toBe(0);
  });
});

describe('delivery tokens', () => {
  it('are shown once and stored only as a hash', async () => {
    const { as } = await setup();
    const t = await token(as.owner);
    expect(t).toMatch(/^gdt_[A-Za-z0-9_-]{43}$/);
    const list = (await as.owner.get('/tokens')).body;
    expect(list).toEqual([expect.objectContaining({ name: 'Website', environment: 'production', display: `${t.slice(0, 12)}…` })]);
    expect(JSON.stringify(list)).not.toContain(t);
    expect(JSON.stringify(await collections().deliveryTokens.findOne({}))).not.toContain(t);
    expect((await as.publisher.get('/tokens')).status).toBe(403);
  });

  it('stop working when revoked or expired', async () => {
    const { as } = await setup();
    const t = await token(as.owner);
    const { id } = (await as.owner.get('/tokens')).body[0];
    await as.owner.del(`/tokens/${id}`).expect(204);
    expect((await delivery(t).get('/content-types')).status).toBe(401);

    const t2 = await token(as.owner);
    await collections().deliveryTokens.updateOne({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await delivery(t2).get('/content-types')).body.error).toMatch(/expired/);
  });
});

describe('the Delivery API', () => {
  async function published() {
    const ctx = await setup();
    const { as } = ctx;
    const mug = await entry(as.owner, { title: 'Mug', price: 5, tags: ['kitchen'] });
    const lamp = await entry(as.owner, { title: 'Lamp', price: 40, tags: ['light', 'home'] });
    await entry(as.owner, { title: 'Unpublished draft', price: 1 });
    await as.owner.post(`/entries/${mug.id}/publish`, { environments: ['production'], version: 1 }).expect(200);
    await as.owner.post(`/entries/${lamp.id}/publish`, { environments: ['production', 'staging'], version: 1 }).expect(200);
    return { ...ctx, mug, lamp, token: await token(as.owner) };
  }

  it('needs a valid token', async () => {
    expect((await api().get('/v1/delivery/content-types')).status).toBe(401);
    const res = await delivery('gdt_nope').get('/content-types');
    expect(res.status).toBe(401);
    expect(res.headers['www-authenticate']).toBe('Bearer');
  });

  it('returns only what is published in the token\'s environment', async () => {
    const { token: t, as } = await published();
    const res = await delivery(t).get('/content-types/product/entries?count=true');
    expect(res.status).toBe(200);
    expect(res.body.count).toBe(2);
    expect(res.body.entries.map((e: { title: string }) => e.title).sort()).toEqual(['Lamp', 'Mug']);
    expect(res.body.entries[0]).toEqual({
      id: expect.any(String), contentType: 'product', title: expect.any(String), version: 1, publishedAt: expect.any(String),
      locale: 'en-us', fields: expect.any(Object),
    });

    const staging = await token(as.owner, 'staging');
    expect((await delivery(staging).get('/content-types/product/entries')).body.entries.map((e: { title: string }) => e.title)).toEqual(['Lamp']);
  });

  it('filters and orders with the restricted query language', async () => {
    const { token: t } = await published();
    const q = (where: object, order = '') =>
      delivery(t).get(`/content-types/product/entries?where=${encodeURIComponent(JSON.stringify(where))}${order && `&order=${order}`}`);

    expect((await q({ price: { $gt: 10 } })).body.entries.map((e: { title: string }) => e.title)).toEqual(['Lamp']);
    expect((await q({ tags: 'home' })).body.entries).toHaveLength(1);
    expect((await q({ title: { $contains: 'UG' } })).body.entries.map((e: { title: string }) => e.title)).toEqual(['Mug']);
    expect((await q({}, 'price')).body.entries.map((e: { title: string }) => e.title)).toEqual(['Mug', 'Lamp']);

    const bad = await q({ price: { $where: '1' } });
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({ error: expect.stringMatching(/Unknown operator/), details: { code: 'invalid_query' } });
    expect((await q({ projectId: { $ne: null } })).status).toBe(400);
  });

  it('serves single entries and content types, with CORS and ETags', async () => {
    const { token: t, mug } = await published();
    const one = await delivery(t).get(`/content-types/product/entries/${mug.id}`).set('Origin', 'https://shop.example.com');
    expect(one.body.entry).toMatchObject({ title: 'Mug', fields: { price: 5 } });
    expect(one.headers['access-control-allow-origin']).toBe('*');
    expect(one.headers['cache-control']).toBe('no-cache');

    const again = await delivery(t).get(`/content-types/product/entries/${mug.id}`).set('If-None-Match', one.headers.etag);
    expect(again.status).toBe(304);

    const types = await delivery(t).get('/content-types');
    expect(types.body.contentTypes).toEqual([expect.objectContaining({ uid: 'product', titleField: 'title', schema })]);
    expect((await delivery(t).get('/content-types/nope/entries')).status).toBe(404);
    expect((await delivery(t).get('/nothing-here')).body).toEqual({ error: 'Endpoint not found' });
  });

  it('keeps each token inside its own project', async () => {
    const { token: t } = await published();
    const other = await setup();
    const e = await entry(other.as.owner, { title: 'Secret', price: 1 });
    await other.as.owner.post(`/entries/${e.id}/publish`, { environments: ['production'], version: 1 }).expect(200);
    expect((await delivery(t).get(`/content-types/product/entries/${e.id}`)).status).toBe(404);
    expect((await delivery(t).get('/content-types/product/entries')).body.entries).toHaveLength(2);
  });

  it('rate-limits each token', async () => {
    const { token: t } = await published();
    process.env.DELIVERY_RATE_LIMIT = '3';
    try {
      for (let i = 0; i < 3; i++) await delivery(t).get('/content-types').expect(200);
      const limited = await delivery(t).get('/content-types');
      expect(limited.status).toBe(429);
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    } finally {
      delete process.env.DELIVERY_RATE_LIMIT;
    }
  });

  it('renders the published version, never the draft', async () => {
    const { token: t, mug, as } = await published();
    await as.owner.put(`/entries/${mug.id}`, { fields: { title: 'Mug v2 (draft)', price: 5 }, version: 1 }).expect(200);

    const queued = await delivery(t).post(`/content-types/product/entries/${mug.id}/render`, { format: 'pdf' });
    expect(queued.status).toBe(202);
    await runDueJobs();
    const status = await delivery(t).get(queued.body.render.statusUrl.replace('/v1/delivery', ''));
    expect(status.body.render).toMatchObject({ status: 'done', format: 'pdf', fileUrl: expect.any(String) });

    const file = await delivery(t).get(status.body.render.fileUrl.replace('/v1/delivery', ''));
    expect(file.headers['content-type']).toBe('application/pdf');
    expect(file.body.toString()).toContain('Mug');
    expect(file.body.toString()).not.toContain('draft');

    // Another token can't see it.
    const other = await token(as.owner);
    expect((await delivery(other).get(status.body.render.statusUrl.replace('/v1/delivery', ''))).status).toBe(404);
  });
});

describe('webhooks', () => {
  let receiver: Server;
  let url: string;
  const received: { headers: IncomingMessage['headers']; body: string }[] = [];
  let failNext = 0;

  beforeAll(async () => {
    receiver = createServer((req, res) => {
      let body = '';
      req.on('data', c => (body += c));
      req.on('end', () => {
        received.push({ headers: req.headers, body });
        res.statusCode = failNext-- > 0 ? 500 : 204;
        res.end();
      });
    });
    await new Promise<void>(r => receiver.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/hook`;
  });
  afterAll(() => new Promise<void>(r => receiver.close(() => r())));
  beforeEach(() => { received.length = 0; failNext = 0; process.env.WEBHOOK_ALLOW_PRIVATE_URLS = 'true'; });
  afterEach(() => { delete process.env.WEBHOOK_ALLOW_PRIVATE_URLS; });

  it('refuses URLs that point at the internal network', () => {
    delete process.env.WEBHOOK_ALLOW_PRIVATE_URLS;
    expect(webhookUrlProblem('http://127.0.0.1/x')).toMatch(/public address/);
    expect(webhookUrlProblem('http://localhost:3001/x')).toMatch(/public address/);
    expect(webhookUrlProblem('http://[::ffff:10.0.0.1]/x')).toMatch(/public address/);
    expect(webhookUrlProblem('http://169.254.169.254/latest/meta-data')).toMatch(/public address/);
    expect(webhookUrlProblem('ftp://example.com/x')).toMatch(/http/);
    expect(webhookUrlProblem('https://user:pw@example.com/x')).toMatch(/credentials/);
    expect(webhookUrlProblem('https://hooks.example.com/opencms')).toBeNull();
    expect(isPrivateAddress('192.168.1.10')).toBe(true);
    expect(isPrivateAddress('fd00::1')).toBe(true);
    expect(isPrivateAddress('93.184.216.34')).toBe(false);
  });

  it('sends signed events for publishing, and shows the secret only once', async () => {
    const { as } = await setup();
    const created = await as.owner.post('/webhooks', { name: 'Site', url, events: ['entry.published', 'entry.unpublished'], environments: ['production'] });
    expect(created.status).toBe(201);
    const { secret, id } = created.body;
    expect(secret).toMatch(/^whsec_/);
    expect(JSON.stringify((await as.owner.get('/webhooks')).body)).not.toContain(secret);

    const e = await entry(as.owner, { title: 'Mug', price: 5 });
    await as.owner.post(`/entries/${e.id}/publish`, { environments: ['staging', 'production'], version: 1 }).expect(200);
    await runDueJobs();

    // Only production: the webhook is limited to it.
    expect(received).toHaveLength(1);
    const { headers, body } = received[0]!;
    const payload = JSON.parse(body);
    expect(payload).toMatchObject({ event: 'entry.published', data: { environment: 'production', entry: { title: 'Mug', fields: { price: 5 } } } });
    const [, t, v1] = String(headers['x-opencms-signature']).match(/^t=(\d+),v1=([0-9a-f]{64})$/)!;
    expect(v1).toBe(signPayload(secret, Number(t), body));
    expect(headers['x-opencms-event']).toBe('entry.published');

    const deliveries = (await as.owner.get(`/webhooks/${id}/deliveries`)).body;
    expect(deliveries).toEqual([expect.objectContaining({ event: 'entry.published', status: 'succeeded', responseStatus: 204, attempts: 1 })]);
  });

  it('sends an unpublished event for each environment an entry leaves when it goes to the Trash', async () => {
    const { as } = await setup();
    await as.owner.post('/webhooks', { name: 'Site', url, events: ['entry.unpublished', 'entry.deleted'] }).expect(201);
    const e = await entry(as.owner, { title: 'Mug', price: 5 });
    await as.owner.post(`/entries/${e.id}/publish`, { environments: ['staging', 'production'], version: 1 }).expect(200);

    await as.owner.del(`/entries/${e.id}`).expect(204);
    await runDueJobs();
    const events = received.map(r => JSON.parse(r.body) as { event: string; data: { environment?: string } });
    expect(events.map(p => `${p.event} ${p.data.environment}`).sort()).toEqual(['entry.unpublished production', 'entry.unpublished staging']);

    received.length = 0;
    await as.owner.del(`/trash/${e.id}`).expect(204);
    await runDueJobs();
    expect(received.map(r => JSON.parse(r.body).event)).toEqual(['entry.deleted']);
  });

  it('retries failed deliveries with backoff', async () => {
    const { as } = await setup();
    const { id } = (await as.owner.post('/webhooks', { name: 'Site', url, events: ['entry.deleted'] })).body;
    failNext = 1;
    const e = await entry(as.owner, { title: 'Mug', price: 5 });
    await as.owner.del(`/entries/${e.id}`).expect(204);
    await as.owner.del(`/trash/${e.id}`).expect(204);   // deleted for good

    await runDueJobs();
    expect((await as.owner.get(`/webhooks/${id}/deliveries`)).body[0]).toMatchObject({ status: 'pending', attempts: 1, responseStatus: 500 });
    await collections().jobs.updateMany({}, { $set: { runAt: new Date(0) } });   // skip the wait
    await runDueJobs();
    expect((await as.owner.get(`/webhooks/${id}/deliveries`)).body[0]).toMatchObject({ status: 'succeeded', attempts: 2 });
    expect(received).toHaveLength(2);
  });

  it('can be tested, disabled and needs webhooks.manage', async () => {
    const { as } = await setup();
    expect((await as.publisher.post('/webhooks', { name: 'x', url, events: ['entry.published'] })).status).toBe(403);
    const hook = (await as.owner.post('/webhooks', { name: 'Site', url, events: ['entry.published'] })).body;
    await as.owner.post(`/webhooks/${hook.id}/test`).expect(202);
    await runDueJobs();
    expect(JSON.parse(received[0]!.body)).toMatchObject({ event: 'ping' });

    await as.owner.put(`/webhooks/${hook.id}`, { ...hook, enabled: false }).expect(200);
    const e = await entry(as.owner, { title: 'Mug', price: 5 });
    await as.owner.post(`/entries/${e.id}/publish`, { environments: ['production'], version: 1 }).expect(200);
    await runDueJobs();
    expect(received).toHaveLength(1);
  });
});