// Project taxonomies: loading, DTOs, usage lookup, entry term validation, and hierarchical
// entry filtering.
import type { ClientSession, Filter } from 'mongodb';
import {
  collectTaxonomyTerms,
  referencedTaxonomies,
  resolveSchema,
  termSubtreeUids,
  type FieldDef,
  type GlobalFieldMap,
  type TaxonomyMap,
} from '@opencms/shared';
import type { ProjectRepos } from '../db/projectScope';
import type { EntryDoc, TaxonomyDoc } from '../db/schema';
import { badRequest } from '../http/errors';

export function taxonomyDto(doc: TaxonomyDoc) {
  return {
    uid: doc.uid,
    name: doc.name,
    description: doc.description,
    terms: doc.terms,
    termCount: doc.terms.length,
    version: doc.version,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export async function loadTaxonomyUids(repos: ProjectRepos, session?: ClientSession): Promise<string[]> {
  return (await repos.taxonomies.find({}, { projection: { uid: 1 }, session }).toArray()).map(t => t.uid);
}

export async function loadTaxonomyMap(repos: ProjectRepos, session?: ClientSession): Promise<TaxonomyMap> {
  const docs = await repos.taxonomies.find({}, { session }).toArray();
  return Object.fromEntries(docs.map(t => [t.uid, { name: t.name, terms: t.terms }]));
}

// ReferenceTitles entries (`taxonomy:<taxUid>:<termUid>` → term name) so document
// formatValue() resolves taxonomy terms without changing its signature.
export function taxonomyTermTitles(taxonomies: TaxonomyMap): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [taxUid, tax] of Object.entries(taxonomies)) {
    for (const term of tax.terms) out[`taxonomy:${taxUid}:${term.uid}`] = term.name;
  }
  return out;
}

// Content types, global fields and reusable blocks whose schema has a field using `uid`.
export async function taxonomyUsedBy(repos: ProjectRepos, uid: string, session?: ClientSession) {
  const [types, globals, blocks] = await Promise.all([
    repos.contentTypes.find({}, { projection: { uid: 1, title: 1, schema: 1 }, session }).sort({ title: 1 }).toArray(),
    repos.globalFields.find({}, { projection: { uid: 1, title: 1, schema: 1 }, session }).sort({ title: 1 }).toArray(),
    repos.reusableBlocks.find({}, { projection: { uid: 1, title: 1, fields: 1 }, session }).sort({ title: 1 }).toArray(),
  ]);
  return {
    contentTypes: types.filter(ct => referencedTaxonomies(ct.schema).includes(uid)).map(ct => ({ uid: ct.uid, title: ct.title })),
    globalFields: globals.filter(gf => referencedTaxonomies(gf.schema).includes(uid)).map(gf => ({ uid: gf.uid, title: gf.title })),
    reusableBlocks: blocks.filter(b => referencedTaxonomies(b.fields).includes(uid)).map(b => ({ uid: b.uid, title: b.title })),
  };
}

// Keys of every taxonomy term currently held in `fields` ("<taxonomy>:<term>"), for draft `kept`.
export function taxonomyTermKeys(schema: FieldDef[], fields: unknown): Set<string> {
  return new Set(collectTaxonomyTerms(schema, (fields ?? {}) as Record<string, unknown>).map(t => `${t.taxonomy}:${t.term}`));
}

// Validates that every taxonomy term in `fields` exists in its taxonomy. Like references,
// draft saves keep terms the entry already held (`kept`) if a term was later removed from
// the taxonomy; full validation (review, publishing) refuses removed terms.
export async function checkTaxonomyTerms(
  repos: ProjectRepos,
  schema: FieldDef[],
  fields: Record<string, unknown>,
  opts: { kept?: ReadonlySet<string>; full?: boolean } = {},
) {
  const used = collectTaxonomyTerms(schema, fields);
  if (used.length === 0) return;
  const taxUids = [...new Set(used.map(u => u.taxonomy))];
  const docs = await repos.taxonomies.find({ uid: { $in: taxUids } }).toArray();
  const valid = new Map(docs.map(d => [d.uid, new Set(d.terms.map(t => t.uid))]));
  const errors: Record<string, string> = {};
  for (const u of used) {
    const terms = valid.get(u.taxonomy);
    if (!terms || !terms.has(u.term)) {
      if (opts.full) errors[u.path] = 'That term no longer exists; remove it';
      else if (!opts.kept?.has(`${u.taxonomy}:${u.term}`)) errors[u.path] = 'That term no longer exists';
    }
  }
  if (Object.keys(errors).length) {
    throw badRequest(opts.full ? 'Fill in the required fields and fix the errors first' : 'Some fields are invalid', { code: 'invalid_entry', errors });
  }
}

// Finds all dotted field paths (`fields.category`, `fields.meta.tags`…) for a given taxonomy.
function taxonomyFieldPaths(schema: FieldDef[], taxonomyUid: string, prefix = ''): string[] {
  const out: string[] = [];
  for (const f of schema) {
    const path = prefix ? `${prefix}.${f.uid}` : f.uid;
    if (f.type === 'taxonomy' && f.taxonomy === taxonomyUid) out.push(`fields.${path}`);
    else if (f.type === 'group') out.push(...taxonomyFieldPaths(f.fields, taxonomyUid, path));
    else if (f.type === 'blocks') {
      for (const b of f.blocks) out.push(...taxonomyFieldPaths(b.fields, taxonomyUid, path));
    }
  }
  return [...new Set(out)];
}

// Builds a Mongo filter for Entries list `?taxonomy=<uid>&term=<termUid>`, matching the term
// and all of its descendant terms across every content type field using that taxonomy.
export async function taxonomyEntryFilter(
  repos: ProjectRepos,
  taxonomyUid: string,
  termUid: string,
  contentTypeUids: string[] | undefined,
  globalFields: GlobalFieldMap,
): Promise<Filter<EntryDoc>> {
  const tax = await repos.taxonomies.findOne({ uid: taxonomyUid });
  if (!tax) return { _id: { $in: [] } };
  const subtree = termSubtreeUids(tax.terms, termUid);
  const cts = await repos.contentTypes.find(contentTypeUids ? { uid: { $in: contentTypeUids } } : {}).toArray();
  const clauses: Filter<EntryDoc>[] = [];
  for (const ct of cts) {
    const paths = taxonomyFieldPaths(resolveSchema(ct.schema, globalFields), taxonomyUid);
    if (paths.length === 0) continue;
    clauses.push({
      contentTypeUid: ct.uid,
      $or: paths.map(p => ({ [p]: { $in: subtree } })),
    });
  }
  if (clauses.length === 0) return { _id: { $in: [] } };
  return clauses.length === 1 ? clauses[0]! : { $or: clauses };
}
