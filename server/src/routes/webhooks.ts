import { Router, type Request, type Response } from 'express';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { WEBHOOK_EVENTS, WEBHOOK_HEADER_MASK, maskWebhookHeaders, webhookHeadersProblem } from '@opencms/shared';
import { withTransaction } from '../db/mongo';
import { forProject } from '../db/projectScope';
import type { WebhookDeliveryDoc, WebhookDoc } from '../db/schema';
import { badRequest, notFound } from '../http/errors';
import { parseBody, parseId } from '../http/validate';
import { requirePermission } from '../middleware/access';
import { recordAudit, target } from '../services/audit';
import { checkEnvironments } from '../services/publishing';
import { newWebhookSecret, queueDelivery, retryDelivery, webhookUrlProblem } from '../services/webhooks';

// Mounted at /api/projects/:projectId/webhooks (after loadProject).
const router = Router({ mergeParams: true });
router.use(requirePermission('webhooks.manage'));

// The secret is only in the response that creates (or rotates) it. Sensitive custom header
// values are masked so secrets like Authorization tokens are not leaked on reads.
const webhookDto = (w: WebhookDoc) => ({
  id: w._id.toHexString(),
  name: w.name,
  url: w.url,
  events: w.events,
  environments: w.environments,
  contentTypes: w.contentTypes ?? [],
  headers: maskWebhookHeaders(w.headers ?? {}),
  enabled: w.enabled,
  createdAt: w.createdAt,
  updatedAt: w.updatedAt,
});

const deliveryDto = (d: WebhookDeliveryDoc) => ({
  id: d._id.toHexString(), event: d.event, status: d.status, attempts: d.attempts,
  ...(d.responseStatus !== undefined && { responseStatus: d.responseStatus }),
  ...(d.error && { error: d.error }),
  ...(d.durationMs !== undefined && { durationMs: d.durationMs }),
  createdAt: d.createdAt, ...(d.lastAttemptAt && { lastAttemptAt: d.lastAttemptAt }),
});

const body = z.object({
  name: z.string().trim().min(1).max(80),
  url: z.string().trim().max(2000),
  events: z.array(z.enum(WEBHOOK_EVENTS)).min(1, 'Choose at least one event'),
  environments: z.array(z.string()).max(20).default([]),
  contentTypes: z.array(z.string().trim().min(1).max(64)).max(50).default([]),
  headers: z.record(z.string(), z.string()).default({}),
  enabled: z.boolean().default(true),
});

const patchBody = body.partial();

function resolveMaskedHeaders(incoming: Record<string, string>, existing?: Record<string, string>): Record<string, string> {
  if (!existing) return incoming;
  const existingByLower = new Map(Object.entries(existing).map(([k, v]) => [k.toLowerCase(), v]));
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(incoming)) {
    const prev = existingByLower.get(k.toLowerCase());
    out[k] = v === WEBHOOK_HEADER_MASK && prev !== undefined ? prev : v;
  }
  return out;
}

async function checkContentTypes(repos: ReturnType<typeof forProject>, uids: string[]): Promise<string[]> {
  const unique = [...new Set(uids)];
  if (!unique.length) return [];
  const found = await repos.contentTypes.find({ uid: { $in: unique } }, { projection: { uid: 1 } }).toArray();
  const known = new Set(found.map(ct => ct.uid));
  const missing = unique.find(u => !known.has(u));
  if (missing) throw badRequest(`No such content type: ${missing}`);
  return unique;
}

async function checkBody(req: Request, rawInput: unknown, existingHeaders?: Record<string, string>) {
  const b = parseBody(body, rawInput);
  const problem = webhookUrlProblem(b.url);
  if (problem) throw badRequest(problem);
  const headers = resolveMaskedHeaders(b.headers, existingHeaders);
  const headerProblem = webhookHeadersProblem(headers);
  if (headerProblem) throw badRequest(headerProblem);
  const repos = forProject(req.project!._id);
  const [environments, contentTypes] = await Promise.all([
    b.environments.length ? checkEnvironments(repos, b.environments) : [],
    checkContentTypes(repos, b.contentTypes),
  ]);
  return { ...b, events: [...new Set(b.events)], environments, contentTypes, headers };
}

// GET /webhooks
router.get('/', async (req: Request, res: Response) => {
  const list = await forProject(req.project!._id).webhooks.find().sort({ createdAt: 1 }).toArray();
  res.json(list.map(webhookDto));
});

// POST /webhooks
router.post('/', async (req: Request, res: Response) => {
  const b = await checkBody(req, req.body);
  const now = new Date();
  const hook: WebhookDoc = { _id: new ObjectId(), projectId: req.project!._id, ...b, secret: newWebhookSecret(), createdBy: req.user!.id, createdAt: now, updatedAt: now };
  await withTransaction(async session => {
    await forProject(req.project!._id).webhooks.insertOne(hook, { session });
    await recordAudit({ projectId: req.project!._id, actorId: req.user!.id, action: 'webhook.created', target: target('webhook', hook._id), details: { name: hook.name, url: hook.url } }, session);
  });
  res.status(201).json({ ...webhookDto(hook), secret: hook.secret });
});

