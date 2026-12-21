import express, { Router, type Request, type Response } from 'express';
import { ObjectId, type Filter } from 'mongodb';
import { z } from 'zod';
import { BULK_ACTIONS, BULK_LIMIT, ENTRY_ID_PATTERN, ENTRY_SORTS, PUBLISH_STATUSES, RECOUNT_ORDERS, ENTRY_LIST_MAX, ENTRY_SPREADSHEET_LIMITS, SCHEDULE_ACTIONS, SPREADSHEET_TYPES, UID_PATTERN, bulkActionProblem, fixedShapeOf, keepTranslated, libraryField, resolveSchema, isWorkflowStage, stageLabel, staleEnvironments, searchExcerpt, spreadsheetColumns, toUid, translatableFields, translationCoverage, withBlockGroups, withoutForeignGroups, type EntrySort, type WorkflowStage } from '@opencms/shared';
import { withTransaction } from '../db/mongo';
import { forProject } from '../db/projectScope';
import type { ContentTypeDoc, EntryDoc } from '../db/schema';
import { badRequest, conflict, forbidden, notFound } from '../http/errors';
import { fileBody, parseBody, parseId } from '../http/validate';
import { requireAnyPermission, requirePermission } from '../middleware/access';
import { entryPermissions } from '../services/access';
import { recordAudit, target } from '../services/audit';
import { runBulk } from '../services/bulk';
import { checkEnvironments, publishedStatus, unpublishAs } from '../services/publishing';
import { checkPublishReferences, duplicateEntryAs, incomingReferences, publishWithReferencesAs } from '../services/entryReferences';
import { assetIdsOf, checkAssets } from '../services/assets';
import { attachDiagrams } from '../services/diagrams';
import { projectLocales, requireLocale } from '../services/locales';
import { entrySpreadsheet } from '../services/entrySpreadsheets';
import { checkContentTypeSchema, checkFormLayout, contentTypeDto, loadContentTypeUids, loadGlobalFieldMap, loadSchemaSources, snapshotContentType } from '../services/schemas';
import { teamSectionBlocks } from '../services/sections';
import { oneScheduledDto, scheduleAction } from '../services/scheduling';
import { loadTrashedEntry, restoreAs, trashAs } from '../services/trash';
import { uniqueKeysOf } from '../services/uniqueValues';
import { searchFilter, searchOf, setSearch } from '../services/search';
import { checkTaxonomyTerms, loadTaxonomyMap, taxonomyEntryFilter, taxonomyTermKeys } from '../services/taxonomies';
import { compareVersions } from '../services/versionCompare';
import { createEntryAs, entryAudit, saveEntryAs, type Actor } from '../services/entrySaves';
import { recountIdsAs } from '../services/autoIds';
import { planDto, planImport, runImport, spreadsheetTable } from '../services/entryImport';
import { SPREADSHEET_LIMITS } from '../services/spreadsheets';
import { moveEntry } from '../services/workflow';
import commentsRouter from './comments';
import presenceRouter from './presence';
import {
  entryActions,
  entryDto,
  entryTitle,
  entryVersionSummary,
  loadContentTypeContext,
  loadEntry,
  notTrashed,
  recordEntryVersion,
  staleEntry,
  checkReferences,
  referenceIds,
  referencedIdsOf,
  userNames,
  validateFields,
  type ContentTypeContext,
} from '../services/entries';

// Mounted at /api/projects/:projectId/entries (after loadProject). Edit, delete and
// workflow rights depend on who created the entry (`.own` / `.any`), so those are
// checked per entry rather than by middleware.
const router = Router({ mergeParams: true });

const canRead = requirePermission('entries.read');

router.use('/:entryId/comments', commentsRouter);   // comments and mentions
router.use('/:entryId/presence', presenceRouter);   // who else has the entry open

async function contextFor(req: Request, uid: string): Promise<ContentTypeContext> {
  const ctx = await loadContentTypeContext(forProject(req.project!._id), uid);
  if (!ctx) throw notFound('Content type not found');
  return ctx;
}

const audit = (req: Request, action: string, entry: EntryDoc, details: Record<string, unknown> = {}) => entryAudit(req.user!.id, action, entry, details);
const actor = (req: Request): Actor => ({ access: req.access!, userId: req.user!.id });

// A built-in stage or one of a project's own (its key).
const workflowStage = z.custom<WorkflowStage>(v => typeof v === 'string' && v.length <= 80 && isWorkflowStage(v), 'Unknown workflow stage');

