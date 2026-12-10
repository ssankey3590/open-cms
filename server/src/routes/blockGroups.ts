import { Router, type Request, type Response } from 'express';
import { ObjectId, type ClientSession } from 'mongodb';
import { z } from 'zod';
import {
  BLOCK_GROUP_FIELD, BLOCK_GROUP_LIMITS, MAX_FIELD_MOVES, UID_PATTERN, blockGroupUses, checkMoves, reusableBlockIssues, toUid, upgradeBlockGroup,
  validateBlockGroup, withReusableBlocks,
  type BlockDef, type FieldDef, type SchemaChange,
} from '@opencms/shared';
import { withTransaction } from '../db/mongo';
import { forProject, type ProjectRepos } from '../db/projectScope';
import type { BlockGroupDoc, ContentTypeDoc } from '../db/schema';
import { HttpError, badRequest, conflict, notFound, stale } from '../http/errors';
import { parseBody } from '../http/validate';
import { requireAnyPermission, requirePermission } from '../middleware/access';
import { recordAudit, target } from '../services/audit';
import { contentTypeReach, planContentTypeSave, saveContentType, type ContentTypeSavePlan } from '../services/contentTypeSaves';
import {
  checkContentTypeSchema, checkFormLayout, loadContentTypeUids, loadGlobalFieldMap, loadReusableVersions, loadSchemaSources, parseUid, requireAcknowledgement,
} from '../services/schemas';
import { teamSectionBlocks } from '../services/sections';
import { mayRemoveFromTemplates, removalOf, removeFieldsFromTemplates, templateFieldUsesIn } from '../services/templateFieldRemoval';

// Mounted at /api/projects/:projectId/block-groups (after loadProject). Sets of block options
// saved once (shared/blockGroups.ts), for the content types of the project or of one content
// type (`contentType`). Saving one makes a new version and changes no content type;
// `/updates` lists the fields using an older version and what the latest would change, and
// `/apply` gives it to the fields chosen. Managed like reusable blocks.
const router = Router({ mergeParams: true });

const canRead = requireAnyPermission('entries.read', 'content_types.manage', 'reusable_blocks.manage');
const canManage = requirePermission('reusable_blocks.manage');
// Updating fields to a new version is a change to their content types.
const canApply = requirePermission('content_types.manage');

const DEFAULT_BLOCKS: BlockDef[] = [{ uid: 'text', displayName: 'Text', type: 'group', fields: [{ uid: 'text', displayName: 'Text', type: 'multiline' }] }];

const staleGroup = () => stale('This block group was changed by someone else. Reload and try again.');

// 400 with the builder's issue list ({ path, message }, paths from the options), like a
// schema save. Options that use a reusable block get that version's fields.
async function checkBlocks(repos: ProjectRepos, blocks: unknown): Promise<BlockDef[]> {
  const wrapped = [{ uid: BLOCK_GROUP_FIELD, type: 'blocks', blocks }];
  const reusable = await loadReusableVersions(repos, wrapped);
  const resolved = (withReusableBlocks(wrapped, reusable)[0] as { blocks: unknown }).blocks;
  const result = validateBlockGroup(resolved, { contentTypes: await loadContentTypeUids(repos), globalFields: await loadGlobalFieldMap(repos) });
  const issues = result.blocks
    ? reusableBlockIssues([{ uid: BLOCK_GROUP_FIELD, displayName: 'Block options', type: 'blocks', blocks: result.blocks }], reusable).map(i => ({ ...i, path: i.path.slice(2) }))
    : result.issues;
  if (!result.blocks || issues.length) throw badRequest('Invalid block group', { code: 'invalid_schema', issues });
  return result.blocks;
}

// The content type that will own the group: one of the project's, or none (the whole project).
async function checkOwner(repos: ProjectRepos, contentType: string | null | undefined): Promise<string | undefined> {
  if (!contentType) return undefined;
  if (!await repos.contentTypes.findOne({ uid: contentType })) throw badRequest(`There's no content type "${contentType}"`, { code: 'unknown_content_type' });
  return contentType;
}

