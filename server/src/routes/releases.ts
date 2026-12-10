import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { ENTRY_ID_PATTERN, RELEASE_ACTIONS, RELEASE_LIMITS } from '@opencms/shared';
import { ObjectId } from 'mongodb';
import { forProject } from '../db/projectScope';
import { objectIdString, parseBody, parseId } from '../http/validate';
import { requirePermission } from '../middleware/access';
import {
  addItems, createRelease, deleteRelease, listReleases, loadRelease, releaseDto, releaseDtos, removeItem, scheduleRelease,
  sendOutRelease, unscheduleRelease, updateRelease,
} from '../services/releases';

// Mounted at /api/projects/:projectId/releases (after loadProject): content releases
// (services/releases.ts). Everyone who reads entries sees them; changes need releases.manage,
// and sending one out also the rights for each entry in it.
const router = Router({ mergeParams: true });

const canRead = requirePermission('entries.read');
const canManage = requirePermission('releases.manage');

const listQuery = z.object({ entry: z.string().regex(ENTRY_ID_PATTERN).optional() });

const releaseBody = z.object({
  name: z.string().max(RELEASE_LIMITS.nameMax * 2),
  environment: z.string().min(1),
  description: z.string().max(RELEASE_LIMITS.descriptionMax).optional(),
}).strict();

const itemsBody = z.object({
  entryIds: z.array(objectIdString).min(1).max(RELEASE_LIMITS.maxItems),
  action: z.enum(RELEASE_ACTIONS),
}).strict();

const scheduleBody = z.object({ at: z.iso.datetime({ offset: true }) }).strict();

const load = (req: Request<{ id: string }>) => loadRelease(forProject(req.project!._id), parseId(req.params.id));
const reply = async (req: Request<{ id: string }>, res: Response) => res.json(await releaseDto(await load(req), req.access!));

// GET /releases[?entry=<id>] — { releases } newest first, or those holding that entry.
router.get('/', canRead, async (req: Request, res: Response) => {
  const q = listQuery.parse(req.query);
  const releases = await listReleases(forProject(req.project!._id), q.entry ? new ObjectId(q.entry) : undefined);
  res.json({ releases: await releaseDtos(releases, req.access!) });
});

// POST /releases { name, environment, description? }
router.post('/', canRead, canManage, async (req: Request, res: Response) => {
  const body = parseBody(releaseBody, req.body);
  const r = await createRelease(forProject(req.project!._id), req.user!.id, body);
  res.status(201).json(await releaseDto(r, req.access!));
});

router.get('/:id', canRead, reply);

// PATCH /releases/:id { name?, environment?, description? } — until it has gone out.
router.patch('/:id', canRead, canManage, async (req: Request<{ id: string }>, res: Response) => {
  await updateRelease(await load(req), parseBody(releaseBody.partial(), req.body));
  await reply(req, res);
});

// DELETE /releases/:id — also one that has gone out (nothing is unpublished).
router.delete('/:id', canRead, canManage, async (req: Request<{ id: string }>, res: Response) => {
  await deleteRelease(await load(req), req.user!.id);
  res.status(204).end();
});

// POST /releases/:id/items { entryIds, action } — adds them, or changes their action.
router.post('/:id/items', canRead, canManage, async (req: Request<{ id: string }>, res: Response) => {
  const body = parseBody(itemsBody, req.body);
  await addItems(await load(req), req.user!.id, body.entryIds, body.action);
  await reply(req, res);
});

router.delete('/:id/items/:entryId', canRead, canManage, async (req: Request<{ id: string; entryId: string }>, res: Response) => {
  await removeItem(await load(req), parseId(req.params.entryId));
  await reply(req, res);
});

// POST /releases/:id/release — sends it out now: all of it, or nothing (409 release_problems).
router.post('/:id/release', canRead, canManage, async (req: Request<{ id: string }>, res: Response) => {
  await sendOutRelease(await load(req), req.access!, req.user!.id);
  await reply(req, res);
});

// POST /releases/:id/schedule { at } and DELETE to cancel it.
router.post('/:id/schedule', canRead, canManage, async (req: Request<{ id: string }>, res: Response) => {
  const body = parseBody(scheduleBody, req.body);
  await scheduleRelease(await load(req), req.user!.id, new Date(body.at));
  await reply(req, res);
});

router.delete('/:id/schedule', canRead, canManage, async (req: Request<{ id: string }>, res: Response) => {
  await unscheduleRelease(await load(req));
  await reply(req, res);
});

export default router;
