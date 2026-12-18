import { Router, type Request, type Response } from 'express';
import { ObjectId, type ClientSession } from 'mongodb';
import { z } from 'zod';
import {
  MAX_FIELD_MOVES, REUSABLE_BLOCK_LIMITS, UID_PATTERN, checkMoves, reusableBlockUses, toUid, upgradeReusableBlock, validateReusableBlock,
  type FieldDef, type SchemaChange,
} from '@opencms/shared';
import { withTransaction } from '../db/mongo';
import { forProject, type ProjectRepos } from '../db/projectScope';
import type { ContentTypeDoc, ReusableBlockDoc } from '../db/schema';
import { HttpError, badRequest, conflict, notFound, stale } from '../http/errors';
import { parseBody } from '../http/validate';
import { requireAnyPermission, requirePermission } from '../middleware/access';
import { recordAudit, target } from '../services/audit';
import { contentTypeReach, planContentTypeSave, saveContentType, type ContentTypeSavePlan } from '../services/contentTypeSaves';
import {
  checkContentTypeSchema, checkFormLayout, loadContentTypeUids, loadGlobalFieldMap, loadSchemaSources, parseUid, requireAcknowledgement,
} from '../services/schemas';
import { teamSectionBlocks } from '../services/sections';
import { loadTaxonomyUids } from '../services/taxonomies';
import { mayRemoveFromTemplates, removalOf, removeFieldsFromTemplates, templateFieldUsesIn } from '../services/templateFieldRemoval';

// Mounted at /api/projects/:projectId/reusable-blocks (after loadProject). Block types
// defined once for the project (shared/reusableBlocks.ts). Saving one makes a new version
// and changes no content type; `/updates` shows what the latest version would change in
// the content types using an older one, and `/apply` gives it to the ones chosen.
const router = Router({ mergeParams: true });

const canRead = requireAnyPermission('entries.read', 'content_types.manage', 'reusable_blocks.manage');
const canManage = requirePermission('reusable_blocks.manage');
// Updating content types to a new version is a change to those content types.
const canApply = requirePermission('content_types.manage');

const DEFAULT_FIELDS: FieldDef[] = [{ uid: 'text', displayName: 'Text', type: 'text' }];

// 400 with the builder's issue list ({ path, message }), like a schema save.
function checkBlock(fields: unknown, titleField: string | undefined, contentTypes: string[], taxonomies?: string[]): FieldDef[] {
  const result = validateReusableBlock(fields, titleField, { contentTypes, ...(taxonomies && { taxonomies }) });
  if (!result.fields) throw badRequest('Invalid reusable block', { code: 'invalid_schema', issues: result.issues });
  return result.fields;
}

const staleBlock = () => stale('This reusable block was changed by someone else. Reload and try again.');

function blockDto(b: ReusableBlockDoc) {
  return {
    uid: b.uid,
    title: b.title,
    description: b.description,
    titleField: b.titleField ?? null,
    fields: b.fields,
    version: b.version,
    createdAt: b.createdAt,
    updatedAt: b.updatedAt,
  };
}

// The content types using the block, with where (and at which version) each uses it. Not
// as a block group's option (`inGroup`), unless asked: those follow the group's version.
async function usedBy(repos: ProjectRepos, uid: string, session?: ClientSession, inGroups = false) {
  const all = await repos.contentTypes.find({}, { session }).sort({ title: 1 }).toArray();
  return all.flatMap(ct => {
    const uses = reusableBlockUses(ct.schema).filter(u => u.uid === uid && (inGroups || !u.inGroup)).map(({ label, version, chain }) => ({ label, version, chain }));
    return uses.length ? [{ ct, uses }] : [];
  });
}

const usesDto = (list: Awaited<ReturnType<typeof usedBy>>) =>
  list.map(({ ct, uses }) => ({ uid: ct.uid, title: ct.title, version: ct.version, uses }));

async function loadBlock(repos: ProjectRepos, uid: string, session?: ClientSession) {
  const block = await repos.reusableBlocks.findOne({ uid }, { session });
  if (!block) throw notFound('Reusable block not found');
  return block;
}