function groupDto(g: BlockGroupDoc) {
  return {
    uid: g.uid,
    title: g.title,
    description: g.description,
    contentType: g.contentType ?? null,
    blocks: g.blocks,
    version: g.version,
    createdAt: g.createdAt,
    updatedAt: g.updatedAt,
  };
}

// The content types using the group, with each blocks field using it (and at which version).
async function usedBy(repos: ProjectRepos, uid: string, session?: ClientSession) {
  const all = await repos.contentTypes.find({}, { session }).sort({ title: 1 }).toArray();
  return all.flatMap(ct => {
    const uses = blockGroupUses(ct.schema).filter(u => u.uid === uid).map(({ label, chain, version, localBlocks }) => ({ label, chain, version, localBlocks }));
    return uses.length ? [{ ct, uses }] : [];
  });
}

const usesDto = (list: Awaited<ReturnType<typeof usedBy>>) =>
  list.map(({ ct, uses }) => ({ uid: ct.uid, title: ct.title, version: ct.version, uses }));

async function loadGroup(repos: ProjectRepos, uid: string, session?: ClientSession) {
  const group = await repos.blockGroups.findOne({ uid }, { session });
  if (!group) throw notFound('Block group not found');
  return group;
}

// GET /block-groups — with their options: the builder offers them to blocks fields.
router.get('/', canRead, async (req: Request, res: Response) => {
  const list = await forProject(req.project!._id).blockGroups.find().sort({ title: 1 }).toArray();
  res.json(list.map(g => ({ ...groupDto(g), blockCount: g.blocks.length })));
});

const text = {
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(BLOCK_GROUP_LIMITS.maxDescription).default(''),
  // The content type that owns it (only its fields may use it); null: every content type.
  contentType: z.string().regex(UID_PATTERN).nullable().optional(),
};

const createBody = z.object({
  ...text,
  uid: z.string().regex(UID_PATTERN, 'Use lowercase letters, numbers and underscores, starting with a letter').optional(),
  blocks: z.unknown().optional(),
});

// POST /block-groups — version 1; starts with one Text option unless blocks are given.
router.post('/', canManage, async (req: Request, res: Response) => {
  const body = parseBody(createBody, req.body);
  const repos = forProject(req.project!._id);
  const uid = body.uid ?? toUid(body.title);
  const blocks = await checkBlocks(repos, body.blocks ?? DEFAULT_BLOCKS);
  const contentType = await checkOwner(repos, body.contentType);
  if (await repos.blockGroups.findOne({ uid })) throw conflict(`A block group with uid "${uid}" already exists`);

  const now = new Date();
  const actor = req.user!.id;
  const doc = { uid, title: body.title, description: body.description, ...(contentType && { contentType }), blocks, version: 1, createdBy: actor, updatedBy: actor, createdAt: now, updatedAt: now };
  await withTransaction(async session => {
    await repos.blockGroups.insertOne(doc, { session });
    await repos.blockGroupVersions.insertOne({ groupUid: uid, version: 1, title: doc.title, blocks, moves: [], createdBy: actor, createdAt: now }, { session });
    await recordAudit({ projectId: repos.projectId, actorId: actor, action: 'block_group.created', target: target('block_group', uid), details: { ...(contentType && { contentType }) } }, session);
  });
  res.status(201).json(groupDto((await repos.blockGroups.findOne({ uid }))!));
});

// GET /block-groups/:uid — with the content types and fields that use it, and its versions (newest first)
router.get('/:uid', canRead, async (req: Request<{ uid: string }>, res: Response) => {
  const repos = forProject(req.project!._id);
  const group = await loadGroup(repos, parseUid(req.params.uid));
  const versions = await repos.blockGroupVersions.find({ groupUid: group.uid }, { projection: { version: 1, blocks: 1, createdAt: 1 } }).sort({ version: -1 }).limit(100).toArray();
  res.json({
    ...groupDto(group),
    usedBy: usesDto(await usedBy(repos, group.uid)),
    versions: versions.map(v => ({ version: v.version, blocks: v.blocks.map(b => b.displayName), createdAt: v.createdAt })),
  });
});

