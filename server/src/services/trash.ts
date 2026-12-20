// The Trash (docs/design.md §4, "The Trash"). Deleting an entry only marks it (`deletedAt`,
// `deletedBy`): it leaves every environment at once and every read of live entries skips it
// (`notTrashed`), but it keeps its history, so it can be restored, as a draft, until it's
// purged TRASH_RETENTION_DAYS later by an `entry_purge` job queued for that moment.
// Deleting forever (by hand, by emptying the Trash or by the purge) removes the entry and
// its history in one transaction.
import { ObjectId, type ClientSession } from 'mongodb';
import { TRASH_RETENTION_DAYS, canDeleteEntryForever, canRestoreEntry, trashPurgeDate } from '@opencms/shared';
import { collections, withTransaction } from '../db/mongo';
import { forProject, type ProjectRepos } from '../db/projectScope';
import type { EntryDoc } from '../db/schema';
import { HttpError, forbidden, notFound } from '../http/errors';
import { entryPermissions, type ProjectAccess } from './access';
import { recordAudit, target } from './audit';
import { entryActions, loadContentTypeContext, notTrashed, recordEntryVersion, staleEntry, userNames } from './entries';
import { restoringUniqueKeys } from './uniqueValues';
import { enqueueJob, registerJob } from './jobs';
import { cancelForEntry } from './scheduling';
import { recordSyncEvent } from './sync';
import { emitEvent } from './webhooks';

const PURGE_JOB = 'entry_purge';
const inTrash = { deletedAt: { $exists: true } } as const;

const entryRef = (entry: EntryDoc) => ({ id: entry._id.toHexString(), contentType: entry.contentTypeUid, title: entry.title });

// `bulk`: one of a bulk action (services/bulk.ts), which the audit record says.
export type TrashOptions = { bulk?: boolean };

async function audit(entry: EntryDoc, actorId: ObjectId, action: string, details: Record<string, unknown>, session: ClientSession, opts: TrashOptions = {}) {
  await recordAudit({
    projectId: entry.projectId, actorId, action, target: target('entry', entry._id),
    details: { title: entry.title, contentType: entry.contentTypeUid, ...details, ...(opts.bulk && { bulk: true }) },
  }, session);
}

// The rights checks of DELETE /entries/:id, POST /entries/:id/restore and DELETE /trash/:id,
// which bulk actions share.
export async function trashAs(entry: EntryDoc, access: ProjectAccess, userId: ObjectId, opts: TrashOptions = {}) {
  if (!entryActions(entry, access, userId).canDelete) throw forbidden('You can’t delete this entry');
  return trashEntry(entry, userId, opts);
}

export async function restoreAs(entry: EntryDoc, access: ProjectAccess, userId: ObjectId, opts: TrashOptions = {}) {
  if (!canRestoreEntry(entryPermissions(access, entry.contentTypeUid), entry.createdBy.equals(userId))) throw forbidden('You can’t restore this entry');
  return restoreEntry(entry, userId, opts);
}

export async function deleteForeverAs(entry: EntryDoc, access: ProjectAccess, userId: ObjectId, opts: TrashOptions = {}) {
  if (!canDeleteEntryForever(entryPermissions(access, entry.contentTypeUid))) {
    throw forbidden('Only people who may delete anyone’s entries can delete one forever');
  }
  return deleteForever(entry, userId, 'deleted', opts);
}

// The purge waiting for this entry, if any (restoring or deleting it forever drops it).
function dropPurge(entry: EntryDoc, session: ClientSession) {
  return collections().jobs.deleteMany({ type: PURGE_JOB, status: 'queued', 'payload.entryId': entry._id.toHexString() }, { session });
}

function queuePurge(entry: EntryDoc, deletedAt: Date, session?: ClientSession) {
  const payload = { projectId: entry.projectId.toHexString(), entryId: entry._id.toHexString() };
  return enqueueJob(PURGE_JOB, payload, session, 3, trashPurgeDate(deletedAt));
}

// 404 unless the entry is in this project's Trash.
export async function loadTrashedEntry(repos: ProjectRepos, id: ObjectId): Promise<EntryDoc> {
  const entry = await repos.entries.findOne({ _id: id, ...inTrash });
  if (!entry) throw notFound('That entry isn’t in the Trash');
  return entry;
}

