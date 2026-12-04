import { Router, type Request, type Response } from 'express';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { MAX_FIELD_MOVES, SECTION_LIMITS, UID_PATTERN, checkMoves, isTeamAdmin, sectionBlock, toUid, validateSection, type FieldDef } from '@opencms/shared';
import { collections, withTransaction } from '../db/mongo';
import type { TeamSectionDoc } from '../db/schema';
import { badRequest, conflict, notFound, stale } from '../http/errors';
import { parseBody } from '../http/validate';
import { requireTeamAdmin } from '../middleware/access';
import { recordAudit, target } from '../services/audit';
import { parseUid } from '../services/schemas';
import { flexibleContentTypes, loadTeamSections, sectionDto, syncTeamSections } from '../services/sections';

// Mounted at /api/teams/:teamId/sections (after loadTeam). Any team member reads the
// library; team admins change it, which updates every flexible content type of the
// team's projects (services/sections.ts).
const router = Router({ mergeParams: true });

const DEFAULT_FIELDS: FieldDef[] = [
  { uid: 'title', displayName: 'Page title', type: 'text', required: true },
  { uid: 'body', displayName: 'Text', type: 'rich_text' },
];

// 400 with the builder's issue list ({ path, message }), like a schema save.
function checkSection(fields: unknown, titleField: string | undefined): FieldDef[] {
  const result = validateSection(fields, titleField);
  if (!result.fields) throw badRequest('Invalid section', { code: 'invalid_schema', issues: result.issues });
  return result.fields;
}

const staleSection = () => stale('This section was changed by someone else. Reload and try again.');

// GET /sections — in library order (the order writers see them in)
router.get('/', async (req: Request, res: Response) => {
  res.json((await loadTeamSections(req.team!._id)).map(sectionDto));
});

const text = {
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(SECTION_LIMITS.maxDescription).default(''),
  titleField: z.string().regex(UID_PATTERN).nullable().optional(),
};

const createBody = z.object({
  ...text,
  uid: z.string().regex(UID_PATTERN, 'Use lowercase letters, numbers and underscores, starting with a letter').optional(),
  fields: z.unknown().optional(),
  acknowledgeBreakingChanges: z.boolean().optional(),
});

// POST /sections — starts with a page title and a rich text field unless fields are given.
router.post('/', requireTeamAdmin, async (req: Request, res: Response) => {
  const body = parseBody(createBody, req.body);
  const teamId = req.team!._id;
  const uid = body.uid ?? toUid(body.title);
  const titleField = body.titleField === null ? undefined : body.titleField ?? (body.fields === undefined ? 'title' : undefined);
  const fields = checkSection(body.fields ?? DEFAULT_FIELDS, titleField);

  const now = new Date();
  const doc: TeamSectionDoc = {
    _id: new ObjectId(), teamId, uid, title: body.title, description: body.description, ...(titleField && { titleField }), fields,
    version: 1, createdBy: req.user!.id, updatedBy: req.user!.id, createdAt: now, updatedAt: now,
  };
  await withTransaction(async session => {
    const current = await loadTeamSections(teamId, session);
    if (current.some(s => s.uid === uid)) throw conflict(`A section with uid "${uid}" already exists`);
    if (current.length >= SECTION_LIMITS.maxSections) throw badRequest(`A team can have at most ${SECTION_LIMITS.maxSections} sections`);
    await collections().teamSections.insertOne(doc, { session });
    const updated = await syncTeamSections(teamId, [...current, doc].map(sectionBlock), body.acknowledgeBreakingChanges, req.user!.id, session);
    await recordAudit({ teamId, actorId: req.user!.id, action: 'section.created', target: target('section', uid), details: { contentTypesUpdated: updated.length } }, session);
  });
  res.status(201).json(sectionDto(doc));
});

