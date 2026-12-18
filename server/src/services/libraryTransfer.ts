// Moving a team library between installations as a file (while each person runs their
// own copy of the app): export it as JSON, then preview and import it into a team
// elsewhere. A file is untrusted input, so every item goes through the same checks as
// saving one; installing it into a project checks it again against that project.
// The file carries the team's sections too (kind 'section'), which an import adds or
// replaces like a section save: flexible content types of the team's projects follow.
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import {
  SECTION_LIMITS,
  UID_PATTERN,
  resolveSchema,
  sectionBlock,
  validateSection,
  validateFormLayout,
  validateSchema,
  validateTemplate,
  validateTitleField,
  type FieldDef,
  type GlobalFieldMap,
} from '@opencms/shared';
import { collections, withTransaction } from '../db/mongo';
import type { TeamBlueprintDoc, TeamDoc, TeamSectionDoc } from '../db/schema';
import { badRequest } from '../http/errors';
import { recordAudit } from './audit';
import { loadTeamSections, syncTeamSections } from './sections';

export const LIBRARY_FILE_FORMAT = 'opencms-team-library';
// 2 added sections. A file without any is still written as 1, so installations from
// before sections can read it; one with sections tells them it's newer than they are.
export const LIBRARY_FILE_VERSION = 2;
const READABLE_VERSIONS = [1, 2];
export const LIBRARY_TRANSFER_LIMITS = { maxBytes: 5 * 1024 * 1024, maxItems: 500 } as const;

// What an item carries (no ids: they mean nothing in another installation).
type Content = Pick<TeamBlueprintDoc, 'kind' | 'uid' | 'title' | 'description' | 'schema' | 'titleField' | 'singleton' | 'formLayout' | 'templates' | 'globalFields'>;
type SectionContent = { kind: 'section' } & Pick<TeamSectionDoc, 'uid' | 'title' | 'description' | 'titleField' | 'fields'>;
export type LibraryFileItem = (Content | SectionContent) & {
  version: number;
  sourceProject: string | null;
};

const content = (d: Content): Content => ({
  kind: d.kind, uid: d.uid, title: d.title, description: d.description, schema: d.schema,
  ...(d.kind === 'content_type' && { titleField: d.titleField, ...(d.singleton && { singleton: true }), formLayout: d.formLayout, templates: d.templates ?? [], globalFields: d.globalFields ?? [] }),
});
const sectionContent = (d: Omit<SectionContent, 'kind'>): SectionContent => ({
  kind: 'section', uid: d.uid, title: d.title, description: d.description, ...(d.titleField && { titleField: d.titleField }), fields: d.fields,
});
const contentOf = (d: Content | SectionContent) => (d.kind === 'section' ? sectionContent(d) : content(d));
const keyOf = (d: { kind: string; uid: string }) => `${d.kind}:${d.uid}`;

// ── Export ──────────────────────────────────────────────────────────────────

// ids: only these library items; sections: only these sections (by uid). Neither: all.
export async function exportLibrary(team: TeamDoc, ids?: ObjectId[], sectionUids?: string[]) {
  const picked = ids !== undefined || sectionUids !== undefined;
  const docs = picked && !ids ? [] : await collections().teamBlueprints
    .find({ teamId: team._id, ...(ids && { _id: { $in: ids } }) })
    .sort({ kind: 1, uid: 1 })
    .toArray();
  // In library order, so an import adds them in the same order.
  const sections = picked && !sectionUids ? [] : (await loadTeamSections(team._id)).filter(s => !sectionUids || sectionUids.includes(s.uid));
  const projects = await collections().projects
    .find({ _id: { $in: docs.flatMap(d => (d.sourceProjectId ? [d.sourceProjectId] : [])) } }, { projection: { name: 1 } })
    .toArray();
  return {
    format: LIBRARY_FILE_FORMAT,
    formatVersion: sections.length ? LIBRARY_FILE_VERSION : 1,
    exportedAt: new Date().toISOString(),
    team: team.name,
    items: [
      ...docs.map((d): LibraryFileItem => ({
        ...content(d),
        version: d.version,
        sourceProject: projects.find(p => d.sourceProjectId && p._id.equals(d.sourceProjectId))?.name ?? d.importedFrom?.project ?? null,
      })),
      ...sections.map((s): LibraryFileItem => ({ ...sectionContent(s), version: s.version, sourceProject: null })),
    ],
  };
}

// ── Reading a file ───────────────────────────────────────────────────────────

