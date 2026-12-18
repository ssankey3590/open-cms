// Project taxonomies: named vocabularies of hierarchical terms (categories, tags, topics…)
// that content types can reference through `taxonomy` fields.
import { z } from 'zod/mini';
import { UID_PATTERN, type FieldDef, type SchemaIssue } from './fields';

export interface TaxonomyTerm {
  uid: string;
  name: string;
  parentUid?: string;
}

export type TaxonomyMap = Record<string, { name: string; terms: TaxonomyTerm[] }>;

export const TAXONOMY_LIMITS = {
  maxTerms: 500,
  maxDepth: 5,
  maxNameLength: 120,
  maxDescriptionLength: 2000,
} as const;

const termUidSchema = z.string().check(z.regex(UID_PATTERN, 'Use lowercase letters, numbers and underscores, starting with a letter'));

export const taxonomyTermSchema: z.ZodMiniType<TaxonomyTerm> = z.strictObject({
  uid: termUidSchema,
  name: z.string().check(z.trim(), z.minLength(1, 'Term name is required'), z.maxLength(TAXONOMY_LIMITS.maxNameLength)),
  parentUid: z.optional(termUidSchema),
});

export function validateTaxonomyTerms(input: unknown): { terms: TaxonomyTerm[] | null; issues: SchemaIssue[] } {
  const parsed = z.array(taxonomyTermSchema).check(z.maxLength(TAXONOMY_LIMITS.maxTerms, `A taxonomy can have at most ${TAXONOMY_LIMITS.maxTerms} terms`)).safeParse(input);
  if (!parsed.success) {
    return {
      terms: null,
      issues: parsed.error.issues.map(i => ({ path: i.path as (string | number)[], message: i.message })),
    };
  }

  const issues: SchemaIssue[] = [];
  const terms = parsed.data;
  const byUid = new Map<string, TaxonomyTerm>();

  terms.forEach((t, i) => {
    if (byUid.has(t.uid)) issues.push({ path: [i, 'uid'], message: `Another term here already uses "${t.uid}"` });
    else byUid.set(t.uid, t);
  });

  terms.forEach((t, i) => {
    if (!t.parentUid) return;
    if (t.parentUid === t.uid) {
      issues.push({ path: [i, 'parentUid'], message: 'A term cannot be its own parent (cycle)' });
      return;
    }
    if (!byUid.has(t.parentUid)) {
      issues.push({ path: [i, 'parentUid'], message: `Parent term "${t.parentUid}" does not exist` });
      return;
    }
    const visited = new Set<string>([t.uid]);
    let curr: string | undefined = t.parentUid;
    let depth = 1;
    while (curr) {
      if (visited.has(curr)) {
        issues.push({ path: [i, 'parentUid'], message: `Parent chain forms a cycle involving "${curr}"` });
        return;
      }
      visited.add(curr);
      depth++;
      if (depth > TAXONOMY_LIMITS.maxDepth) {
        issues.push({ path: [i, 'parentUid'], message: `Terms can be nested at most ${TAXONOMY_LIMITS.maxDepth} levels deep` });
        return;
      }
      curr = byUid.get(curr)?.parentUid;
    }
  });

  return { terms: issues.length ? null : terms, issues };
}

export interface FlattenedTerm {
  term: TaxonomyTerm;
  depth: number;
  path: string;
}

// Depth-first traversal of terms in their saved order: roots first, then each term's children.
export function flattenTaxonomyTerms(terms: readonly TaxonomyTerm[]): FlattenedTerm[] {
  const byUid = new Map(terms.map(t => [t.uid, t]));
  const children = new Map<string, TaxonomyTerm[]>();
  const roots: TaxonomyTerm[] = [];
  for (const t of terms) {
    if (t.parentUid && byUid.has(t.parentUid) && t.parentUid !== t.uid) {
      const list = children.get(t.parentUid) ?? [];
      list.push(t);
      children.set(t.parentUid, list);
    } else {
      roots.push(t);
    }
  }
  const out: FlattenedTerm[] = [];
  const visited = new Set<string>();
  const walk = (list: TaxonomyTerm[], depth: number, prefix: string) => {
    for (const term of list) {
      if (visited.has(term.uid)) continue;
      visited.add(term.uid);
      const path = prefix ? `${prefix} › ${term.name}` : term.name;
      out.push({ term, depth, path });
      const kids = children.get(term.uid);
      if (kids) walk(kids, depth + 1, path);
    }
  };
  walk(roots, 0, '');
  // Include any remaining terms (e.g. malformed cycle in unsaved UI state) so nothing disappears.
  for (const term of terms) {
    if (!visited.has(term.uid)) out.push({ term, depth: 0, path: term.name });
  }
  return out;
}

// The uid of `rootUid` plus every descendant term's uid in the taxonomy.
export function termSubtreeUids(terms: readonly TaxonomyTerm[], rootUid: string): string[] {
  const children = new Map<string, string[]>();
  for (const t of terms) {
    if (!t.parentUid) continue;
    const list = children.get(t.parentUid) ?? [];
    list.push(t.uid);
    children.set(t.parentUid, list);
  }
  const out: string[] = [];
  const visited = new Set<string>();
  const stack = [rootUid];
  while (stack.length) {
    const uid = stack.pop()!;
    if (visited.has(uid)) continue;
    visited.add(uid);
    out.push(uid);
    for (const child of children.get(uid) ?? []) stack.push(child);
  }
  return out;
}

export function termLabel(terms: readonly TaxonomyTerm[] | undefined, uid: string): string {
  return terms?.find(t => t.uid === uid)?.name ?? uid;
}

// Uids of the taxonomies a schema references (top level, inside groups and blocks).
export function referencedTaxonomies(schema: readonly FieldDef[]): string[] {
  const out = new Set<string>();
  const walk = (fields: readonly FieldDef[]) => fields.forEach(f => {
    if (f.type === 'taxonomy') out.add(f.taxonomy);
    if (f.type === 'group') walk(f.fields);
    if (f.type === 'blocks') f.blocks.forEach(b => walk(b.fields));
  });
  walk(schema);
  return [...out];
}