// GET /reusable-blocks — with their fields: the builder adds them to blocks fields.
router.get('/', canRead, async (req: Request, res: Response) => {
  const list = await forProject(req.project!._id).reusableBlocks.find().sort({ title: 1 }).toArray();
  res.json(list.map(b => ({ ...blockDto(b), fieldCount: b.fields.length })));
});

const text = {
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(REUSABLE_BLOCK_LIMITS.maxDescription).default(''),
  titleField: z.string().regex(UID_PATTERN).nullable().optional(),
};

const createBody = z.object({
  ...text,
  uid: z.string().regex(UID_PATTERN, 'Use lowercase letters, numbers and underscores, starting with a letter').optional(),
  fields: z.unknown().optional(),
});

// POST /reusable-blocks — version 1; starts with one text field unless fields are given.
router.post('/', canManage, async (req: Request, res: Response) => {
  const body = parseBody(createBody, req.body);
  const repos = forProject(req.project!._id);
  const uid = body.uid ?? toUid(body.title);
  const titleField = body.titleField ?? undefined;
  const fields = checkBlock(body.fields ?? DEFAULT_FIELDS, titleField, await loadContentTypeUids(repos), await loadTaxonomyUids(repos));
  if (await repos.reusableBlocks.findOne({ uid })) throw conflict(`A reusable block with uid "${uid}" already exists`);

  const now = new Date();
  const actor = req.user!.id;
  const doc = { uid, title: body.title, description: body.description, ...(titleField && { titleField }), fields, version: 1, createdBy: actor, updatedBy: actor, createdAt: now, updatedAt: now };
  await withTransaction(async session => {
    await repos.reusableBlocks.insertOne(doc, { session });
    await repos.reusableBlockVersions.insertOne({ blockUid: uid, version: 1, title: doc.title, ...(titleField && { titleField }), fields, moves: [], createdBy: actor, createdAt: now }, { session });
    await recordAudit({ projectId: repos.projectId, actorId: actor, action: 'reusable_block.created', target: target('reusable_block', uid) }, session);
  });
  res.status(201).json(blockDto((await repos.reusableBlocks.findOne({ uid }))!));
});

// GET /reusable-blocks/:uid — with the content types that use it, and at which version
router.get('/:uid', canRead, async (req: Request<{ uid: string }>, res: Response) => {
  const repos = forProject(req.project!._id);
  const block = await loadBlock(repos, parseUid(req.params.uid));
  res.json({ ...blockDto(block), usedBy: usesDto(await usedBy(repos, block.uid)) });
});

const updateBody = z.object({
  ...text,
  fields: z.unknown(),
  version: z.number().int().positive(),
  // Fields the save moves inside the block (uid chains from its fields, see
  // shared/fieldMoves.ts): their values move along when a content type is updated past it.
  moves: z.array(z.object({
    from: z.array(z.string().regex(UID_PATTERN)).min(1).max(12),
    to: z.array(z.string().regex(UID_PATTERN)).min(1).max(12),
  })).max(MAX_FIELD_MOVES).default([]),
});

// PUT /reusable-blocks/:uid — a new version. Content types keep the version they have
// until they're updated (POST …/apply). The uid can't change.
router.put('/:uid', canManage, async (req: Request<{ uid: string }>, res: Response) => {
  const uid = parseUid(req.params.uid);
  const body = parseBody(updateBody, req.body);
  const repos = forProject(req.project!._id);
  const titleField = body.titleField ?? undefined;
  const fields = checkBlock(body.fields, titleField, await loadContentTypeUids(repos), await loadTaxonomyUids(repos));

  const current = await loadBlock(repos, uid);
  if (current.version !== body.version) throw staleBlock();
  // A reusable block holds no global fields, so its fields are already resolved.
  const problems = checkMoves(body.moves, current.fields, fields);
  if (problems.length) throw badRequest(`Some moves can't be made: ${problems.join('; ')}`, { code: 'invalid_moves', problems });

  const now = new Date();
  const actor = req.user!.id;
  const version = body.version + 1;
  await withTransaction(async session => {
    const result = await repos.reusableBlocks.updateOne(
      { uid, version: body.version },
      {
        $set: { title: body.title, description: body.description, fields, updatedBy: actor, updatedAt: now, ...(titleField && { titleField }) },
        ...(!titleField && { $unset: { titleField: '' as const } }),
        $inc: { version: 1 },
      },
      { session },
    );
    if (result.matchedCount === 0) throw staleBlock();
    await repos.reusableBlockVersions.insertOne({ blockUid: uid, version, title: body.title, ...(titleField && { titleField }), fields, moves: body.moves, createdBy: actor, createdAt: now }, { session });
    await recordAudit({
      projectId: repos.projectId, actorId: actor, action: 'reusable_block.updated', target: target('reusable_block', uid),
      details: { version, ...(body.moves.length && { moves: body.moves }) },
    }, session);
  });
  res.json({ ...blockDto((await repos.reusableBlocks.findOne({ uid }))!), usedBy: usesDto(await usedBy(repos, uid)) });
});