const uid = z.string().regex(UID_PATTERN);
const title = z.string().trim().min(1).max(120);
const description = z.string().trim().max(2000).default('');
const globalFieldItem = z.object({ uid, title, description, schema: z.unknown() });
const common = { uid, title, description, schema: z.unknown(), version: z.number().int().positive().default(1), sourceProject: z.string().max(200).nullish() };
const itemSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('content_type'), ...common,
    titleField: z.string(),
    singleton: z.boolean().optional(),
    formLayout: z.unknown().optional(),
    templates: z.array(z.object({ name: title, layout: z.unknown(), theme: z.unknown(), page: z.unknown() })).max(50).default([]),
    globalFields: z.array(globalFieldItem).max(50).default([]),
  }),
  z.object({ kind: z.literal('global_field'), ...common }),
  z.object({
    kind: z.literal('section'), uid, title,
    description: z.string().trim().max(SECTION_LIMITS.maxDescription).default(''),
    titleField: z.string().nullish(),
    fields: z.unknown(),
    version: common.version,
  }),
]);
const fileSchema = z.object({
  format: z.literal(LIBRARY_FILE_FORMAT, { error: 'This isn’t a team library file' }),
  formatVersion: z.number().refine(v => READABLE_VERSIONS.includes(v), { error: 'This team library file was made by a newer version of OpenCMS' }),
  exportedAt: z.string().max(40).optional(),
  team: z.string().max(200).nullish(),
  items: z.array(z.unknown()).max(LIBRARY_TRANSFER_LIMITS.maxItems, `A file can hold at most ${LIBRARY_TRANSFER_LIMITS.maxItems} items`),
});

export interface LibraryFile { team: string | null; exportedAt: string | null; items: LibraryFileItem[] }

const issueText = (issues: { path?: (string | number)[]; message: string }[]) =>
  issues.slice(0, 3).map(i => (i.path?.length ? `${i.path.join('.')}: ${i.message}` : i.message)).join('; ');

// The file's items, each checked like a save. 400 { code: 'invalid_library_file', errors }
// naming every item that's wrong, so nothing is imported from a file with mistakes.
export function readLibraryFile(raw: unknown): LibraryFile {
  let data = raw;
  if (typeof raw === 'string') {
    try { data = JSON.parse(raw); } catch { throw badRequest('This isn’t a team library file (it isn’t JSON)'); }
  }
  const file = fileSchema.safeParse(data);
  if (!file.success) throw badRequest(file.error.issues[0]!.message, { code: 'invalid_library_file', errors: [] });

  const errors: { item: string; message: string }[] = [];
  const items: LibraryFileItem[] = [];
  const seen = new Set<string>();
  file.data.items.forEach((rawItem, i) => {
    const parsed = itemSchema.safeParse(rawItem);
    const name = parsed.success ? keyOf(parsed.data) : `item ${i + 1}`;
    const fail = (message: string) => errors.push({ item: name, message });
    if (!parsed.success) return fail(issueText(parsed.error.issues as never));
    const it = parsed.data;
    if (seen.has(name)) return fail('It’s in the file twice');
    seen.add(name);

    if (it.kind === 'section') {
      const r = validateSection(it.fields, it.titleField ?? undefined);
      if (!r.fields) return fail(issueText(r.issues));
      items.push({ ...sectionContent({ uid: it.uid, title: it.title, description: it.description, titleField: it.titleField ?? undefined, fields: r.fields }), version: it.version, sourceProject: null });
      return;
    }

    if (it.kind === 'global_field') {
      const r = validateSchema(it.schema, { isGlobalField: true });
      if (!r.schema) return fail(issueText(r.issues));
      items.push({ kind: it.kind, uid: it.uid, title: it.title, description: it.description, schema: r.schema, version: it.version, sourceProject: it.sourceProject ?? null });
      return;
    }

    const globalFields: NonNullable<TeamBlueprintDoc['globalFields']> = [];
    for (const g of it.globalFields) {
      const r = validateSchema(g.schema, { isGlobalField: true });
      if (!r.schema) return fail(`Global field ${g.uid}: ${issueText(r.issues)}`);
      globalFields.push({ ...g, schema: r.schema });
    }
    const map: GlobalFieldMap = Object.fromEntries(globalFields.map(g => [g.uid, { title: g.title, schema: g.schema }]));
    // References are checked when it's added to a project, against that project's content types.
    const r = validateSchema(it.schema, { globalFields: map });
    const schemaIssues = r.schema ? validateTitleField(r.schema, it.titleField) : r.issues;
    if (!r.schema || schemaIssues.length) return fail(issueText(schemaIssues));
    const layout = validateFormLayout(it.formLayout ?? { steps: [] }, r.schema);
    if (!layout.layout) return fail(`Form steps: ${issueText(layout.issues)}`);
    const resolved: FieldDef[] = resolveSchema(r.schema, map);
    const templates: NonNullable<TeamBlueprintDoc['templates']> = [];
    for (const t of it.templates) {
      const v = validateTemplate({ layout: t.layout, theme: t.theme, page: t.page }, resolved);
      if (!v.template) return fail(`Template "${t.name}": ${issueText(v.errors)}`);
      templates.push({ name: t.name, ...v.template });
    }
    items.push({
      kind: it.kind, uid: it.uid, title: it.title, description: it.description, schema: r.schema, titleField: it.titleField, ...(it.singleton && { singleton: true }),
      formLayout: layout.layout, templates, globalFields, version: it.version, sourceProject: it.sourceProject ?? null,
    });
  });
  if (errors.length) throw badRequest(`The file has ${errors.length === 1 ? 'a mistake' : `${errors.length} mistakes`}, so nothing was imported`, { code: 'invalid_library_file', errors });
  return { team: file.data.team ?? null, exportedAt: file.data.exportedAt ?? null, items };
}

