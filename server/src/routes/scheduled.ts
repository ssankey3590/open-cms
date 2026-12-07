import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { ENTRY_ID_PATTERN } from '@opencms/shared';
import { ObjectId } from 'mongodb';
import { forProject } from '../db/projectScope';
import { parseId } from '../http/validate';
import { requirePermission } from '../middleware/access';
import { cancelScheduled, loadScheduled, oneScheduledDto, scheduledList } from '../services/scheduling';

// Mounted at /api/projects/:projectId/scheduled (after loadProject): publishing and
// unpublishing scheduled for later (services/scheduling.ts). Scheduling one is POST
// /entries/:id/schedule. Everyone who reads entries sees them.
const router = Router({ mergeParams: true });

const canRead = requirePermission('entries.read');

const listQuery = z.object({ entry: z.string().regex(ENTRY_ID_PATTERN).optional() });

// GET /scheduled[?entry=<id>] — { upcoming (soonest first), recent (done, failed or
// cancelled; newest first) }, each saying whether the caller may cancel it.
router.get('/', canRead, async (req: Request, res: Response) => {
  const q = listQuery.parse(req.query);
  res.json(await scheduledList(forProject(req.project!._id), req.access!, req.user!.id, q.entry ? new ObjectId(q.entry) : undefined));
});

// DELETE /scheduled/:id — cancels an action that hasn't run (409 not_scheduled once it has).
router.delete('/:id', canRead, async (req: Request<{ id: string }>, res: Response) => {
  const s = await loadScheduled(forProject(req.project!._id), parseId(req.params.id));
  const cancelled = await cancelScheduled(s, req.access!, req.user!.id);
  res.json(await oneScheduledDto(cancelled, req.access!, req.user!.id));
});

export default router;
