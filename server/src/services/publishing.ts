// Publishing (docs/design.md §8): copies an entry's saved version into an
// environment's published_entries, which is all the Delivery API ever reads.
// Publishing is separate from the workflow: it doesn't require approval, but the entry
// must be complete (pass full validation).
import { ObjectId } from 'mongodb';
import { withTransaction } from '../db/mongo';
import { forProject, type ProjectRepos } from '../db/projectScope';
import type { EntryDoc, PublishedEntryDoc } from '../db/schema';
import { HttpError, badRequest, forbidden } from '../http/errors';
import type { ProjectAccess } from './access';
import { recordAudit, target } from './audit';
import { checkReferences, entryActions, loadContentTypeContext, staleEntry, validateFields } from './entries';
import { emitEvent } from './webhooks';

// The shape of a published entry, in the Delivery API and in webhook payloads.
export function deliveryEntry(p: Omit<PublishedEntryDoc, '_id'>) {
  return {
    id: p.entryId.toHexString(),
    contentType: p.contentTypeUid,
    title: p.title,
    version: p.entryVersion,
    publishedAt: p.publishedAt,
    fields: p.fields,
  };
}

// 400 unless every uid is an environment of the project.
export async function checkEnvironments(repos: ProjectRepos, uids: string[]): Promise<string[]> {
  const unique = [...new Set(uids)];
  const found = await repos.environments.find({ uid: { $in: unique } }).toArray();
  const missing = unique.filter(u => !found.some(e => e.uid === u));
  if (missing.length) throw badRequest(`No such environment: ${missing.join(', ')}`);
  return unique;
}

// `scheduled`: done by a scheduled action (services/scheduling.ts); `bulk`: one of a bulk
// action (services/bulk.ts). The audit record says which.
type PublishOptions = { scheduled?: boolean; bulk?: boolean };
const how = (opts: PublishOptions) => ({ ...(opts.scheduled && { scheduled: true }), ...(opts.bulk && { bulk: true }) });

// POST /entries/:id/publish, and each entry of a bulk publish: the caller's rights, then the
// version they saw (bulk actions take the current one). `environments` already checked.
export async function publishAs(entry: EntryDoc, access: ProjectAccess, userId: ObjectId, environments: string[], opts: { version?: number; bulk?: boolean } = {}) {
  if (!entryActions(entry, access, userId).canPublish) throw forbidden('You can’t publish this entry');
  if (opts.version !== undefined && entry.version !== opts.version) throw staleEntry();
  await publishEntry(entry.projectId, entry, environments, userId, { bulk: opts.bulk });
}

// POST /entries/:id/unpublish, and each entry of a bulk unpublish. `strict` (bulk): 409
// not_published when it isn't live in any of them, rather than doing nothing.
export async function unpublishAs(entry: EntryDoc, access: ProjectAccess, userId: ObjectId, environments: string[], opts: { bulk?: boolean; strict?: boolean } = {}) {
  if (!entryActions(entry, access, userId).canUnpublish) throw forbidden('You can’t unpublish this entry');
  const removed = await unpublishEntry(entry.projectId, entry, environments, userId, { bulk: opts.bulk });
  if (opts.strict && removed.length === 0) {
    throw new HttpError(409, `It isn’t live in ${environments.join(' or ')}`, { code: 'not_published' });
  }
  return removed;
}

export async function publishEntry(projectId: ObjectId, entry: EntryDoc, environments: string[], actorId: ObjectId, opts: PublishOptions = {}) {
  const repos = forProject(projectId);
  const ctx = await loadContentTypeContext(repos, entry.contentTypeUid);
  if (!ctx) throw badRequest('The entry’s content type no longer exists');
  // Full validation; the parsed values also leave out fields removed from the schema.
  const fields = validateFields(ctx, entry.fields, false);
  await checkReferences(repos, ctx, fields, { full: true });

  const now = new Date();
  const copies: Omit<PublishedEntryDoc, '_id'>[] = environments.map(environment => ({
    projectId, environment, entryId: entry._id, contentTypeUid: entry.contentTypeUid,
    contentTypeVersion: ctx.doc.version, entryVersion: entry.version, title: entry.title, fields,
    translations: entry.translations ?? {}, assetIds: entry.assetIds ?? [],
    publishedBy: actorId, publishedAt: now,
  }));
  await withTransaction(async session => {
    for (const copy of copies) {
      await repos.published.updateOne(
        { environment: copy.environment, entryId: entry._id },
        { $set: copy, $setOnInsert: { _id: new ObjectId() } },
        { upsert: true, session },
      );
    }
    await recordAudit({
      projectId, actorId, action: 'entry.published', target: target('entry', entry._id),
      details: { title: entry.title, contentType: entry.contentTypeUid, version: entry.version, environments, ...how(opts) },
    }, session);
  });
  for (const copy of copies) await emitEvent(projectId, 'entry.published', { entry: deliveryEntry(copy) }, copy.environment);
}

// Returns the environments it was actually removed from.
export async function unpublishEntry(projectId: ObjectId, entry: EntryDoc, environments: string[], actorId: ObjectId, opts: PublishOptions = {}): Promise<string[]> {
  const repos = forProject(projectId);
  const live = await repos.published.find({ entryId: entry._id, environment: { $in: environments } }).toArray();
  if (live.length === 0) return [];
  await withTransaction(async session => {
    await repos.published.deleteMany({ entryId: entry._id, environment: { $in: live.map(p => p.environment) } }, { session });
    await recordAudit({
      projectId, actorId, action: 'entry.unpublished', target: target('entry', entry._id),
      details: { title: entry.title, contentType: entry.contentTypeUid, environments: live.map(p => p.environment), ...how(opts) },
    }, session);
  });
  for (const p of live) {
    await emitEvent(projectId, 'entry.unpublished', { entry: { id: entry._id.toHexString(), contentType: entry.contentTypeUid, title: entry.title } }, p.environment);
  }
  return live.map(p => p.environment);
}

// Where an entry is live, for the entry DTOs.
export async function publishedStatus(repos: ProjectRepos, entryIds: ObjectId[]) {
  const docs = await repos.published.find({ entryId: { $in: entryIds } }, { projection: { fields: 0 } }).toArray();
  const byEntry = new Map<string, { environment: string; version: number; publishedAt: Date }[]>();
  for (const d of docs) {
    const key = d.entryId.toHexString();
    byEntry.set(key, [...(byEntry.get(key) ?? []), { environment: d.environment, version: d.entryVersion, publishedAt: d.publishedAt }]);
  }
  return byEntry;
}