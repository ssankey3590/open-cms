import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { CUSTOMIZABLE_ROLES, MAX_FIELD_MOVES, UID_PATTERN, toUid, urlPatternProblem, type FieldDef } from '@opencms/shared';
import { collections, withTransaction } from '../db/mongo';
import { forProject } from '../db/projectScope';
import { HttpError, badRequest, conflict, notFound } from '../http/errors';
import { parseBody } from '../http/validate';
import { requireAnyPermission, requirePermission } from '../middleware/access';
import { recordAudit, target } from '../services/audit';
import {
  checkContentTypeSchema,
  checkFormLayout,
  contentTypeDto,
  loadContentTypeUids,
  loadGlobalFieldMap,
  loadSchemaSources,
  parseUid,
  requireAcknowledgement,
  snapshotContentType,
} from '../services/schemas';
import { teamSectionBlocks } from '../services/sections';
import { loadTaxonomyUids } from '../services/taxonomies';
import { contentTypeReach, planContentTypeSave, saveContentType, staleContentType } from '../services/contentTypeSaves';
import { notTrashed } from '../services/entries';
import { mayRemoveFromTemplates, removalOf, removeFieldsFromTemplates, templateFieldUses } from '../services/templateFieldRemoval';

// Mounted at /api/projects/:projectId/content-types (after loadProject).
const router = Router({ mergeParams: true });

const canRead = requireAnyPermission('entries.read', 'content_types.manage', 'global_fields.manage');
const canManage = requirePermission('content_types.manage');

const DEFAULT_SCHEMA: FieldDef[] = [{ uid: 'title', displayName: 'Title', type: 'text', required: true }];

// GET /content-types
router.get('/', canRead, async (req: Request, res: Response) => {
  const repos = forProject(req.project!._id);
  const [list, counts] = await Promise.all([
    repos.contentTypes.find().sort({ title: 1 }).toArray(),
    repos.entries.aggregate<{ _id: string; n: number; firstId?: { toHexString(): string } }>([
      { $match: notTrashed },
      { $group: { _id: '$contentTypeUid', n: { $sum: 1 }, firstId: { $first: '$_id' } } },
    ]).toArray(),
  ]);
  const entryCounts = new Map(counts.map(c => [c._id, c.n]));
  const firstEntryIds = new Map(counts.map(c => [c._id, c.firstId?.toHexString() ?? null]));
  res.json(list.map(ct => ({
    uid: ct.uid,
    title: ct.title,
    description: ct.description,
    titleField: ct.titleField,
    urlPattern: ct.urlPattern ?? null,
    singleton: ct.singleton === true,
    ...(ct.singleton && { singletonEntryId: firstEntryIds.get(ct.uid) ?? null }),
    fieldCount: ct.schema.length,
    entryCount: entryCounts.get(ct.uid) ?? 0,
    version: ct.version,
    updatedAt: ct.updatedAt,
  })));
});

function parseUrlPattern(raw: string | null | undefined): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const problem = urlPatternProblem(trimmed);
  if (problem) throw badRequest(problem);
  return trimmed;
}

const createBody = z.object({
  title: z.string().trim().min(1).max(120),
  uid: z.string().regex(UID_PATTERN, 'Use lowercase letters, numbers and underscores, starting with a letter').optional(),
  description: z.string().trim().max(2000).default(''),
  singleton: z.boolean().optional(),
  schema: z.unknown().optional(),     // validated by checkContentTypeSchema
  titleField: z.string().optional(),
  urlPattern: z.string().nullable().optional(),
  formLayout: z.unknown().optional(), // validated by checkFormLayout
});

// POST /content-types — starts with a single required "Title" field unless a schema is given.
router.post('/', canManage, async (req: Request, res: Response) => {
  const body = parseBody(createBody, req.body);
  const urlPattern = parseUrlPattern(body.urlPattern);
  const uid = body.uid ?? toUid(body.title);
  const repos = forProject(req.project!._id);
  const globalFields = await loadGlobalFieldMap(repos);

  const titleField = body.titleField ?? 'title';
  // It may link to itself (e.g. related articles).
  const schema = checkContentTypeSchema(body.schema ?? DEFAULT_SCHEMA, titleField, globalFields, [...await loadContentTypeUids(repos), uid], await teamSectionBlocks(req.project!.teamId),
    await loadSchemaSources(repos, body.schema, uid), await loadTaxonomyUids(repos));
  const formLayout = checkFormLayout(body.formLayout ?? { steps: [] }, schema);
  if (await repos.contentTypes.findOne({ uid })) throw conflict(`A content type with uid "${uid}" already exists`);

  const now = new Date();
  const doc = {
    uid, title: body.title, description: body.description, titleField, ...(urlPattern && { urlPattern }), ...(body.singleton && { singleton: true }), schema, formLayout, version: 1,
    createdBy: req.user!.id, updatedBy: req.user!.id, createdAt: now, updatedAt: now,
  };

  await withTransaction(async session => {
    await repos.contentTypes.insertOne(doc, { session });
    await snapshotContentType(repos, doc, globalFields, 'created', req.user!.id, session);
    await recordAudit({ projectId: req.project!._id, actorId: req.user!.id, action: 'content_type.created', target: target('content_type', uid) }, session);
  });

  const created = await repos.contentTypes.findOne({ uid });
  res.status(201).json(contentTypeDto(created!));
});

