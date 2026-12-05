import { Router, type Request, type Response } from 'express';
import { canDeleteEntryForever } from '@opencms/shared';
import { forProject } from '../db/projectScope';
import { forbidden } from '../http/errors';
import { parseId } from '../http/validate';
import { requirePermission } from '../middleware/access';
import { entryPermissions } from '../services/access';
import { deleteForever, emptyTrash, loadTrashedEntry, trashList } from '../services/trash';

// Mounted at /api/projects/:projectId/trash (after loadProject): the entries deleted in the
// last TRASH_RETENTION_DAYS (services/trash.ts). Moving an entry here is DELETE
// /entries/:id and restoring it POST /entries/:id/restore; deleting forever, here, needs the
// right to delete anyone's entries (`entries.delete.any`) for its content type.
const router = Router({ mergeParams: true });

const canRead = requirePermission('entries.read');

// GET /trash — { items, total, retentionDays, canEmpty }, newest first; each item says
// when it's purged and whether the caller may restore it or delete it forever.
router.get('/', canRead, async (req: Request, res: Response) => {
  res.json(await trashList(forProject(req.project!._id), req.access!, req.user!.id));
});

// DELETE /trash — deletes forever everything in the Trash the caller may. { deleted }
router.delete('/', canRead, async (req: Request, res: Response) => {
  if (!canDeleteEntryForever(req.access!.permissions)) throw forbidden('Only people who may delete anyone’s entries can empty the Trash');
  res.json({ deleted: await emptyTrash(forProject(req.project!._id), req.access!, req.user!.id) });
});

// DELETE /trash/:entryId — deletes one entry in the Trash forever, with its history.
router.delete('/:entryId', canRead, async (req: Request<{ entryId: string }>, res: Response) => {
  const entry = await loadTrashedEntry(forProject(req.project!._id), parseId(req.params.entryId));
  if (!canDeleteEntryForever(entryPermissions(req.access!, entry.contentTypeUid))) {
    throw forbidden('Only people who may delete anyone’s entries can delete one forever');
  }
  await deleteForever(entry, req.user!.id);
  res.status(204).send();
});

export default router;
