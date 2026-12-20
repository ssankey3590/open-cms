// Entry duplication, incoming references ("Where used"), and reference-aware publishing.
import { ObjectId } from 'mongodb';
import {
  PUBLISH_CHECK_MAX_DEPTH,
  collectReferences,
  prepareDuplicateFields,
  prepareDuplicateTranslations,
  publishCheckSummary,
  resolveSchema,
  stageLabel,
  type FieldDef,
  type IncomingReferenceItem,
  type PublishCheckItem,
  type PublishRefStatus,
} from '@opencms/shared';
import { withTransaction } from '../db/mongo';
import { forProject, type ProjectRepos } from '../db/projectScope';
import type { EntryDoc } from '../db/schema';
import { HttpError, forbidden, readableReason } from '../http/errors';
import { entryPermissions, type ProjectAccess } from './access';
import { entryActions, notTrashed, staleEntry, type ContentTypeContext } from './entries';
import { createEntryAs, type Actor } from './entrySaves';
import { announcePublish, checkEnvironments, preparePublish, publishedStatus, publishAs, writePublish, type PreparedPublish } from './publishing';
import { loadGlobalFieldMap } from './schemas';

export interface DuplicateOptions {
  title?: string;
  copyTranslations?: boolean;
}

// Duplicates a live entry as a new draft of the same content type.
export async function duplicateEntryAs(
  repos: ProjectRepos,
  projectId: ObjectId,
  ctx: ContentTypeContext,
  source: EntryDoc,
  actor: Actor,
  opts: DuplicateOptions = {},
): Promise<{ entry: EntryDoc; clearedUniqueFields: string[]; droppedReferences: number }> {
  if (!entryPermissions(actor.access, ctx.doc.uid).has('entries.create')) {
    throw forbidden(`Your role can’t create ${ctx.doc.title} entries`);
  }

  const copyTranslations = opts.copyTranslations !== false;
  // Determine which referenced entries in the source still exist (not trashed).
  const allRefIds = new Set<string>();
  for (const r of collectReferences(ctx.resolved, source.fields)) allRefIds.add(r.id);
  if (copyTranslations) {
    for (const t of Object.values(source.translations ?? {})) {
      for (const r of collectReferences(ctx.resolved, t)) allRefIds.add(r.id);
    }
  }
  const liveRefs = allRefIds.size
    ? await repos.entries.find(
      { _id: { $in: [...allRefIds].map(id => new ObjectId(id)) }, ...notTrashed },
      { projection: { _id: 1 } },
    ).toArray()
    : [];
  const validRefIds = new Set(liveRefs.map(d => d._id.toHexString()));

  const prepared = prepareDuplicateFields(ctx.resolved, ctx.doc.titleField, source.fields, {
    ...(opts.title !== undefined && { title: opts.title }),
    validRefIds,
  });
  const translations = copyTranslations
    ? prepareDuplicateTranslations(ctx.resolved, source.translations, { validRefIds })
    : undefined;

  const entry = await createEntryAs(
    repos,
    projectId,
    ctx,
    actor,
    prepared.fields,
    {
      duplicatedFrom: source._id.toHexString(),
      ...(prepared.clearedUniqueFields.length && { clearedUniqueFields: prepared.clearedUniqueFields }),
    },
    {
      ...(translations && { translations }),
      reason: 'duplicated',
      duplicatedFrom: source._id,
      auditAction: 'entry.duplicated',
    },
  );

  return {
    entry,
    clearedUniqueFields: prepared.clearedUniqueFields,
    droppedReferences: prepared.droppedReferences,
  };
}

