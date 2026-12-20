import { ObjectId, type ClientSession } from 'mongodb';
import {
  allowedTransitions,
  blockTypesIn,
  buildEntryValidator,
  canDeleteEntry,
  canEditEntry,
  canPublishEntry,
  canUnpublishEntry,
  collectAssets,
  stageLabel,
  collectDiagrams,
  collectReferences,
  entryErrors,
  resolveSchema,
  translationCoverage,
  type FieldDef,
  type Translations,
} from '@opencms/shared';
import { collections } from '../db/mongo';
import { forProject, type ProjectRepos } from '../db/projectScope';
import type { ContentTypeDoc, EntryDoc, EntryVersionDoc } from '../db/schema';
import { HttpError, badRequest, notFound } from '../http/errors';
import { entryPermissions, stageRole, type ProjectAccess } from './access';
import { loadGlobalFieldMap } from './schemas';
import { assetDto, assetsByIds } from './assets';
import { diagramImages } from './diagrams';
import { projectLocales } from './locales';
import { loadTaxonomyMap } from './taxonomies';

// Autosaves by the same person within this window update one history snapshot
// instead of adding a new one for every pause in typing.
export const HISTORY_MERGE_WINDOW_MS = 10 * 60 * 1000;

// Entries in the Trash are left out of everything but the Trash itself (services/trash.ts):
// every read of live entries adds this to its filter.
export const notTrashed = { deletedAt: { $exists: false } } as const;

export const staleEntry = () =>
  new HttpError(409, 'This entry was changed by someone else. Reload to see the latest version.', { code: 'stale_version' });

// A content type with its global fields resolved: what entries are validated against.
export interface ContentTypeContext {
  doc: ContentTypeDoc;
  resolved: FieldDef[];
}

export async function loadContentTypeContext(repos: ProjectRepos, uid: string, session?: ClientSession): Promise<ContentTypeContext | null> {
  const doc = await repos.contentTypes.findOne({ uid }, { session });
  if (!doc) return null;
  return { doc, resolved: resolveSchema(doc.schema, await loadGlobalFieldMap(repos, session)) };
}

// Drafts (`partial`) may leave required fields empty; review and approval may not.
// 400 { code: 'invalid_entry', errors: { 'contacts.0.email': '…' } } when invalid.
// `saved`: the values the draft replaces (none for a new one). Blocks of types the schema
// no longer has are kept only if they were already there.
export function validateFields(ctx: ContentTypeContext, fields: unknown, partial: boolean, saved?: unknown): Record<string, unknown> {
  const result = buildEntryValidator(ctx.resolved, {}, { partial, keptBlockTypes: blockTypesIn(saved) }).safeParse(fields);
  if (!result.success) {
    const message = partial ? 'Some fields are invalid' : 'Fill in the required fields and fix the errors first';
    throw badRequest(message, { code: 'invalid_entry', errors: entryErrors(result.error) });
  }
  return result.data;
}

// The ids of the entries `fields` links to.
export function referenceIds(ctx: ContentTypeContext, fields: unknown): Set<string> {
  return new Set(collectReferences(ctx.resolved, (fields ?? {}) as Record<string, unknown>).map(r => r.id));
}

// Unique ObjectIds of every entry referenced across `fields` and `translations` (stored on
// EntryDoc.referencedIds for indexed "Where used" lookups).
export function referencedIdsOf(schema: FieldDef[], fields: Record<string, unknown>, translations?: Translations): ObjectId[] {
  const ids = new Set<string>();
  for (const r of collectReferences(schema, fields)) ids.add(r.id);
  for (const t of Object.values(translations ?? {})) {
    for (const r of collectReferences(schema, t)) ids.add(r.id);
  }
  return [...ids].map(id => new ObjectId(id));
}

// Each reference must point at an entry of this project, of a content type the field
// allows. (An id from another project isn't found here, so it's refused too; nor is an entry in
// the Trash.) A draft keeps links to entries deleted since, when the entry already had them (`kept`: its saved links),
// so one deleted entry doesn't stop every save; review and publishing (`full`) refuse them.
export async function checkReferences(repos: ProjectRepos, ctx: ContentTypeContext, fields: Record<string, unknown>, opts: { kept?: ReadonlySet<string>; full?: boolean } = {}) {
  const refs = collectReferences(ctx.resolved, fields);
  if (refs.length === 0) return;
  const found = await repos.entries.find(
    { _id: { $in: [...new Set(refs.map(r => r.id))].map(id => new ObjectId(id)) }, ...notTrashed },
    { projection: { contentTypeUid: 1 } },
  ).toArray();
  const types = new Map(found.map(e => [e._id.toHexString(), e.contentTypeUid]));
  const errors: Record<string, string> = {};
  for (const r of refs) {
    const type = types.get(r.id);
    if (!type) {
      if (opts.full) errors[r.path] = 'That entry no longer exists; remove the link';
      else if (!opts.kept?.has(r.id)) errors[r.path] = 'That entry no longer exists';
    } else if (r.refTo.length > 0 && !r.refTo.includes(type)) errors[r.path] = 'That entry is of a content type this field can’t link to';
  }
  if (Object.keys(errors).length) {
    throw badRequest(opts.full ? 'Fill in the required fields and fix the errors first' : 'Some fields are invalid', { code: 'invalid_entry', errors });
  }
}

