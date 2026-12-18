// Blueprints: content types (with their templates) and global fields that are copied
// into a project on request. Two sources: the built-in ones (BOSS), and the team
// library, where a team admin saves a project's content type or global field for the
// team's other projects. Copies, not links (docs/design.md §2): a later change to a
// blueprint doesn't reach projects that already have it.
import { ObjectId } from 'mongodb';
import { referencedGlobalFields, resolveSchema, withoutBlockSources, type FieldDef } from '@opencms/shared';
import { BOSS_BLUEPRINT } from '../blueprints/boss';
import { collections, withTransaction } from '../db/mongo';
import { forProject } from '../db/projectScope';
import type { ContentTypeDoc, ProjectDoc, TeamBlueprintDoc } from '../db/schema';
import { badRequest, conflict, notFound } from '../http/errors';
import { recordAudit, target } from './audit';
import { checkTemplate } from './documents';
import { userNames } from './entries';
import { teamSectionBlocks } from './sections';
import { checkContentTypeSchema, checkFormLayout, checkGlobalFieldSchema, loadContentTypeUids, loadGlobalFieldMap, NO_SOURCES, snapshotContentType } from './schemas';

export const BUILT_IN = [BOSS_BLUEPRINT];

type Templates = NonNullable<TeamBlueprintDoc['templates']>;
type GlobalFieldCopy = NonNullable<TeamBlueprintDoc['globalFields']>[number];

// What can be copied into a project: one shape for both sources.
interface Copyable {
  id: string;
  source: 'built_in' | 'team';
  kind: TeamBlueprintDoc['kind'];
  uid: string;
  title: string;
  description: string;
  schema: FieldDef[];
  titleField?: string;
  singleton?: boolean;
  formLayout?: TeamBlueprintDoc['formLayout'];
  templates: Templates;
  globalFields: GlobalFieldCopy[];
  version?: number;
}

const builtIn = (b: typeof BOSS_BLUEPRINT): Copyable => ({
  id: b.id, source: 'built_in', kind: 'content_type', uid: b.contentType.uid, title: b.title, description: b.description,
  schema: b.contentType.schema, titleField: b.contentType.titleField, formLayout: b.contentType.formLayout, templates: [b.template], globalFields: [],
});

const fromTeam = (b: TeamBlueprintDoc): Copyable => ({
  id: b._id.toHexString(), source: 'team', kind: b.kind, uid: b.uid, title: b.title, description: b.description, schema: b.schema,
  titleField: b.titleField, ...(b.singleton && { singleton: true }), formLayout: b.formLayout, templates: b.templates ?? [], globalFields: b.globalFields ?? [], version: b.version,
});

// The blueprints a project can use: the built-in ones and its team's library.
export async function blueprintsFor(project: ProjectDoc) {
  const team = await collections().teamBlueprints.find({ teamId: project.teamId }).sort({ title: 1 }).toArray();
  return [...BUILT_IN.map(builtIn), ...team.map(fromTeam)].map(b => ({
    id: b.id, source: b.source, kind: b.kind, uid: b.uid, title: b.title, description: b.description, version: b.version ?? null,
  }));
}

// Reference fields' target content types, anywhere in the schema.
function linkedContentTypes(schema: FieldDef[]): string[] {
  const out = new Set<string>();
  const walk = (fields: FieldDef[]) => fields.forEach(f => {
    if (f.type === 'reference') f.refTo.forEach(u => out.add(u));
    if (f.type === 'group') walk(f.fields);
    if (f.type === 'blocks') f.blocks.forEach(b => walk(b.fields));
  });
  walk(schema);
  return [...out];
}

// Copies a blueprint into a project, through the same checks as API saves. 409 if the
// project already has one with that uid. Global fields a content type needs are added
// when missing (an existing one with the same uid is used as it is).
export async function installBlueprint(project: ProjectDoc, id: string, actorId: ObjectId): Promise<{ kind: Copyable['kind']; uid: string }> {
  const bp = await findBlueprint(project, id);
  const projectId = project._id;
  const repos = forProject(projectId);
  const isType = bp.kind === 'content_type';
  const taken = isType ? await repos.contentTypes.findOne({ uid: bp.uid }) : await repos.globalFields.findOne({ uid: bp.uid });
  if (taken) throw conflict(`This project already has a ${isType ? 'content type' : 'global field'} with uid "${bp.uid}"`);

  const [contentTypes, existing] = await Promise.all([loadContentTypeUids(repos), loadGlobalFieldMap(repos)]);
  const knownTypes = isType ? [...contentTypes, bp.uid] : contentTypes;   // a content type may link to itself
  const newGlobals = isType ? bp.globalFields.filter(g => !existing[g.uid]) : [{ uid: bp.uid, title: bp.title, description: bp.description, schema: bp.schema }];
  const missing = linkedContentTypes([...bp.schema, ...newGlobals.flatMap(g => g.schema)]).filter(u => !knownTypes.includes(u));
  if (missing.length) {
    throw badRequest(`It links to content types this project doesn't have: ${missing.join(', ')}. Add those first.`, { code: 'missing_content_types', uids: missing });
  }

  const globals = newGlobals.map(g => ({ ...g, schema: checkGlobalFieldSchema(g.schema, knownTypes) }));
  const globalFields = { ...existing, ...Object.fromEntries(globals.map(g => [g.uid, { title: g.title, schema: g.schema }])) };
  let ct: Omit<ContentTypeDoc, '_id' | 'projectId'> | undefined;
  let templates: (Templates[number] & ReturnType<typeof checkTemplate>)[] = [];
  const now = new Date();
  if (isType) {
    // Reusable blocks are one project's: a copy holds them as ordinary block types.
    const schema = checkContentTypeSchema(withoutBlockSources(bp.schema), bp.titleField!, globalFields, knownTypes, await teamSectionBlocks(project.teamId), NO_SOURCES);
    const formLayout = checkFormLayout(bp.formLayout ?? { steps: [] }, schema);
    templates = bp.templates.map(({ name, ...def }) => ({ name, ...checkTemplate(def, resolveSchema(schema, globalFields)) }));
    ct = { uid: bp.uid, title: bp.title, description: bp.description, titleField: bp.titleField!, ...(bp.singleton && { singleton: true }), schema, formLayout, version: 1, createdBy: actorId, updatedBy: actorId, createdAt: now, updatedAt: now };
  }

  await withTransaction(async session => {
    for (const g of globals) {
      await repos.globalFields.insertOne({ _id: new ObjectId(), ...g, version: 1, createdBy: actorId, updatedBy: actorId, createdAt: now, updatedAt: now }, { session });
      if (isType) await recordAudit({ projectId, actorId, action: 'global_field.created', target: target('global_field', g.uid) }, session);
    }
    if (ct) {
      await repos.contentTypes.insertOne(ct, { session });
      await snapshotContentType(repos, ct, globalFields, 'created', actorId, session);
      for (const t of templates) {
        await repos.templates.insertOne({ _id: new ObjectId(), contentTypeUid: bp.uid, ...t, version: 1, createdBy: actorId, updatedBy: actorId, createdAt: now, updatedAt: now }, { session });
      }
    }
    await recordAudit({ projectId, actorId, action: 'blueprint.installed', target: target(bp.kind, bp.uid), details: { blueprint: bp.id, title: bp.title } }, session);
  });
  return { kind: bp.kind, uid: bp.uid };
}