// GET /sections/:uid — team admins also see the content types that use the sections
// (in projects they may not belong to, so not for other members).
router.get('/:uid', async (req: Request<{ uid: string }>, res: Response) => {
  const section = await collections().teamSections.findOne({ teamId: req.team!._id, uid: parseUid(req.params.uid) });
  if (!section) throw notFound('Section not found');
  res.json({ ...sectionDto(section), usedBy: isTeamAdmin(req.teamRole) ? await flexibleContentTypes(req.team!._id) : null });
});

const updateBody = z.object({
  ...text,
  fields: z.unknown(),
  version: z.number().int().positive(),
  acknowledgeBreakingChanges: z.boolean().optional(),
  // Fields the save moves inside the section (uid chains from its fields, see
  // shared/fieldMoves.ts): their values move along in its pages, in every project.
  moves: z.array(z.object({
    from: z.array(z.string().regex(UID_PATTERN)).min(1).max(12),
    to: z.array(z.string().regex(UID_PATTERN)).min(1).max(12),
  })).max(MAX_FIELD_MOVES).default([]),
});

// PUT /sections/:uid — the uid can't change. Every flexible content type gets a new version.
router.put('/:uid', requireTeamAdmin, async (req: Request<{ uid: string }>, res: Response) => {
  const uid = parseUid(req.params.uid);
  const body = parseBody(updateBody, req.body);
  const teamId = req.team!._id;
  const titleField = body.titleField ?? undefined;
  const fields = checkSection(body.fields, titleField);

  const updated = await withTransaction(async session => {
    const current = await loadTeamSections(teamId, session);
    const old = current.find(s => s.uid === uid);
    if (!old) throw notFound('Section not found');
    if (old.version !== body.version) throw staleSection();
    // Sections hold no global fields, so their fields are already resolved.
    const moveProblems = checkMoves(body.moves, old.fields, fields);
    if (moveProblems.length) throw badRequest(`Some moves can't be made: ${moveProblems.join('; ')}`, { code: 'invalid_moves', problems: moveProblems });
    const next: TeamSectionDoc = { ...old, title: body.title, description: body.description, fields, version: old.version + 1, updatedBy: req.user!.id, updatedAt: new Date() };
    if (titleField) next.titleField = titleField;
    else delete next.titleField;

    const result = await collections().teamSections.replaceOne({ _id: old._id, version: body.version }, next, { session });
    if (result.matchedCount === 0) throw staleSection();
    const types = await syncTeamSections(teamId, current.map(s => sectionBlock(s.uid === uid ? next : s)), body.acknowledgeBreakingChanges, req.user!.id, session,
      { section: uid, moves: body.moves });
    await recordAudit({
      teamId, actorId: req.user!.id, action: 'section.updated', target: target('section', uid),
      details: { version: next.version, contentTypesUpdated: types.length, ...(body.moves.length && { moves: body.moves }) },
    }, session);
    return next;
  });
  res.json(sectionDto(updated));
});

// DELETE /sections/:uid?acknowledgeBreakingChanges=true — pages of this section in
// existing entries are kept in drafts but must be removed before review or publishing,
// so it needs the acknowledgement while a content type uses the sections.
router.delete('/:uid', requireTeamAdmin, async (req: Request<{ uid: string }>, res: Response) => {
  const uid = parseUid(req.params.uid);
  const teamId = req.team!._id;
  const acknowledged = req.query.acknowledgeBreakingChanges === 'true';
  await withTransaction(async session => {
    const current = await loadTeamSections(teamId, session);
    const old = current.find(s => s.uid === uid);
    if (!old) throw notFound('Section not found');
    await collections().teamSections.deleteOne({ _id: old._id }, { session });
    const types = await syncTeamSections(teamId, current.filter(s => s.uid !== uid).map(sectionBlock), acknowledged, req.user!.id, session);
    await recordAudit({ teamId, actorId: req.user!.id, action: 'section.deleted', target: target('section', uid), details: { title: old.title, contentTypesUpdated: types.length } }, session);
  });
  res.status(204).send();
});

export default router;