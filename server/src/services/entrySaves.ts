// Creating an entry and saving its fields: what POST /entries and PUT /entries/:id do, also
// used by the spreadsheet import (services/entryImport.ts) row by row, so both check and
// store exactly the same (rights, draft validation, references, diagrams, files, unique
// values, search, history and audit).
import { ObjectId } from 'mongodb';
import { applyAutoSlugs, applyDefaults, assignEntryIds, keepTranslated, stageAfterEdit, translatableFields, type IdCounters, type Translations } from '@opencms/shared';
import { withTransaction } from '../db/mongo';
import type { ProjectRepos } from '../db/projectScope';
import type { EntryDoc, EntryVersionDoc } from '../db/schema';
import { HttpError, forbidden } from '../http/errors';
import { entryPermissions, type ProjectAccess } from './access';
import { assetIdsOf, checkAssets } from './assets';
import { recordAudit, target } from './audit';
import { attachDiagrams } from './diagrams';
import {
  checkReferences, entryActions, entryTitle, notTrashed, recordEntryVersion, referenceIds, referencedIdsOf, staleEntry, validateFields, withHiddenFields,
  type ContentTypeContext,
} from './entries';
import { searchOf, setSearch } from './search';
import { checkTaxonomyTerms, loadTaxonomyMap, taxonomyTermKeys } from './taxonomies';
import { savingUniqueKeys, setUniqueKeys, uniqueKeysOf } from './uniqueValues';

export interface Actor { access: ProjectAccess; userId: ObjectId }

export function entryAudit(actorId: ObjectId, action: string, entry: EntryDoc, details: Record<string, unknown> = {}) {
  return {
    projectId: entry.projectId,
    actorId,
    action,
    target: target('entry', entry._id),
    details: { title: entry.title, contentType: entry.contentTypeUid, ...details },
  };
}

export interface CreateOptions {
  translations?: Translations;
  reason?: 'created' | 'duplicated';
  duplicatedFrom?: ObjectId;
  auditAction?: string;
}

// A new draft of `ctx`'s content type. Required fields may still be empty.
export async function createEntryAs(repos: ProjectRepos, projectId: ObjectId, ctx: ContentTypeContext, actor: Actor, values: unknown,
  auditDetails: Record<string, unknown> = {}, opts: CreateOptions = {}): Promise<EntryDoc> {
  if (!entryPermissions(actor.access, ctx.doc.uid).has('entries.create')) throw forbidden(`Your role can’t create ${ctx.doc.title} entries`);
  // Apply field defaults, auto-generate empty slugs from their source field, and number Auto IDs.
  const defaulted = applyDefaults(ctx.resolved, values);
  const withSlugs = applyAutoSlugs(ctx.resolved, defaulted);
  const numbered = assignEntryIds(ctx.resolved, withSlugs);
  const fields = validateFields(ctx, numbered.values, true);
  await checkReferences(repos, ctx, fields);
  await checkTaxonomyTerms(repos, ctx.resolved, fields);
  await attachDiagrams(repos, ctx.resolved, fields);
  await checkAssets(repos, ctx, fields);

  let translations: Translations | undefined;
  if (opts.translations && Object.keys(opts.translations).length > 0) {
    const translatable = translatableFields(ctx.resolved);
    if (translatable.length > 0) {
      const only = { ...ctx, resolved: translatable };
      const cleaned: Translations = {};
      for (const [locale, tValues] of Object.entries(opts.translations)) {
        const parsed = validateFields(only, tValues, true);
        await checkReferences(repos, only, parsed);
        await attachDiagrams(repos, only.resolved, parsed);
        await checkAssets(repos, only, parsed);
        const kept = keepTranslated(ctx.resolved, parsed);
        if (Object.keys(kept).length > 0) cleaned[locale] = kept;
      }
      if (Object.keys(cleaned).length > 0) translations = cleaned;
    }
  }

  const assetIds = assetIdsOf(ctx, fields, translations);
  const referencedIds = referencedIdsOf(ctx.resolved, fields, translations);
  const uniqueKeys = uniqueKeysOf(ctx, fields);
  const taxonomies = await loadTaxonomyMap(repos);
  const search = searchOf(ctx.resolved, { fields, translations }, taxonomies);

  const now = new Date();
  const entry: EntryDoc = {
    _id: new ObjectId(),
    projectId,
    contentTypeUid: ctx.doc.uid,
    contentTypeVersion: ctx.doc.version,
    title: entryTitle(fields, ctx),
    fields,
    ...(translations && { translations }),
    assetIds,
    referencedIds,
    ...(uniqueKeys.length && { uniqueKeys }),
    ...(search.length && { search }),
    ...(Object.keys(numbered.counters).length && { idCounters: numbered.counters }),
    version: 1,
    workflowStage: 'draft',
    createdBy: actor.userId,
    updatedBy: actor.userId,
    createdAt: now,
    updatedAt: now,
  };

  await savingUniqueKeys(repos, ctx, uniqueKeys, entry._id, () => withTransaction(async session => {
    if (ctx.doc.singleton) {
      // Bump singletonVersion on the content type so concurrent singleton creates write-conflict.
      await repos.contentTypes.updateOne({ uid: ctx.doc.uid }, { $inc: { singletonVersion: 1 } }, { session });
      const existing = await repos.entries.findOne({ contentTypeUid: ctx.doc.uid, ...notTrashed }, { projection: { _id: 1 }, session });
      if (existing) {
        throw new HttpError(409, `${ctx.doc.title} is a singleton and already has an entry.`, {
          code: 'singleton_exists',
          entryId: existing._id.toHexString(),
        });
      }
    }
    await repos.entries.insertOne(entry, { session });   // forProject sets projectId itself
    await recordEntryVersion(
      repos, entry, opts.reason ?? 'created', actor.userId, session,
      opts.duplicatedFrom ? { duplicatedFrom: opts.duplicatedFrom } : {},
    );
    await recordAudit(entryAudit(actor.userId, opts.auditAction ?? 'entry.created', entry, auditDetails), session);
  }));
  return entry;
}

