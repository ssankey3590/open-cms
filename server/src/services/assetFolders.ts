import type { ClientSession, ObjectId } from 'mongodb';
import { ASSET_FOLDER_LIMITS, folderNameKey, folderNameProblem } from '@opencms/shared';
import type { ProjectRepos } from '../db/projectScope';
import type { AssetFolderDoc } from '../db/schema';
import { HttpError, badRequest } from '../http/errors';

// Asset folders (shared/assetFolders.ts, docs/design.md §7 "Folders").

export function folderDto(f: AssetFolderDoc, assets: number) {
  return { id: f._id.toHexString(), name: f.name, assets, createdAt: f.createdAt, updatedAt: f.updatedAt };
}

// How many files each folder holds, and how many are in none.
export async function folderCounts(repos: ProjectRepos): Promise<{ byFolder: Map<string, number>; unfiled: number }> {
  const rows = await repos.assets.aggregate<{ _id: ObjectId | null; n: number }>([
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
  repos.assets.countDocuments({ folderId }, { session });

// A checked, trimmed name that no other folder of the project has (whatever its case).
export async function availableName(repos: ProjectRepos, name: string, except?: ObjectId): Promise<{ name: string; nameKey: string }> {
  const problem = folderNameProblem(name);
  if (problem) throw badRequest(problem);
  const trimmed = name.trim();
  const nameKey = folderNameKey(trimmed);
  const taken = await repos.assetFolders.findOne({ nameKey, ...(except && { _id: { $ne: except } }) });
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

// The folder a body or query names, in this project, touched inside the caller's
// transaction (version + 1) so a concurrent delete of it conflicts and retries.
export async function claimFolder(repos: ProjectRepos, folderId: ObjectId, session: ClientSession): Promise<AssetFolderDoc> {
  const { matchedCount } = await repos.assetFolders.updateOne({ _id: folderId }, { $inc: { version: 1 } }, { session });
  if (!matchedCount) throw badRequest('That folder doesn’t exist in this project');
  return (await repos.assetFolders.findOne({ _id: folderId }, { session }))!;
}