const listQuery = z.object({
  // One content type, or several separated by commas (a reference picker searching its targets).
  contentType: z.string().max(700).refine(v => v.split(',').every(u => UID_PATTERN.test(u))).optional(),
  ids: z.string().max(2500).refine(v => v.split(',').every(id => ENTRY_ID_PATTERN.test(id))).optional(),
  stage: workflowStage.optional(),
  mine: z.enum(['true', 'false']).optional(),
  q: z.string().trim().max(100).optional(),
  taxonomy: z.string().regex(UID_PATTERN).optional(),
  term: z.string().regex(UID_PATTERN).optional(),
  sort: z.enum(ENTRY_SORTS).default('updated_desc'),
  publishStatus: z.enum(PUBLISH_STATUSES).optional(),
  environment: z.string().regex(UID_PATTERN).optional(),
  limit: z.coerce.number().int().min(1).max(ENTRY_LIST_MAX).default(25),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

function sortSpec(sort: EntrySort): { sort: Record<string, 1 | -1>; collation?: { locale: string; strength: number } } {
  switch (sort) {
    case 'updated_asc': return { sort: { updatedAt: 1, _id: 1 } };
    case 'title_asc': return { sort: { title: 1, _id: 1 }, collation: { locale: 'en', strength: 2 } };
    case 'title_desc': return { sort: { title: -1, _id: -1 }, collation: { locale: 'en', strength: 2 } };
    case 'created_desc': return { sort: { createdAt: -1, _id: -1 } };
    case 'created_asc': return { sort: { createdAt: 1, _id: 1 } };
    default: return { sort: { updatedAt: -1, _id: -1 } };
  }
}

// Whether `q` is in the title (the list then needs no excerpt to show why the entry is there).
const foundIn = (title: string, q: string) => searchExcerpt([{ field: '', text: title }], q) !== null;

// The entries list's filters other than content type and ids (also used by "Export all…").
function listFilter(req: Request, q: { stage?: WorkflowStage | undefined; mine?: 'true' | 'false' | undefined; q?: string | undefined }): Filter<EntryDoc> {
  return {
    ...notTrashed,
    ...(q.stage && { workflowStage: q.stage }),
    ...(q.mine === 'true' && { createdBy: req.user!.id }),
    ...(q.q && searchFilter(q.q)),
  };
}

// GET /entries — sorted & filtered entries list. { items, total }
router.get('/', canRead, async (req: Request, res: Response) => {
  const query = listQuery.parse(req.query);
  const repos = forProject(req.project!._id);
  const and: Filter<EntryDoc>[] = [
    listFilter(req, query),
    ...(query.contentType ? [{ contentTypeUid: { $in: query.contentType.split(',') } }] : []),
    ...(query.ids ? [{ _id: { $in: query.ids.split(',').map(id => new ObjectId(id)) } }] : []),
  ];

  if (query.taxonomy && query.term) {
    const taxFilter = await taxonomyEntryFilter(repos, query.taxonomy, query.term, query.contentType?.split(','), await loadGlobalFieldMap(repos));
    if (taxFilter) and.push(taxFilter);
  }

  if (query.publishStatus) {
    const pubDocs = await repos.published
      .find(query.environment ? { environment: query.environment } : {}, { projection: { entryId: 1, entryVersion: 1 } })
      .toArray();
    const minPubVersion = new Map<string, number>();
    const pubIds: ObjectId[] = [];
    for (const p of pubDocs) {
      const hex = p.entryId.toHexString();
      const prev = minPubVersion.get(hex);
      if (prev === undefined) {
        minPubVersion.set(hex, p.entryVersion);
        pubIds.push(p.entryId);
      } else if (p.entryVersion < prev) {
        minPubVersion.set(hex, p.entryVersion);
      }
    }

    if (query.publishStatus === 'published') {
      and.push({ _id: { $in: pubIds } });
    } else if (query.publishStatus === 'unpublished') {
      if (pubIds.length) and.push({ _id: { $nin: pubIds } });
    } else if (query.publishStatus === 'stale') {
      const candidateFilter: Filter<EntryDoc> = { $and: [...and, { _id: { $in: pubIds } }] };
      const candidates = pubIds.length
        ? await repos.entries.find(candidateFilter, { projection: { _id: 1, version: 1 } }).toArray()
        : [];
      const staleIds = candidates
        .filter(e => e.version > (minPubVersion.get(e._id.toHexString()) ?? Infinity))
        .map(e => e._id);
      and.push({ _id: { $in: staleIds } });
    }
  }

  const projLoc = projectLocales(req.project!);
  const multiLocale = projLoc.locales.length > 1;
  const allLocaleCodes = projLoc.locales.map(l => l.code);

  const filter: Filter<EntryDoc> = and.length === 1 ? and[0]! : { $and: and };
  const ordering = sortSpec(query.sort);
  const cursor = repos.entries
    .find(filter, { projection: multiLocale ? { fields: 0 } : { fields: 0, translations: 0 } })
    .sort(ordering.sort)
    .skip(query.offset)
    .limit(query.limit);
  if (ordering.collation) cursor.collation(ordering.collation);

  const [entries, total, contentTypes] = await Promise.all([
    cursor.toArray(),
    repos.entries.countDocuments(filter),
    repos.contentTypes.find({}, { projection: multiLocale ? { uid: 1, title: 1, schema: 1 } : { uid: 1, title: 1 } }).toArray(),
  ]);
  const titles = new Map(contentTypes.map(ct => [ct.uid, ct.title]));
  const schemasByUid = new Map(contentTypes.map(ct => [ct.uid, ct.schema ?? []]));
  const [names, published] = await Promise.all([
    userNames(entries.flatMap(e => [e.createdBy, e.updatedBy])),
    publishedStatus(repos, entries.map(e => e._id)),
  ]);

  res.json({
    total,
    items: entries.map(e => {
      const pub = published.get(e._id.toHexString()) ?? [];
      const staleIn = staleEnvironments(e.version, pub);
      const publishedLocalesMap = multiLocale
        ? Object.fromEntries(pub.map(p => [p.environment, p.publishedLocales ?? allLocaleCodes]))
        : undefined;
      return {
        id: e._id.toHexString(),
        title: e.title,
        contentType: { uid: e.contentTypeUid, title: titles.get(e.contentTypeUid) ?? e.contentTypeUid },
        workflowStage: e.workflowStage,
        stageName: stageLabel(e.workflowStage, req.access!.stages),
        version: e.version,
        createdBy: { id: e.createdBy.toHexString(), name: names.get(e.createdBy.toHexString()) ?? null },
        updatedBy: { id: e.updatedBy.toHexString(), name: names.get(e.updatedBy.toHexString()) ?? null },
        createdAt: e.createdAt,
        updatedAt: e.updatedAt,
        canEdit: entryActions(e, req.access!, req.user!.id).canEdit,
        publishedIn: pub.map(p => p.environment),
        staleIn,
        hasUnpublishedChanges: staleIn.length > 0,
        ...(multiLocale && {
          publishedLocales: publishedLocalesMap,
          translationStatus: translationCoverage(schemasByUid.get(e.contentTypeUid) ?? [], projLoc.locales, projLoc.defaultLocale, e.translations, publishedLocalesMap),
        }),
        // Where the search found it, when not in its title.
        ...(query.q && !foundIn(e.title, query.q) && { match: searchExcerpt(e.search, query.q) ?? undefined }),
      };
    }),
  });
});

const createBody = z.object({
  contentType: z.string().regex(UID_PATTERN),
  fields: z.record(z.string(), z.unknown()).default({}),
});

// POST /entries — starts a draft. Required fields may still be empty.
router.post('/', requirePermission('entries.create'), async (req: Request, res: Response) => {
  const body = parseBody(createBody, req.body);
  const ctx = await contextFor(req, body.contentType);
  const entry = await createEntryAs(forProject(req.project!._id), req.project!._id, ctx, actor(req), body.fields);
  res.status(201).json(await entryDto(entry, ctx, req.access!, req.user!.id));
});

const columnsQuery = z.object({ contentType: z.string().regex(UID_PATTERN) });

// GET /entries/spreadsheet-columns?contentType=uid — what its entries can be exported
// with: { contentType, tree, columns } (spreadsheetColumns; tree for choosing them).
router.get('/spreadsheet-columns', canRead, async (req: Request, res: Response) => {
  const ctx = await contextFor(req, columnsQuery.parse(req.query).contentType);
  res.json({ contentType: { uid: ctx.doc.uid, title: ctx.doc.title }, ...spreadsheetColumns(ctx.resolved) });
});

const spreadsheetBody = z.object({
  contentType: z.string().regex(UID_PATTERN),
  entryIds: z.array(z.string().regex(ENTRY_ID_PATTERN)).min(1).max(ENTRY_SPREADSHEET_LIMITS.maxEntries).optional(),
  columns: z.array(z.string().max(300)).min(1).max(1000).optional(),
  format: z.enum(['xlsx', 'csv']).default('xlsx'),
  locale: z.string().max(40).optional(),
  // Without entryIds: only the entries matching the entries list's filters.
  stage: workflowStage.optional(),
  mine: z.boolean().optional(),
  q: z.string().trim().max(100).optional(),
}).strict().refine(b => !b.entryIds || (!b.stage && !b.mine && !b.q), 'Send either entryIds or filters (stage, mine, q), not both');

// POST /entries/spreadsheet { contentType, entryIds?, columns?, format?, locale?, stage?,
// mine?, q? } → the file: a row per entry (all of that content type; without entryIds,
// every one of it that matches the filters, up to ENTRY_SPREADSHEET_LIMITS.maxEntries),
// a column per key in `columns` (default: every field's). The entries list's "Export…"
// and "Export all…" and the Claude tools all use it.
router.post('/spreadsheet', canRead, async (req: Request, res: Response) => {
  const body = parseBody(spreadsheetBody, req.body);
  const ctx = await contextFor(req, body.contentType);
  const file = await entrySpreadsheet(forProject(req.project!._id), req.project!, ctx, {
    ...(body.entryIds && { entryIds: body.entryIds.map(id => new ObjectId(id)) }),
    filter: listFilter(req, { stage: body.stage, mine: body.mine ? 'true' : 'false', q: body.q }),
    ...(body.columns && { columns: body.columns }),
    format: body.format,
    ...(body.locale && { locale: body.locale }),
  });
  res.set({
    'Content-Type': SPREADSHEET_TYPES[body.format],
    'Content-Disposition': `attachment; filename="${file.filename.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
    'X-Entry-Count': String(file.rows),
  }).send(file.data);
});

const importQuery = z.object({
  contentType: z.string().regex(UID_PATTERN),
  update: z.enum(['true', 'false']).default('false'),
  skipProblems: z.enum(['true', 'false']).default('false'),
});
const canImport = requireAnyPermission('entries.create', 'entries.update.own', 'entries.update.any');
const rawFile = express.raw({ type: () => true, limit: SPREADSHEET_LIMITS.maxBytes });

// The import's file (the raw body, X-Filename its URI-encoded name), read and checked row by row.
async function importPlan(req: Request) {
  const query = importQuery.parse(req.query);
  const file = fileBody(req);
  let filename: string;
  try {
    filename = decodeURIComponent(req.get('x-filename') ?? '');
  } catch {
    throw badRequest('X-Filename must be URI-encoded');
  }
  const ctx = await contextFor(req, query.contentType);
  const repos = forProject(req.project!._id);
  const plan = await planImport(repos, ctx, actor(req), spreadsheetTable(file, filename), { update: query.update === 'true' });
  return { ctx, repos, plan, skipProblems: query.skipProblems === 'true' };
}

// POST /entries/import/preview?contentType=uid[&update=true] — the file as the body → what
// each row would do: { contentType, update, columns: [{ heading, key, label, ignored? }],
// rows: [{ row, action, id?, title, problems: [{ column, message }] }], counts }. Saves nothing.
router.post('/import/preview', canImport, rawFile, async (req: Request, res: Response) => {
  res.json(planDto((await importPlan(req)).plan));
});

// POST /entries/import?contentType=uid[&update=true][&skipProblems=true] — makes a draft per
// row (updates the entry of a row's Entry ID, with update) → { created, updated, skipped,
// rows: [{ row, action, ok, id?, title, error? }] }. 400 import_problems (with the preview)
// when a row has problems, unless skipProblems.
router.post('/import', canImport, rawFile, async (req: Request, res: Response) => {
  const { ctx, repos, plan, skipProblems } = await importPlan(req);
  res.json(await runImport(repos, req.project!._id, ctx, actor(req), plan, skipProblems));
});

const bulkBody = z.object({
  action: z.enum(BULK_ACTIONS),
  entryIds: z.array(z.string().regex(ENTRY_ID_PATTERN)).min(1).max(BULK_LIMIT),
  environments: z.array(z.string().min(1).max(100)).max(20).optional(),
  at: z.iso.datetime({ offset: true }).optional(),   // publish / unpublish later
  to: workflowStage.optional(),            // workflow: the stage
}).strict();

// POST /entries/bulk { action, entryIds, environments?, at?, to? } — does one thing to each
// entry (services/bulk.ts): { results: [{ id, title, ok, error?: { code, message } }] }, in
// the order given. Entries that can't be done are skipped with the reason; a request that's
// wrong as a whole (a missing stage, an unknown environment, a past time) is a 400.
router.post('/bulk', canRead, async (req: Request, res: Response) => {
  const body = parseBody(bulkBody, req.body);
  const problem = bulkActionProblem(body);
  if (problem) throw badRequest(problem);
  const results = await runBulk(req.project!._id, req.access!, req.user!.id, {
    action: body.action,
    entryIds: body.entryIds.map(id => new ObjectId(id)),
    environments: body.environments,
    at: body.at ? new Date(body.at) : undefined,
    to: body.to,
  });
  res.json({ results });
});

// GET /entries/:entryId — the entry with its current (resolved) content type and
// what the caller may do with it.
router.get('/:entryId', canRead, async (req: Request<{ entryId: string }>, res: Response) => {
  const entry = await loadEntry(forProject(req.project!._id), parseId(req.params.entryId));
  const ctx = await contextFor(req, entry.contentTypeUid);
  res.json(await entryDto(entry, ctx, req.access!, req.user!.id));
});

const updateBody = z.object({
  fields: z.record(z.string(), z.unknown()),
  version: z.number().int().positive(),        // the version being edited; stale → 409
  restoredFrom: z.number().int().positive().optional(),   // set when restoring an old version
});

// PUT /entries/:entryId — saves the field values (autosave calls this). Validated as a
// draft. Editing an approved entry returns it to draft.
router.put('/:entryId', canRead, async (req: Request<{ entryId: string }>, res: Response) => {
  const body = parseBody(updateBody, req.body);
  const repos = forProject(req.project!._id);
  const current = await loadEntry(repos, parseId(req.params.entryId));
  const ctx = await contextFor(req, current.contentTypeUid);
  const restored = body.restoredFrom === undefined ? null : await repos.entryVersions.findOne({ entryId: current._id, version: body.restoredFrom });
  const next = await saveEntryAs(repos, ctx, current, actor(req), body.fields, { version: body.version, restoredFrom: body.restoredFrom, restored });
  res.json(await entryDto(next, ctx, req.access!, req.user!.id));
});

const recountBody = z.object({
  field: z.string().min(1).max(200),           // the list's path, e.g. "tasks"
  mode: z.enum(RECOUNT_ORDERS),
  version: z.number().int().nonnegative(),     // the version being edited; stale → 409
});

// POST /entries/:entryId/recount-ids — numbers a list's Auto IDs again (closing the gaps, or by
// place in the list), updating its Parent and Child IDs; saved like an edit.
router.post('/:entryId/recount-ids', canRead, async (req: Request<{ entryId: string }>, res: Response) => {
  const body = parseBody(recountBody, req.body);
  const repos = forProject(req.project!._id);
  const current = await loadEntry(repos, parseId(req.params.entryId));
  const ctx = await contextFor(req, current.contentTypeUid);
  const next = await recountIdsAs(repos, ctx, current, actor(req), body);
  res.json(await entryDto(next, ctx, req.access!, req.user!.id));
});

const fixedBody = z.object({
  title: z.string().trim().min(1).max(120),
  uid: z.string().regex(UID_PATTERN, 'Use lowercase letters, numbers and underscores, starting with a letter').optional(),
  description: z.string().trim().max(2000).default(''),
  copyEntry: z.boolean().default(true),
});

// POST /entries/:entryId/content-type — a fixed content type with this flexible entry's
// shape (fixedShapeOf: its fixed fields, one group and form step per page), and unless
// copyEntry is false a draft of it with the entry's values (and its fixed fields'
// translations). The entry itself is left as it is. Checked like any save; all or nothing.
router.post('/:entryId/content-type', canRead, requirePermission('content_types.manage'), async (req: Request<{ entryId: string }>, res: Response) => {
  const body = parseBody(fixedBody, req.body);
  const repos = forProject(req.project!._id);
  const source = await loadEntry(repos, parseId(req.params.entryId));
  const from = await contextFor(req, source.contentTypeUid);
  if (!libraryField(from.doc.schema)) throw badRequest(`"${from.doc.title}" isn't a flexible document: it has no pages to make fields of`);

  const uid = body.uid ?? toUid(body.title);
  if (await repos.contentTypes.findOne({ uid })) throw conflict(`A content type with uid "${uid}" already exists`);
  if (body.copyEntry && !entryPermissions(req.access!, uid).has('entries.create')) throw forbidden('Your role can’t create entries of the new content type');

  const shape = fixedShapeOf(from.doc.schema, from.doc.formLayout, source.fields);
  const globalFields = await loadGlobalFieldMap(repos);
  // Fields using a block group of the entry's content type keep its options as their own.
  const sources = await loadSchemaSources(repos, shape.schema, uid);
  const own = withoutForeignGroups(withBlockGroups(shape.schema, sources.groups), sources.groups, uid);
  const schema = checkContentTypeSchema(own, from.doc.titleField, globalFields, [...await loadContentTypeUids(repos), uid], await teamSectionBlocks(req.project!.teamId), sources);
  const now = new Date();
  const ct: Omit<ContentTypeDoc, '_id' | 'projectId'> = {
    uid, title: body.title, description: body.description, titleField: from.doc.titleField, schema, formLayout: checkFormLayout(shape.formLayout, schema),
    version: 1, createdBy: req.user!.id, updatedBy: req.user!.id, createdAt: now, updatedAt: now,
  };

  let entry: EntryDoc | null = null;
  const ctx = { doc: { ...ct, _id: new ObjectId(), projectId: req.project!._id }, resolved: resolveSchema(schema, globalFields) };
  if (body.copyEntry) {
    const fields = validateFields(ctx, shape.fields, true, source.fields);
    await checkReferences(repos, ctx, fields, { kept: referenceIds(from, source.fields) });
    await attachDiagrams(repos, ctx.resolved, fields);
    await checkAssets(repos, ctx, fields);
    // The fixed fields are the same, so their translations are too.
    const fixed = new Set(schema.map(f => f.uid));
    const translations = Object.fromEntries(Object.entries(source.translations ?? {})
      .map(([locale, t]) => [locale, Object.fromEntries(Object.entries(t).filter(([k]) => fixed.has(k)))])
      .filter(([, t]) => Object.keys(t as object).length > 0));
    const uniqueKeys = uniqueKeysOf(ctx, fields);   // a new content type: nothing to clash with
    const search = searchOf(ctx.resolved, { fields, translations });
    entry = {
      _id: new ObjectId(), projectId: req.project!._id, contentTypeUid: uid, contentTypeVersion: 1, title: entryTitle(fields, ctx), fields,
      ...(uniqueKeys.length && { uniqueKeys }),
      ...(Object.keys(translations).length && { translations }), assetIds: assetIdsOf(ctx, fields, translations),
      referencedIds: referencedIdsOf(ctx.resolved, fields, translations),
      ...(search.length && { search }),
      version: 1, workflowStage: 'draft', createdBy: req.user!.id, updatedBy: req.user!.id, createdAt: now, updatedAt: now,
    };
  }

  await withTransaction(async session => {
    await repos.contentTypes.insertOne(ct, { session });
    await snapshotContentType(repos, ct, globalFields, 'created', req.user!.id, session);
    await recordAudit({
      projectId: req.project!._id, actorId: req.user!.id, action: 'content_type.created', target: target('content_type', uid),
      details: { fromEntry: source._id.toHexString() },
    }, session);
    if (entry) {
      await repos.entries.insertOne(entry, { session });
      await recordEntryVersion(repos, entry, 'created', req.user!.id, session);
      await recordAudit(audit(req, 'entry.created', entry, { copiedFrom: source._id.toHexString() }), session);
    }
  });

  res.status(201).json({
    contentType: contentTypeDto((await repos.contentTypes.findOne({ uid }))!),
    entry: entry && { id: entry._id.toHexString(), title: entry.title },
    skippedPages: shape.skipped,
  });
});

// DELETE /entries/:entryId — moves the entry to the Trash (services/trash.ts), taking it off
// every environment. Deleting forever is DELETE /trash/:entryId.
router.delete('/:entryId', canRead, async (req: Request<{ entryId: string }>, res: Response) => {
  const entry = await loadEntry(forProject(req.project!._id), parseId(req.params.entryId));
  await trashAs(entry, req.access!, req.user!.id);
  res.status(204).send();
});

// POST /entries/:entryId/restore — back from the Trash as a draft, with its history (not
// published again). Whoever may delete the entry may restore it.
router.post('/:entryId/restore', canRead, async (req: Request<{ entryId: string }>, res: Response) => {
  const entry = await loadTrashedEntry(forProject(req.project!._id), parseId(req.params.entryId));
  const restored = await restoreAs(entry, req.access!, req.user!.id);
  res.json(await entryDto(restored, await contextFor(req, restored.contentTypeUid), req.access!, req.user!.id));
});

const workflowBody = z.object({
  to: workflowStage,
  version: z.number().int().positive(),
  comment: z.string().trim().max(1000).optional(),
});

// POST /entries/:entryId/workflow — moves the entry to another stage. Submitting for
// review and approving need the entry to pass full validation.
router.post('/:entryId/workflow', canRead, async (req: Request<{ entryId: string }>, res: Response) => {
  const body = parseBody(workflowBody, req.body);
  const current = await loadEntry(forProject(req.project!._id), parseId(req.params.entryId));
  const ctx = await contextFor(req, current.contentTypeUid);
  const next = await moveEntry(current, req.access!, req.user!.id, { to: body.to, version: body.version, comment: body.comment });
  res.json(await entryDto(next, ctx, req.access!, req.user!.id));
});

const translationBody = z.object({
  fields: z.record(z.string(), z.unknown()),
  version: z.number().int().positive(),   // the entry's version; stale → 409
});

// Saves a translation (or, with `remove`, deletes it) as an edit of the entry: same
// version check, history and workflow rules as PUT /entries/:id.
async function saveTranslation(req: Request<{ entryId: string; locale: string }>, values: Record<string, unknown> | null, version: number) {
  const repos = forProject(req.project!._id);
  const current = await loadEntry(repos, parseId(req.params.entryId));
  if (!entryActions(current, req.access!, req.user!.id).canEdit) throw forbidden('You can’t edit this entry');
  const locale = requireLocale(req.project!, req.params.locale).code;
  if (locale === projectLocales(req.project!).defaultLocale) throw badRequest('The default locale’s values are the entry’s own fields: save them with PUT /entries/:id');
  if (current.version !== version) throw staleEntry();

  const ctx = await contextFor(req, current.contentTypeUid);
  const translatable = translatableFields(ctx.resolved);
  const translations = { ...current.translations };
  if (values) {
    if (translatable.length === 0) throw badRequest('This content type has no translatable fields');
    // Checked like a draft, against the translatable fields only.
    const only = { ...ctx, resolved: translatable };
    const saved = current.translations?.[locale];
    const parsed = validateFields(only, values, true, saved);
    await checkReferences(repos, only, parsed, { kept: referenceIds(only, saved) });
    await checkTaxonomyTerms(repos, only.resolved, parsed, { kept: taxonomyTermKeys(only.resolved, saved) });
    await attachDiagrams(repos, only.resolved, parsed);
    await checkAssets(repos, only, parsed);
    translations[locale] = keepTranslated(ctx.resolved, parsed);
  }
  if (!values || Object.keys(translations[locale] ?? {}).length === 0) delete translations[locale];

  // Independent translation editing: updating a non-default locale keeps the entry's
  // default-locale workflow stage intact while still bumping version, history, and search.
  const next: EntryDoc = {
    ...current, translations, assetIds: assetIdsOf(ctx, current.fields, translations),
    referencedIds: referencedIdsOf(ctx.resolved, current.fields, translations),
    workflowStage: current.workflowStage, version: current.version + 1, updatedBy: req.user!.id, updatedAt: new Date(),
  };
  const search = setSearch(searchOf(ctx.resolved, next, await loadTaxonomyMap(repos)));
  await withTransaction(async session => {
    const result = await repos.entries.updateOne(
      { _id: current._id, version },
      {
        $set: { translations, assetIds: next.assetIds, referencedIds: next.referencedIds, updatedBy: next.updatedBy, updatedAt: next.updatedAt, ...search.$set },
        ...(search.$unset && { $unset: search.$unset }), $inc: { version: 1 },
      },
      { session },
    );
    if (result.matchedCount === 0) throw staleEntry();
    await recordEntryVersion(repos, next, 'updated', req.user!.id, session);
  });
  return entryDto(next, ctx, req.access!, req.user!.id);
}

// PUT /entries/:entryId/translations/:locale — a translation's values (autosave calls it)
router.put('/:entryId/translations/:locale', canRead, async (req: Request<{ entryId: string; locale: string }>, res: Response) => {
  const body = parseBody(translationBody, req.body);
  res.json(await saveTranslation(req, body.fields, body.version));
});

// DELETE /entries/:entryId/translations/:locale?version=N — removes a translation
router.delete('/:entryId/translations/:locale', canRead, async (req: Request<{ entryId: string; locale: string }>, res: Response) => {
  const version = z.coerce.number().int().positive().parse(req.query.version);
  res.json(await saveTranslation(req, null, version));
});

const duplicateBody = z.object({
  title: z.string().trim().max(500).optional(),
  copyTranslations: z.boolean().optional(),
}).strict();

// POST /entries/:entryId/duplicate — creates a new draft copy of a live entry.
router.post('/:entryId/duplicate', canRead, async (req: Request<{ entryId: string }>, res: Response) => {
  const body = parseBody(duplicateBody, req.body ?? {});
  const repos = forProject(req.project!._id);
  const source = await loadEntry(repos, parseId(req.params.entryId));
  const ctx = await contextFor(req, source.contentTypeUid);
  const result = await duplicateEntryAs(repos, req.project!._id, ctx, source, actor(req), body);
  res.status(201).json({
    ...await entryDto(result.entry, ctx, req.access!, req.user!.id),
    clearedUniqueFields: result.clearedUniqueFields,
    droppedReferences: result.droppedReferences,
  });
});

// GET /entries/:entryId/references — live entries in the project that reference this entry ("Where used").
router.get('/:entryId/references', canRead, async (req: Request<{ entryId: string }>, res: Response) => {
  const repos = forProject(req.project!._id);
  const entry = await loadEntry(repos, parseId(req.params.entryId));
  res.json(await incomingReferences(repos, entry._id, req.access!));
});

const publishCheckQuery = z.object({
  environment: z.string().min(1).max(100),
});

// GET /entries/:entryId/publish-check?environment=<env> — inspects outgoing references (up to
// 3 hops, cycle-safe) and reports which are unpublished, outdated, or blocked for publishing.
router.get('/:entryId/publish-check', canRead, async (req: Request<{ entryId: string }>, res: Response) => {
  const query = publishCheckQuery.parse(req.query);
  const repos = forProject(req.project!._id);
  const entry = await loadEntry(repos, parseId(req.params.entryId));
  res.json(await checkPublishReferences(repos, entry, query.environment, req.access!, req.user!.id));
});

const publishBody = z.object({
  environments: z.array(z.string()).min(1).max(20),
  version: z.number().int().positive(),   // the version the user saw; stale → 409
  locales: z.array(z.string().min(1).max(40)).min(1).max(50).optional(),
  includeReferences: z.boolean().optional(),
  referenceIds: z.array(z.string().regex(ENTRY_ID_PATTERN)).max(100).optional(),
});

// POST /entries/:entryId/publish — copies the saved version into each environment,
// optionally scoped to specific locales and/or publishing referenced entries atomically.
router.post('/:entryId/publish', canRead, async (req: Request<{ entryId: string }>, res: Response) => {
  const body = parseBody(publishBody, req.body);
  const repos = forProject(req.project!._id);
  const entry = await loadEntry(repos, parseId(req.params.entryId));
  const envs = await checkEnvironments(repos, body.environments);
  const { publishedReferences } = await publishWithReferencesAs(entry, req.access!, req.user!.id, envs, {
    version: body.version,
    locales: body.locales,
    includeReferences: body.includeReferences,
    referenceIds: body.referenceIds,
  });
  const dto = await entryDto(entry, await contextFor(req, entry.contentTypeUid), req.access!, req.user!.id);
  res.json({
    ...dto,
    ...(body.includeReferences || body.referenceIds?.length ? { publishedReferences } : {}),
  });
});

const unpublishBody = z.object({
  environments: z.array(z.string()).min(1).max(20),
  locales: z.array(z.string().min(1).max(40)).min(1).max(50).optional(),
});

// POST /entries/:entryId/unpublish
router.post('/:entryId/unpublish', canRead, async (req: Request<{ entryId: string }>, res: Response) => {
  const body = parseBody(unpublishBody, req.body);
  const repos = forProject(req.project!._id);
  const entry = await loadEntry(repos, parseId(req.params.entryId));
  await unpublishAs(entry, req.access!, req.user!.id, await checkEnvironments(repos, body.environments), { locales: body.locales });
  res.json(await entryDto(entry, await contextFor(req, entry.contentTypeUid), req.access!, req.user!.id));
});

const scheduleBody = z.object({
  action: z.enum(SCHEDULE_ACTIONS),
  environment: z.string().min(1).max(100),
  at: z.iso.datetime({ offset: true }),   // a moment; the editor sends UTC
});

// POST /entries/:entryId/schedule — publish or unpublish later (services/scheduling.ts).
// The same rights as doing it now; the time must be in the future, within a year. 201: the action.
router.post('/:entryId/schedule', canRead, async (req: Request<{ entryId: string }>, res: Response) => {
  const body = parseBody(scheduleBody, req.body);
  const entry = await loadEntry(forProject(req.project!._id), parseId(req.params.entryId));
  const s = await scheduleAction(entry, req.access!, req.user!.id, { action: body.action, environment: body.environment, at: new Date(body.at) });
  res.status(201).json(await oneScheduledDto(s, req.access!, req.user!.id));
});

// GET /entries/:entryId/versions — history, newest first
router.get('/:entryId/versions', canRead, async (req: Request<{ entryId: string }>, res: Response) => {
  const repos = forProject(req.project!._id);
  const entry = await loadEntry(repos, parseId(req.params.entryId));
  const versions = await repos.entryVersions
    .find({ entryId: entry._id }, { projection: { fields: 0 } })
    .sort({ version: -1 })
    .limit(200)
    .toArray();
  const names = await userNames(versions.map(v => v.createdBy));
  res.json(versions.map(v => entryVersionSummary(v, names)));
});

const compareQuery = z.object({
  from: z.coerce.number().int().min(1),
  to: z.coerce.number().int().min(1).optional(),   // default: the entry as it is now
});

// GET /entries/:entryId/versions/compare?from=N[&to=M] — what changed between two versions
// (services/versionCompare.ts). { from, to, changes: [{ path, label, kind, before, after, note? }] }
router.get('/:entryId/versions/compare', canRead, async (req: Request<{ entryId: string }>, res: Response) => {
  const query = compareQuery.parse(req.query);
  const repos = forProject(req.project!._id);
  const entry = await loadEntry(repos, parseId(req.params.entryId));
  res.json(await compareVersions(repos, entry, query.from, query.to));
});

// GET /entries/:entryId/versions/:version — one snapshot with its field values
router.get('/:entryId/versions/:version', canRead, async (req: Request<{ entryId: string; version: string }>, res: Response) => {
  const version = Number(req.params.version);
  if (!Number.isInteger(version) || version < 1) throw notFound('Version not found');
  const repos = forProject(req.project!._id);
  const entry = await loadEntry(repos, parseId(req.params.entryId));

  const snapshot = await repos.entryVersions.findOne({ entryId: entry._id, version });
  if (!snapshot) throw notFound('Version not found');
  const names = await userNames([snapshot.createdBy]);
  res.json({ ...entryVersionSummary(snapshot, names), fields: snapshot.fields, contentTypeVersion: snapshot.contentTypeVersion });
});

export default router;