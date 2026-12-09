// Removed fields the content type's block templates print (shared/templateFieldRemoval.ts):
// what the breaking changes confirmation offers to take out of them, and taking them out in
// the save's transaction. Word and Markdown templates are filled from the schema, so they
// never print a removed field.
import type { ClientSession, ObjectId } from 'mongodb';
import { filledAtChain, removeFieldsFromTemplate, type FieldDef } from '@opencms/shared';
import type { ProjectRepos } from '../db/projectScope';
import type { DocumentTemplateDoc } from '../db/schema';
import { stale } from '../http/errors';
import { recordAudit, target } from './audit';
import type { ContentTypeSavePlan } from './contentTypeSaves';
import { notTrashed } from './entries';

export interface TemplateFieldUse {
  field: string[];              // uid chain in the schema before the save
  path: string;                 // display path, as the changes list names it
  entriesWithValue: number;     // live entries holding a value there
  templates: { id: string; name: string }[];
}

const blockTemplates = { kind: { $exists: false } } as const;

// The save's removed fields (and block types), in the old schema's places: the diff compares
// the old schema with its moves made, so a chain under a moved field is mapped back.
export function removedFields(plan: ContentTypeSavePlan): { field: string[]; path: string }[] {
  return plan.changes.flatMap(c => (c.removed ? [{ field: unmoved(c.removed, plan), path: c.path }] : []));
}

function unmoved(chain: string[], plan: ContentTypeSavePlan): string[] {
  const move = plan.moves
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
export async function templateFieldUses(repos: ProjectRepos, plan: ContentTypeSavePlan): Promise<TemplateFieldUse[]> {
  const removed = removedFields(plan);
  if (removed.length === 0) return [];
  const using = await templatesUsing(repos, plan.current.uid, plan.before, removed.map(r => r.field));
  if (using.length === 0) return [];

  const printed = removed.filter(r => using.some(u => u.used.some(c => c.join('.') === r.field.join('.'))));
  const tops = [...new Set(printed.map(r => r.field[0]!))];
  const entries = await repos.entries.find(
    { contentTypeUid: plan.current.uid, ...notTrashed },
    { projection: { ...Object.fromEntries(tops.map(t => [`fields.${t}`, 1])), translations: 1 } },
  ).toArray();
  return printed.map(r => ({
    field: r.field,
    path: r.path,
    entriesWithValue: entries.filter(e => [e.fields, ...Object.values(e.translations ?? {})].some(v => filledAtChain(v, plan.before, r.field))).length,
    templates: using.filter(u => u.used.some(c => c.join('.') === r.field.join('.'))).map(u => ({ id: u.doc._id.toHexString(), name: u.doc.name })),
  }));
}

// Takes the save's removed fields out of the block templates that print them, in the save's
// transaction (version + 1, audited like a template save). 409 if one changed meanwhile.
export async function removeFieldsFromTemplates(repos: ProjectRepos, plan: ContentTypeSavePlan, actorId: ObjectId, session: ClientSession) {
  const removed = removedFields(plan);
  if (removed.length === 0) return;
  const paths = new Map(removed.map(r => [r.field.join('.'), r.path]));
  for (const u of await templatesUsing(repos, plan.current.uid, plan.before, removed.map(r => r.field), session)) {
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