async function loadHook(req: Request<{ id: string }>) {
  const hook = await forProject(req.project!._id).webhooks.findOne({ _id: parseId(req.params.id) });
  if (!hook) throw notFound('Webhook not found');
  return hook;
}

// PUT /webhooks/:id
router.put('/:id', async (req: Request<{ id: string }>, res: Response) => {
  const hook = await loadHook(req);
  const b = await checkBody(req, req.body, hook.headers);
  const repos = forProject(req.project!._id);
  await withTransaction(async session => {
    await repos.webhooks.updateOne({ _id: hook._id }, { $set: { ...b, updatedAt: new Date() } }, { session });
    await recordAudit({ projectId: req.project!._id, actorId: req.user!.id, action: 'webhook.updated', target: target('webhook', hook._id), details: { name: b.name, url: b.url } }, session);
  });
  res.json(webhookDto((await repos.webhooks.findOne({ _id: hook._id }))!));
});

// PATCH /webhooks/:id — partial update
router.patch('/:id', async (req: Request<{ id: string }>, res: Response) => {
  const hook = await loadHook(req);
  const patch = parseBody(patchBody, req.body);
  const merged = {
    name: patch.name ?? hook.name,
    url: patch.url ?? hook.url,
    events: patch.events ?? hook.events,
    environments: patch.environments ?? hook.environments,
    contentTypes: patch.contentTypes ?? hook.contentTypes ?? [],
    headers: patch.headers ?? hook.headers ?? {},
    enabled: patch.enabled ?? hook.enabled,
  };
  const b = await checkBody(req, merged, hook.headers);
  const repos = forProject(req.project!._id);
  await withTransaction(async session => {
    await repos.webhooks.updateOne({ _id: hook._id }, { $set: { ...b, updatedAt: new Date() } }, { session });
    await recordAudit({ projectId: req.project!._id, actorId: req.user!.id, action: 'webhook.updated', target: target('webhook', hook._id), details: { name: b.name, url: b.url } }, session);
  });
  res.json(webhookDto((await repos.webhooks.findOne({ _id: hook._id }))!));
});

// POST /webhooks/:id/rotate-secret — the old secret stops working at once
router.post('/:id/rotate-secret', async (req: Request<{ id: string }>, res: Response) => {
  const hook = await loadHook(req);
  const secret = newWebhookSecret();
  await forProject(req.project!._id).webhooks.updateOne({ _id: hook._id }, { $set: { secret, updatedAt: new Date() } });
  await recordAudit({ projectId: req.project!._id, actorId: req.user!.id, action: 'webhook.secret_rotated', target: target('webhook', hook._id), details: { name: hook.name } });
  res.json({ secret });
});

// DELETE /webhooks/:id
router.delete('/:id', async (req: Request<{ id: string }>, res: Response) => {
  const hook = await loadHook(req);
  const repos = forProject(req.project!._id);
  await withTransaction(async session => {
    await repos.webhooks.deleteOne({ _id: hook._id }, { session });
    await repos.webhookDeliveries.deleteMany({ webhookId: hook._id }, { session });
    await recordAudit({ projectId: req.project!._id, actorId: req.user!.id, action: 'webhook.deleted', target: target('webhook', hook._id), details: { name: hook.name, url: hook.url } }, session);
  });
  res.status(204).send();
});

// POST /webhooks/:id/test — sends a `ping` event
router.post('/:id/test', async (req: Request<{ id: string }>, res: Response) => {
  const hook = await loadHook(req);
  const id = await queueDelivery(req.project!._id, hook._id, 'ping', { message: 'A test from OpenCMS' });
  res.status(202).json({ deliveryId: id.toHexString() });
});

// GET /webhooks/:id/deliveries — the latest 50
router.get('/:id/deliveries', async (req: Request<{ id: string }>, res: Response) => {
  const hook = await loadHook(req);
  const list = await forProject(req.project!._id).webhookDeliveries.find({ webhookId: hook._id }).sort({ createdAt: -1 }).limit(50).toArray();
  res.json(list.map(deliveryDto));
});

// POST /webhooks/:id/deliveries/:deliveryId/retry — re-queues a past delivery with its original payload
router.post('/:id/deliveries/:deliveryId/retry', async (req: Request<{ id: string; deliveryId: string }>, res: Response) => {
  const hook = await loadHook(req);
  const delivery = await retryDelivery(req.project!._id, hook._id, parseId(req.params.deliveryId));
  res.status(202).json(deliveryDto(delivery));
});

export default router;