// ── Preview and import ──────────────────────────────────────────────────────

// JSON with sorted keys, to compare content regardless of key order.
const stable = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(stable).join(',')}]`
    : v && typeof v === 'object' ? `{${Object.keys(v).sort().filter(k => (v as Record<string, unknown>)[k] !== undefined).map(k => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}`
      : JSON.stringify(v);

export type ImportStatus = 'new' | 'changed' | 'same';

// What importing each item would do: add it, replace the team's copy, or nothing.
export async function previewImport(teamId: ObjectId, file: LibraryFile) {
  const [existing, sections] = await Promise.all([collections().teamBlueprints.find({ teamId }).toArray(), loadTeamSections(teamId)]);
  const mine: ((Content | SectionContent) & { version: number })[] = [...existing, ...sections.map(s => ({ ...sectionContent(s), version: s.version }))];
  return file.items.map(it => {
    const current = mine.find(d => d.kind === it.kind && d.uid === it.uid);
    const status: ImportStatus = !current ? 'new' : stable(contentOf(current)) === stable(contentOf(it)) ? 'same' : 'changed';
    return {
      key: keyOf(it), kind: it.kind, uid: it.uid, title: it.title, fileVersion: it.version, sourceProject: it.sourceProject, status,
      ...(current && { current: { title: current.title, version: current.version } }),
    };
  });
}

// Adds new items and replaces changed ones (their version goes up here); unchanged ones are
// left alone. New or changed sections reach the team's flexible content types as a section
// save does: a change that could affect existing pages needs `acknowledged` (409
// breaking_changes otherwise), and one that would make a content type invalid is refused.
export async function importLibrary(team: TeamDoc, file: LibraryFile, actorId: ObjectId, acknowledged?: boolean) {
  const plan = await previewImport(team._id, file);
  const now = new Date();
  const importedFrom = { team: file.team, project: null as string | null, at: now };
  await withTransaction(async session => {
    const rows = plan.filter(r => r.status !== 'same');
    for (const [i, row] of rows.entries()) {
      const it = file.items.find(x => keyOf(x) === row.key)!;
      if (it.kind === 'section') {
        await collections().teamSections.updateOne(
          { teamId: team._id, uid: it.uid },
          {
            $set: { title: it.title, description: it.description, fields: it.fields, ...(it.titleField && { titleField: it.titleField }), updatedBy: actorId, updatedAt: now },
            ...(!it.titleField && { $unset: { titleField: '' } }),
            $inc: { version: 1 },
            // New ones go after the team's own, in the file's order.
            $setOnInsert: { _id: new ObjectId(), createdBy: actorId, createdAt: new Date(now.getTime() + i) },
          },
          { upsert: true, session },
        );
        continue;
      }
      await collections().teamBlueprints.updateOne(
        { teamId: team._id, kind: it.kind, uid: it.uid },
        {
          $set: { ...content(it), importedFrom: { ...importedFrom, project: it.sourceProject }, updatedBy: actorId, updatedAt: now },
          $unset: { sourceProjectId: '' },
          $inc: { version: 1 },
          $setOnInsert: { _id: new ObjectId(), createdBy: actorId, createdAt: now },
        },
        { upsert: true, session },
      );
    }
    if (rows.some(r => r.kind === 'section')) {
      const sections = await loadTeamSections(team._id, session);
      if (sections.length > SECTION_LIMITS.maxSections) {
        throw badRequest(`A team can have at most ${SECTION_LIMITS.maxSections} sections; importing these would give it ${sections.length}`);
      }
      await syncTeamSections(team._id, sections.map(sectionBlock), acknowledged, actorId, session);
    }
    const count = (s: ImportStatus) => plan.filter(r => r.status === s).length;
    await recordAudit({
      teamId: team._id, actorId, action: 'library.imported',
      details: { from: file.team, added: count('new'), replaced: count('changed'), unchanged: count('same') },
    }, session);
  });
  return plan;
}