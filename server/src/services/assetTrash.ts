// Asset Trash: soft-deleting an asset sets deletedAt/deletedBy, hides it from live lists
// and signed public URLs, and queues an `asset_purge` job TRASH_RETENTION_DAYS later.
// Restoring brings it back (clearing folderId if its folder was removed in the meantime);
// deleting forever, emptying the Trash, or auto-purging deletes its files from FileStore
// and removes the AssetDoc.
import { ObjectId, type ClientSession } from 'mongodb';
import { TRASH_RETENTION_DAYS, trashPurgeDate } from '@opencms/shared';
import { collections, withTransaction } from '../db/mongo';
import { forProject, type ProjectRepos } from '../db/projectScope';
import type { AssetDoc } from '../db/schema';
import { HttpError, forbidden, notFound } from '../http/errors';
import type { ProjectAccess } from './access';
import { deleteAssetFiles } from './assets';
import { recordAudit, target } from './audit';
import { notTrashed, userNames } from './entries';
import { enqueueJob, registerJob } from './jobs';

const ASSET_PURGE_JOB = 'asset_purge';
const inTrash = { deletedAt: { $exists: true } } as const;

export function canTrashOrRestoreAsset(asset: AssetDoc, access: ProjectAccess, userId: ObjectId): boolean {
  const perms = access.permissions;
  return perms.has('assets.delete.any') || (perms.has('assets.upload') && asset.createdBy.equals(userId));
}

export function canDeleteAssetForever(access: ProjectAccess): boolean {
  return access.permissions.has('assets.delete.any');
}

function dropPurge(asset: AssetDoc, session: ClientSession) {
  return collections().jobs.deleteMany({ type: ASSET_PURGE_JOB, status: 'queued', 'payload.assetId': asset._id.toHexString() }, { session });
}

function queuePurge(asset: AssetDoc, deletedAt: Date, session?: ClientSession) {
  const payload = { projectId: asset.projectId.toHexString(), assetId: asset._id.toHexString() };
  return enqueueJob(ASSET_PURGE_JOB, payload, session, 3, trashPurgeDate(deletedAt));
}

export async function loadTrashedAsset(repos: ProjectRepos, id: ObjectId): Promise<AssetDoc> {
  const asset = await repos.assets.findOne({ _id: id, ...inTrash });
  if (!asset) throw notFound('That file isn’t in the Trash');
  return asset;
}

// Soft-deletes a live asset (refusing if published content still references it).
export async function trashAsset(asset: AssetDoc, actorId: ObjectId) {
  const repos = forProject(asset.projectId);
  const published = await repos.published.countDocuments({ assetIds: asset._id });
  if (published) {
    throw new HttpError(409, `Published content uses this file (${published} published ${published === 1 ? 'entry' : 'entries'}). Change or unpublish it first.`, {
      code: 'asset_in_use',
      published,
    });
  }
  const deletedAt = new Date();
  await withTransaction(async session => {
    const result = await repos.assets.updateOne(
      { _id: asset._id, ...notTrashed },
      { $set: { deletedAt, deletedBy: actorId, updatedBy: actorId, updatedAt: deletedAt } },
      { session },
    );
    if (result.matchedCount === 0) throw notFound('File not found');
    await recordAudit({
      projectId: asset.projectId,
      actorId,
      action: 'asset.trashed',
      target: target('asset', asset._id),
      details: { filename: asset.filename },
    }, session);
    await queuePurge(asset, deletedAt, session);
  });
  return { deletedAt, purgeAt: trashPurgeDate(deletedAt) };
}