// Live (non-trashed) entries in the project that reference `entryId`.
export async function incomingReferences(
  repos: ProjectRepos,
  entryId: ObjectId,
  access: ProjectAccess,
): Promise<{ total: number; items: IncomingReferenceItem[] }> {
  const entries = await repos.entries
    .find({ referencedIds: entryId, ...notTrashed })
    .sort({ updatedAt: -1, _id: -1 })
    .limit(200)
    .toArray();
  const total = await repos.entries.countDocuments({ referencedIds: entryId, ...notTrashed });
  if (entries.length === 0) return { total: 0, items: [] };

  const [cts, globals, published] = await Promise.all([
    repos.contentTypes.find({}).toArray(),
    loadGlobalFieldMap(repos),
    publishedStatus(repos, entries.map(e => e._id)),
  ]);
  const ctByUid = new Map(cts.map(ct => [ct.uid, { title: ct.title, resolved: resolveSchema(ct.schema, globals) }]));
  const targetHex = entryId.toHexString();

  const items: IncomingReferenceItem[] = entries.map(e => {
    const info = ctByUid.get(e.contentTypeUid);
    const paths: string[] = [];
    if (info) {
      for (const r of collectReferences(info.resolved, e.fields)) {
        if (r.id === targetHex && !paths.includes(r.path)) paths.push(r.path);
      }
      for (const [locale, t] of Object.entries(e.translations ?? {})) {
        for (const r of collectReferences(info.resolved, t)) {
          const p = `${locale}.${r.path}`;
          if (r.id === targetHex && !paths.includes(p)) paths.push(p);
        }
      }
    }
    return {
      id: e._id.toHexString(),
      title: e.title,
      contentType: { uid: e.contentTypeUid, title: info?.title ?? e.contentTypeUid },
      workflowStage: e.workflowStage,
      stageName: stageLabel(e.workflowStage, access.stages),
      publishedIn: (published.get(e._id.toHexString()) ?? []).map(p => p.environment),
      paths,
    };
  });

  return { total, items };
}

// Walks outgoing references from `root` up to `PUBLISH_CHECK_MAX_DEPTH` (cycle-safe) and
// returns each discovered entry id with its minimum depth.
async function walkOutgoingReferences(repos: ProjectRepos, root: EntryDoc): Promise<Map<string, number>> {
  const [cts, globals] = await Promise.all([
    repos.contentTypes.find({}).toArray(),
    loadGlobalFieldMap(repos),
  ]);
  const schemas = new Map<string, FieldDef[]>(cts.map(ct => [ct.uid, resolveSchema(ct.schema, globals)]));
  const visited = new Set<string>([root._id.toHexString()]);
  const discovered = new Map<string, number>();

  let frontier: EntryDoc[] = [root];
  for (let depth = 1; depth <= PUBLISH_CHECK_MAX_DEPTH && frontier.length > 0; depth++) {
    const nextIds: string[] = [];
    for (const current of frontier) {
      const schema = schemas.get(current.contentTypeUid);
      if (!schema) continue;
      for (const r of collectReferences(schema, current.fields)) {
        if (!visited.has(r.id)) {
          visited.add(r.id);
          discovered.set(r.id, depth);
          nextIds.push(r.id);
        }
      }
      for (const t of Object.values(current.translations ?? {})) {
        for (const r of collectReferences(schema, t)) {
          if (!visited.has(r.id)) {
            visited.add(r.id);
            discovered.set(r.id, depth);
            nextIds.push(r.id);
          }
        }
      }
    }
    if (nextIds.length === 0) break;
    frontier = await repos.entries.find({ _id: { $in: nextIds.map(id => new ObjectId(id)) }, ...notTrashed }).toArray();
  }

  return discovered;
}

