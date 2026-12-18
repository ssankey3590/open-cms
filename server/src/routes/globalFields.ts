import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  MAX_FIELD_MOVES, UID_PATTERN, checkMoves, diffSchemas, globalFieldUses, moveChanges, movesAt, referencedGlobalFields, resolveSchema, searchSignature, toUid, withMovesMade,
  type FieldDef, type FieldMove, type GlobalFieldMap,
} from '@opencms/shared';
import { withTransaction } from '../db/mongo';
import { forProject, type ProjectRepos } from '../db/projectScope';
import type { ContentTypeDoc } from '../db/schema';
import { badRequest, conflict, notFound, stale } from '../http/errors';
import { parseBody } from '../http/validate';
import { requireAnyPermission, requirePermission } from '../middleware/access';
import { recordAudit, target } from '../services/audit';
import { moveEntryValues } from '../services/fieldMoves';
import { rebuildSearch } from '../services/search';
import { loadTaxonomyUids } from '../services/taxonomies';
import {
  mayRemoveFromTemplates, removeFieldsFromTemplates, templateFieldUsesIn, type ContentTypeRemoval, type TemplateFieldUse,
} from '../services/templateFieldRemoval';
import {
  checkGlobalFieldSchema,
  loadContentTypeUids,
  globalFieldDto,
  loadGlobalFieldMap,
  parseUid,
  requireAcknowledgement,
  snapshotContentType,
} from '../services/schemas';

// Mounted at /api/projects/:projectId/global-fields (after loadProject).
const router = Router({ mergeParams: true });

const canRead = requireAnyPermission('entries.read', 'content_types.manage', 'global_fields.manage');
const canManage = requirePermission('global_fields.manage');

const DEFAULT_SCHEMA: FieldDef[] = [{ uid: 'text', displayName: 'Text', type: 'text' }];

// What saving the global field changes in a content type using it: its resolved schema
// before and after, with the save's moves made at every place it uses the global field.
function removalIn(ct: ContentTypeDoc, uid: string, before: GlobalFieldMap, after: GlobalFieldMap, moves: FieldMove[]): ContentTypeRemoval {
  const [old, now] = [resolveSchema(ct.schema, before), resolveSchema(ct.schema, after)];
  const at = movesAt(globalFieldUses(ct.schema, uid), moves);
  return { uid: ct.uid, title: ct.title, before: old, changes: diffSchemas(withMovesMade(old, at), now), moves: at };
}

// Content types whose schema references this global field.
async function usedBy(repos: ProjectRepos, uid: string) {
  const all = await repos.contentTypes.find({}, { projection: { uid: 1, title: 1, schema: 1 } }).toArray();
  return all.filter(ct => referencedGlobalFields(ct.schema).includes(uid)).map(ct => ({ uid: ct.uid, title: ct.title }));
}

// GET /global-fields — with schemas: the builder needs them to resolve references.
router.get('/', canRead, async (req: Request, res: Response) => {
  const list = await forProject(req.project!._id).globalFields.find().sort({ title: 1 }).toArray();
  res.json(list.map(gf => ({ ...globalFieldDto(gf), fieldCount: gf.schema.length })));
});

const createBody = z.object({
  title: z.string().trim().min(1).max(120),
  uid: z.string().regex(UID_PATTERN, 'Use lowercase letters, numbers and underscores, starting with a letter').optional(),
  description: z.string().trim().max(2000).default(''),
  schema: z.unknown().optional(),
});

// POST /global-fields
router.post('/', canManage, async (req: Request, res: Response) => {
  const body = parseBody(createBody, req.body);
  const uid = body.uid ?? toUid(body.title);
  const repos = forProject(req.project!._id);
  const schema = checkGlobalFieldSchema(body.schema ?? DEFAULT_SCHEMA, await loadContentTypeUids(repos), await loadTaxonomyUids(repos));
  if (await repos.globalFields.findOne({ uid })) throw conflict(`A global field with uid "${uid}" already exists`);

  const now = new Date();
  await repos.globalFields.insertOne({
    uid, title: body.title, description: body.description, schema, version: 1,
    createdBy: req.user!.id, updatedBy: req.user!.id, createdAt: now, updatedAt: now,
  });
  await recordAudit({ projectId: req.project!._id, actorId: req.user!.id, action: 'global_field.created', target: target('global_field', uid) });
  res.status(201).json(globalFieldDto((await repos.globalFields.findOne({ uid }))!));
});

// GET /global-fields/:uid — includes the content types that use it
router.get('/:uid', canRead, async (req: Request<{ uid: string }>, res: Response) => {
  const uid = parseUid(req.params.uid);
  const repos = forProject(req.project!._id);
  const gf = await repos.globalFields.findOne({ uid });
  if (!gf) throw notFound('Global field not found');
  res.json({ ...globalFieldDto(gf), usedBy: await usedBy(repos, uid) });
});

const updateBody = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).default(''),
  schema: z.unknown(),
  version: z.number().int().positive(),
  acknowledgeBreakingChanges: z.boolean().optional(),
  // Also take the removed fields out of the block templates of the content types using it (templates.manage).
  removeFromTemplates: z.boolean().optional(),
  // Fields the save moves inside it (uid chains from the global field, see
  // shared/fieldMoves.ts): their values move along wherever it's used.
  moves: z.array(z.object({
    from: z.array(z.string().regex(UID_PATTERN)).min(1).max(12),
    to: z.array(z.string().regex(UID_PATTERN)).min(1).max(12),
  })).max(MAX_FIELD_MOVES).default([]),
});