const chain = z.array(z.string().regex(UID_PATTERN)).min(1).max(12);
const updateBody = z.object({
  ...text,
  blocks: z.unknown(),
  version: z.number().int().positive(),
  // Fields the save moves inside its options (uid chains from the options, [blockUid, field…],
  // see shared/fieldMoves.ts): their values move along when a field is updated past it.
  moves: z.array(z.object({ from: chain, to: chain })).max(MAX_FIELD_MOVES).default([]),
});

// PUT /block-groups/:uid — a new version. Fields keep the version they have until they're
// updated (POST …/apply). The uid can't change; the owner can, if no other content type uses it.
router.put('/:uid', canManage, async (req: Request<{ uid: string }>, res: Response) => {
  const uid = parseUid(req.params.uid);
  const body = parseBody(updateBody, req.body);
  const repos = forProject(req.project!._id);
  const blocks = await checkBlocks(repos, body.blocks);
  const contentType = body.contentType === undefined ? undefined : await checkOwner(repos, body.contentType);

  const current = await loadGroup(repos, uid);
  if (current.version !== body.version) throw staleGroup();
  const owner = body.contentType === undefined ? current.contentType : contentType;
  if (owner) {
    const elsewhere = (await usedBy(repos, uid)).filter(u => u.ct.uid !== owner).map(u => u.ct.title);
    if (elsewhere.length) throw new HttpError(409, `Used by ${elsewhere.join(', ')}. Only "${owner}" could use it then: remove it from those content types first.`, { code: 'used_elsewhere', by: elsewhere });
  }
  // The options as one blocks field's block types, as the builder edits them.
  const asField = (b: BlockDef[]): FieldDef[] => [{ uid: BLOCK_GROUP_FIELD, displayName: 'Block options', type: 'blocks', blocks: b }];
  const at = (c: string[]) => [BLOCK_GROUP_FIELD, ...c];
  const problems = checkMoves(body.moves.map(m => ({ from: at(m.from), to: at(m.to) })), asField(current.blocks), asField(blocks));
  if (problems.length) throw badRequest(`Some moves can't be made: ${problems.join('; ')}`, { code: 'invalid_moves', problems });

  const now = new Date();
  const actor = req.user!.id;
  const version = body.version + 1;
  await withTransaction(async session => {
    const result = await repos.blockGroups.updateOne(
      { uid, version: body.version },
      {
        $set: { title: body.title, description: body.description, blocks, updatedBy: actor, updatedAt: now, ...(owner && { contentType: owner }) },
        ...(!owner && { $unset: { contentType: '' as const } }),
        $inc: { version: 1 },
      },
      { session },
    );
    if (result.matchedCount === 0) throw staleGroup();
    await repos.blockGroupVersions.insertOne({ groupUid: uid, version, title: body.title, blocks, moves: body.moves, createdBy: actor, createdAt: now }, { session });
    await recordAudit({
      projectId: repos.projectId, actorId: actor, action: 'block_group.updated', target: target('block_group', uid),
      details: { version, ...(body.moves.length && { moves: body.moves }), ...(owner !== current.contentType && { contentType: owner ?? null }) },
    }, session);
  });
  res.json({ ...groupDto((await repos.blockGroups.findOne({ uid }))!), usedBy: usesDto(await usedBy(repos, uid)) });
});

// DELETE /block-groups/:uid — refused while any field uses it.
router.delete('/:uid', canManage, async (req: Request<{ uid: string }>, res: Response) => {
  const repos = forProject(req.project!._id);
  const group = await loadGroup(repos, parseUid(req.params.uid));
  const users = await usedBy(repos, group.uid);
  if (users.length) throw new HttpError(409, `Used by ${users.map(u => u.ct.title).join(', ')}. Detach it from those content types’ fields first.`, { code: 'in_use', by: users.map(u => u.ct.title) });
  await withTransaction(async session => {
    await repos.blockGroups.deleteOne({ uid: group.uid }, { session });
    await repos.blockGroupVersions.deleteMany({ groupUid: group.uid }, { session });
    await recordAudit({ projectId: repos.projectId, actorId: req.user!.id, action: 'block_group.deleted', target: target('block_group', group.uid), details: { title: group.title } }, session);
  });
  res.status(204).send();
});