// Restores a trashed asset to live. If its folder was deleted while it was in the Trash,
// it comes back unfiled (`folderId: null`).
export async function restoreAsset(asset: AssetDoc, actorId: ObjectId): Promise<AssetDoc> {
  const repos = forProject(asset.projectId);
  const now = new Date();
  await withTransaction(async session => {
    let keepFolder = asset.folderId ?? null;
    if (keepFolder) {
      const exists = await repos.assetFolders.findOne({ _id: keepFolder }, { projection: { _id: 1 }, session });
      if (!exists) keepFolder = null;
    }
    const result = await repos.assets.updateOne(
      { _id: asset._id, ...inTrash },
      { $set: { folderId: keepFolder, updatedBy: actorId, updatedAt: now }, $unset: { deletedAt: '', deletedBy: '' } },
      { session },
    );
    if (result.matchedCount === 0) throw notFound('That file isn’t in the Trash');
    await dropPurge(asset, session);
    await recordAudit({
      projectId: asset.projectId,
      actorId,
      action: 'asset.restored_from_trash',
      target: target('asset', asset._id),
      details: { filename: asset.filename },
    }, session);
  });
  return (await repos.assets.findOne({ _id: asset._id }))!;
}

// Permanently removes a trashed asset and its stored files.
export async function deleteAssetForever(asset: AssetDoc, actorId: ObjectId, how: 'deleted' | 'purged' = 'deleted'): Promise<boolean> {
  const repos = forProject(asset.projectId);
  let deleted = false;
  await withTransaction(async session => {
    deleted = false;
    const result = await repos.assets.deleteOne({ _id: asset._id, ...inTrash }, { session });
    if (result.deletedCount === 0) return;
    deleted = true;
    await dropPurge(asset, session);
    if (how === 'purged') {
      await recordAudit({
        projectId: asset.projectId,
        actorId,
        action: 'asset.purged',
        target: target('asset', asset._id),
        details: { filename: asset.filename, deletedAt: asset.deletedAt, days: TRASH_RETENTION_DAYS },
      }, session);
    } else {
      await recordAudit({
        projectId: asset.projectId,
        actorId,
        action: 'asset.deleted',
        target: target('asset', asset._id),
        details: { filename: asset.filename, forever: true },
      }, session);
    }
  });
  if (deleted) await deleteAssetFiles(asset);
  return deleted;
}

export async function emptyAssetTrash(repos: ProjectRepos, access: ProjectAccess, actorId: ObjectId): Promise<number> {
  if (!canDeleteAssetForever(access)) throw forbidden('Only people who may delete anyone’s files can empty the Trash');
  let n = 0;
  for (const asset of await repos.assets.find(inTrash).toArray()) {
    if (await deleteAssetForever(asset, actorId, 'deleted')) n++;
  }
  return n;
}

const ASSET_TRASH_LIST_MAX = 500;

export async function assetTrashList(repos: ProjectRepos, access: ProjectAccess, userId: ObjectId) {
  const [assets, total] = await Promise.all([
    repos.assets.find(inTrash).sort({ deletedAt: -1, _id: -1 }).limit(ASSET_TRASH_LIST_MAX).toArray(),
    repos.assets.countDocuments(inTrash),
  ]);
  const names = await userNames(assets.map(a => a.deletedBy!));
  const canDeleteForever = canDeleteAssetForever(access);
  return {
    total,
    retentionDays: TRASH_RETENTION_DAYS,
    canEmpty: canDeleteForever,
    items: assets.map(a => ({
      id: a._id.toHexString(),
      filename: a.filename,
      title: a.title,
      contentType: a.contentType,
      kind: a.kind,
      size: a.size,
      ...(a.width && { width: a.width, height: a.height }),
      deletedBy: { id: a.deletedBy!.toHexString(), name: names.get(a.deletedBy!.toHexString()) ?? null },
      deletedAt: a.deletedAt!,
      purgeAt: trashPurgeDate(a.deletedAt!),
      canRestore: canTrashOrRestoreAsset(a, access, userId),
      canDeleteForever,
    })),
  };
}

registerJob(ASSET_PURGE_JOB, {
  async run(payload) {
    const repos = forProject(new ObjectId(String(payload.projectId)));
    const asset = await repos.assets.findOne({ _id: new ObjectId(String(payload.assetId)), ...inTrash });
    if (!asset) return; // restored or deleted forever meanwhile
    if (trashPurgeDate(asset.deletedAt!).getTime() > Date.now()) {
      await queuePurge(asset, asset.deletedAt!);
      return;
    }
    await deleteAssetForever(asset, asset.deletedBy!, 'purged');
  },
});