// PUT /global-fields/:uid — every content type using it gets a new version too,
// since its effective schema changed. Fields it moves (`moves`) take their values with
// them in the entries of those content types, at every place they use it.
router.put('/:uid', canManage, async (req: Request<{ uid: string }>, res: Response) => {
  const uid = parseUid(req.params.uid);
  const body = parseBody(updateBody, req.body);
  const repos = forProject(req.project!._id);

  const current = await repos.globalFields.findOne({ uid });
  if (!current) throw notFound('Global field not found');
  if (current.version !== body.version) throw stale('This global field was changed by someone else. Reload and try again.');

  const schema = checkGlobalFieldSchema(body.schema, await loadContentTypeUids(repos), await loadTaxonomyUids(repos));
  const affected = await usedBy(repos, uid);
  // A global field holds no global fields, so its schema is already resolved.
  const moveProblems = checkMoves(body.moves, current.schema, schema);
  if (moveProblems.length) throw badRequest(`Some moves can't be made: ${moveProblems.join('; ')}`, { code: 'invalid_moves', problems: moveProblems });
  const changes = [...diffSchemas(withMovesMade(current.schema, body.moves), schema), ...moveChanges(body.moves, current.schema, schema)];
  const canEditTemplates = mayRemoveFromTemplates(req.access!.permissions, body.removeFromTemplates);
  if (changes.some(c => c.breaking) && !body.acknowledgeBreakingChanges) {
    // Per content type using it: removed fields its templates print, which the confirmation can take out.
    let templateFields: TemplateFieldUse[] = [];
    if (canEditTemplates) {
      const before = await loadGlobalFieldMap(repos);
      const after = { ...before, [uid]: { title: body.title, schema } };
      const users = await repos.contentTypes.find({ uid: { $in: affected.map(a => a.uid) } }).sort({ title: 1 }).toArray();
      templateFields = await templateFieldUsesIn(repos, users.map(ct => removalIn(ct, uid, before, after, body.moves)));
    }
    requireAcknowledgement(changes, false, { usedBy: affected, templateFields });
  }

  await withTransaction(async session => {
    const before = await loadGlobalFieldMap(repos, session);
    const result = await repos.globalFields.updateOne(
      { uid, version: body.version },
      { $set: { title: body.title, description: body.description, schema, updatedBy: req.user!.id, updatedAt: new Date() }, $inc: { version: 1 } },
      { session },
    );
    if (result.matchedCount === 0) throw stale('This global field was changed by someone else. Reload and try again.');

    const globalFields = await loadGlobalFieldMap(repos, session);
    let entriesMoved = 0;
    for (const { uid: ctUid } of affected) {
      const ct = await repos.contentTypes.findOne({ uid: ctUid }, { session });
      if (!ct) continue;
      await repos.contentTypes.updateOne(
        { uid: ctUid },
        { $inc: { version: 1 }, $set: { updatedBy: req.user!.id, updatedAt: new Date() } },
        { session },
      );
      await snapshotContentType(repos, { ...ct, version: ct.version + 1 }, globalFields, 'global_field_updated', req.user!.id, session);
      const [old, now] = [resolveSchema(ct.schema, before), resolveSchema(ct.schema, globalFields)];
      const moves = movesAt(globalFieldUses(ct.schema, uid), body.moves);
      entriesMoved += await moveEntryValues(repos, ctUid, ct.version + 1, moves, old, now, req.user!.id, session);
      if (moves.length || searchSignature(old) !== searchSignature(now)) await rebuildSearch(repos, ctUid, now, session);
      if (body.removeFromTemplates) await removeFieldsFromTemplates(repos, removalIn(ct, uid, before, globalFields, body.moves), req.user!.id, session);
    }

    await recordAudit({
      projectId: req.project!._id, actorId: req.user!.id, action: 'global_field.updated', target: target('global_field', uid),
      details: { version: body.version + 1, contentTypesUpdated: affected.map(a => a.uid), ...(body.moves.length && { moves: body.moves, entriesMoved }) },
    }, session);
  });

  const updated = await repos.globalFields.findOne({ uid });
  res.json({ ...globalFieldDto(updated!), usedBy: affected });
});

// DELETE /global-fields/:uid — refused while any content type uses it.
router.delete('/:uid', canManage, async (req: Request<{ uid: string }>, res: Response) => {
  const uid = parseUid(req.params.uid);
  const repos = forProject(req.project!._id);
  const users = await usedBy(repos, uid);
  if (users.length) {
    throw conflict(`Used by ${users.map(u => u.title).join(', ')}. Remove it from those content types first.`);
  }

  const result = await repos.globalFields.deleteOne({ uid });
  if (result.deletedCount === 0) throw notFound('Global field not found');
  await recordAudit({ projectId: req.project!._id, actorId: req.user!.id, action: 'global_field.deleted', target: target('global_field', uid) });
  res.status(204).send();
});

export default router;