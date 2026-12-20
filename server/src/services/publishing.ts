// Publishing (docs/design.md §8): copies an entry's saved version into an
// environment's published_entries, which is all the Delivery API ever reads.
// Publishing is separate from the workflow: it doesn't require approval, but the entry
// must be complete (pass full validation).
import { ObjectId, type ClientSession } from 'mongodb';
import { withTransaction } from '../db/mongo';
import { forProject, type ProjectRepos } from '../db/projectScope';
import type { EntryDoc, PublishedEntryDoc } from '../db/schema';
import { HttpError, badRequest, forbidden } from '../http/errors';
import type { ProjectAccess } from './access';
import { recordAudit, target } from './audit';
import { checkReferences, entryActions, loadContentTypeContext, staleEntry, validateFields } from './entries';
import { searchOf } from './search';
import { recordSyncEvent } from './sync';
import { checkTaxonomyTerms, loadTaxonomyMap } from './taxonomies';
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

// The shape of a live draft entry in the Preview Delivery API (/v1/preview).
export function draftDeliveryEntry(e: EntryDoc) {
  return {
    id: e._id.toHexString(),
    contentType: e.contentTypeUid,
    title: e.title,
    version: e.version,
    workflowStage: e.workflowStage,
    updatedAt: e.updatedAt,
    publishedAt: e.updatedAt,
    draft: true as const,
    fields: e.fields,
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

// `release`: done by a content release (services/releases.ts), named in the audit record.
type WriteOptions = PublishOptions & { release?: string };
const how = (opts: WriteOptions) => ({
  ...(opts.scheduled && { scheduled: true }), ...(opts.bulk && { bulk: true }), ...(opts.release && { release: opts.release }),
});

export type PreparedPublish = { entry: EntryDoc; environments: string[]; copies: Omit<PublishedEntryDoc, '_id'>[] };

// Full validation (the parsed values also leave out fields removed from the schema) and the
// published copies to write. Throws the reason it can't be published.
export async function preparePublish(projectId: ObjectId, entry: EntryDoc, environments: string[], actorId: ObjectId): Promise<PreparedPublish> {
  const repos = forProject(projectId);
  const ctx = await loadContentTypeContext(repos, entry.contentTypeUid);
  if (!ctx) throw badRequest('The entry’s content type no longer exists');
  const fields = validateFields(ctx, entry.fields, false);
  await checkReferences(repos, ctx, fields, { full: true });
  await checkTaxonomyTerms(repos, ctx.resolved, fields, { full: true });
  const taxonomies = await loadTaxonomyMap(repos);
  const search = searchOf(ctx.resolved, { fields, translations: entry.translations }, taxonomies);
  const now = new Date();
  const copies = environments.map(environment => ({
    projectId, environment, entryId: entry._id, contentTypeUid: entry.contentTypeUid,
    contentTypeVersion: ctx.doc.version, entryVersion: entry.version, title: entry.title, fields,
    translations: entry.translations ?? {}, assetIds: entry.assetIds ?? [],
    ...(search.length && { search }),
    publishedBy: actorId, publishedAt: now,
  }));
  return { entry, environments, copies };
}

// Inside a transaction: the copies, sync events, and the audit record.
export async function writePublish(p: PreparedPublish, actorId: ObjectId, opts: WriteOptions, session: ClientSession) {
  const { entry } = p;
  const repos = forProject(entry.projectId);
  for (const copy of p.copies) {
    await repos.published.updateOne(
      { environment: copy.environment, entryId: entry._id },
      { $set: copy, $setOnInsert: { _id: new ObjectId() } },
      { upsert: true, session },
    );
    await recordSyncEvent(repos, {
      environment: copy.environment,
      kind: 'entry',
      action: 'upsert',
      itemId: entry._id,
      contentTypeUid: entry.contentTypeUid,
      at: copy.publishedAt,
    }, session);
  }
  await recordAudit({
    projectId: entry.projectId, actorId, action: 'entry.published', target: target('entry', entry._id),
    details: { title: entry.title, contentType: entry.contentTypeUid, version: entry.version, environments: p.environments, ...how(opts) },
  }, session);
}

// After the commit: the webhooks.
export async function announcePublish(p: PreparedPublish) {
  for (const copy of p.copies) await emitEvent(p.entry.projectId, 'entry.published', { entry: deliveryEntry(copy) }, copy.environment);
}

export async function publishEntry(projectId: ObjectId, entry: EntryDoc, environments: string[], actorId: ObjectId, opts: PublishOptions = {}) {
  const prepared = await preparePublish(projectId, entry, environments, actorId);
  await withTransaction(session => writePublish(prepared, actorId, opts, session));
  await announcePublish(prepared);
}

export type PreparedUnpublish = { entry: EntryDoc; live: string[] };

// Where it's live of those environments (nothing to do when none).
export async function prepareUnpublish(projectId: ObjectId, entry: EntryDoc, environments: string[]): Promise<PreparedUnpublish> {
  const live = await forProject(projectId).published.find({ entryId: entry._id, environment: { $in: environments } }, { projection: { environment: 1 } }).toArray();
  return { entry, live: live.map(p => p.environment) };
}

export async function writeUnpublish(p: PreparedUnpublish, actorId: ObjectId, opts: WriteOptions, session: ClientSession) {
  if (!p.live.length) return;
  const { entry } = p;
  const repos = forProject(entry.projectId);
  const now = new Date();
  await repos.published.deleteMany({ entryId: entry._id, environment: { $in: p.live } }, { session });
  for (const environment of p.live) {
    await recordSyncEvent(repos, {
      environment,
      kind: 'entry',
      action: 'delete',
      itemId: entry._id,
      contentTypeUid: entry.contentTypeUid,
      at: now,
    }, session);
  }
  await recordAudit({
    projectId: entry.projectId, actorId, action: 'entry.unpublished', target: target('entry', entry._id),
    details: { title: entry.title, contentType: entry.contentTypeUid, environments: p.live, ...how(opts) },
  }, session);
}

export async function announceUnpublish(p: PreparedUnpublish) {
  const { entry } = p;
  for (const environment of p.live) {
    await emitEvent(entry.projectId, 'entry.unpublished', { entry: { id: entry._id.toHexString(), contentType: entry.contentTypeUid, title: entry.title } }, environment);
  }
}

// Returns the environments it was actually removed from.
export async function unpublishEntry(projectId: ObjectId, entry: EntryDoc, environments: string[], actorId: ObjectId, opts: PublishOptions = {}): Promise<string[]> {
  const prepared = await prepareUnpublish(projectId, entry, environments);
  if (!prepared.live.length) return [];
  await withTransaction(session => writeUnpublish(prepared, actorId, opts, session));
  await announceUnpublish(prepared);
  return prepared.live;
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