export async function findBlueprint(project: ProjectDoc, id: string): Promise<Copyable> {
  const built = BUILT_IN.find(b => b.id === id);
  if (built) return builtIn(built);
  if (!ObjectId.isValid(id) || id.length !== 24) throw notFound('Blueprint not found');
  // Only the project's own team's library.
  const doc = await collections().teamBlueprints.findOne({ _id: new ObjectId(id), teamId: project.teamId });
  if (!doc) throw notFound('Blueprint not found');
  return fromTeam(doc);
}

// ── The team library ─────────────────────────────────────────────────────────

// Saves a project's content type (with its templates and the global fields it uses) or
// global field to its team's library, replacing an earlier copy with the same uid.
export async function saveToLibrary(project: ProjectDoc, kind: TeamBlueprintDoc['kind'], uid: string, actorId: ObjectId) {
  const repos = forProject(project._id);
  const now = new Date();
  let copy: Omit<TeamBlueprintDoc, '_id' | 'teamId' | 'kind' | 'uid' | 'version' | 'createdBy' | 'createdAt'>;
  if (kind === 'content_type') {
    const ct = await repos.contentTypes.findOne({ uid });
    if (!ct) throw notFound('Content type not found');
    const [templates, globals] = await Promise.all([
      // Word templates stay behind: their files aren't copied.
      repos.templates.find({ contentTypeUid: uid, kind: { $nin: ['docx', 'markdown'] } }).sort({ name: 1 }).toArray(),
      repos.globalFields.find({ uid: { $in: referencedGlobalFields(ct.schema) } }).toArray(),
    ]);
    copy = {
      title: ct.title, description: ct.description, schema: withoutBlockSources(ct.schema), titleField: ct.titleField, ...(ct.singleton && { singleton: true }), formLayout: ct.formLayout ?? { steps: [] },
      templates: templates.map(t => ({ name: t.name, layout: t.layout, theme: t.theme, page: t.page })),
      globalFields: globals.map(g => ({ uid: g.uid, title: g.title, description: g.description, schema: g.schema })),
      sourceProjectId: project._id, updatedBy: actorId, updatedAt: now,
    };
  } else {
    const gf = await repos.globalFields.findOne({ uid });
    if (!gf) throw notFound('Global field not found');
    copy = { title: gf.title, description: gf.description, schema: gf.schema, sourceProjectId: project._id, updatedBy: actorId, updatedAt: now };
  }

  const saved = await collections().teamBlueprints.findOneAndUpdate(
    { teamId: project.teamId, kind, uid },
    { $set: copy, $unset: { importedFrom: '' }, $inc: { version: 1 }, $setOnInsert: { _id: new ObjectId(), createdBy: actorId, createdAt: now } },
    { upsert: true, returnDocument: 'after' },
  );
  await recordAudit({ projectId: project._id, teamId: project.teamId, actorId, action: 'library.saved', target: target(kind, uid), details: { title: copy.title, version: saved!.version } });
  return saved!;
}

export async function libraryDto(docs: TeamBlueprintDoc[]) {
  const [names, projects] = await Promise.all([
    userNames(docs.map(d => d.updatedBy)),
    collections().projects.find({ _id: { $in: docs.flatMap(d => (d.sourceProjectId ? [d.sourceProjectId] : [])) } }, { projection: { name: 1 } }).toArray(),
  ]);
  return docs.map(d => ({
    id: d._id.toHexString(), kind: d.kind, uid: d.uid, title: d.title, description: d.description, version: d.version,
    fieldCount: d.schema.length, templateCount: d.templates?.length ?? 0, globalFieldCount: d.globalFields?.length ?? 0,
    sourceProject: projects.find(p => d.sourceProjectId && p._id.equals(d.sourceProjectId))?.name ?? d.importedFrom?.project ?? null,
    importedFrom: d.importedFrom ? { team: d.importedFrom.team, at: d.importedFrom.at } : null,
    updatedBy: names.get(d.updatedBy.toHexString()) ?? null, updatedAt: d.updatedAt,
  }));
}