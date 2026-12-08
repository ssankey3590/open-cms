// Organization settings (org admins): how long records are kept (services/retention.ts).
import { Router, type Request, type Response } from 'express';
import { retentionProblem, type RetentionSettings } from '@opencms/shared';
import { badRequest } from '../http/errors';
import { requireAuth, requireOrgAdmin } from '../middleware/auth';
import { changeRetention, retentionOverview } from '../services/retention';

const router = Router();

router.use(requireAuth, requireOrgAdmin);

// GET /api/settings/retention — { settings, defaults, historyKeptVersions, lastRun }
router.get('/retention', async (_req: Request, res: Response) => {
  res.json(await retentionOverview());
});

// PUT /api/settings/retention — periods in days (null: forever) for any of the kinds;
// kinds left out keep theirs. Audited as retention.changed.
router.put('/retention', async (req: Request, res: Response) => {
  const problem = retentionProblem(req.body);
  if (problem) throw badRequest(problem);
  res.json(await changeRetention(req.body as Partial<RetentionSettings>, req.user!.id));
});

export default router;
