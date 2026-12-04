import type { ClientSession, ObjectId } from 'mongodb';
import {
  UID_PATTERN,
  diffSchemas,
  validateFormLayout,
  resolveSchema,
  validateSchema,
  validateTitleField,
  withLibrarySections,
  type BlockDef,
  type FieldDef,
  type FormLayout,
  type GlobalFieldMap,
  type SchemaChange,
} from '@opencms/shared';
import type { ProjectRepos } from '../db/projectScope';
import type { ContentTypeDoc, ContentTypeVersionDoc, GlobalFieldDoc } from '../db/schema';
import { HttpError, badRequest, notFound } from '../http/errors';

// A uid in a URL that can't be a uid can't match anything.
export function parseUid(value: string | undefined): string {
  if (!value || !UID_PATTERN.test(value)) throw notFound();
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

// 400 with the builder-friendly issue list ({ path, message }) when invalid. A blocks
// field that uses the team's sections gets them (`sections`, from teamSectionBlocks),
// whatever block types the request sent.
export function checkContentTypeSchema(schema: unknown, titleField: string, globalFields: GlobalFieldMap, contentTypes: string[], sections: BlockDef[]): FieldDef[] {
  const result = validateSchema(withLibrarySections(schema, sections), { globalFields, contentTypes });
  const issues = result.schema ? validateTitleField(result.schema, titleField) : result.issues;
  if (!result.schema || issues.length) throw badRequest('Invalid schema', { code: 'invalid_schema', issues });
  return result.schema;
}

// Fields missing from the layout's steps go into the last step; see normalizeFormLayout.
export function checkFormLayout(layout: unknown, schema: FieldDef[]): FormLayout {
  const result = validateFormLayout(layout, schema);
  if (!result.layout) throw badRequest('Invalid form layout', { code: 'invalid_form_layout', issues: result.issues });
  return result.layout;
}

export function checkGlobalFieldSchema(schema: unknown, contentTypes: string[]): FieldDef[] {
  const result = validateSchema(schema, { isGlobalField: true, contentTypes });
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