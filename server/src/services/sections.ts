// The team's section library (docs/design.md §4.6). Sections are team-level block types;
// a content type with a library blocks field holds a copy of them as its block types,
// which this module keeps current: every content type save copies them in
// (checkContentTypeSchema), and every section change rewrites the flexible content types
// of all the team's projects, with a new version and the usual breaking-change check.
import { ObjectId, type ClientSession } from 'mongodb';
import {
  BUILT_IN_SECTIONS,
  libraryField,
  moveChanges,
  resolveSchema,
  sectionBlock,
  searchSignature,
  validateSchema,
  validateTitleField,
  withLibrarySections,
  withMovesMade,
  type BlockDef,
  type FieldMove,
  type SchemaChange,
} from '@opencms/shared';
import { collections } from '../db/mongo';
import { forProject } from '../db/projectScope';
import type { TeamSectionDoc } from '../db/schema';
import { HttpError } from '../http/errors';
import { recordAudit, target } from './audit';
import { moveEntryValues } from './fieldMoves';
import { rebuildSearch } from './search';
import { diffContentType, loadContentTypeUids, loadGlobalFieldMap, requireAcknowledgement, snapshotContentType } from './schemas';

// Creation order: the built-in ones first, as they're listed.
const ORDER = { createdAt: 1, _id: 1 } as const;

export async function loadTeamSections(teamId: ObjectId, session?: ClientSession): Promise<TeamSectionDoc[]> {
  return collections().teamSections.find({ teamId }, { session }).sort(ORDER).toArray();
}

export async function teamSectionBlocks(teamId: ObjectId, session?: ClientSession): Promise<BlockDef[]> {
  return (await loadTeamSections(teamId, session)).map(sectionBlock);
}

// New teams start with the built-in sections (existing ones got them in migration 011).
// Leaves sections the team already has alone.
export async function seedTeamSections(teamId: ObjectId, actorId: ObjectId, session?: ClientSession) {
  const now = Date.now();
  for (const [i, s] of BUILT_IN_SECTIONS.entries()) {
    await collections().teamSections.updateOne(
      { teamId, uid: s.uid },
      {
        $setOnInsert: {
          _id: new ObjectId(), ...structuredClone(s), version: 1,
          createdBy: actorId, updatedBy: actorId, createdAt: new Date(now + i), updatedAt: new Date(now),
        },
      },
      { upsert: true, session },
    );
  }
}

export function sectionDto(s: TeamSectionDoc) {
  return {
    uid: s.uid,
    title: s.title,
    description: s.description,
    titleField: s.titleField ?? null,
    fields: s.fields,
    version: s.version,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  };
}

export interface FlexibleContentType {
  projectId: string;
  projectName: string;
  uid: string;
  title: string;
}

// The content types in the team's projects that use its sections.
export async function flexibleContentTypes(teamId: ObjectId, session?: ClientSession): Promise<FlexibleContentType[]> {
  const projects = await collections().projects.find({ teamId }, { projection: { name: 1 }, session }).sort({ name: 1 }).toArray();
  const out: FlexibleContentType[] = [];
  for (const p of projects) {
    const types = await forProject(p._id).contentTypes.find({ 'schema.library': true }, { projection: { uid: 1, title: 1, schema: 1 }, session }).sort({ title: 1 }).toArray();
    for (const ct of types) if (libraryField(ct.schema)) out.push({ projectId: p._id.toHexString(), projectName: p.name, uid: ct.uid, title: ct.title });
  }
  return out;
}

// Puts `sections` (the team's sections after a change) into every flexible content type
// of the team's projects, inside the caller's transaction. A change that would make one
// of them invalid (too many fields) is refused with 400; one that could hide data or
// invalidate entries needs `acknowledged`, like a content type save. `moved`: fields moved
// inside one section (chains from its fields), whose values move along in the pages of
// that section, in every flexible content type's entries.
export async function syncTeamSections(
  teamId: ObjectId, sections: BlockDef[], acknowledged: boolean | undefined, actorId: ObjectId, session: ClientSession,
  moved?: { section: string; moves: FieldMove[] },
): Promise<FlexibleContentType[]> {
  const affected = await flexibleContentTypes(teamId, session);
  const plans = [];
  const problems: string[] = [];
  const changes: SchemaChange[] = [];
  for (const a of affected) {
    const repos = forProject(new ObjectId(a.projectId));
    const ct = (await repos.contentTypes.findOne({ uid: a.uid }, { session }))!;
    const globalFields = await loadGlobalFieldMap(repos, session);
    const schema = withLibrarySections(ct.schema, sections);
    const result = validateSchema(schema, { globalFields, contentTypes: await loadContentTypeUids(repos, session) });
    const issues = result.schema ? validateTitleField(result.schema, ct.titleField) : result.issues;
    if (issues.length) { problems.push(`${a.projectName} › ${a.title}: ${issues[0]!.message}`); continue; }
    const label = `${a.projectName} › ${a.title}`;
    // The section's moves, as this content type's: under its pages field, in that section's pages.
    const pages = libraryField(ct.schema)!.uid;
    const moves = (moved?.moves ?? []).map(m => ({ from: [pages, moved!.section, ...m.from], to: [pages, moved!.section, ...m.to] }));
    const [before, after] = [resolveSchema(ct.schema, globalFields), resolveSchema(schema, globalFields)];
    changes.push(...[...diffContentType(withMovesMade(ct.schema, moves), schema, globalFields), ...moveChanges(moves, before, after)]
      .map(c => ({ ...c, path: `${label} › ${c.path}` })));
    plans.push({ a, repos, ct, schema, globalFields, moves, before, after });
  }
  if (problems.length) {
    throw new HttpError(400, `This change would make content types that use the sections invalid. ${problems.join('. ')}`, { code: 'invalid_sections', problems });
  }
  requireAcknowledgement(changes, acknowledged, { usedBy: affected.map(a => ({ uid: a.uid, title: `${a.projectName} › ${a.title}` })) });

  const now = new Date();
  for (const { a, repos, ct, schema, globalFields, moves, before, after } of plans) {
    await repos.contentTypes.updateOne({ uid: ct.uid }, { $set: { schema, updatedBy: actorId, updatedAt: now }, $inc: { version: 1 } }, { session });
    await snapshotContentType(repos, { ...ct, schema, version: ct.version + 1 }, globalFields, 'sections_updated', actorId, session);
    const entriesMoved = await moveEntryValues(repos, ct.uid, ct.version + 1, moves, before, after, actorId, session);
    if (moves.length || searchSignature(before) !== searchSignature(after)) await rebuildSearch(repos, ct.uid, after, session);
    await recordAudit({
      projectId: repos.projectId, actorId, action: 'content_type.sections_updated', target: target('content_type', a.uid),
      details: { version: ct.version + 1, ...(moves.length && { moves, entriesMoved }) },
    }, session);
  }
  return affected;
}