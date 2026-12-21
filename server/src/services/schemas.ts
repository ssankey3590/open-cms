import type { ClientSession, ObjectId } from 'mongodb';
import {
  UID_PATTERN,
  blockGroupIssues,
  blockGroupRefs,
  blockGroupVersionKey,
  blockSources,
  withBlockGroups,
  diffSchemas,
  reusableBlockIssues,
  versionKey,
  withReusableBlocks,
  validateFormLayout,
  resolveSchema,
  validateSchema,
  validateTitleField,
  withLibrarySections,
  type BlockDef,
  type BlockGroupVersions,
  type FieldDef,
  type FormLayout,
  type GlobalFieldMap,
  type ReusableBlockVersions,
  type SchemaChange,
} from '@opencms/shared';
import type { ProjectRepos } from '../db/projectScope';
import type { ContentTypeDoc, ContentTypeVersionDoc, GlobalFieldDoc } from '../db/schema';
import { HttpError, badRequest, notFound } from '../http/errors';

// A uid in a URL that can't be a uid can't match anything.
export function parseUid(value: string | undefined, what = 'Resource'): string {
  if (!value || !UID_PATTERN.test(value)) throw notFound(`${what} not found`);
  return value;
}

// Uids of the project's content types (what reference fields may link to).
export async function loadContentTypeUids(repos: ProjectRepos, session?: ClientSession): Promise<string[]> {
  return (await repos.contentTypes.find({}, { projection: { uid: 1 }, session }).toArray()).map(ct => ct.uid);
}

export async function loadGlobalFieldMap(repos: ProjectRepos, session?: ClientSession): Promise<GlobalFieldMap> {
  const docs = await repos.globalFields.find({}, { session }).toArray();
  return Object.fromEntries(docs.map(g => [g.uid, { title: g.title, schema: g.schema }]));
}

// What a content type's schema takes from elsewhere in the project: the versions of the
// block groups (blockGroups.ts) and reusable blocks it asks for, and the content type it is
// (`contentType`, for groups that belong to one). Blueprints and library copies use none.
export interface SchemaSources { groups: BlockGroupVersions; reusable: ReusableBlockVersions; contentType?: string }
export const NO_SOURCES: SchemaSources = { groups: {}, reusable: {} };

// The versions of reusable blocks a (not yet checked) schema asks for.
export async function loadReusableVersions(repos: ProjectRepos, schema: unknown, session?: ClientSession): Promise<ReusableBlockVersions> {
  const wanted = blockSources(schema);
  if (wanted.length === 0) return {};
  const docs = await repos.reusableBlockVersions.find({ $or: wanted.map(w => ({ blockUid: w.uid, version: w.version })) }, { session }).toArray();
  return Object.fromEntries(docs.map(d => [versionKey({ uid: d.blockUid, version: d.version }), { fields: d.fields, ...(d.titleField && { titleField: d.titleField }) }]));
}

// The versions of block groups a (not yet checked) schema asks for, with each group's owner.
export async function loadBlockGroupVersions(repos: ProjectRepos, schema: unknown, session?: ClientSession): Promise<BlockGroupVersions> {
  const wanted = blockGroupRefs(schema);
  if (wanted.length === 0) return {};
  const [docs, groups] = [
    await repos.blockGroupVersions.find({ $or: wanted.map(w => ({ groupUid: w.uid, version: w.version })) }, { session }).toArray(),
    await repos.blockGroups.find({ uid: { $in: wanted.map(w => w.uid) } }, { projection: { uid: 1, contentType: 1 }, session }).toArray(),
  ];
  const owners = new Map(groups.map(g => [g.uid, g.contentType]));
  return Object.fromEntries(docs.map(d => {
    const owner = owners.get(d.groupUid);
    return [blockGroupVersionKey({ uid: d.groupUid, version: d.version }), { blocks: d.blocks, ...(owner && { contentType: owner }) }];
  }));
}

// Everything checkContentTypeSchema needs from the project for the schema of content type
// `contentType`: block groups first, then the reusable blocks their options use too.
export async function loadSchemaSources(repos: ProjectRepos, schema: unknown, contentType: string, session?: ClientSession): Promise<SchemaSources> {
  const groups = await loadBlockGroupVersions(repos, schema, session);
  return { groups, reusable: await loadReusableVersions(repos, withBlockGroups(schema, groups), session), contentType };
}

