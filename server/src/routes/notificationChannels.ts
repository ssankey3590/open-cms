import { Router, type Request, type Response } from 'express';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import {
  MAX_NOTIFICATION_CHANNELS,
  NOTIFICATION_CHANNEL_TYPES,
  OUTBOUND_NOTIFICATION_EVENTS,
  outboundChannelProblem,
} from '@opencms/shared';
import { forProject } from '../db/projectScope';
import { badRequest, notFound } from '../http/errors';
import { parseBody, parseId } from '../http/validate';
import { requireAnyPermission } from '../middleware/access';
import { recordAudit, target } from '../services/audit';
import { notificationChannelDto, sendChannelTest } from '../services/outboundNotifications';
import { webhookUrlProblem } from '../services/webhooks';

// Mounted at /api/projects/:projectId/notification-channels.
const router = Router({ mergeParams: true });
router.use(requireAnyPermission('webhooks.manage', 'settings.manage'));

const createBody = z.object({
  name: z.string().trim().min(1).max(100),
  type: z.enum(NOTIFICATION_CHANNEL_TYPES),
  webhookUrl: z.string().trim().min(1).max(2000),
  events: z.array(z.enum(OUTBOUND_NOTIFICATION_EVENTS)).min(1),
  enabled: z.boolean().default(true),
});

const updateBody = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  type: z.enum(NOTIFICATION_CHANNEL_TYPES).optional(),
  webhookUrl: z.string().trim().min(1).max(2000).optional(),
  events: z.array(z.enum(OUTBOUND_NOTIFICATION_EVENTS)).min(1).optional(),
  enabled: z.boolean().optional(),
});

// GET /api/projects/:projectId/notification-channels
router.get('/', async (req: Request, res: Response) => {
  const list = await forProject(req.project!._id).notificationChannels.find().sort({ createdAt: -1 }).toArray();
  res.json(list.map(notificationChannelDto));
});

// POST /api/projects/:projectId/notification-channels
router.post('/', async (req: Request, res: Response) => {
  const body = parseBody(createBody, req.body);
  const cfgProblem = outboundChannelProblem(body);
  if (cfgProblem) throw badRequest(cfgProblem);
  const urlProblem = webhookUrlProblem(body.webhookUrl);
  if (urlProblem) throw badRequest(urlProblem);

  const repos = forProject(req.project!._id);
  if ((await repos.notificationChannels.countDocuments()) >= MAX_NOTIFICATION_CHANNELS) {
    throw badRequest(`A project can have at most ${MAX_NOTIFICATION_CHANNELS} notification channels`);
  }

  const now = new Date();
  const doc = {
    _id: new ObjectId(),
    name: body.name,
    type: body.type,
    webhookUrl: body.webhookUrl,
    events: [...new Set(body.events)],
    enabled: body.enabled,
    createdBy: req.user!.id,
    createdAt: now,
    updatedAt: now,
  };
  await repos.notificationChannels.insertOne(doc);
  await recordAudit({
    projectId: req.project!._id,
    actorId: req.user!.id,
    action: 'notification_channel.created',
    target: target('notification_channel', doc._id),
    details: { name: doc.name, type: doc.type, events: doc.events },
  });
  res.status(201).json(notificationChannelDto({ ...doc, projectId: req.project!._id }));
});

// PATCH /api/projects/:projectId/notification-channels/:channelId
router.patch('/:channelId', async (req: Request<{ channelId: string }>, res: Response) => {
  const id = parseId(req.params.channelId);
  const body = parseBody(updateBody, req.body);
  const repos = forProject(req.project!._id);
  const existing = await repos.notificationChannels.findOne({ _id: id });
  if (!existing) throw notFound('Notification channel not found');

  const merged = {
    name: body.name ?? existing.name,
    type: body.type ?? existing.type,
    webhookUrl: body.webhookUrl ?? existing.webhookUrl,
    events: body.events ? [...new Set(body.events)] : existing.events,
    enabled: body.enabled ?? existing.enabled,
  };
  const cfgProblem = outboundChannelProblem(merged);
  if (cfgProblem) throw badRequest(cfgProblem);
  const urlProblem = webhookUrlProblem(merged.webhookUrl);
  if (urlProblem) throw badRequest(urlProblem);

  const now = new Date();
  await repos.notificationChannels.updateOne({ _id: id }, { $set: { ...merged, updatedAt: now } });
  await recordAudit({
    projectId: req.project!._id,
    actorId: req.user!.id,
    action: 'notification_channel.updated',
    target: target('notification_channel', id),
    details: { name: merged.name, type: merged.type, enabled: merged.enabled },
  });
  res.json(notificationChannelDto({ ...existing, ...merged, updatedAt: now }));
});

// DELETE /api/projects/:projectId/notification-channels/:channelId
router.delete('/:channelId', async (req: Request<{ channelId: string }>, res: Response) => {
  const id = parseId(req.params.channelId);
  const repos = forProject(req.project!._id);
  const existing = await repos.notificationChannels.findOne({ _id: id });
  if (!existing) throw notFound('Notification channel not found');

  await repos.notificationChannels.deleteOne({ _id: id });
  await recordAudit({
    projectId: req.project!._id,
    actorId: req.user!.id,
    action: 'notification_channel.deleted',
    target: target('notification_channel', id),
    details: { name: existing.name, type: existing.type },
  });
  res.status(204).send();
});

// POST /api/projects/:projectId/notification-channels/:channelId/test
router.post('/:channelId/test', async (req: Request<{ channelId: string }>, res: Response) => {
  const id = parseId(req.params.channelId);
  const existing = await forProject(req.project!._id).notificationChannels.findOne({ _id: id });
  if (!existing) throw notFound('Notification channel not found');
  const result = await sendChannelTest(req.project!._id, id, req.project!.name);
  res.json(result);
});

export default router;
