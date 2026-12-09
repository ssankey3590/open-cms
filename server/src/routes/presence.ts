import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { PRESENCE_TAB_PATTERN } from '@opencms/shared';
import { forProject } from '../db/projectScope';
import { parseBody, parseId } from '../http/validate';
import { requirePermission } from '../middleware/access';
import { entryActions, loadEntry } from '../services/entries';
import { heartbeat, leave, whoIsHere } from '../services/presence';

// Mounted at /api/projects/:projectId/entries/:entryId/presence. Anyone who can read the
// entry says they have it open and sees who else has (services/presence.ts).
const router = Router({ mergeParams: true });
router.use(requirePermission('entries.read'));

type Params = { entryId: string };

async function context(req: Request<Partial<Params>>) {
  const repos = forProject(req.project!._id);
  return { repos, entry: await loadEntry(repos, parseId(req.params.entryId!)), userId: req.user!.id };
}

const tab = z.string().regex(PRESENCE_TAB_PATTERN, 'A tab id is 1 to 64 letters, digits, "-" or "_"');
const beatBody = z.object({ tab, editing: z.boolean() });

// GET /presence — { people, editing }
router.get('/', async (req: Request<Partial<Params>>, res: Response) => {
  const { repos, entry, userId } = await context(req);
  res.json(await whoIsHere(repos, entry, userId));
});

// PUT /presence { tab, editing } — the editor's heartbeat; { people, editing }
router.put('/', async (req: Request<Partial<Params>>, res: Response) => {
  const body = parseBody(beatBody, req.body);
  const { repos, entry, userId } = await context(req);
  res.json(await heartbeat(repos, entry, userId, body, entryActions(entry, req.access!, userId).canEdit));
});

// DELETE /presence?tab= — the tab was closed
router.delete('/', async (req: Request<Partial<Params>>, res: Response) => {
  const closed = parseBody(z.object({ tab }), { tab: req.query.tab });
  const { repos, entry, userId } = await context(req);
  await leave(repos, entry, userId, closed.tab);
  res.status(204).end();
});

export default router;