// GET /content-types/:uid
router.get('/:uid', canRead, async (req: Request<{ uid: string }>, res: Response) => {
  const ct = await forProject(req.project!._id).contentTypes.findOne({ uid: parseUid(req.params.uid) });
  if (!ct) throw notFound('Content type not found');
  res.json(contentTypeDto(ct));
});

const updateBody = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).default(''),
  titleField: z.string().min(1),
  urlPattern: z.string().nullable().optional(),
  singleton: z.boolean().optional(),
  schema: z.unknown(),
  formLayout: z.unknown().optional(),     // omitted: keep the current steps
  version: z.number().int().positive(),   // the version being edited; stale → 409
  acknowledgeBreakingChanges: z.boolean().optional(),
  // Also take the removed fields out of the content type's block templates (templates.manage).
  removeFromTemplates: z.boolean().optional(),
  // Fields the save moves (uid chains, see shared/fieldMoves.ts): their values move along.
  moves: z.array(z.object({
    from: z.array(z.string().regex(UID_PATTERN)).min(1).max(12),
    to: z.array(z.string().regex(UID_PATTERN)).min(1).max(12),
  })).max(MAX_FIELD_MOVES).default([]),
});

// PUT /content-types/:uid — replaces title, description and schema. The uid can't change.
// Fields it moves (`moves`) take their values with them, in every entry, its history and
// its published copies (services/fieldMoves.ts).
router.put('/:uid', canManage, async (req: Request<{ uid: string }>, res: Response) => {
  const uid = parseUid(req.params.uid);
  const body = parseBody(updateBody, req.body);
  const repos = forProject(req.project!._id);

  const current = await repos.contentTypes.findOne({ uid });
  if (!current) throw notFound('Content type not found');
  if (current.version !== body.version) throw staleContentType();

  const globalFields = await loadGlobalFieldMap(repos);
  const sources = await loadSchemaSources(repos, body.schema, uid);
  const schema = checkContentTypeSchema(body.schema, body.titleField, globalFields, await loadContentTypeUids(repos), await teamSectionBlocks(req.project!.teamId), sources, await loadTaxonomyUids(repos));
  const urlPattern = parseUrlPattern(body.urlPattern);
  const formLayout = checkFormLayout(body.formLayout ?? current.formLayout ?? { steps: [] }, schema);
  const plan = await planContentTypeSave(repos, current, { title: body.title, description: body.description, titleField: body.titleField, ...(urlPattern !== undefined && { urlPattern }), ...(body.singleton !== undefined && { singleton: body.singleton }), schema, formLayout }, body.moves, globalFields);
  const canEditTemplates = mayRemoveFromTemplates(req.access!.permissions, body.removeFromTemplates);
  if (plan.changes.some(c => c.breaking) && !body.acknowledgeBreakingChanges) {
    // Removed fields the templates print, which the confirmation can take out of them.
    const templateFields = canEditTemplates ? await templateFieldUses(repos, removalOf(plan)) : [];
    requireAcknowledgement(plan.changes, false, { ...await contentTypeReach(repos, uid), templateFields });
  }

  await withTransaction(async session => {
    await saveContentType(repos, plan, req.user!.id, 'updated', session);
    if (body.removeFromTemplates) await removeFieldsFromTemplates(repos, removalOf(plan), req.user!.id, session);
  });
  res.json(contentTypeDto((await repos.contentTypes.findOne({ uid }))!));
});