// DELETE /reusable-blocks/:uid — refused while any content type or block group uses it.
router.delete('/:uid', canManage, async (req: Request<{ uid: string }>, res: Response) => {
  const repos = forProject(req.project!._id);
  const block = await loadBlock(repos, parseUid(req.params.uid));
  const users = await usedBy(repos, block.uid, undefined, true);
  if (users.length) throw conflict(`Used by ${users.map(u => u.ct.title).join(', ')}. Remove it from those content types first.`);
  const groups = (await repos.blockGroups.find({ 'blocks.source.uid': block.uid }).toArray()).map(g => g.title);
  if (groups.length) throw conflict(`Used by the block group${groups.length === 1 ? '' : 's'} ${groups.join(', ')}. Remove it from ${groups.length === 1 ? 'that group' : 'those groups'} first.`);
  await withTransaction(async session => {
    await repos.reusableBlocks.deleteOne({ uid: block.uid }, { session });
    await repos.reusableBlockVersions.deleteMany({ blockUid: block.uid }, { session });
    await recordAudit({ projectId: repos.projectId, actorId: req.user!.id, action: 'reusable_block.deleted', target: target('reusable_block', block.uid), details: { title: block.title } }, session);
  });
  res.status(204).send();
});

// ── Updating content types to the latest version ─────────────────────────────

interface Update { ct: ContentTypeDoc; uses: { label: string; version: number }[]; plan?: ContentTypeSavePlan; problem?: string }

// What giving the block's latest version to content types would do: those of the content
// types named (each must use the block), or else of all, that use an older version. A content
// type the new version would make invalid gets a `problem` instead of a plan.
async function planUpdates(req: Request, repos: ProjectRepos, block: ReusableBlockDoc, only: string[] | undefined, session?: ClientSession): Promise<Update[]> {
  const users = await usedBy(repos, block.uid, session);
  const outdated = (u: (typeof users)[number]) => u.uses.some(x => x.version < block.version);
  const chosen = only
    ? only.map(uid => {
      const user = users.find(u => u.ct.uid === uid);
      if (!user) throw badRequest(`The content type "${uid}" doesn't use the reusable block "${block.title}"`, { code: 'not_used', contentType: uid });
      return user;
    }).filter(outdated)
    : users.filter(outdated);
  const [globalFields, contentTypes, sections] = [await loadGlobalFieldMap(repos, session), await loadContentTypeUids(repos, session), await teamSectionBlocks(req.project!.teamId, session)];
  const latest = { fields: block.fields, ...(block.titleField && { titleField: block.titleField }) };
  const out: Update[] = [];
  for (const { ct, uses } of chosen) {
    const upgraded = upgradeReusableBlock(ct.schema, block.uid, block.version, latest);
    try {
      const schema = checkContentTypeSchema(upgraded, ct.titleField, globalFields, contentTypes, sections, await loadSchemaSources(repos, upgraded, ct.uid, session));
      const formLayout = checkFormLayout(ct.formLayout ?? { steps: [] }, schema);
      const next = { title: ct.title, description: ct.description, titleField: ct.titleField, schema, formLayout };
      out.push({ ct, uses, plan: await planContentTypeSave(repos, ct, next, [], globalFields, session) });
    } catch (err) {
      if (!(err instanceof HttpError) || err.status !== 400) throw err;
      const issues = (err.details as { issues?: { message: string }[]; problems?: string[] } | undefined);
      out.push({ ct, uses, problem: issues?.issues?.[0]?.message ?? issues?.problems?.[0] ?? err.message });
    }
  }
  return out;
}

