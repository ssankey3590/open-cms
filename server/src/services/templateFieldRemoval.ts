// Removed fields the content type's block templates print (shared/templateFieldRemoval.ts):
// what the breaking changes confirmation offers to take out of them, and taking them out in
// the save's transaction. Word and Markdown templates are filled from the schema, so they
// never print a removed field. Every save that can remove fields a content type prints uses
// this: the content type save, updating content types to a reusable block's latest version
// and a global field save (for each content type using it).
import type { ClientSession, ObjectId } from 'mongodb';
import { filledAtChain, removeFieldsFromTemplate, type FieldDef, type FieldMove, type SchemaChange } from '@opencms/shared';
import type { ProjectRepos } from '../db/projectScope';
import type { DocumentTemplateDoc } from '../db/schema';
import { forbidden, stale } from '../http/errors';
import { recordAudit, target } from './audit';
import type { ContentTypeSavePlan } from './contentTypeSaves';
import { notTrashed } from './entries';

export interface TemplateFieldUse {
  contentType?: { uid: string; title: string };   // saves that change several content types
  field: string[];              // uid chain in the schema before the save
  path: string;                 // display path, as the changes list names it
  entriesWithValue: number;     // live entries holding a value there
  templates: { id: string; name: string }[];
}

// What a save changes in one content type.
export interface ContentTypeRemoval {
  uid: string;
  title: string;
  before: FieldDef[];          // its resolved schema before the save
  changes: SchemaChange[];     // compared as if `moves` had been made in `before`
  moves: FieldMove[];
}

export const removalOf = (plan: ContentTypeSavePlan): ContentTypeRemoval =>
  ({ uid: plan.current.uid, title: plan.current.title, before: plan.before, changes: plan.changes, moves: plan.moves });

// 403 when a save asks to take fields out of templates without the right to manage them.
// Returns whether the caller may (so whether the confirmation lists them).
export function mayRemoveFromTemplates(permissions: Set<string>, asked: boolean | undefined): boolean {
  const may = permissions.has('templates.manage');
  if (asked && !may) throw forbidden('Taking fields out of document templates needs the right to manage templates');
  return may;
}

const blockTemplates = { kind: { $exists: false } } as const;

// The save's removed fields (and block types), in the old schema's places: the diff compares
// the old schema with its moves made, so a chain under a moved field is mapped back.
export function removedFields(save: ContentTypeRemoval): { field: string[]; path: string }[] {
  return save.changes.flatMap(c => (c.removed ? [{ field: unmoved(c.removed, save.moves), path: c.path }] : []));
}

function unmoved(chain: string[], moves: FieldMove[]): string[] {
  const move = moves
    .filter(m => m.to.length <= chain.length && m.to.every((u, i) => chain[i] === u))
    .sort((a, b) => b.to.length - a.to.length)[0];
  return move ? [...move.from, ...chain.slice(move.to.length)] : chain;
}

async function templatesUsing(repos: ProjectRepos, uid: string, schema: FieldDef[], removed: string[][], session?: ClientSession) {
  const templates = await repos.templates.find({ contentTypeUid: uid, ...blockTemplates }, { session }).toArray();
  return templates.flatMap(t => {
    const result = removeFieldsFromTemplate({ layout: t.layout, page: t.page }, schema, removed);
    return result.used.length ? [{ doc: t, ...result }] : [];
  });
}

// For the confirmation: each removed field that a block template prints, with how many live
// entries hold a value there (in any language).
export async function templateFieldUses(repos: ProjectRepos, save: ContentTypeRemoval): Promise<TemplateFieldUse[]> {
  const removed = removedFields(save);
  if (removed.length === 0) return [];
  const using = await templatesUsing(repos, save.uid, save.before, removed.map(r => r.field));
  if (using.length === 0) return [];

  const printed = removed.filter(r => using.some(u => u.used.some(c => c.join('.') === r.field.join('.'))));
  const tops = [...new Set(printed.map(r => r.field[0]!))];
  const entries = await repos.entries.find(
    { contentTypeUid: save.uid, ...notTrashed },
    { projection: { ...Object.fromEntries(tops.map(t => [`fields.${t}`, 1])), translations: 1 } },
  ).toArray();
  return printed.map(r => ({
    field: r.field,
    path: r.path,
    entriesWithValue: entries.filter(e => [e.fields, ...Object.values(e.translations ?? {})].some(v => filledAtChain(v, save.before, r.field))).length,
    templates: using.filter(u => u.used.some(c => c.join('.') === r.field.join('.'))).map(u => ({ id: u.doc._id.toHexString(), name: u.doc.name })),
  }));
}

// The same for a save that changes several content types: each use names its content type,
// and its path starts with the content type's title, as that save's changes list does.
export async function templateFieldUsesIn(repos: ProjectRepos, saves: ContentTypeRemoval[]): Promise<TemplateFieldUse[]> {
  const out: TemplateFieldUse[] = [];
  for (const save of saves) {
    for (const use of await templateFieldUses(repos, save)) {
      out.push({ contentType: { uid: save.uid, title: save.title }, ...use, path: `${save.title} › ${use.path}` });
    }
  }
  return out;
}

// Takes the save's removed fields out of the block templates that print them, in the save's
// transaction (version + 1, audited like a template save). 409 if one changed meanwhile.
export async function removeFieldsFromTemplates(repos: ProjectRepos, save: ContentTypeRemoval, actorId: ObjectId, session: ClientSession) {
  const removed = removedFields(save);
  if (removed.length === 0) return;
  const paths = new Map(removed.map(r => [r.field.join('.'), r.path]));
  for (const u of await templatesUsing(repos, save.uid, save.before, removed.map(r => r.field), session)) {
    const t: DocumentTemplateDoc = u.doc;
    const result = await repos.templates.updateOne(
      { _id: t._id, version: t.version },
      { $set: { layout: u.template.layout, page: u.template.page, updatedBy: actorId, updatedAt: new Date() }, $inc: { version: 1 } },
      { session },
    );
    if (result.matchedCount === 0) throw stale('A template was changed by someone else. Try again.');
    await recordAudit({
      projectId: repos.projectId, actorId, action: 'template.updated', target: target('template', t._id),
      details: { name: t.name, contentType: t.contentTypeUid, removedFields: u.used.map(c => paths.get(c.join('.')) ?? c.join('.')) },
    }, session);
  }
}
