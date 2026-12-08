import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { forProject } from '../db/projectScope';
import { objectIdString, parseBody, parseId } from '../http/validate';
import { requirePermission } from '../middleware/access';
import { addComment, commentThreads, deleteComment, editComment, mentionable, resolveThread } from '../services/comments';
import { loadEntry } from '../services/entries';

// Mounted at /api/projects/:projectId/entries/:entryId/comments. Anyone who can read the
// entry reads and writes its comments (services/comments.ts checks authorship).
const router = Router({ mergeParams: true });
router.use(requirePermission('entries.read'));

type Params = { entryId: string; commentId: string };

async function context(req: Request<Partial<Params>>) {
  const repos = forProject(req.project!._id);
  return { repos, entry: await loadEntry(repos, parseId(req.params.entryId!)), userId: req.user!.id };
}

const newBody = z.object({
  body: z.string().max(20_000),
  field: z.string().max(100).optional(),
  replyTo: objectIdString.optional(),
});
const editBody = z.object({ body: z.string().max(20_000) });

// GET /comments[?open=true] — { threads, open, total }
router.get('/', async (req: Request<Partial<Params>>, res: Response) => {
  const { repos, entry, userId } = await context(req);
  res.json(await commentThreads(repos, entry, userId, { open: req.query.open === 'true' }));
});

// GET /comments/people — who "@" can mention
router.get('/people', async (req: Request<Partial<Params>>, res: Response) => {
  const { repos } = await context(req);
  res.json(await mentionable(repos));
});

// POST /comments { body, field?, replyTo? } — the thread
router.post('/', async (req: Request<Partial<Params>>, res: Response) => {
  const body = parseBody(newBody, req.body);
  const { repos, entry, userId } = await context(req);
  res.status(201).json(await addComment(repos, entry, userId, body));
});

// PATCH /comments/:commentId { body } — the thread
router.patch('/:commentId', async (req: Request<Partial<Params>>, res: Response) => {
  const { body } = parseBody(editBody, req.body);
  const { repos, entry, userId } = await context(req);
  res.json(await editComment(repos, entry, userId, parseId(req.params.commentId!), body));
});

router.delete('/:commentId', async (req: Request<Partial<Params>>, res: Response) => {
  const { repos, entry, userId } = await context(req);
  await deleteComment(repos, entry, userId, parseId(req.params.commentId!));
  res.status(204).end();
});

// POST /comments/:commentId/resolve | reopen — the thread
for (const [action, resolved] of [['resolve', true], ['reopen', false]] as const) {
  router.post(`/:commentId/${action}`, async (req: Request<Partial<Params>>, res: Response) => {
    const { repos, entry, userId } = await context(req);
    res.json(await resolveThread(repos, entry, userId, parseId(req.params.commentId!), resolved));
  });
}

export default router;
