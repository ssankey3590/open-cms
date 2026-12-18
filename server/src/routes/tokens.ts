import { randomBytes } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { DELIVERY_TOKEN_PREFIX, PREVIEW_TOKEN_PREFIX, TOKEN_DISPLAY_LENGTH } from '@opencms/shared';
import { withTransaction } from '../db/mongo';
import { forProject } from '../db/projectScope';
import type { DeliveryTokenDoc } from '../db/schema';
import { badRequest, notFound } from '../http/errors';
import { parseBody, parseId } from '../http/validate';
import { requirePermission } from '../middleware/access';
import { recordAudit, target } from '../services/audit';
import { userNames } from '../services/entries';
import { hashToken } from './delivery';

// Mounted at /api/projects/:projectId/tokens (after loadProject). Delivery tokens give
// read access to one environment's published content through /v1/delivery.
const router = Router({ mergeParams: true });
router.use(requirePermission('tokens.manage'));

function tokenDto(t: DeliveryTokenDoc, names: Map<string, string>) {
  return {
    id: t._id.toHexString(),
    name: t.name,
    environment: t.environment,
    preview: !!t.preview,
    display: `${t.display}…`,
    createdBy: { id: t.createdBy.toHexString(), name: names.get(t.createdBy.toHexString()) ?? null },
    createdAt: t.createdAt,
    ...(t.lastUsedAt && { lastUsedAt: t.lastUsedAt }),
    ...(t.expiresAt && { expiresAt: t.expiresAt }),
  };
}

// GET /tokens
router.get('/', async (req: Request, res: Response) => {
  const list = await forProject(req.project!._id).tokens.find().sort({ createdAt: -1 }).toArray();
  const names = await userNames(list.map(t => t.createdBy));
  res.json(list.map(t => tokenDto(t, names)));
});

const createBody = z.object({
  name: z.string().trim().min(1).max(80),
  environment: z.string(),
  preview: z.boolean().default(false),
  expiresAt: z.coerce.date().optional(),
});

// POST /tokens — the response is the only time the token itself is shown
router.post('/', async (req: Request, res: Response) => {
  const body = parseBody(createBody, req.body);
  const repos = forProject(req.project!._id);
  if (!(await repos.environments.findOne({ uid: body.environment }))) throw badRequest(`No such environment: ${body.environment}`);
  if (body.expiresAt && body.expiresAt <= new Date()) throw badRequest('The expiry date must be in the future');

  const prefix = body.preview ? PREVIEW_TOKEN_PREFIX : DELIVERY_TOKEN_PREFIX;
  const token = `${prefix}${randomBytes(32).toString('base64url')}`;
  const doc: DeliveryTokenDoc = {
    _id: new ObjectId(), projectId: req.project!._id, environment: body.environment, name: body.name,
    ...(body.preview && { preview: true }),
    hash: hashToken(token), display: token.slice(0, TOKEN_DISPLAY_LENGTH),
    createdBy: req.user!.id, createdAt: new Date(), ...(body.expiresAt && { expiresAt: body.expiresAt }),
  };
  await withTransaction(async session => {
    await repos.tokens.insertOne(doc, { session });
    await recordAudit({ projectId: req.project!._id, actorId: req.user!.id, action: 'token.created', target: target('token', doc._id), details: { name: doc.name, environment: doc.environment, ...(doc.preview && { preview: true }) } }, session);
  });
  res.status(201).json({ ...tokenDto(doc, await userNames([doc.createdBy])), token });
});

// DELETE /tokens/:id — revokes it at once
router.delete('/:id', async (req: Request<{ id: string }>, res: Response) => {
  const repos = forProject(req.project!._id);
  const t = await repos.tokens.findOne({ _id: parseId(req.params.id) });
  if (!t) throw notFound('Token not found');
  await withTransaction(async session => {
    await repos.tokens.deleteOne({ _id: t._id }, { session });
    await recordAudit({ projectId: req.project!._id, actorId: req.user!.id, action: 'token.revoked', target: target('token', t._id), details: { name: t.name, environment: t.environment } }, session);
  });
  res.status(204).send();
});

export default router;