// Pre-flight check of an entry's outgoing references for `environment`.
export async function checkPublishReferences(
  repos: ProjectRepos,
  entry: EntryDoc,
  environment: string,
  access: ProjectAccess,
  userId: ObjectId,
) {
  await checkEnvironments(repos, [environment]);
  const discovered = await walkOutgoingReferences(repos, entry);
  if (discovered.size === 0) {
    return { environment, items: [] as PublishCheckItem[], summary: publishCheckSummary([]) };
  }

  const ids = [...discovered.keys()].map(id => new ObjectId(id));
  const [docs, pubDocs, cts] = await Promise.all([
    repos.entries.find({ _id: { $in: ids } }).toArray(),
    repos.published.find({ environment, entryId: { $in: ids } }, { projection: { entryId: 1, entryVersion: 1 } }).toArray(),
    repos.contentTypes.find({}, { projection: { uid: 1, title: 1 } }).toArray(),
  ]);
  const docById = new Map(docs.map(d => [d._id.toHexString(), d]));
  const pubVersionById = new Map(pubDocs.map(p => [p.entryId.toHexString(), p.entryVersion]));
  const ctTitles = new Map(cts.map(ct => [ct.uid, ct.title]));

  const items: PublishCheckItem[] = [];
  for (const [id, depth] of discovered.entries()) {
    const doc = docById.get(id);
    if (!doc) {
      items.push({
        id,
        title: 'Deleted entry',
        contentType: { uid: '', title: '' },
        workflowStage: 'draft',
        stageName: 'Draft',
        version: 0,
        publishedVersion: null,
        status: 'missing',
        depth,
        canPublish: false,
        ready: false,
        problem: 'This referenced entry no longer exists',
      });
      continue;
    }

    const ctTitle = ctTitles.get(doc.contentTypeUid) ?? doc.contentTypeUid;
    if (doc.deletedAt) {
      items.push({
        id,
        title: doc.title,
        contentType: { uid: doc.contentTypeUid, title: ctTitle },
        workflowStage: doc.workflowStage,
        stageName: stageLabel(doc.workflowStage, access.stages),
        version: doc.version,
        publishedVersion: null,
        status: 'trashed',
        depth,
        canPublish: false,
        ready: false,
        problem: 'This referenced entry is in the Trash',
      });
      continue;
    }

    const pubVer = pubVersionById.get(id) ?? null;
    const status: PublishRefStatus = pubVer === null ? 'unpublished' : pubVer < doc.version ? 'outdated' : 'published';
    const canPublish = entryActions(doc, access, userId).canPublish;
    let ready = true;
    let problem: string | undefined;

    if (status === 'unpublished' || status === 'outdated') {
      if (!canPublish) {
        problem = 'You don’t have permission to publish this entry';
      } else {
        try {
          await preparePublish(repos.projectId, doc, [environment], userId);
        } catch (err) {
          ready = false;
          problem = err instanceof HttpError ? readableReason(err) : 'Couldn’t validate this entry';
        }
      }
    }

    items.push({
      id,
      title: doc.title,
      contentType: { uid: doc.contentTypeUid, title: ctTitle },
      workflowStage: doc.workflowStage,
      stageName: stageLabel(doc.workflowStage, access.stages),
      version: doc.version,
      publishedVersion: pubVer,
      status,
      depth,
      canPublish,
      ready,
      ...(problem && { problem }),
    });
  }

  return { environment, items, summary: publishCheckSummary(items) };
}