// 400 with the builder-friendly issue list ({ path, message }) when invalid. A blocks
// field that uses the team's sections gets them (`sections`, from teamSectionBlocks),
// whatever block types the request sent; one that uses a block group gets that version's
// options, and a block type that uses a reusable block that version's fields (`sources`,
// from loadSchemaSources).
export function checkContentTypeSchema(schema: unknown, titleField: string, globalFields: GlobalFieldMap, contentTypes: string[], sections: BlockDef[], sources: SchemaSources, taxonomies?: string[]): FieldDef[] {
  const resolved = withReusableBlocks(withBlockGroups(withLibrarySections(schema, sections), sources.groups), sources.reusable);
  const result = validateSchema(resolved, { globalFields, contentTypes, ...(taxonomies && { taxonomies }) });
  const issues = result.schema
    ? [...blockGroupIssues(result.schema, sources.groups, sources.contentType), ...reusableBlockIssues(result.schema, sources.reusable), ...validateTitleField(result.schema, titleField)]
    : result.issues;
  if (!result.schema || issues.length) throw badRequest('Invalid schema', { code: 'invalid_schema', issues });
  return result.schema;
}

// Fields missing from the layout's steps go into the last step; see normalizeFormLayout.
export function checkFormLayout(layout: unknown, schema: FieldDef[]): FormLayout {
  const result = validateFormLayout(layout, schema);
  if (!result.layout) throw badRequest('Invalid form layout', { code: 'invalid_form_layout', issues: result.issues });
  return result.layout;
}

export function checkGlobalFieldSchema(schema: unknown, contentTypes: string[], taxonomies?: string[]): FieldDef[] {
  const result = validateSchema(schema, { isGlobalField: true, contentTypes, ...(taxonomies && { taxonomies }) });
  if (!result.schema) throw badRequest('Invalid schema', { code: 'invalid_schema', issues: result.issues });
  return result.schema;
}

// A save that could hide data or invalidate entries must be resent with
// acknowledgeBreakingChanges: true once the user has seen the list.
export function requireAcknowledgement(changes: SchemaChange[], acknowledged: boolean | undefined, extra: object = {}) {
  const breaking = changes.filter(c => c.breaking);
  if (breaking.length && !acknowledged) {
    throw new HttpError(409, 'This change may affect existing content. Confirm to save.', {
      code: 'breaking_changes',
      changes: breaking,
      ...extra,
    });
  }
}

export function diffContentType(before: FieldDef[], after: FieldDef[], globalFields: GlobalFieldMap): SchemaChange[] {
  // Compare resolved schemas, so swapping a global field for an equivalent group isn't noise
  // while dropping a field from inside one is still caught.
  return diffSchemas(resolveSchema(before, globalFields), resolveSchema(after, globalFields));
}

export async function snapshotContentType(
  repos: ProjectRepos,
  ct: Pick<ContentTypeDoc, 'uid' | 'version' | 'title' | 'titleField' | 'schema' | 'formLayout'>,
  globalFields: GlobalFieldMap,
  reason: ContentTypeVersionDoc['reason'],
  actorId: ObjectId,
  session: ClientSession,
) {
  await repos.contentTypeVersions.insertOne({
    contentTypeUid: ct.uid,
    version: ct.version,
    title: ct.title,
    titleField: ct.titleField,
    schema: ct.schema,
    resolvedSchema: resolveSchema(ct.schema, globalFields),
    ...(ct.formLayout && { formLayout: ct.formLayout }),
    reason,
    createdBy: actorId,
    createdAt: new Date(),
  }, { session });
}

export function contentTypeDto(ct: ContentTypeDoc) {
  return {
    uid: ct.uid,
    title: ct.title,
    description: ct.description,
    titleField: ct.titleField,
    urlPattern: ct.urlPattern ?? null,
    singleton: ct.singleton === true,
    schema: ct.schema,
    formLayout: ct.formLayout ?? { steps: [] },
    version: ct.version,
    createdAt: ct.createdAt,
    updatedAt: ct.updatedAt,
  };
}

export function globalFieldDto(gf: GlobalFieldDoc) {
  return {
    uid: gf.uid,
    title: gf.title,
    description: gf.description,
    schema: gf.schema,
    version: gf.version,
    createdAt: gf.createdAt,
    updatedAt: gf.updatedAt,
  };
}