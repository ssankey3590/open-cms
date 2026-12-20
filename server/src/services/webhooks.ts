// Webhooks (docs/design.md §8): events are POSTed as signed JSON by the job worker,
// retried with backoff, and every delivery is logged.
//
// Webhook URLs come from users and are fetched by the server, so a URL must not reach
// the internal network (MongoDB, Garage, cloud metadata …): every address the host name
// resolves to is checked, the connection goes to that checked address, and redirects
// aren't followed. WEBHOOK_ALLOW_PRIVATE_URLS=true lifts this for local development.
import { createHmac, randomBytes } from 'node:crypto';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { ObjectId } from 'mongodb';
import { RESERVED_WEBHOOK_HEADERS, type WebhookEvent } from '@opencms/shared';
import { collections } from '../db/mongo';
import { forProject } from '../db/projectScope';
import type { WebhookDeliveryDoc } from '../db/schema';
import { notFound } from '../http/errors';
import { enqueueJob, registerJob } from './jobs';

const TIMEOUT_MS = 10_000;
const MAX_ATTEMPTS = 5;

const blocked = new net.BlockList();
for (const [net4, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(net4, bits, 'ipv4');
for (const [net6, bits] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) blocked.addSubnet(net6, bits, 'ipv6');

const allowPrivate = () => process.env.WEBHOOK_ALLOW_PRIVATE_URLS === 'true';

export function isPrivateAddress(ip: string): boolean {
  // IPv4-mapped (::ffff:10.0.0.1) and NAT64 (64:ff9b::a00:1) addresses embed an IPv4 one.
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)?.[1];
  if (mapped) return isPrivateAddress(mapped);
  const family = net.isIP(ip);
  if (family === 0) return true;
  return blocked.check(ip, family === 4 ? 'ipv4' : 'ipv6');
}

// A dns.lookup that refuses private addresses (http.request calls it for host names).
export const safeLookup: net.LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, '', 4);
    const list = addresses as dns.LookupAddress[];
    if (!allowPrivate() && list.some(a => isPrivateAddress(a.address))) {
      return callback(Object.assign(new Error(`${hostname} resolves to a private address`), { code: 'EPRIVATE' }), '', 4);
    }
    if ((options as dns.LookupOptions).all) return (callback as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, list);
    callback(null, list[0]!.address, list[0]!.family);
  });
};

// A problem with the URL itself, for 400 responses: scheme, credentials, literal private IPs.
export function webhookUrlProblem(raw: string): string | null {
  let url: URL;
  try { url = new URL(raw); } catch { return 'Enter a full URL, starting with https://'; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'Use an http:// or https:// URL';
  if (url.username || url.password) return 'Don’t put credentials in the URL';
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!allowPrivate() && (host === 'localhost' || host.endsWith('.localhost') || (net.isIP(host) && isPrivateAddress(host)))) {
    return 'The URL must point to a public address';
  }
  return null;
}

export function signPayload(secret: string, timestamp: number, body: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

export const newWebhookSecret = () => `whsec_${randomBytes(24).toString('base64url')}`;

export interface SendResult { status?: number; error?: string; durationMs: number }

export function assertSafeUrl(rawUrl: string): void {
  const problem = webhookUrlProblem(rawUrl);
  if (problem) throw new Error(problem);
}

export function safePostJson(rawUrl: string, body: string, headers: Record<string, string> = {}): Promise<SendResult> {
  return send(rawUrl, body, headers);
}

function safeCustomHeaders(custom?: Record<string, string>): Record<string, string> {
  if (!custom) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(custom)) {
    if (!RESERVED_WEBHOOK_HEADERS.has(k.toLowerCase())) out[k] = v;
  }
  return out;
}

function send(rawUrl: string, body: string, headers: Record<string, string>, customHeaders?: Record<string, string>): Promise<SendResult> {
  const started = Date.now();
  const problem = webhookUrlProblem(rawUrl);
  if (problem) return Promise.resolve({ error: problem, durationMs: 0 });
  const url = new URL(rawUrl);
  const client = url.protocol === 'https:' ? https : http;
  return new Promise(resolve => {
    const req = client.request(url, {
      method: 'POST',
      // Custom headers first so OpenCMS transport and signature headers always take precedence.
      headers: {
        ...safeCustomHeaders(customHeaders),
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        'User-Agent': 'OpenCMS-Webhooks',
        ...headers,
      },
      lookup: safeLookup,
      timeout: TIMEOUT_MS,
    }, res => {
      res.resume();   // the response body isn't needed
      res.on('end', () => resolve({ status: res.statusCode, durationMs: Date.now() - started }));
      res.on('error', () => resolve({ status: res.statusCode, durationMs: Date.now() - started }));
    });
    req.on('timeout', () => req.destroy(new Error(`No response within ${TIMEOUT_MS / 1000} s`)));
    req.on('error', err => resolve({ error: err.message, durationMs: Date.now() - started }));
    req.end(body);
  });
}

