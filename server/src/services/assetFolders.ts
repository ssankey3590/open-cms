import type { ClientSession, ObjectId } from 'mongodb';
import {
  ASSET_FOLDER_LIMITS,
  FOLDER_MAX_DEPTH,
  folderDepth,
  folderDescendants,
  folderNameKey,
  folderNameProblem,
  type FolderNode,
} from '@opencms/shared';
import type { ProjectRepos } from '../db/projectScope';
import type { AssetFolderDoc } from '../db/schema';
import { HttpError, badRequest } from '../http/errors';
import { notTrashed } from './entries';

// Asset folders (shared/assetFolders.ts, docs/design.md §7 "Folders").

export function folderDto(f: AssetFolderDoc, assets: number) {
  return {
    id: f._id.toHexString(),
    parentId: f.parentId?.toHexString() ?? null,
    name: f.name,
    assets,
    createdAt: f.createdAt,
    updatedAt: f.updatedAt,
  };
}

// How many live files each folder holds, and how many are in none.
export async function folderCounts(repos: ProjectRepos): Promise<{ byFolder: Map<string, number>; unfiled: number }> {
  const rows = await repos.assets.aggregate<{ _id: ObjectId | null; n: number }>([
    { $match: notTrashed },
    { $group: { _id: { $ifNull: ['$folderId', null] }, n: { $sum: 1 } } },
  ]).toArray();
  const byFolder = new Map<string, number>();
  let unfiled = 0;
  for (const r of rows) {
    if (r._id) byFolder.set(r._id.toHexString(), r.n);
    else unfiled = r.n;
  }
  return { byFolder, unfiled };
}

export const filesIn = (repos: ProjectRepos, folderId: ObjectId, session?: ClientSession) =>
  repos.assets.countDocuments({ folderId, ...notTrashed }, { session });

export const childFoldersIn = (repos: ProjectRepos, folderId: ObjectId, session?: ClientSession) =>
  repos.assetFolders.countDocuments({ parentId: folderId }, { session });

// A checked, trimmed name that no sibling folder under `parentId` has (whatever its case).
export async function availableName(
  repos: ProjectRepos,
  name: string,
  parentId: ObjectId | null,
  except?: ObjectId,
): Promise<{ name: string; nameKey: string }> {
  const problem = folderNameProblem(name);
  if (problem) throw badRequest(problem);
  const trimmed = name.trim();
  const nameKey = folderNameKey(trimmed);
  const parentFilter = parentId ? { parentId } : { $or: [{ parentId: null }, { parentId: { $exists: false } }] };
  const taken = await repos.assetFolders.findOne({ ...parentFilter, nameKey, ...(except && { _id: { $ne: except } }) });
  if (taken) throw folderExists(taken.name);
  return { name: trimmed, nameKey };
}

export const folderExists = (name: string) =>
  new HttpError(409, `A folder named “${name}” already exists`, { code: 'folder_exists' });

export async function checkFolderRoom(repos: ProjectRepos) {
  if (await repos.assetFolders.countDocuments({}) >= ASSET_FOLDER_LIMITS.maxFolders) {
    throw new HttpError(400, `A project can have at most ${ASSET_FOLDER_LIMITS.maxFolders} folders`, { code: 'too_many_folders' });
  }
}

// Validates that `parentId` exists in this project, creates no cycle when moving `movingId`,
// and keeps the folder (and any subtree under `movingId`) within FOLDER_MAX_DEPTH.
export async function checkFolderParent(
  repos: ProjectRepos,
  parentId: ObjectId | null,
  movingId?: ObjectId,
): Promise<void> {
  if (!parentId) return;
  if (movingId && parentId.equals(movingId)) {
    throw badRequest('A folder can’t be its own parent');
  }
  const all = await repos.assetFolders.find({}, { projection: { name: 1, parentId: 1 } }).toArray();
  const nodes: FolderNode[] = all.map(f => ({ id: f._id.toHexString(), name: f.name, parentId: f.parentId?.toHexString() ?? null }));
  const parentHex = parentId.toHexString();
  if (!nodes.some(n => n.id === parentHex)) {
    throw badRequest('That parent folder doesn’t exist in this project');
  }
  if (movingId) {
    const movingHex = movingId.toHexString();
    const desc = folderDescendants(movingHex, nodes);
    if (desc.has(parentHex)) {
      throw badRequest('A folder can’t be moved inside one of its own subfolders');
    }
    // Compute max depth of the moving subtree to ensure total depth <= FOLDER_MAX_DEPTH.
    const parentDepth = folderDepth(parentHex, nodes);
    const movingDepth = folderDepth(movingHex, nodes);
    let maxSubtreeHeight = 1;
    for (const d of desc) {
      const h = folderDepth(d, nodes) - movingDepth + 1;
      if (h > maxSubtreeHeight) maxSubtreeHeight = h;
    }
    if (parentDepth + maxSubtreeHeight > FOLDER_MAX_DEPTH) {
      throw badRequest(`Folders can be nested at most ${FOLDER_MAX_DEPTH} levels deep`);
    }
  } else {
    const parentDepth = folderDepth(parentHex, nodes);
    if (parentDepth + 1 > FOLDER_MAX_DEPTH) {
      throw badRequest(`Folders can be nested at most ${FOLDER_MAX_DEPTH} levels deep`);
    }
  }
}

// The folder a body or query names, in this project, touched inside the caller's
// transaction (version + 1) so a concurrent delete of it conflicts and retries.
export async function claimFolder(repos: ProjectRepos, folderId: ObjectId, session: ClientSession): Promise<AssetFolderDoc> {
  const { matchedCount } = await repos.assetFolders.updateOne({ _id: folderId }, { $inc: { version: 1 } }, { session });
  if (!matchedCount) throw badRequest('That folder doesn’t exist in this project');
  return (await repos.assetFolders.findOne({ _id: folderId }, { session }))!;
}