// GET /reusable-blocks/:uid/updates — per content type using an older version: where it
// uses it, what the latest version would change (`changes`, breaking or not) and how many
// entries it has, or the `problem` that keeps it from being updated.
router.get('/:uid/updates', canRead, async (req: Request<{ uid: string }>, res: Response) => {
  const repos = forProject(req.project!._id);
  const block = await loadBlock(repos, parseUid(req.params.uid));
  const updates = await planUpdates(req, repos, block, undefined);
  res.json({
    uid: block.uid,
    version: block.version,
    contentTypes: await Promise.all(updates.map(async u => ({
      uid: u.ct.uid, title: u.ct.title, version: u.ct.version, uses: u.uses,
      changes: u.plan?.changes ?? [], ...(u.problem && { problem: u.problem }),
      entryCount: (await contentTypeReach(repos, u.ct.uid)).entryCount,
    }))),
  });
});

const applyBody = z.object({
  contentTypes: z.array(z.string().regex(UID_PATTERN)).min(1).max(200).optional(),   // omitted: all on an older version
  acknowledgeBreakingChanges: z.boolean().optional(),
  // Also take the removed fields out of those content types' block templates (templates.manage).
  removeFromTemplates: z.boolean().optional(),
});

// POST /reusable-blocks/:uid/apply — gives the latest version to the content types, all in
// one transaction, each as a content type save (new version, moved values). Changes that
// could affect entries need acknowledgeBreakingChanges (409 breaking_changes, listed per
// content type, with the removed fields their templates print); one the new version would
// make invalid refuses it all (400 invalid_update).
router.post('/:uid/apply', canApply, async (req: Request<{ uid: string }>, res: Response) => {
  const uid = parseUid(req.params.uid);
  const body = parseBody(applyBody, req.body);
  const repos = forProject(req.project!._id);
  const actor: ObjectId = req.user!.id;
  const canEditTemplates = mayRemoveFromTemplates(req.access!.permissions, body.removeFromTemplates);

  const result = await withTransaction(async session => {
    const block = await loadBlock(repos, uid, session);
    const updates = await planUpdates(req, repos, block, body.contentTypes, session);
    const problems = updates.filter(u => u.problem).map(u => `${u.ct.title}: ${u.problem}`);
    if (problems.length) throw badRequest(`The latest version would make content types invalid. ${problems.join('. ')}`, { code: 'invalid_update', problems });
    const changes: SchemaChange[] = updates.flatMap(u => u.plan!.changes.map(c => ({ ...c, path: `${u.ct.title} › ${c.path}` })));
    if (changes.some(c => c.breaking) && !body.acknowledgeBreakingChanges) {
      const templateFields = canEditTemplates ? await templateFieldUsesIn(repos, updates.map(u => removalOf(u.plan!))) : [];
      requireAcknowledgement(changes, false, { usedBy: updates.map(u => ({ uid: u.ct.uid, title: u.ct.title })), templateFields });
    }

    for (const u of updates) {
      await saveContentType(repos, u.plan!, actor, 'reusable_block_updated', session, { reusableBlock: { uid, version: block.version } });
      if (body.removeFromTemplates) await removeFieldsFromTemplates(repos, removalOf(u.plan!), actor, session);
    }
    await recordAudit({
      projectId: repos.projectId, actorId: actor, action: 'reusable_block.applied', target: target('reusable_block', uid),
      details: { version: block.version, contentTypesUpdated: updates.map(u => u.ct.uid) },
    }, session);
    return { block, updates };
  });

  res.json({
    uid,
    version: result.block.version,
    updated: result.updates.map(u => ({ uid: u.ct.uid, title: u.ct.title, version: u.ct.version + 1 })),
  });
});

export default router;
