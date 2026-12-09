import { Router, type Request, type Response } from 'express';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { withTransaction } from '../db/mongo';
import { forProject } from '../db/projectScope';
import type { AssetFolderDoc } from '../db/schema';
import { HttpError, notFound } from '../http/errors';
import { parseBody, parseId } from '../http/validate';
import { requireAnyPermission, requirePermission } from '../middleware/access';
import { availableName, checkFolderRoom, filesIn, folderCounts, folderDto } from '../services/assetFolders';
import { recordAudit, target } from '../services/audit';

// Mounted at /api/projects/:projectId/asset-folders (after loadProject). Anyone who sees
// the files sees the folders; uploaders make, rename and delete them.
const router = Router({ mergeParams: true });

const canRead = requireAnyPermission('entries.read', 'assets.upload');
const canChange = requirePermission('assets.upload');
const nameBody = z.object({ name: z.string().max(1000) });

// GET /asset-folders — by name, each with its file count, plus the files in none
router.get('/', canRead, async (req: Request, res: Response) => {
  const repos = forProject(req.project!._id);
  const [folders, counts] = await Promise.all([
    repos.assetFolders.find({}).sort({ nameKey: 1 }).toArray(),
    folderCounts(repos),
  ]);
  res.json({
    items: folders.map(f => folderDto(f, counts.byFolder.get(f._id.toHexString()) ?? 0)),
    total: folders.length,
    unfiled: counts.unfiled,
  });
});

// POST /asset-folders { name }
router.post('/', canChange, async (req: Request, res: Response) => {
  const body = parseBody(nameBody, req.body);
  const repos = forProject(req.project!._id);
  await checkFolderRoom(repos);
  const { name, nameKey } = await availableName(repos, body.name);
  const now = new Date();
  const folder: AssetFolderDoc = { _id: new ObjectId(), projectId: req.project!._id, name, nameKey, version: 1, createdBy: req.user!.id, createdAt: now, updatedAt: now };
  // The unique index decides a race between two creates (a duplicate key error is a 409).
  await withTransaction(async session => {
    await repos.assetFolders.insertOne(folder, { session });
    await recordAudit({ projectId: req.project!._id, actorId: req.user!.id, action: 'asset_folder.created', target: target('asset_folder', folder._id), details: { name } }, session);
  });
  res.status(201).json(folderDto(folder, 0));
});

async function loadFolder(req: Request<{ id: string }>) {
  const f = await forProject(req.project!._id).assetFolders.findOne({ _id: parseId(req.params.id) });
  if (!f) throw notFound('Folder not found');
  return f;
}

// PATCH /asset-folders/:id { name } — its files stay in it
router.patch('/:id', canChange, async (req: Request<{ id: string }>, res: Response) => {
  const body = parseBody(nameBody, req.body);
  const folder = await loadFolder(req);
  const repos = forProject(req.project!._id);
  const { name, nameKey } = await availableName(repos, body.name, folder._id);
  if (name !== folder.name) {
    await withTransaction(async session => {
      await repos.assetFolders.updateOne({ _id: folder._id }, { $set: { name, nameKey, updatedAt: new Date() }, $inc: { version: 1 } }, { session });
      await recordAudit({ projectId: req.project!._id, actorId: req.user!.id, action: 'asset_folder.renamed', target: target('asset_folder', folder._id), details: { from: folder.name, to: name } }, session);
    });
  }
  const saved = (await repos.assetFolders.findOne({ _id: folder._id }))!;
  res.json(folderDto(saved, await filesIn(repos, folder._id)));
});

// DELETE /asset-folders/:id — only when it holds no files
router.delete('/:id', canChange, async (req: Request<{ id: string }>, res: Response) => {
  const folder = await loadFolder(req);
  const repos = forProject(req.project!._id);
  await withTransaction(async session => {
    // Uploads and moves into the folder bump its version in their transactions, so they
    // and this delete can't both commit.
    const assets = await filesIn(repos, folder._id, session);
    if (assets) {
      const files = `${assets} file${assets === 1 ? '' : 's'}`;
      throw new HttpError(409, `“${folder.name}” still holds ${files}. Move or delete its ${files} first.`, { code: 'folder_not_empty', assets });
    }
    await repos.assetFolders.deleteOne({ _id: folder._id, version: folder.version }, { session }).then(r => {
      if (!r.deletedCount) throw new HttpError(409, 'The folder changed just now; try again');
    });
    await recordAudit({ projectId: req.project!._id, actorId: req.user!.id, action: 'asset_folder.deleted', target: target('asset_folder', folder._id), details: { name: folder.name } }, session);
  });
  res.status(204).end();
});

export default router;