export interface SaveOptions {
  version: number;                    // the version being edited; stale → 409
  restoredFrom?: number;              // restoring this version…
  restored?: EntryVersionDoc | null;  // …whose snapshot this is (null when it isn't found)
  idCounters?: IdCounters;            // the Auto ID counters to number from, instead of the entry's (a recount starts over)
  reason?: 'ids_recounted';           // its own history snapshot, instead of an edit's
}

// Saves `values` as `current`'s fields, validated as a draft. Editing an approved entry
// returns it to draft. Values of fields no longer in the schema are kept.
export async function saveEntryAs(repos: ProjectRepos, ctx: ContentTypeContext, current: EntryDoc, actor: Actor, values: unknown, opts: SaveOptions): Promise<EntryDoc> {
  if (!entryActions(current, actor.access, actor.userId).canEdit) throw forbidden('You can’t edit this entry');
  if (current.version !== opts.version) throw staleEntry();

  // What the entry holds already may stay: its saved values, and a restored version's.
  const saved = [current.fields, opts.restored?.fields];
  const numbered = assignEntryIds(ctx.resolved, values, opts.idCounters ?? current.idCounters);
  const parsed = validateFields(ctx, numbered.values, true, saved);
  await checkReferences(repos, ctx, parsed, { kept: new Set(saved.flatMap(f => [...referenceIds(ctx, f)])) });
  await checkTaxonomyTerms(repos, ctx.resolved, parsed, { kept: new Set(saved.flatMap(f => [...taxonomyTermKeys(ctx.resolved, f)])) });
  await attachDiagrams(repos, ctx.resolved, parsed);
  await checkAssets(repos, ctx, parsed);
  const taxonomies = await loadTaxonomyMap(repos);
  const fields = withHiddenFields(current.fields, parsed, ctx);
  const assetIds = assetIdsOf(ctx, fields, current.translations);
  const referencedIds = referencedIdsOf(ctx.resolved, fields, current.translations);
  const uniqueKeys = uniqueKeysOf(ctx, fields);
  const next: EntryDoc = {
    ...current,
    fields,
    assetIds,
    referencedIds,
    title: entryTitle(fields, ctx),
    contentTypeVersion: ctx.doc.version,
    workflowStage: stageAfterEdit(current.workflowStage),
    version: current.version + 1,
    updatedBy: actor.userId,
    updatedAt: new Date(),
  };
  if (uniqueKeys.length) next.uniqueKeys = uniqueKeys;
  else delete next.uniqueKeys;
  const hasCounters = Object.keys(numbered.counters).length > 0;
  if (hasCounters) next.idCounters = numbered.counters;
  else delete next.idCounters;

  await savingUniqueKeys(repos, ctx, uniqueKeys, current._id, () => withTransaction(async session => {
    const { title, contentTypeVersion, workflowStage, updatedBy, updatedAt } = next;
    const keys = setUniqueKeys(uniqueKeys);
    const search = setSearch(searchOf(ctx.resolved, { fields, translations: current.translations }, taxonomies));
    const unset = { ...keys.$unset, ...search.$unset, ...(!hasCounters && current.idCounters && { idCounters: '' as const }) };
    const result = await repos.entries.updateOne(
      { _id: current._id, version: opts.version },
      {
        $set: {
          fields, assetIds, referencedIds, title, contentTypeVersion, workflowStage, updatedBy, updatedAt, ...keys.$set, ...search.$set,
          ...(hasCounters && { idCounters: numbered.counters }),
        },
        ...(Object.keys(unset).length && { $unset: unset }), $inc: { version: 1 },
      },
      { session },
    );
    if (result.matchedCount === 0) throw staleEntry();

    if (opts.restoredFrom !== undefined) {
      await recordEntryVersion(repos, next, 'restored', actor.userId, session, { restoredFrom: opts.restoredFrom });
      await recordAudit(entryAudit(actor.userId, 'entry.restored', next, { version: opts.restoredFrom }), session);
    } else {
      await recordEntryVersion(repos, next, opts.reason ?? 'updated', actor.userId, session);
    }
    if (workflowStage !== current.workflowStage) {
      await recordAudit(entryAudit(actor.userId, 'entry.workflow_changed', next, { from: current.workflowStage, to: workflowStage, byEdit: true }), session);
    }
  }));
  return next;
}