// Titles of the entries `fields` references, by id (missing ones left out).
export async function referencedEntries(repos: ProjectRepos, ctx: ContentTypeContext, fields: Record<string, unknown>) {
  const ids = [...new Set(collectReferences(ctx.resolved, fields).map(r => r.id))];
  if (ids.length === 0) return {};
  const docs = await repos.entries.find({ _id: { $in: ids.map(id => new ObjectId(id)) }, ...notTrashed }, { projection: { title: 1, contentTypeUid: 1 } }).toArray();
  return Object.fromEntries(docs.map(d => [d._id.toHexString(), { title: d.title, contentTypeUid: d.contentTypeUid }]));
}

// Values of fields no longer in the schema are kept, hidden, so a removed field's
// data isn't lost on the next save (and comes back if the field is restored).
export function withHiddenFields(previous: Record<string, unknown>, parsed: Record<string, unknown>, ctx: ContentTypeContext) {
  const current = new Set(ctx.resolved.map(f => f.uid));
  const hidden = Object.entries(previous).filter(([k]) => !current.has(k));
  return { ...Object.fromEntries(hidden), ...parsed };
}

export function hiddenFieldUids(entry: EntryDoc, ctx: ContentTypeContext): string[] {
  const current = new Set(ctx.resolved.map(f => f.uid));
  return Object.keys(entry.fields).filter(k => !current.has(k));
}

export function entryTitle(fields: Record<string, unknown>, ctx: ContentTypeContext): string {
  const value = fields[ctx.doc.titleField];
  return typeof value === 'string' ? value.trim() : '';
}

export async function loadEntry(repos: ProjectRepos, id: ObjectId): Promise<EntryDoc> {
  const entry = await repos.entries.findOne({ _id: id, ...notTrashed });
  if (!entry) throw notFound('Entry not found');
  return entry;
}

// Writes the history snapshot for `entry` (already at its new version). An 'updated'
// save is merged into the previous snapshot when that one is also an edit by the
// same person, started within HISTORY_MERGE_WINDOW_MS.
export async function recordEntryVersion(
  repos: ProjectRepos,
  entry: EntryDoc,
  reason: EntryVersionDoc['reason'],
  actorId: ObjectId,
  session: ClientSession,
  extra: Pick<EntryVersionDoc, 'restoredFrom' | 'duplicatedFrom' | 'transition' | 'comment'> = {},
) {
  const now = new Date();
  const snapshot = {
    version: entry.version,
    contentTypeVersion: entry.contentTypeVersion,
    title: entry.title,
    fields: entry.fields,
    ...(entry.translations && { translations: entry.translations }),
    workflowStage: entry.workflowStage,
    updatedAt: now,
  };

  if (reason === 'updated') {
    const last = await repos.entryVersions.findOne({ entryId: entry._id }, { sort: { version: -1 }, session });
    if (
      last && last.reason === 'updated' && last.createdBy.equals(actorId) &&
      now.getTime() - last.createdAt.getTime() < HISTORY_MERGE_WINDOW_MS
    ) {
      await repos.entryVersions.updateOne({ _id: last._id }, { $set: snapshot }, { session });
      return;
    }
  }

  await repos.entryVersions.insertOne({ entryId: entry._id, reason, ...extra, ...snapshot, createdBy: actorId, createdAt: now }, { session });
}

export async function userNames(ids: ObjectId[]): Promise<Map<string, string>> {
  const unique = [...new Map(ids.map(id => [id.toHexString(), id])).values()];
  const users = await collections().users.find({ _id: { $in: unique } }, { projection: { name: 1 } }).toArray();
  return new Map(users.map(u => [u._id.toHexString(), u.name]));
}

export const person = (id: ObjectId, names: Map<string, string>) => ({ id: id.toHexString(), name: names.get(id.toHexString()) ?? null });