// ── Updating fields to the latest version ────────────────────────────────────

type Use = Awaited<ReturnType<typeof usedBy>>[number]['uses'][number];
interface Update { ct: ContentTypeDoc; fields: Use[]; plan?: ContentTypeSavePlan; problem?: string }
// Which fields to update: of the content types named, or those named one by one; all on an older version otherwise.
interface Choice { contentTypes?: string[]; fields?: { contentType: string; chain: string[] }[] }

const sameChain = (a: string[], b: string[]) => a.length === b.length && a.every((u, i) => u === b[i]);

// What giving the group's latest version to fields would do, per content type. Each field
// named must use the group; those already at the latest version are left out. A content
// type the new version would make invalid gets a `problem` instead of a plan.
async function planUpdates(req: Request, repos: ProjectRepos, group: BlockGroupDoc, choice: Choice, session?: ClientSession): Promise<Update[]> {
  const users = await usedBy(repos, group.uid, session);
  const userOf = (uid: string) => {
    const user = users.find(u => u.ct.uid === uid);
    if (!user) throw badRequest(`The content type "${uid}" doesn't use the block group "${group.title}"`, { code: 'not_used', contentType: uid });
    return user;
  };
  const outdated = (u: Use) => u.version < group.version;
  let chosen: { ct: ContentTypeDoc; fields: Use[] }[];
  if (choice.fields) {
    const byType = new Map<string, { ct: ContentTypeDoc; fields: Use[] }>();
    for (const f of choice.fields) {
      const user = userOf(f.contentType);
      const use = user.uses.find(u => sameChain(u.chain, f.chain));
      if (!use) throw badRequest(`"${f.chain.join('.')}" of "${f.contentType}" doesn't use the block group "${group.title}"`, { code: 'not_used', contentType: f.contentType });
      const entry = byType.get(user.ct.uid) ?? { ct: user.ct, fields: [] };
      if (outdated(use) && !entry.fields.includes(use)) entry.fields.push(use);
      byType.set(user.ct.uid, entry);
    }
    chosen = [...byType.values()];
  } else {
    chosen = (choice.contentTypes ? choice.contentTypes.map(userOf) : users).map(u => ({ ct: u.ct, fields: u.uses.filter(outdated) }));
  }
  chosen = chosen.filter(c => c.fields.length);

  const [globalFields, contentTypes, sections] = [await loadGlobalFieldMap(repos, session), await loadContentTypeUids(repos, session), await teamSectionBlocks(req.project!.teamId, session)];
  const out: Update[] = [];
  for (const { ct, fields } of chosen) {
    const upgraded = upgradeBlockGroup(ct.schema, group.uid, group.version, { blocks: group.blocks }, fields.map(f => f.chain));
    try {
      const schema = checkContentTypeSchema(upgraded, ct.titleField, globalFields, contentTypes, sections, await loadSchemaSources(repos, upgraded, ct.uid, session));
      const formLayout = checkFormLayout(ct.formLayout ?? { steps: [] }, schema);
      const next = { title: ct.title, description: ct.description, titleField: ct.titleField, schema, formLayout };
      out.push({ ct, fields, plan: await planContentTypeSave(repos, ct, next, [], globalFields, session) });
    } catch (err) {
      if (!(err instanceof HttpError) || err.status !== 400) throw err;
      const details = err.details as { issues?: { message: string }[]; problems?: string[] } | undefined;
      out.push({ ct, fields, problem: details?.issues?.[0]?.message ?? details?.problems?.[0] ?? err.message });
    }
  }
  return out;
}

const fieldsDto = (fields: Use[]) => fields.map(({ label, chain, version }) => ({ label, chain, version }));