// Moves a live entry to the Trash and takes it off every environment (webhooks get an
// `entry.unpublished` per environment, as for unpublishing). Its version goes up, so a save
// made from what was open before fails as stale instead of writing to a trashed entry.
export async function trashEntry(entry: EntryDoc, actorId: ObjectId, opts: TrashOptions = {}) {
  const repos = forProject(entry.projectId);
  const deletedAt = new Date();
  let environments: string[] = [];
  await withTransaction(async session => {
    const live = await repos.published.find({ entryId: entry._id }, { projection: { environment: 1 }, session }).toArray();
    environments = live.map(p => p.environment);
    // Its unique values are free while it's in the Trash (services/uniqueValues.ts).
    const result = await repos.entries.updateOne(
      { _id: entry._id, ...notTrashed },
      [
        { $set: { deletedAt, deletedBy: actorId, version: { $add: ['$version', 1] }, trashedUniqueKeys: '$uniqueKeys' } },
        { $unset: 'uniqueKeys' },
      ],
      { session },
    );
    if (result.matchedCount === 0) throw notFound('Entry not found');
    await repos.published.deleteMany({ entryId: entry._id }, { session });
    for (const environment of environments) {
      await recordSyncEvent(repos, {
        environment,
        kind: 'entry',
        action: 'delete',
        itemId: entry._id,
        contentTypeUid: entry.contentTypeUid,
        at: deletedAt,
      }, session);
    }
    await audit(entry, actorId, 'entry.trashed', { environments }, session, opts);
    await queuePurge(entry, deletedAt, session);
    await cancelForEntry(entry, actorId, 'The entry was moved to the Trash', session);
  });
  for (const environment of environments) {
    await emitEvent(entry.projectId, 'entry.unpublished', { entry: entryRef(entry), trashed: true }, environment);
  }
  return { deletedAt, purgeAt: trashPurgeDate(deletedAt) };
}

// Back from the Trash as a draft, with its history and a snapshot saying so; never published
// again on its own.
export async function restoreEntry(entry: EntryDoc, actorId: ObjectId, opts: TrashOptions = {}): Promise<EntryDoc> {
  const repos = forProject(entry.projectId);
  const next: EntryDoc = { ...entry, workflowStage: 'draft', version: entry.version + 1, updatedBy: actorId, updatedAt: new Date() };
  delete next.deletedAt;
  delete next.deletedBy;
  delete next.trashedUniqueKeys;
  if (entry.trashedUniqueKeys) next.uniqueKeys = entry.trashedUniqueKeys;
  const ctx = await loadContentTypeContext(repos, entry.contentTypeUid);
  const schema = ctx?.resolved ?? [];
  // Its unique values come back with it, unless another entry took one meanwhile (409).
  await restoringUniqueKeys(repos, entry, schema, () => withTransaction(async session => {
    if (ctx?.doc.singleton) {
      await repos.contentTypes.updateOne({ uid: ctx.doc.uid }, { $inc: { singletonVersion: 1 } }, { session });
      const existing = await repos.entries.findOne({ contentTypeUid: entry.contentTypeUid, ...notTrashed }, { projection: { _id: 1 }, session });
      if (existing) {
        throw new HttpError(409, `${ctx.doc.title} is a singleton and already has an entry. Delete it first to restore this one.`, {
          code: 'singleton_exists',
          entryId: existing._id.toHexString(),
        });
      }
    }
    const result = await repos.entries.updateOne(
      { _id: entry._id, version: entry.version, ...inTrash },
      [
        { $set: { workflowStage: 'draft', updatedBy: actorId, updatedAt: next.updatedAt, version: { $add: ['$version', 1] }, uniqueKeys: '$trashedUniqueKeys' } },
        { $unset: ['deletedAt', 'deletedBy', 'trashedUniqueKeys'] },
      ],
      { session },
    );
    if (result.matchedCount === 0) throw staleEntry();
    await recordEntryVersion(repos, next, 'restored_from_trash', actorId, session);
    await audit(next, actorId, 'entry.restored_from_trash', { from: entry.workflowStage }, session, opts);
    await dropPurge(entry, session);
  }));
  return next;
}