function entryContentTypeOf(data: Record<string, unknown>): string | undefined {
  if (typeof data.contentType === 'string') return data.contentType;
  const entry = data.entry;
  if (entry && typeof entry === 'object' && typeof (entry as { contentType?: unknown }).contentType === 'string') {
    return (entry as { contentType: string }).contentType;
  }
  return undefined;
}

// Queues `event` for every enabled webhook of the project that subscribes to it (and,
// for environment events, to that environment; for entry.* events, to that content type).
// Call after the change has committed.
export async function emitEvent(projectId: ObjectId, event: WebhookEvent, data: Record<string, unknown>, environment?: string) {
  const repos = forProject(projectId);
  const hooks = await repos.webhooks.find({ enabled: true, events: event }).toArray();
  const entryContentType = event.startsWith('entry.') ? entryContentTypeOf(data) : undefined;
  for (const hook of hooks) {
    if (environment && hook.environments.length && !hook.environments.includes(environment)) continue;
    if (event.startsWith('entry.') && hook.contentTypes?.length) {
      if (!entryContentType || !hook.contentTypes.includes(entryContentType)) continue;
    }
    await queueDelivery(projectId, hook._id, event, { ...data, ...(environment && { environment }) });
  }
  if (event === 'entry.published' || event === 'entry.unpublished') {
    const { dispatchNotificationChannels } = await import('./outboundNotifications.js');
    const title = typeof data.title === 'string' && data.title ? data.title : 'Entry';
    const verb = event === 'entry.published' ? 'published to' : 'unpublished from';
    const text = `“${title}” was ${verb} ${environment ?? 'an environment'}.`;
    const proj = await collections().projects.findOne({ _id: projectId }, { projection: { name: 1 } });
    await dispatchNotificationChannels(projectId, event, title, text, proj?.name);
  }
}

export async function queueDelivery(projectId: ObjectId, webhookId: ObjectId, event: WebhookDeliveryDoc['event'], data: Record<string, unknown>) {
  const _id = new ObjectId();
  const createdAt = new Date();
  await forProject(projectId).webhookDeliveries.insertOne({
    _id, webhookId, event, status: 'pending', attempts: 0, createdAt,
    payload: { id: _id.toHexString(), event, createdAt: createdAt.toISOString(), projectId: projectId.toHexString(), data },
  });
  await enqueueJob('webhook', { projectId: projectId.toHexString(), deliveryId: _id.toHexString() }, undefined, MAX_ATTEMPTS);
  return _id;
}

export async function retryDelivery(projectId: ObjectId, webhookId: ObjectId, deliveryId: ObjectId): Promise<WebhookDeliveryDoc> {
  const repos = forProject(projectId);
  const existing = await repos.webhookDeliveries.findOne({ _id: deliveryId, webhookId });
  if (!existing) throw notFound('Delivery not found');
  const rawData = (existing.payload as { data?: unknown }).data;
  const data = rawData && typeof rawData === 'object' && !Array.isArray(rawData) ? rawData as Record<string, unknown> : {};
  const newId = await queueDelivery(projectId, webhookId, existing.event, data);
  return (await repos.webhookDeliveries.findOne({ _id: newId }))!;
}

registerJob('webhook', {
  run: async payload => {
    const projectId = new ObjectId(String(payload.projectId));
    const repos = forProject(projectId);
    const delivery = await repos.webhookDeliveries.findOne({ _id: new ObjectId(String(payload.deliveryId)) });
    if (!delivery || delivery.status !== 'pending') return;
    const hook = await repos.webhooks.findOne({ _id: delivery.webhookId });
    if (!hook || !hook.enabled) {
      await repos.webhookDeliveries.updateOne({ _id: delivery._id }, { $set: { status: 'failed', error: 'The webhook was removed or disabled' } });
      return;
    }

    const body = JSON.stringify(delivery.payload);
    const timestamp = Math.floor(Date.now() / 1000);
    const result = await send(hook.url, body, {
      'X-OpenCMS-Event': delivery.event,
      'X-OpenCMS-Delivery': delivery._id.toHexString(),
      'X-OpenCMS-Signature': `t=${timestamp},v1=${signPayload(hook.secret, timestamp, body)}`,
    }, hook.headers);
    const ok = result.status !== undefined && result.status >= 200 && result.status < 300;
    await repos.webhookDeliveries.updateOne({ _id: delivery._id }, {
      $set: {
        ...(ok && { status: 'succeeded' }),
        ...(result.status !== undefined && { responseStatus: result.status }),
        durationMs: result.durationMs,
        lastAttemptAt: new Date(),
        ...(result.error || !ok ? { error: result.error ?? `HTTP ${result.status}` } : {}),
      },
      ...(ok && { $unset: { error: '' } }),
      $inc: { attempts: 1 },
    });
    if (!ok) throw new Error(result.error ?? `HTTP ${result.status}`);
  },
  failed: async payload => {
    await collections().webhookDeliveries.updateOne({ _id: new ObjectId(String(payload.deliveryId)) }, { $set: { status: 'failed' } });
  },
});