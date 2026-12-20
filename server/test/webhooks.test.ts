import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WEBHOOK_HEADER_MASK, type FieldDef } from '@opencms/shared';
import { runDueJobs } from '../src/services/jobs';
import { memoryStore, setStore } from '../src/services/storage';
import { signPayload } from '../src/services/webhooks';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
];

interface Recorded { headers: IncomingHttpHeaders; body: string }

let receiver: Server;
let receiverUrl: string;
let recorded: Recorded[] = [];
let failNext = 0;

beforeAll(async () => {
  process.env.WEBHOOK_ALLOW_PRIVATE_URLS = 'true';
  receiver = createServer((req, res) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      recorded.push({ headers: req.headers, body });
      res.statusCode = failNext-- > 0 ? 500 : 204;
      res.end();
    });
  });
  await new Promise<void>(resolve => receiver.listen(0, '127.0.0.1', resolve));
  receiverUrl = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/hook`;
});

afterAll(async () => {
  await new Promise(resolve => receiver.close(resolve));
});

beforeEach(() => {
  setStore(memoryStore());
  recorded = [];
  failNext = 0;
});

afterEach(() => {
  setStore(null);
});

async function setup() {
  const owner = await createUser();
  const team = await createTeam();
  const project = await createProject(team._id, [[owner, 'owner']]);
  const base = `/api/projects/${project._id}`;
  const cookie = await cookieFor(owner);
  const as = {
    get: (path: string) => api().get(base + path).set('Cookie', cookie),
    post: (path: string, body: object = {}) => api().post(base + path).set('Cookie', cookie).send(body),
    put: (path: string, body: object) => api().put(base + path).set('Cookie', cookie).send(body),
    patch: (path: string, body: object) => api().patch(base + path).set('Cookie', cookie).send(body),
    del: (path: string) => api().delete(base + path).set('Cookie', cookie),
    upload: (path: string, data: Buffer, contentType: string, filename: string) =>
      api().post(base + path).set('Cookie', cookie).set('Content-Type', contentType).set('X-Filename', encodeURIComponent(filename)).send(data),
    replaceFile: (path: string, data: Buffer, contentType: string, filename: string) =>
      api().put(base + path).set('Cookie', cookie).set('Content-Type', contentType).set('X-Filename', encodeURIComponent(filename)).send(data),
  };
  await as.post('/content-types', { title: 'Article', schema }).expect(201);
  await as.post('/content-types', { title: 'Product', schema }).expect(201);
  return { as, project };
}

describe('webhook enhancements', () => {
  it('filters entry.* events by contentTypes and leaves non-entry events unaffected', async () => {
    const { as } = await setup();
    await as.post('/webhooks', {
      name: 'Articles only',
      url: receiverUrl,
      events: ['entry.published', 'asset.uploaded'],
      contentTypes: ['article'],
    }).expect(201);

    const art = await as.post('/entries', { contentType: 'article', fields: { title: 'News' } }).expect(201);
    const prod = await as.post('/entries', { contentType: 'product', fields: { title: 'Mug' } }).expect(201);

    await as.post(`/entries/${prod.body.id}/publish`, { environments: ['production'], version: 1 }).expect(200);
    await runDueJobs();
    expect(recorded).toHaveLength(0);

    await as.post(`/entries/${art.body.id}/publish`, { environments: ['production'], version: 1 }).expect(200);
    await runDueJobs();
    expect(recorded).toHaveLength(1);
    expect(JSON.parse(recorded[0]!.body).data.entry.contentType).toBe('article');

    // asset.uploaded still fires even when contentTypes is restricted to ['article']
    await as.upload('/assets', PNG_1X1, 'image/png', 'pixel.png').expect(201);
    await runDueJobs();
    expect(recorded).toHaveLength(2);
    expect(JSON.parse(recorded[1]!.body).event).toBe('asset.uploaded');
  });

  it('validates contentTypes exist and removes deleted contentTypes from webhooks', async () => {
    const { as } = await setup();
    await as.post('/webhooks', {
      name: 'Bad CT',
      url: receiverUrl,
      events: ['entry.published'],
      contentTypes: ['nonexistent'],
    }).expect(400);

    const hook = await as.post('/webhooks', {
      name: 'Filtered',
      url: receiverUrl,
      events: ['entry.published'],
      contentTypes: ['article', 'product'],
    }).expect(201);
    expect(hook.body.contentTypes).toEqual(['article', 'product']);

    await as.del('/content-types/product').expect(204);
    const list = await as.get('/webhooks').expect(200);
    expect(list.body[0].contentTypes).toEqual(['article']);
  });

  it('sends custom headers, masks sensitive values in DTO, preserves masked values on PATCH/PUT, and rejects reserved headers', async () => {
    const { as } = await setup();
    await as.post('/webhooks', {
      name: 'Spoof',
      url: receiverUrl,
      events: ['entry.published'],
      headers: { 'X-OpenCMS-Signature': 'fake' },
    }).expect(400);

    await as.post('/webhooks', {
      name: 'Inject',
      url: receiverUrl,
      events: ['entry.published'],
      headers: { 'X-Test': 'ok\r\nEvil: 1' },
    }).expect(400);

    const created = await as.post('/webhooks', {
      name: 'Vercel Deploy',
      url: receiverUrl,
      events: ['entry.published'],
      headers: { Authorization: 'Bearer top-secret', 'X-Source': 'opencms' },
    }).expect(201);
    expect(created.body.headers).toEqual({
      Authorization: WEBHOOK_HEADER_MASK,
      'X-Source': 'opencms',
    });

    // PATCH updating only name keeps the real Authorization header intact
    const patched = await as.patch(`/webhooks/${created.body.id}`, {
      name: 'Vercel Production',
      headers: { Authorization: WEBHOOK_HEADER_MASK, 'X-Source': 'opencms-prod' },
    }).expect(200);
    expect(patched.body.name).toBe('Vercel Production');
    expect(patched.body.headers).toEqual({
      Authorization: WEBHOOK_HEADER_MASK,
      'X-Source': 'opencms-prod',
    });

    await as.post(`/webhooks/${created.body.id}/test`).expect(202);
    await runDueJobs();
    expect(recorded).toHaveLength(1);
    expect(recorded[0]!.headers.authorization).toBe('Bearer top-secret');
    expect(recorded[0]!.headers['x-source']).toBe('opencms-prod');
    // OpenCMS signature header is still valid and not spoofed
    const sig = String(recorded[0]!.headers['x-opencms-signature']);
    const [, t, v1] = sig.match(/^t=(\d+),v1=([0-9a-f]{64})$/)!;
    expect(signPayload(created.body.secret, Number(t), recorded[0]!.body)).toBe(v1);
  });

  it('retries a past delivery with POST /webhooks/:id/deliveries/:deliveryId/retry', async () => {
    const { as } = await setup();
    const hook = await as.post('/webhooks', {
      name: 'Retryable',
      url: receiverUrl,
      events: ['entry.published'],
      headers: { 'X-Retry-Test': 'yes' },
    }).expect(201);

    failNext = 1;
    await as.post(`/webhooks/${hook.body.id}/test`).expect(202);
    await runDueJobs();
    expect(recorded).toHaveLength(1);

    const before = await as.get(`/webhooks/${hook.body.id}/deliveries`).expect(200);
    expect(before.body).toHaveLength(1);
    const originalId = before.body[0].id;

    // 404 for unknown delivery id
    await as.post(`/webhooks/${hook.body.id}/deliveries/000000000000000000000000/retry`).expect(404);

    // Retry queues a fresh delivery with the same event & data
    const retried = await as.post(`/webhooks/${hook.body.id}/deliveries/${originalId}/retry`).expect(202);
    expect(retried.body.id).not.toBe(originalId);
    expect(retried.body.event).toBe('ping');
    expect(retried.body.status).toBe('pending');

    await runDueJobs();
    expect(recorded).toHaveLength(2);
    expect(recorded[1]!.headers['x-retry-test']).toBe('yes');
    expect(JSON.parse(recorded[1]!.body).data).toEqual({ message: 'A test from OpenCMS' });

    const after = await as.get(`/webhooks/${hook.body.id}/deliveries`).expect(200);
    expect(after.body).toHaveLength(2);
    expect(after.body[0].status).toBe('succeeded');
  });

  it('emits asset.uploaded, asset.updated, and asset.deleted webhook events', async () => {
    const { as } = await setup();
    await as.post('/webhooks', {
      name: 'Asset hook',
      url: receiverUrl,
      events: ['asset.uploaded', 'asset.updated', 'asset.deleted'],
    }).expect(201);

    const uploaded = await as.upload('/assets', PNG_1X1, 'image/png', 'logo.png').expect(201);
    await runDueJobs();
    expect(recorded).toHaveLength(1);
    expect(JSON.parse(recorded[0]!.body)).toMatchObject({
      event: 'asset.uploaded',
      data: { assetId: uploaded.body.id, filename: 'logo.png', kind: 'image', contentType: 'image/png', version: 1 },
    });

    await as.patch(`/assets/${uploaded.body.id}`, { title: 'Brand Logo', alt: 'Logo' }).expect(200);
    await runDueJobs();
    expect(recorded).toHaveLength(2);
    expect(JSON.parse(recorded[1]!.body)).toMatchObject({
      event: 'asset.updated',
      data: { assetId: uploaded.body.id, filename: 'logo.png', kind: 'image', contentType: 'image/png', version: 1 },
    });

    await as.replaceFile(`/assets/${uploaded.body.id}/file`, PNG_1X1, 'image/png', 'logo-v2.png').expect(200);
    await runDueJobs();
    expect(recorded).toHaveLength(3);
    expect(JSON.parse(recorded[2]!.body)).toMatchObject({
      event: 'asset.updated',
      data: { assetId: uploaded.body.id, filename: 'logo-v2.png', kind: 'image', contentType: 'image/png', version: 2 },
    });

    await as.del(`/assets/${uploaded.body.id}`).expect(204);
    await runDueJobs();
    expect(recorded).toHaveLength(4);
    expect(JSON.parse(recorded[3]!.body)).toMatchObject({
      event: 'asset.deleted',
      data: { assetId: uploaded.body.id, filename: 'logo-v2.png', kind: 'image', contentType: 'image/png', version: 2 },
    });
  });

  it('emits release.released webhook event scoped to the release environment', async () => {
    const { as } = await setup();
    await as.post('/webhooks', {
      name: 'Production releases',
      url: receiverUrl,
      events: ['release.released'],
      environments: ['production'],
    }).expect(201);

    const art = await as.post('/entries', { contentType: 'article', fields: { title: 'Launch post' } }).expect(201);

    const stagingRel = await as.post('/releases', { name: 'Staging drop', environment: 'staging' }).expect(201);
    await as.post(`/releases/${stagingRel.body.id}/items`, { entryIds: [art.body.id], action: 'publish' }).expect(200);
    await as.post(`/releases/${stagingRel.body.id}/release`).expect(200);
    await runDueJobs();
    expect(recorded).toHaveLength(0);

    const prodRel = await as.post('/releases', { name: 'Spring launch', environment: 'production' }).expect(201);
    await as.post(`/releases/${prodRel.body.id}/items`, { entryIds: [art.body.id], action: 'publish' }).expect(200);
    await as.post(`/releases/${prodRel.body.id}/release`).expect(200);
    await runDueJobs();
    expect(recorded).toHaveLength(1);
    expect(JSON.parse(recorded[0]!.body)).toMatchObject({
      event: 'release.released',
      data: { releaseId: prodRel.body.id, name: 'Spring launch', environment: 'production', entries: 1 },
    });
  });
});
