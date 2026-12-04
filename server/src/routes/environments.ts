import { Router, type Request, type Response } from 'express';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { ENVIRONMENT_UID_PATTERN } from '@opencms/shared';
import { withTransaction } from '../db/mongo';
import { forProject } from '../db/projectScope';
import { conflict, notFound } from '../http/errors';
import { parseBody } from '../http/validate';
import { requirePermission } from '../middleware/access';
import { recordAudit, target } from '../services/audit';

// Mounted at /api/projects/:projectId/environments (after loadProject).
const router = Router({ mergeParams: true });

const canManage = requirePermission('environments.manage');

const envDto = (e: { uid: string; name: string; createdAt: Date }, published: number) => ({ uid: e.uid, name: e.name, publishedCount: published, createdAt: e.createdAt });

// GET /environments — anyone who reads entries sees where they can be published
router.get('/', requirePermission('entries.read'), async (req: Request, res: Response) => {
  const repos = forProject(req.project!._id);
  const [envs, counts] = await Promise.all([
    repos.environments.find().sort({ _id: 1 }).toArray(),   // creation order
    repos.published.aggregate<{ _id: string; n: number }>([{ $group: { _id: '$environment', n: { $sum: 1 } } }]).toArray(),
  ]);
  const byEnv = new Map(counts.map(c => [c._id, c.n]));
  res.json(envs.map(e => envDto(e, byEnv.get(e.uid) ?? 0)));
});

const createBody = z.object({
  uid: z.string().regex(ENVIRONMENT_UID_PATTERN, 'Use lowercase letters, numbers and hyphens, starting with a letter'),
  name: z.string().trim().min(1).max(80),
});

// POST /environments
router.post('/', canManage, async (req: Request, res: Response) => {
  const body = parseBody(createBody, req.body);
  const repos = forProject(req.project!._id);
  if (await repos.environments.findOne({ uid: body.uid })) throw conflict(`There's already an environment "${body.uid}"`);
  const env = { _id: new ObjectId(), uid: body.uid, name: body.name, createdAt: new Date() };
  await withTransaction(async session => {
    await repos.environments.insertOne(env, { session });
    await recordAudit({ projectId: req.project!._id, actorId: req.user!.id, action: 'environment.created', target: target('environment', env.uid), details: { name: env.name } }, session);
  });
  res.status(201).json(envDto(env, 0));
});

// PATCH /environments/:uid — the uid is in delivery URLs and tokens, so only the name changes
router.patch('/:uid', canManage, async (req: Request<{ uid: string }>, res: Response) => {
  const { name } = parseBody(createBody.pick({ name: true }), req.body);
  const repos = forProject(req.project!._id);
  const result = await repos.environments.updateOne({ uid: req.params.uid }, { $set: { name } });
  if (result.matchedCount === 0) throw notFound('Environment not found');
  res.json(envDto((await repos.environments.findOne({ uid: req.params.uid }))!, await repos.published.countDocuments({ environment: req.params.uid })));
});

// DELETE /environments/:uid — takes its published content and delivery tokens with it
router.delete('/:uid', canManage, async (req: Request<{ uid: string }>, res: Response) => {
  const repos = forProject(req.project!._id);
  const env = await repos.environments.findOne({ uid: req.params.uid });
  if (!env) throw notFound('Environment not found');
  await withTransaction(async session => {
    await repos.environments.deleteOne({ uid: env.uid }, { session });
    const published = await repos.published.deleteMany({ environment: env.uid }, { session });
    const tokens = await repos.tokens.deleteMany({ environment: env.uid }, { session });
    await repos.webhooks.updateMany({ environments: env.uid }, { $pull: { environments: env.uid } }, { session });
    await recordAudit({
      projectId: req.project!._id, actorId: req.user!.id, action: 'environment.deleted', target: target('environment', env.uid),
      details: { name: env.name, unpublished: published.deletedCount, tokensRevoked: tokens.deletedCount },
    }, session);
  });
  res.status(204).send();
});

export default router;