// GET /block-groups/:uid/updates — per content type with fields on an older version: those
// fields, what the latest version would change (`changes`, breaking or not) and how many
// entries it has, or the `problem` that keeps it from being updated.
router.get('/:uid/updates', canRead, async (req: Request<{ uid: string }>, res: Response) => {
  const repos = forProject(req.project!._id);
  const group = await loadGroup(repos, parseUid(req.params.uid));
  const updates = await planUpdates(req, repos, group, {});
  res.json({
    uid: group.uid,
    version: group.version,
    contentTypes: await Promise.all(updates.map(async u => ({
      uid: u.ct.uid, title: u.ct.title, version: u.ct.version, fields: fieldsDto(u.fields),
      changes: u.plan?.changes ?? [], ...(u.problem && { problem: u.problem }),
      entryCount: (await contentTypeReach(repos, u.ct.uid)).entryCount,
    }))),
  });
});

const applyBody = z.object({
  contentTypes: z.array(z.string().regex(UID_PATTERN)).min(1).max(200).optional(),
  fields: z.array(z.object({ contentType: z.string().regex(UID_PATTERN), chain })).min(1).max(500).optional(),
  acknowledgeBreakingChanges: z.boolean().optional(),
  // Also take the removed fields out of those content types' block templates (templates.manage).
  removeFromTemplates: z.boolean().optional(),
});

// POST /block-groups/:uid/apply — gives the latest version to the fields chosen (`fields`,
// or every outdated field of `contentTypes`, or every outdated field), all in one
// transaction, a content type save each (new version, moved values); other fields keep
// theirs. Changes that could affect entries need acknowledgeBreakingChanges (409
// breaking_changes); one the new version would make invalid refuses it all (400 invalid_update).
router.post('/:uid/apply', canApply, async (req: Request<{ uid: string }>, res: Response) => {
  const uid = parseUid(req.params.uid);
  const body = parseBody(applyBody, req.body);
  const repos = forProject(req.project!._id);
  const actor: ObjectId = req.user!.id;
  const canEditTemplates = mayRemoveFromTemplates(req.access!.permissions, body.removeFromTemplates);

  const result = await withTransaction(async session => {
    const group = await loadGroup(repos, uid, session);
    const updates = await planUpdates(req, repos, group, { contentTypes: body.contentTypes, fields: body.fields }, session);
    const problems = updates.filter(u => u.problem).map(u => `${u.ct.title}: ${u.problem}`);
    if (problems.length) throw badRequest(`The latest version would make content types invalid. ${problems.join('. ')}`, { code: 'invalid_update', problems });
    const changes: SchemaChange[] = updates.flatMap(u => u.plan!.changes.map(c => ({ ...c, path: `${u.ct.title} › ${c.path}` })));
    if (changes.some(c => c.breaking) && !body.acknowledgeBreakingChanges) {
      const templateFields = canEditTemplates ? await templateFieldUsesIn(repos, updates.map(u => removalOf(u.plan!))) : [];
      requireAcknowledgement(changes, false, { usedBy: updates.map(u => ({ uid: u.ct.uid, title: u.ct.title })), templateFields });
    }

    for (const u of updates) {
      await saveContentType(repos, u.plan!, actor, 'block_group_updated', session, { blockGroup: { uid, version: group.version, fields: u.fields.map(f => f.label) } });
      if (body.removeFromTemplates) await removeFieldsFromTemplates(repos, removalOf(u.plan!), actor, session);
    }
    await recordAudit({
      projectId: repos.projectId, actorId: actor, action: 'block_group.applied', target: target('block_group', uid),
      details: { version: group.version, fieldsUpdated: updates.flatMap(u => u.fields.map(f => `${u.ct.uid}.${f.chain.join('.')}`)) },
    }, session);
    return { group, updates };
  });

  res.json({
    uid,
    version: result.group.version,
    updated: result.updates.map(u => ({ uid: u.ct.uid, title: u.ct.title, version: u.ct.version + 1, fields: u.fields.map(f => f.label) })),
  });
});

export default router;