// Publishes `entry` and optionally its unpublished/outdated (or explicitly selected)
// referenced entries atomically in one transaction.
export async function publishWithReferencesAs(
  entry: EntryDoc,
  access: ProjectAccess,
  userId: ObjectId,
  environments: string[],
  opts: { version?: number; includeReferences?: boolean; referenceIds?: string[]; locales?: string[] } = {},
): Promise<{ publishedReferences: { id: string; title: string; version: number }[] }> {
  const wantRefs = !!opts.includeReferences || (opts.referenceIds !== undefined && opts.referenceIds.length > 0);
  if (!wantRefs) {
    await publishAs(entry, access, userId, environments, { version: opts.version, locales: opts.locales });
    return { publishedReferences: [] };
  }

  if (!entryActions(entry, access, userId).canPublish) throw forbidden('You can’t publish this entry');
  if (opts.version !== undefined && entry.version !== opts.version) throw staleEntry();

  const repos = forProject(entry.projectId);
  const discovered = await walkOutgoingReferences(repos, entry);

  let targetRefIds: string[];
  if (opts.referenceIds && opts.referenceIds.length > 0) {
    const unique = [...new Set(opts.referenceIds)].filter(id => id !== entry._id.toHexString());
    targetRefIds = unique;
  } else {
    // Select all discovered references that are missing or outdated in at least one target environment.
    const discIds = [...discovered.keys()].map(id => new ObjectId(id));
    const [docs, pubDocs] = discIds.length
      ? await Promise.all([
        repos.entries.find({ _id: { $in: discIds } }).toArray(),
        repos.published.find({ environment: { $in: environments }, entryId: { $in: discIds } }, { projection: { entryId: 1, environment: 1, entryVersion: 1 } }).toArray(),
      ])
      : [[], []];
    const pubByKey = new Map(pubDocs.map(p => [`${p.entryId.toHexString()}:${p.environment}`, p.entryVersion]));
    targetRefIds = [];
    for (const id of discovered.keys()) {
      const doc = docs.find(d => d._id.toHexString() === id);
      if (!doc || doc.deletedAt) {
        targetRefIds.push(id);
        continue;
      }
      const needsPublish = environments.some(env => {
        const ver = pubByKey.get(`${id}:${env}`);
        return ver === undefined || ver < doc.version;
      });
      if (needsPublish) targetRefIds.push(id);
    }
  }

  const refObjectIds = targetRefIds.map(id => new ObjectId(id));
  const refDocs = refObjectIds.length
    ? await repos.entries.find({ _id: { $in: refObjectIds } }).toArray()
    : [];
  const refById = new Map(refDocs.map(d => [d._id.toHexString(), d]));

  const problems: { entryId: string; title: string; reason: string }[] = [];
  const prepared: PreparedPublish[] = [];

  for (const id of targetRefIds) {
    const doc = refById.get(id);
    if (!doc) {
      problems.push({ entryId: id, title: 'Deleted entry', reason: 'That entry no longer exists' });
      continue;
    }
    if (doc.deletedAt) {
      problems.push({ entryId: id, title: doc.title, reason: 'That entry is in the Trash' });
      continue;
    }
    if (!entryActions(doc, access, userId).canPublish) {
      problems.push({ entryId: id, title: doc.title, reason: 'You can’t publish this entry' });
      continue;
    }
    try {
      prepared.push(await preparePublish(entry.projectId, doc, environments, userId));
    } catch (err) {
      problems.push({ entryId: id, title: doc.title, reason: err instanceof HttpError ? readableReason(err) : 'Couldn’t validate this entry' });
    }
  }

  // Also prepare the main entry itself.
  let mainPrepared: PreparedPublish | null = null;
  try {
    mainPrepared = await preparePublish(entry.projectId, entry, environments, userId, { locales: opts.locales });
  } catch (err) {
    if (problems.length === 0) throw err;
    problems.push({ entryId: entry._id.toHexString(), title: entry.title, reason: err instanceof HttpError ? readableReason(err) : 'Couldn’t validate this entry' });
  }

  if (problems.length > 0 || !mainPrepared) {
    throw new HttpError(
      409,
      `Couldn’t publish: ${problems.length} referenced ${problems.length === 1 ? 'entry has' : 'entries have'} problems`,
      { code: 'publish_problems', problems },
    );
  }

  const allPrepared = [...prepared, mainPrepared];
  await withTransaction(async session => {
    for (const p of allPrepared) await writePublish(p, userId, {}, session);
  });
  for (const p of allPrepared) await announcePublish(p);

  return {
    publishedReferences: prepared.map(p => ({
      id: p.entry._id.toHexString(),
      title: p.entry.title,
      version: p.entry.version,
    })),
  };
}
