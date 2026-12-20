// Publishing (docs/design.md §8): copies an entry's saved version into an
// environment's published_entries, which is all the Delivery API ever reads.
// Publishing is separate from the workflow: it doesn't require approval, but the entry
// must be complete (pass full validation).
import { ObjectId, type ClientSession } from 'mongodb';
import type { Translations } from '@opencms/shared';
import { collections, withTransaction } from '../db/mongo';
import { forProject, type ProjectRepos } from '../db/projectScope';
import type { EntryDoc, PublishedEntryDoc } from '../db/schema';
import { HttpError, badRequest, forbidden } from '../http/errors';
import type { ProjectAccess } from './access';
import { assetIdsOf } from './assets';
import { recordAudit, target } from './audit';
import { checkReferences, entryActions, loadContentTypeContext, staleEntry, validateFields } from './entries';
import { checkLocales, projectLocales } from './locales';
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
type PublishOptions = { scheduled?: boolean; bulk?: boolean; locales?: string[] };

// POST /entries/:id/publish, and each entry of a bulk publish: the caller's rights, then the
// version they saw (bulk actions take the current one). `environments` already checked.
export async function publishAs(entry: EntryDoc, access: ProjectAccess, userId: ObjectId, environments: string[], opts: { version?: number; bulk?: boolean; locales?: string[] } = {}) {
  if (!entryActions(entry, access, userId).canPublish) throw forbidden('You can’t publish this entry');
  if (opts.version !== undefined && entry.version !== opts.version) throw staleEntry();
  await publishEntry(entry.projectId, entry, environments, userId, { bulk: opts.bulk, locales: opts.locales });
}

// POST /entries/:id/unpublish, and each entry of a bulk unpublish. `strict` (bulk): 409
// not_published when it isn't live in any of them, rather than doing nothing.
export async function unpublishAs(entry: EntryDoc, access: ProjectAccess, userId: ObjectId, environments: string[], opts: { bulk?: boolean; strict?: boolean; locales?: string[] } = {}) {
  if (!entryActions(entry, access, userId).canUnpublish) throw forbidden('You can’t unpublish this entry');
  const removed = await unpublishEntry(entry.projectId, entry, environments, userId, { bulk: opts.bulk, locales: opts.locales });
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

export type PreparedPublish = { entry: EntryDoc; environments: string[]; locales?: string[]; copies: Omit<PublishedEntryDoc, '_id'>[] };

// Full validation (the parsed values also leave out fields removed from the schema) and the
// published copies to write. Throws the reason it can't be published.
// When `opts.locales` is provided, only those locales are merged into each environment's
// published copy, preserving already-published other locales.
export async function preparePublish(projectId: ObjectId, entry: EntryDoc, environments: string[], actorId: ObjectId, opts: { locales?: string[] } = {}): Promise<PreparedPublish> {
  const repos = forProject(projectId);
  const ctx = await loadContentTypeContext(repos, entry.contentTypeUid);
  if (!ctx) throw badRequest('The entry’s content type no longer exists');
  const fields = validateFields(ctx, entry.fields, false);
  await checkReferences(repos, ctx, fields, { full: true });
  await checkTaxonomyTerms(repos, ctx.resolved, fields, { full: true });
  const taxonomies = await loadTaxonomyMap(repos);
  const search = searchOf(ctx.resolved, { fields, translations: entry.translations }, taxonomies);
  const now = new Date();

  if (opts.locales) {
    const project = await collections().projects.findOne({ _id: projectId }, { projection: { locales: 1, defaultLocale: 1 } });
    const targetLocales = checkLocales(project ?? {}, opts.locales);
    const { locales: projLocales, defaultLocale } = projectLocales(project ?? {});
    const allCodes = projLocales.map(l => l.code);
    const existingDocs = await repos.published.find({ entryId: entry._id, environment: { $in: environments } }).toArray();
    const existingByEnv = new Map(existingDocs.map(d => [d.environment, d]));
    const includeDefault = targetLocales.includes(defaultLocale);

    const copies: Omit<PublishedEntryDoc, '_id'>[] = environments.map(environment => {
      const existing = existingByEnv.get(environment);
      const publishedLocales = existing
        ? [...new Set([...(existing.publishedLocales ?? allCodes), ...targetLocales])]
        : targetLocales;
      const mergedFields = existing && !includeDefault ? existing.fields : fields;
      const mergedTitle = existing && !includeDefault ? existing.title : entry.title;
      const mergedTranslations: Translations = existing ? { ...(existing.translations ?? {}) } : {};
      for (const loc of targetLocales) {
        if (loc === defaultLocale) continue;
        const val = entry.translations?.[loc];
        if (val && Object.keys(val).length > 0) mergedTranslations[loc] = val;
        else delete mergedTranslations[loc];
      }
      return {
        projectId, environment, entryId: entry._id, contentTypeUid: entry.contentTypeUid,
        contentTypeVersion: ctx.doc.version, entryVersion: entry.version, title: mergedTitle,
        fields: mergedFields, translations: mergedTranslations, publishedLocales,
        assetIds: assetIdsOf(ctx, mergedFields, mergedTranslations),
        publishedBy: actorId, publishedAt: now,
      };
    });
    return { entry, environments, locales: targetLocales, copies };
  }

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
      {
        $set: copy,
        ...(copy.publishedLocales === undefined && { $unset: { publishedLocales: '' } }),
        $setOnInsert: { _id: new ObjectId() },
      },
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
    details: {
      title: entry.title, contentType: entry.contentTypeUid, version: entry.version, environments: p.environments,
      ...(p.locales && { locales: p.locales }),
      ...how(opts),
    },
  }, session);
}