// What the caller may do with an entry, by the same rules the routes enforce.
export function entryActions(entry: EntryDoc, access: ProjectAccess, userId: ObjectId) {
  const isOwn = entry.createdBy.equals(userId);
  const perms = entryPermissions(access, entry.contentTypeUid);
  return {
    canEdit: canEditEntry(perms, isOwn),
    canDelete: canDeleteEntry(perms, isOwn),
    canDuplicate: perms.has('entries.create'),
    transitions: allowedTransitions(entry.workflowStage, perms, isOwn, { stages: access.stages, role: stageRole(access, entry.contentTypeUid) })
      .map(t => ({ to: t.to, label: t.label, requiresValid: t.requiresValid })),
    canExport: perms.has('exports.create'),
    canPublish: canPublishEntry(perms, isOwn),
    canUnpublish: canUnpublishEntry(perms, isOwn),
    canUploadAssets: access.permissions.has('assets.upload'),
    // New kinds of page for flexible documents, straight from the Add page dialog.
    canCreateSections: access.isTeamAdmin,
    // A fixed content type from a flexible entry (and a copy of it).
    canManageContentTypes: access.permissions.has('content_types.manage'),
  };
}

export async function entryDto(entry: EntryDoc, ctx: ContentTypeContext, access: ProjectAccess, userId: ObjectId) {
  const repos = forProject(entry.projectId);
  const [names, published, referenced, assets, project, diagrams, taxonomies] = await Promise.all([
    userNames([entry.createdBy, entry.updatedBy]),
    repos.published.find({ entryId: entry._id }, { projection: { environment: 1, entryVersion: 1, publishedAt: 1, publishedLocales: 1 } }).toArray(),
    referencedEntries(repos, ctx, entry.fields),
    assetsByIds(repos, [entry.fields, ...Object.values(entry.translations ?? {})].flatMap(f => collectAssets(ctx.resolved, f).map(u => u.id))),
    collections().projects.findOne({ _id: entry.projectId }, { projection: { locales: 1, defaultLocale: 1 } }),
    diagramImages(repos, [entry.fields, ...Object.values(entry.translations ?? {})].flatMap(f => collectDiagrams(ctx.resolved, f).map(d => d.value.id ?? ''))),
    loadTaxonomyMap(repos),
  ]);
  const projLoc = projectLocales(project ?? {});
  const allCodes = projLoc.locales.map(l => l.code);
  const multiLocale = projLoc.locales.length > 1;
  const publishedLocalesMap = multiLocale
    ? Object.fromEntries(published.map(p => [p.environment, p.publishedLocales ?? allCodes]))
    : undefined;
  return {
    id: entry._id.toHexString(),
    title: entry.title,
    fields: entry.fields,
    translations: entry.translations ?? {},
    ...projLoc,   // locales and defaultLocale
    ...(multiLocale && {
      publishedLocales: publishedLocalesMap,
      translationStatus: translationCoverage(ctx.resolved, projLoc.locales, projLoc.defaultLocale, entry.translations, publishedLocalesMap),
    }),
    version: entry.version,
    idCounters: entry.idCounters ?? {},   // the highest number each list with an Auto ID has given out
    workflowStage: entry.workflowStage,
    stageName: stageLabel(entry.workflowStage, access.stages),
    contentTypeVersion: entry.contentTypeVersion,
    hiddenFields: hiddenFieldUids(entry, ctx),
    // Titles of the entries its reference fields link to, and the assets it uses, by id.
    referenced,
    assets: Object.fromEntries([...assets].map(([id, a]) => [id, assetDto(a)])),
    diagrams,   // its diagrams' pictures, by render id
    taxonomies, // project taxonomies for term pickers & document view
    contentType: {
      uid: ctx.doc.uid,
      title: ctx.doc.title,
      titleField: ctx.doc.titleField,
      urlPattern: ctx.doc.urlPattern ?? null,
      singleton: ctx.doc.singleton === true,
      version: ctx.doc.version,
      schema: ctx.resolved,
      formLayout: ctx.doc.formLayout ?? { steps: [] },
    },
    createdBy: person(entry.createdBy, names),
    updatedBy: person(entry.updatedBy, names),
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
    // Where it is live, and which version (and which locales when partial).
    published: published.map(p => ({
      environment: p.environment, version: p.entryVersion, publishedAt: p.publishedAt,
      ...(p.publishedLocales && { locales: p.publishedLocales }),
    })),
    actions: entryActions(entry, access, userId),
  };
}

export function entryVersionSummary(v: EntryVersionDoc, names: Map<string, string>) {
  return {
    version: v.version,
    reason: v.reason,
    title: v.title,
    workflowStage: v.workflowStage,
    ...(v.restoredFrom !== undefined && { restoredFrom: v.restoredFrom }),
    ...(v.duplicatedFrom && { duplicatedFrom: v.duplicatedFrom.toHexString() }),
    ...(v.transition && { transition: v.transition }),
    ...(v.comment && { comment: v.comment }),
    createdBy: person(v.createdBy, names),
    createdAt: v.createdAt,
    updatedAt: v.updatedAt,
  };
}