// DELETE /content-types/:uid — refused while it has entries.
router.delete('/:uid', canManage, async (req: Request<{ uid: string }>, res: Response) => {
  const uid = parseUid(req.params.uid);
  const repos = forProject(req.project!._id);

  // Reference fields elsewhere that link to it would be left pointing at nothing.
  const linkedFrom = await referencingSchemas(repos, uid);
  if (linkedFrom.length) {
    throw new HttpError(409, `Reference fields in ${linkedFrom.join(', ')} link to this content type. Change them first.`, { code: 'referenced', by: linkedFrom });
  }

  await withTransaction(async session => {
    // Entries in the Trash count too: restoring one would leave it without a content type.
    // (One after the other: a transaction's session can't run two operations at once.)
    const entryCount = await repos.entries.countDocuments({ contentTypeUid: uid }, { session });
    const trashedCount = entryCount && await repos.entries.countDocuments({ contentTypeUid: uid, deletedAt: { $exists: true } }, { session });
    if (entryCount > 0) {
      const n = (k: number) => `${k} ${k === 1 ? 'entry' : 'entries'}`;
      const message = trashedCount === entryCount
        ? `This content type has ${n(trashedCount)} in the Trash. Delete ${trashedCount === 1 ? 'it' : 'them'} forever (or empty the Trash) first.`
        : trashedCount > 0
          ? `This content type has ${n(entryCount)}, ${trashedCount} of them in the Trash. Delete them first, and delete those in the Trash forever.`
          : `This content type has ${n(entryCount)}. Delete them first.`;
      throw new HttpError(409, message, { code: 'has_entries', entryCount, trashedCount });
    }
    const result = await repos.contentTypes.deleteOne({ uid }, { session });
    if (result.deletedCount === 0) throw notFound('Content type not found');
    await repos.contentTypeVersions.deleteMany({ contentTypeUid: uid }, { session });
    await repos.templates.deleteMany({ contentTypeUid: uid }, { session });
    await repos.webhooks.updateMany({ contentTypes: uid }, { $pull: { contentTypes: uid } }, { session });
    // Its own block groups: no other content type may use them.
    const ownGroups = (await repos.blockGroups.find({ contentType: uid }, { projection: { uid: 1 }, session }).toArray()).map(g => g.uid);
    if (ownGroups.length) {
      await repos.blockGroups.deleteMany({ contentType: uid }, { session });
      await repos.blockGroupVersions.deleteMany({ groupUid: { $in: ownGroups } }, { session });
    }
    // A role limited to it stays limited to the rest (so a later type with this uid isn't included).
    const restricted = CUSTOMIZABLE_ROLES.filter(r => req.project!.roleOverrides[r]?.contentTypes?.includes(uid));
    const customRestricted = (req.project!.customRoles ?? []).some(r => r.contentTypes?.includes(uid));
    if (restricted.length || customRestricted) {
      await collections().projects.updateOne(
        { _id: req.project!._id },
        {
          $pull: {
            ...Object.fromEntries(restricted.map(r => [`roleOverrides.${r}.contentTypes`, uid])),
            ...(customRestricted && { 'customRoles.$[role].contentTypes': uid }),
          },
          $inc: { permissionsVersion: 1 },
        },
        { session, ...(customRestricted && { arrayFilters: [{ 'role.contentTypes': uid }] }) },
      );
    }
    await recordAudit({ projectId: req.project!._id, actorId: req.user!.id, action: 'content_type.deleted', target: target('content_type', uid) }, session);
  });
  res.status(204).send();
});

// GET /content-types/:uid/versions — newest first
router.get('/:uid/versions', canRead, async (req: Request<{ uid: string }>, res: Response) => {
  const uid = parseUid(req.params.uid);
  const versions = await forProject(req.project!._id).contentTypeVersions
    .find({ contentTypeUid: uid }, { projection: { version: 1, reason: 1, createdBy: 1, createdAt: 1 } })
    .sort({ version: -1 })
    .limit(100)
    .toArray();
  if (versions.length === 0) throw notFound('Content type not found');

  const users = await collections().users.find({ _id: { $in: versions.map(v => v.createdBy) } }).toArray();
  const names = new Map(users.map(u => [u._id.toHexString(), u.name]));
  res.json(versions.map(v => ({
    version: v.version,
    reason: v.reason,
    createdBy: names.get(v.createdBy.toHexString()) ?? null,
    createdAt: v.createdAt,
  })));
});

// Titles of the content types, global fields and reusable blocks with a reference field linking to `uid`.
async function referencingSchemas(repos: ReturnType<typeof forProject>, uid: string): Promise<string[]> {
  const links = (fields: FieldDef[]): boolean => fields.some(f =>
    (f.type === 'reference' && f.refTo.includes(uid)) || (f.type === 'group' && links(f.fields)) || (f.type === 'blocks' && f.blocks.some(b => links(b.fields))));
  const [types, globals, blocks] = await Promise.all([repos.contentTypes.find({ uid: { $ne: uid } }).toArray(), repos.globalFields.find().toArray(), repos.reusableBlocks.find().toArray()]);
  return [...types, ...globals, ...blocks.map(b => ({ title: b.title, schema: b.fields }))].filter(s => links(s.schema)).map(s => s.title);
}

export default router;