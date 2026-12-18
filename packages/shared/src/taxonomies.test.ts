import { describe, expect, it } from 'vitest';
import {
  buildEntryValidator,
  compareValues,
  diffSchemas,
  entriesToTable,
  entryErrors,
  flattenTaxonomyTerms,
  formatValue,
  generateTypes,
  importRows,
  searchParts,
  termSubtreeUids,
  validateSchema,
  validateTaxonomyTerms,
  type FieldDef,
  type TaxonomyMap,
  type TaxonomyTerm,
} from './index';

const CATEGORIES: TaxonomyTerm[] = [
  { uid: 'engineering', name: 'Engineering' },
  { uid: 'backend', name: 'Backend', parentUid: 'engineering' },
  { uid: 'apis', name: 'APIs', parentUid: 'backend' },
  { uid: 'frontend', name: 'Frontend', parentUid: 'engineering' },
  { uid: 'design', name: 'Design' },
];

const TAXONOMIES: TaxonomyMap = {
  categories: { name: 'Categories', terms: CATEGORIES },
};

describe('validateTaxonomyTerms', () => {
  it('accepts a valid hierarchical list of terms', () => {
    const result = validateTaxonomyTerms(CATEGORIES);
    expect(result.issues).toEqual([]);
    expect(result.terms).toEqual(CATEGORIES);
  });

  it('rejects duplicate term uids', () => {
    const result = validateTaxonomyTerms([
      { uid: 'news', name: 'News' },
      { uid: 'news', name: 'Latest News' },
    ]);
    expect(result.terms).toBeNull();
    expect(result.issues.some(i => i.path.join('.') === '1.uid')).toBe(true);
  });

  it('rejects unknown parentUid', () => {
    const result = validateTaxonomyTerms([
      { uid: 'apis', name: 'APIs', parentUid: 'missing' },
    ]);
    expect(result.terms).toBeNull();
    expect(result.issues.some(i => i.path.join('.') === '0.parentUid')).toBe(true);
  });

  it('rejects self-parent and cycles', () => {
    const selfRef = validateTaxonomyTerms([{ uid: 'a', name: 'A', parentUid: 'a' }]);
    expect(selfRef.terms).toBeNull();
    expect(selfRef.issues.some(i => i.path.join('.') === '0.parentUid')).toBe(true);

    const cycle = validateTaxonomyTerms([
      { uid: 'a', name: 'A', parentUid: 'b' },
      { uid: 'b', name: 'B', parentUid: 'a' },
    ]);
    expect(cycle.terms).toBeNull();
    expect(cycle.issues.some(i => i.message.toLowerCase().includes('cycle'))).toBe(true);
  });

  it('rejects nesting deeper than maxDepth (5)', () => {
    const deep: TaxonomyTerm[] = [
      { uid: 'l1', name: 'L1' },
      { uid: 'l2', name: 'L2', parentUid: 'l1' },
      { uid: 'l3', name: 'L3', parentUid: 'l2' },
      { uid: 'l4', name: 'L4', parentUid: 'l3' },
      { uid: 'l5', name: 'L5', parentUid: 'l4' },
      { uid: 'l6', name: 'L6', parentUid: 'l5' },
    ];
    const result = validateTaxonomyTerms(deep);
    expect(result.terms).toBeNull();
    expect(result.issues.some(i => i.path.join('.') === '5.parentUid')).toBe(true);
  });
});

describe('flattenTaxonomyTerms & termSubtreeUids', () => {
  it('orders terms as a depth-first hierarchy with paths', () => {
    const flat = flattenTaxonomyTerms(CATEGORIES);
    expect(flat.map(x => [x.term.uid, x.depth, x.path])).toEqual([
      ['engineering', 0, 'Engineering'],
      ['backend', 1, 'Engineering › Backend'],
      ['apis', 2, 'Engineering › Backend › APIs'],
      ['frontend', 1, 'Engineering › Frontend'],
      ['design', 0, 'Design'],
    ]);
  });

  it('computes subtree uids including the root term and all descendants', () => {
    expect(termSubtreeUids(CATEGORIES, 'engineering').sort()).toEqual(['apis', 'backend', 'engineering', 'frontend']);
    expect(termSubtreeUids(CATEGORIES, 'backend').sort()).toEqual(['apis', 'backend']);
    expect(termSubtreeUids(CATEGORIES, 'design')).toEqual(['design']);
    expect(termSubtreeUids(CATEGORIES, 'unknown')).toEqual(['unknown']);
  });
});