// After the commit: the webhooks.
export async function announcePublish(p: PreparedPublish) {
  for (const copy of p.copies) await emitEvent(p.entry.projectId, 'entry.published', { entry: deliveryEntry(copy) }, copy.environment);
}

export async function publishEntry(projectId: ObjectId, entry: EntryDoc, environments: string[], actorId: ObjectId, opts: PublishOptions = {}) {
  const prepared = await preparePublish(projectId, entry, environments, actorId, { locales: opts.locales });
  await withTransaction(session => writePublish(prepared, actorId, opts, session));
  await announcePublish(prepared);
}

export type PreparedUnpublish = {
  entry: EntryDoc;
  live: string[];
  locales?: string[];
  deleteEnvs: string[];
  updateCopies: { environment: string; publishedLocales: string[]; translations: Translations }[];
};

// Where it's live of those environments (nothing to do when none).
// When `opts.locales` is provided, removes only those locales from each live environment,
// deleting the published copy entirely if no locales remain.
export async function prepareUnpublish(projectId: ObjectId, entry: EntryDoc, environments: string[], opts: { locales?: string[] } = {}): Promise<PreparedUnpublish> {
  if (!opts.locales) {
    const docs = await forProject(projectId).published.find({ entryId: entry._id, environment: { $in: environments } }, { projection: { environment: 1 } }).toArray();
    const live = docs.map(p => p.environment);
    return { entry, live, deleteEnvs: live, updateCopies: [] };
  }
  const project = await collections().projects.findOne({ _id: projectId }, { projection: { locales: 1, defaultLocale: 1 } });
  const targetLocales = checkLocales(project ?? {}, opts.locales);
  const { locales: projLocales } = projectLocales(project ?? {});
  const allCodes = projLocales.map(l => l.code);
  const docs = await forProject(projectId).published.find({ entryId: entry._id, environment: { $in: environments } }).toArray();

  const live: string[] = [];
  const deleteEnvs: string[] = [];
  const updateCopies: PreparedUnpublish['updateCopies'] = [];
  for (const doc of docs) {
    const currentLocales = doc.publishedLocales ?? allCodes;
    const remaining = currentLocales.filter(c => !targetLocales.includes(c));
    if (remaining.length === currentLocales.length) continue;
    live.push(doc.environment);
    if (remaining.length === 0) {
      deleteEnvs.push(doc.environment);
    } else {
      const nextTranslations: Translations = { ...(doc.translations ?? {}) };
      for (const c of targetLocales) delete nextTranslations[c];
      updateCopies.push({ environment: doc.environment, publishedLocales: remaining, translations: nextTranslations });
    }
  }
  return { entry, live, locales: targetLocales, deleteEnvs, updateCopies };
}

export async function writeUnpublish(p: PreparedUnpublish, actorId: ObjectId, opts: WriteOptions, session: ClientSession) {
  if (!p.live.length) return;
  const { entry } = p;
  const repos = forProject(entry.projectId);
  const now = new Date();
  if (p.deleteEnvs.length) {
    await repos.published.deleteMany({ entryId: entry._id, environment: { $in: p.deleteEnvs } }, { session });
    for (const environment of p.deleteEnvs) {
      await recordSyncEvent(repos, {
        environment,
        kind: 'entry',
        action: 'delete',
        itemId: entry._id,
        contentTypeUid: entry.contentTypeUid,
        at: now,
      }, session);
    }
  }
  for (const u of p.updateCopies) {
    await repos.published.updateOne(
      { entryId: entry._id, environment: u.environment },
      { $set: { publishedLocales: u.publishedLocales, translations: u.translations } },
      { session },
    );
    await recordSyncEvent(repos, {
      environment: u.environment,
      kind: 'entry',
      action: 'upsert',
      itemId: entry._id,
      contentTypeUid: entry.contentTypeUid,
      at: now,
    }, session);
  }
  await recordAudit({
    projectId: entry.projectId, actorId, action: 'entry.unpublished', target: target('entry', entry._id),
    details: {
      title: entry.title, contentType: entry.contentTypeUid, environments: p.live,
      ...(p.locales && { locales: p.locales }),
      ...how(opts),
    },
  }, session);
}

export async function announceUnpublish(p: PreparedUnpublish) {
  const { entry } = p;
  for (const environment of p.live) {
    await emitEvent(entry.projectId, 'entry.unpublished', {
      entry: { id: entry._id.toHexString(), contentType: entry.contentTypeUid, title: entry.title },
      ...(p.locales && { locales: p.locales }),
    }, environment);
  }
}

// Returns the environments it was actually removed from.
export async function unpublishEntry(projectId: ObjectId, entry: EntryDoc, environments: string[], actorId: ObjectId, opts: PublishOptions = {}): Promise<string[]> {
  const prepared = await prepareUnpublish(projectId, entry, environments, { locales: opts.locales });
  if (!prepared.live.length) return [];
  await withTransaction(session => writeUnpublish(prepared, actorId, opts, session));
  await announceUnpublish(prepared);
  return prepared.live;
}

// Where an entry is live, for the entry DTOs.
export async function publishedStatus(repos: ProjectRepos, entryIds: ObjectId[]) {
  const docs = await repos.published.find({ entryId: { $in: entryIds } }, { projection: { fields: 0, translations: 0 } }).toArray();
  const byEntry = new Map<string, { environment: string; version: number; publishedAt: Date; publishedLocales?: string[] }[]>();
  for (const d of docs) {
    const key = d.entryId.toHexString();
    byEntry.set(key, [...(byEntry.get(key) ?? []), {
      environment: d.environment, version: d.entryVersion, publishedAt: d.publishedAt,
      ...(d.publishedLocales && { publishedLocales: d.publishedLocales }),
    }]);
  }
  return byEntry;
}