// Deletes a trashed entry, its history, comments and open editors for good. `purged`: the Trash's own clean-up
// (audited as `entry.purged`, by the person who trashed it). False if it was no longer there.
export async function deleteForever(entry: EntryDoc, actorId: ObjectId, how: 'deleted' | 'purged' = 'deleted', opts: TrashOptions = {}): Promise<boolean> {
  const repos = forProject(entry.projectId);
  let deleted = false;
  await withTransaction(async session => {
    deleted = false;
    const result = await repos.entries.deleteOne({ _id: entry._id, ...inTrash }, { session });
    if (result.deletedCount === 0) return;
    deleted = true;
    await repos.entryVersions.deleteMany({ entryId: entry._id }, { session });
    await repos.comments.deleteMany({ entryId: entry._id }, { session });
    await repos.presence.deleteMany({ entryId: entry._id }, { session });
    await repos.published.deleteMany({ entryId: entry._id }, { session });   // none: trashing removed them
    await repos.scheduled.deleteMany({ entryId: entry._id }, { session });   // all cancelled or past by now
    await dropPurge(entry, session);
    if (how === 'purged') await audit(entry, actorId, 'entry.purged', { deletedAt: entry.deletedAt, days: TRASH_RETENTION_DAYS }, session);
    else await audit(entry, actorId, 'entry.deleted', { forever: true }, session, opts);
  });
  if (deleted) await emitEvent(entry.projectId, 'entry.deleted', { entry: entryRef(entry), environments: [] });
  return deleted;
}

// Deletes forever every entry in the Trash the caller may (`.any` delete right for its
// content type). Returns how many.
export async function emptyTrash(repos: ProjectRepos, access: ProjectAccess, actorId: ObjectId): Promise<number> {
  let n = 0;
  for (const entry of await repos.entries.find(inTrash, { projection: { fields: 0, translations: 0 } }).toArray()) {
    if (!canDeleteEntryForever(entryPermissions(access, entry.contentTypeUid))) continue;
    if (await deleteForever(entry, actorId)) n++;
  }
  return n;
}

const TRASH_LIST_MAX = 500;

// GET /trash: newest first, with what the caller may do with each entry.
export async function trashList(repos: ProjectRepos, access: ProjectAccess, userId: ObjectId) {
  const [entries, total, contentTypes] = await Promise.all([
    repos.entries.find(inTrash, { projection: { fields: 0, translations: 0 } }).sort({ deletedAt: -1, _id: -1 }).limit(TRASH_LIST_MAX).toArray(),
    repos.entries.countDocuments(inTrash),
    repos.contentTypes.find({}, { projection: { uid: 1, title: 1 } }).toArray(),
  ]);
  const titles = new Map(contentTypes.map(ct => [ct.uid, ct.title]));
  const names = await userNames(entries.map(e => e.deletedBy!));
  return {
    total,
    retentionDays: TRASH_RETENTION_DAYS,
    canEmpty: canDeleteEntryForever(access.permissions),
    items: entries.map(e => {
      const perms = entryPermissions(access, e.contentTypeUid);
      return {
        id: e._id.toHexString(),
        title: e.title,
        contentType: { uid: e.contentTypeUid, title: titles.get(e.contentTypeUid) ?? e.contentTypeUid },
        workflowStage: e.workflowStage,
        deletedBy: { id: e.deletedBy!.toHexString(), name: names.get(e.deletedBy!.toHexString()) ?? null },
        deletedAt: e.deletedAt!,
        purgeAt: trashPurgeDate(e.deletedAt!),
        canRestore: canRestoreEntry(perms, e.createdBy.equals(userId)),
        canDeleteForever: canDeleteEntryForever(perms),
      };
    }),
  };
}

registerJob(PURGE_JOB, {
  async run(payload) {
    const repos = forProject(new ObjectId(String(payload.projectId)));
    const entry = await repos.entries.findOne({ _id: new ObjectId(String(payload.entryId)), ...inTrash });
    if (!entry) return;   // restored or deleted meanwhile
    // Not due yet (its job ran early): wait for its own date.
    if (trashPurgeDate(entry.deletedAt!).getTime() > Date.now()) {
      await queuePurge(entry, entry.deletedAt!);
      return;
    }
    await deleteForever(entry, entry.deletedBy!, 'purged');
  },
});