describe('taxonomy field type in schemas, entries, diff, search, spreadsheets, documents & typegen', () => {
  const schema: FieldDef[] = [
    { uid: 'title', displayName: 'Title', type: 'text', required: true },
    { uid: 'category', displayName: 'Category', type: 'taxonomy', taxonomy: 'categories', required: true },
    { uid: 'tags', displayName: 'Tags', type: 'taxonomy', taxonomy: 'categories', multiple: true, options: { minItems: 1, maxItems: 3 } },
  ];

  it('validates taxonomy fields against project taxonomies and refuses them in team sections', () => {
    expect(validateSchema(schema, { taxonomies: ['categories'] }).issues).toEqual([]);
    const missing = validateSchema(schema, { taxonomies: ['other'] });
    expect(missing.schema).toBeNull();
    expect(missing.issues.some(i => i.path.join('.') === '1.taxonomy')).toBe(true);

    const inSection = validateSchema([{ uid: 'cat', displayName: 'Cat', type: 'taxonomy', taxonomy: 'categories' }], { isSection: true });
    expect(inSection.schema).toBeNull();

    const badBounds = validateSchema([{ uid: 'tags', displayName: 'Tags', type: 'taxonomy', taxonomy: 'categories', multiple: true, options: { minItems: 3, maxItems: 1 } }], { taxonomies: ['categories'] });
    expect(badBounds.schema).toBeNull();
  });

  it('validates entry values for single and multiple taxonomy fields', () => {
    const full = buildEntryValidator(schema);
    expect(full.safeParse({ title: 'Hi', category: 'apis', tags: ['backend', 'design'] }).success).toBe(true);

    const dup = full.safeParse({ title: 'Hi', category: 'apis', tags: ['backend', 'backend'] });
    expect(dup.success).toBe(false);
    if (!dup.success) expect(entryErrors(dup.error).tags).toBeTruthy();

    const tooMany = full.safeParse({ title: 'Hi', category: 'apis', tags: ['engineering', 'backend', 'apis', 'design'] });
    expect(tooMany.success).toBe(false);

    const draft = buildEntryValidator(schema, {}, { partial: true });
    expect(draft.safeParse({ title: 'Hi', category: '', tags: [] }).success).toBe(true);
  });

  it('flags taxonomy changes and tightened item bounds as breaking in diffSchemas', () => {
    const changed = diffSchemas(
      [{ uid: 'cat', displayName: 'Cat', type: 'taxonomy', taxonomy: 'categories', multiple: true, options: { minItems: 1, maxItems: 5 } }],
      [{ uid: 'cat', displayName: 'Cat', type: 'taxonomy', taxonomy: 'topics', multiple: true, options: { minItems: 2, maxItems: 3 } }],
    );
    expect(changed.filter(c => c.breaking).length).toBe(3);
  });

  it('indexes taxonomy term names in searchParts, resolves names in compareValues, spreadsheets, documents and typegen', () => {
    const parts = searchParts(schema, { title: 'Post', category: 'apis', tags: ['backend', 'design'] }, undefined, TAXONOMIES);
    expect(parts.some(p => p.field === 'Category' && p.text.includes('APIs'))).toBe(true);
    expect(parts.some(p => p.field === 'Tags' && p.text.includes('Design'))).toBe(true);

    const changes = compareValues(schema, { title: 'Post', category: 'backend', tags: [] }, { title: 'Post', category: 'apis', tags: ['design'] }, { taxonomies: TAXONOMIES });
    expect(changes.find(c => c.path === 'category')).toMatchObject({ before: 'Backend', after: 'APIs' });
    expect(changes.find(c => c.path === 'tags')).toMatchObject({ before: '', after: 'Design' });

    const table = entriesToTable(schema, [{
      id: '507f1f77bcf86cd799439011',
      fields: { title: 'Post', category: 'apis', tags: ['backend', 'design'] },
      workflowStage: 'draft',
      publishedIn: [],
      updatedAt: '2026-01-01T00:00:00Z',
    }], ['title', 'category', 'tags'], {}, TAXONOMIES);
    expect(table.rows[0]).toEqual(['Post', 'APIs', 'Backend\nDesign']);

    const imported = importRows(schema, table, [], TAXONOMIES);
    expect(imported[0]?.problems).toEqual([]);
    expect(imported[0]?.values).toEqual({ title: 'Post', category: 'apis', tags: ['backend', 'design'] });

    expect(formatValue('apis', schema[1]!, { 'taxonomy:categories:apis': 'APIs' })).toBe('APIs');

    const ts = generateTypes({
      project: 'Demo',
      contentTypes: [{ uid: 'article', title: 'Article', schema }],
      globalFields: [],
      locales: ['en-us'],
      taxonomies: [{ uid: 'categories', name: 'Categories', terms: CATEGORIES }],
    });
    expect(ts).toContain('export interface TaxonomyTerm');
    expect(ts).toContain('export interface Taxonomy');
    expect(ts).toContain('category: string;');
    expect(ts).toContain('tags?: string[];');
  });
});
