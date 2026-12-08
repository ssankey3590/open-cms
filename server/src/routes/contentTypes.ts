import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { CUSTOMIZABLE_ROLES, MAX_FIELD_MOVES, UID_PATTERN, checkMoves, moveChanges, resolveSchema, toUid, searchSignature, uniqueSignature, withMovesMade, type FieldDef } from '@opencms/shared';
import { collections, withTransaction } from '../db/mongo';
import { forProject } from '../db/projectScope';
import { HttpError, badRequest, conflict, notFound, stale } from '../http/errors';
import { parseBody } from '../http/validate';
import { requireAnyPermission, requirePermission } from '../middleware/access';
import { recordAudit, target } from '../services/audit';
import {
  checkContentTypeSchema,
  checkFormLayout,
  contentTypeDto,
  diffContentType,
  loadContentTypeUids,
  loadGlobalFieldMap,
  parseUid,
  requireAcknowledgement,
  snapshotContentType,
} from '../services/schemas';
import { teamSectionBlocks } from '../services/sections';
import { moveEntryValues } from '../services/fieldMoves';
import { notTrashed } from '../services/entries';
import { recomputeUniqueKeys } from '../services/uniqueValues';
import { rebuildSearch } from '../services/search';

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
    repos.entries.aggregate<{ _id: string; n: number }>([{ $match: notTrashed }, { $group: { _id: '$contentTypeUid', n: { $sum: 1 } } }]).toArray(),
  ]);
  const entryCounts = new Map(counts.map(c => [c._id, c.n]));
  res.json(list.map(ct => ({
    uid: ct.uid,
    title: ct.title,
    description: ct.description,
    titleField: ct.titleField,
    fieldCount: ct.schema.length,
    entryCount: entryCounts.get(ct.uid) ?? 0,
    version: ct.version,
    updatedAt: ct.updatedAt,
  })));
});

const createBody = z.object({
  title: z.string().trim().min(1).max(120),
  uid: z.string().regex(UID_PATTERN, 'Use lowercase letters, numbers and underscores, starting with a letter').optional(),
  description: z.string().trim().max(2000).default(''),
  schema: z.unknown().optional(),     // validated by checkContentTypeSchema
  titleField: z.string().optional(),
  formLayout: z.unknown().optional(), // validated by checkFormLayout
});

// POST /content-types — starts with a single required "Title" field unless a schema is given.
router.post('/', canManage, async (req: Request, res: Response) => {
  const body = parseBody(createBody, req.body);
  const uid = body.uid ?? toUid(body.title);
  const repos = forProject(req.project!._id);
  const globalFields = await loadGlobalFieldMap(repos);

  const titleField = body.titleField ?? 'title';
  // It may link to itself (e.g. related articles).
  const schema = checkContentTypeSchema(body.schema ?? DEFAULT_SCHEMA, titleField, globalFields, [...await loadContentTypeUids(repos), uid], await teamSectionBlocks(req.project!.teamId));
  const formLayout = checkFormLayout(body.formLayout ?? { steps: [] }, schema);
  if (await repos.contentTypes.findOne({ uid })) throw conflict(`A content type with uid "${uid}" already exists`);

  const now = new Date();
  const doc = {
    uid, title: body.title, description: body.description, titleField, schema, formLayout, version: 1,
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
  schema: z.unknown(),
  formLayout: z.unknown().optional(),     // omitted: keep the current steps
  version: z.number().int().positive(),   // the version being edited; stale → 409
  acknowledgeBreakingChanges: z.boolean().optional(),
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
  if (current.version !== body.version) {
    throw stale('This content type was changed by someone else. Reload and try again.');
  }

  const globalFields = await loadGlobalFieldMap(repos);
  const schema = checkContentTypeSchema(body.schema, body.titleField, globalFields, await loadContentTypeUids(repos), await teamSectionBlocks(req.project!.teamId));
  const formLayout = checkFormLayout(body.formLayout ?? current.formLayout ?? { steps: [] }, schema);
  const [before, after] = [resolveSchema(current.schema, globalFields), resolveSchema(schema, globalFields)];
  const moveProblems = checkMoves(body.moves, before, after, { before: current.schema, after: schema });
  if (moveProblems.length) throw badRequest(`Some moves can't be made: ${moveProblems.join('; ')}`, { code: 'invalid_moves', problems: moveProblems });
  // Compared as if the moves had been made in the old schema: a moved field isn't "removed".
  const changes = [...diffContentType(withMovesMade(current.schema, body.moves), schema, globalFields), ...moveChanges(body.moves, before, after)];
  if (changes.some(c => c.breaking)) {
    const [entryCount, publishedCount] = await Promise.all([
      repos.entries.countDocuments({ contentTypeUid: uid }),
      repos.published.countDocuments({ contentTypeUid: uid }),
    ]);
    requireAcknowledgement(changes, body.acknowledgeBreakingChanges, { entryCount, publishedCount });
  }

  const next = { title: body.title, description: body.description, titleField: body.titleField, schema, formLayout };
  await withTransaction(async session => {
    const result = await repos.contentTypes.updateOne(
      { uid, version: body.version },
      { $set: { ...next, updatedBy: req.user!.id, updatedAt: new Date() }, $inc: { version: 1 } },
      { session },
    );
    if (result.matchedCount === 0) throw stale('This content type was changed by someone else. Reload and try again.');

    await snapshotContentType(repos, { uid, version: body.version + 1, ...next }, globalFields, 'updated', req.user!.id, session);
    const entriesMoved = await moveEntryValues(repos, uid, body.version + 1, body.moves, before, after, req.user!.id, session);
    // The keys entries' unique values reserve (409 duplicate_values while entries share one).
    if (body.moves.length || uniqueSignature(before) !== uniqueSignature(after)) await recomputeUniqueKeys(repos, uid, after, session);
    // What the search looks in (text fields added, removed, renamed or moved).
    if (body.moves.length || searchSignature(before) !== searchSignature(after)) await rebuildSearch(repos, uid, after, session);
    await recordAudit({
      projectId: req.project!._id, actorId: req.user!.id, action: 'content_type.updated', target: target('content_type', uid),
      details: { version: body.version + 1, changes: changes.map(c => `${c.path}: ${c.message}`), ...(body.moves.length && { moves: body.moves, entriesMoved }) },
    }, session);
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

// Titles of the content types and global fields with a reference field linking to `uid`.
async function referencingSchemas(repos: ReturnType<typeof forProject>, uid: string): Promise<string[]> {
  const links = (fields: FieldDef[]): boolean => fields.some(f =>
    (f.type === 'reference' && f.refTo.includes(uid)) || (f.type === 'group' && links(f.fields)) || (f.type === 'blocks' && f.blocks.some(b => links(b.fields))));
  const [types, globals] = await Promise.all([repos.contentTypes.find({ uid: { $ne: uid } }).toArray(), repos.globalFields.find().toArray()]);
  return [...types, ...globals].filter(s => links(s.schema)).map(s => s.title);
}

export default router;