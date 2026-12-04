import { Router, type Request, type Response } from 'express';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { WEBHOOK_EVENTS } from '@opencms/shared';
import { withTransaction } from '../db/mongo';
import { forProject } from '../db/projectScope';
import type { WebhookDeliveryDoc, WebhookDoc } from '../db/schema';
import { badRequest, notFound } from '../http/errors';
import { parseBody, parseId } from '../http/validate';
import { requirePermission } from '../middleware/access';
import { recordAudit, target } from '../services/audit';
import { checkEnvironments } from '../services/publishing';
import { newWebhookSecret, queueDelivery, webhookUrlProblem } from '../services/webhooks';

// Mounted at /api/projects/:projectId/webhooks (after loadProject).
const router = Router({ mergeParams: true });
router.use(requirePermission('webhooks.manage'));

// The secret is only in the response that creates (or rotates) it.
const webhookDto = (w: WebhookDoc) => ({
  id: w._id.toHexString(), name: w.name, url: w.url, events: w.events, environments: w.environments, enabled: w.enabled,
  createdAt: w.createdAt, updatedAt: w.updatedAt,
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
  enabled: z.boolean().default(true),
});

async function checkBody(req: Request) {
  const b = parseBody(body, req.body);
  const problem = webhookUrlProblem(b.url);
  if (problem) throw badRequest(problem);
  const environments = b.environments.length ? await checkEnvironments(forProject(req.project!._id), b.environments) : [];
  return { ...b, events: [...new Set(b.events)], environments };
}

// GET /webhooks
router.get('/', async (req: Request, res: Response) => {
  const list = await forProject(req.project!._id).webhooks.find().sort({ createdAt: 1 }).toArray();
  res.json(list.map(webhookDto));
});

// POST /webhooks
router.post('/', async (req: Request, res: Response) => {
  const b = await checkBody(req);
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
  const b = await checkBody(req);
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

export default router;
