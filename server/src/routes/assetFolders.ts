import { Router, type Request, type Response } from 'express';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { withTransaction } from '../db/mongo';
import { forProject } from '../db/projectScope';
import type { AssetFolderDoc } from '../db/schema';
import { HttpError, badRequest, notFound } from '../http/errors';
import { objectIdString, parseBody, parseId } from '../http/validate';
import { requireAnyPermission, requirePermission } from '../middleware/access';
import {
  availableName,
  checkFolderParent,
  checkFolderRoom,
  childFoldersIn,
  claimFolder,
  filesIn,
  folderCounts,
  folderDto,
} from '../services/assetFolders';
import { recordAudit, target } from '../services/audit';

// Mounted at /api/projects/:projectId/asset-folders (after loadProject). Anyone who sees
// the files sees the folders; uploaders make, rename, move and delete them.
const router = Router({ mergeParams: true });

const canRead = requireAnyPermission('entries.read', 'assets.upload');
const canChange = requirePermission('assets.upload');
const createBody = z.object({
  name: z.string().max(1000),
  parentId: objectIdString.nullable().optional(),
});
const updateBody = z.object({
  name: z.string().max(1000).optional(),
  parentId: objectIdString.nullable().optional(),
});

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

// POST /asset-folders { name, parentId? }
router.post('/', canChange, async (req: Request, res: Response) => {
  const body = parseBody(createBody, req.body);
  const repos = forProject(req.project!._id);
  await checkFolderRoom(repos);
  const parentId = body.parentId ?? null;
  await checkFolderParent(repos, parentId);
  const { name, nameKey } = await availableName(repos, body.name, parentId);
  const now = new Date();
  const folder: AssetFolderDoc = {
    _id: new ObjectId(),
    projectId: req.project!._id,
    parentId,
    name,
    nameKey,
    version: 1,
    createdBy: req.user!.id,
    createdAt: now,
    updatedAt: now,
  };
  // The unique index decides a race between two creates (a duplicate key error is a 409).
  await withTransaction(async session => {
    if (parentId) await claimFolder(repos, parentId, session);
    await repos.assetFolders.insertOne(folder, { session });
    await recordAudit({
      projectId: req.project!._id,
      actorId: req.user!.id,
      action: 'asset_folder.created',
      target: target('asset_folder', folder._id),
      details: { name, ...(parentId && { parentId: parentId.toHexString() }) },
    }, session);
  });
  res.status(201).json(folderDto(folder, 0));
});

async function loadFolder(req: Request<{ id: string }>) {
  const f = await forProject(req.project!._id).assetFolders.findOne({ _id: parseId(req.params.id) });
  if (!f) throw notFound('Folder not found');
  return f;
}

// PATCH /asset-folders/:id { name?, parentId? } — its files stay in it
router.patch('/:id', canChange, async (req: Request<{ id: string }>, res: Response) => {
  const body = parseBody(updateBody, req.body);
  if (body.name === undefined && body.parentId === undefined) {
    throw badRequest('Provide a new name or parent folder');
  }
  const folder = await loadFolder(req);
  const repos = forProject(req.project!._id);
  const currentParent = folder.parentId ?? null;
  const nextParent = body.parentId !== undefined ? body.parentId : currentParent;
  const parentChanged = (currentParent?.toHexString() ?? null) !== (nextParent?.toHexString() ?? null);
  if (parentChanged) await checkFolderParent(repos, nextParent, folder._id);
  const { name, nameKey } = await availableName(repos, body.name ?? folder.name, nextParent, folder._id);
  const nameChanged = name !== folder.name;
  if (nameChanged || parentChanged) {
    await withTransaction(async session => {
      if (parentChanged && nextParent) await claimFolder(repos, nextParent, session);
      await repos.assetFolders.updateOne(
        { _id: folder._id },
        { $set: { name, nameKey, parentId: nextParent, updatedAt: new Date() }, $inc: { version: 1 } },
        { session },
      );
      await recordAudit({
        projectId: req.project!._id,
        actorId: req.user!.id,
        action: nameChanged ? 'asset_folder.renamed' : 'asset_folder.moved',
        target: target('asset_folder', folder._id),
        details: {
          ...(nameChanged && { from: folder.name, to: name }),
          ...(parentChanged && { parentId: nextParent?.toHexString() ?? null }),
        },
      }, session);
    });
  }
  const saved = (await repos.assetFolders.findOne({ _id: folder._id }))!;
  res.json(folderDto(saved, await filesIn(repos, folder._id)));
});

// DELETE /asset-folders/:id — only when it holds no live files and no child folders
router.delete('/:id', canChange, async (req: Request<{ id: string }>, res: Response) => {
  const folder = await loadFolder(req);
  const repos = forProject(req.project!._id);
  await withTransaction(async session => {
    // Uploads, moves, and child folder creations bump this folder's version in their
    // transactions, so they and this delete can't both commit.
    const assets = await filesIn(repos, folder._id, session);
    const children = await childFoldersIn(repos, folder._id, session);
    if (assets) {
      const files = `${assets} file${assets === 1 ? '' : 's'}`;
      throw new HttpError(409, `“${folder.name}” still holds ${files}. Move or delete its ${files} first.`, { code: 'folder_not_empty', assets });
    }
    if (children) {
      const subs = `${children} subfolder${children === 1 ? '' : 's'}`;
      throw new HttpError(409, `“${folder.name}” still holds ${subs}. Move or delete its ${subs} first.`, { code: 'folder_not_empty', children });
    }
    await repos.assetFolders.deleteOne({ _id: folder._id, version: folder.version }, { session }).then(r => {
      if (!r.deletedCount) throw new HttpError(409, 'The folder changed just now; try again');
    });
    await recordAudit({ projectId: req.project!._id, actorId: req.user!.id, action: 'asset_folder.deleted', target: target('asset_folder', folder._id), details: { name: folder.name } }, session);
  });
  res.status(204).end();
});

export default router;
