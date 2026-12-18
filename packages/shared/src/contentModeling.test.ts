import { describe, expect, it } from 'vitest';
import {
  applyAutoSlugs,
  applyDefaults,
  buildEntryValidator,
  diffSchemas,
  entryErrors,
  generateTypes,
  initialBlock,
  initialValues,
  isValidDateTime,
  normalizeDateTime,
  slugify,
  validateSchema,
  type FieldDef,
} from './index';

describe('slugify', () => {
  it('turns titles with accents and punctuation into URL-safe slugs', () => {
    expect(slugify('Hello, World!')).toBe('hello-world');
    expect(slugify('  Café & Crème Brûlée — 2026  ')).toBe('cafe-creme-brulee-2026');
    expect(slugify('---Already---Slugged---')).toBe('already-slugged');
    expect(slugify('   ')).toBe('');
  });

  it('respects maxLength without leaving a trailing hyphen', () => {
    expect(slugify('hello world again', 12)).toBe('hello-world');
    expect(slugify('hello-world', 5)).toBe('hello');
  });

  it('handles long runs of hyphens in linear time', () => {
    expect(slugify(`${'-'.repeat(50_000)}hello${'-'.repeat(50_000)}`)).toBe('hello');
    expect(slugify(`a${'-'.repeat(50_000)}b`)).toBe('a-b');
  });
});

describe('date-time validation and normalization', () => {
  it('validates and normalizes ISO-8601 date-times to canonical UTC', () => {
    expect(isValidDateTime('2026-06-15T14:30:00Z')).toBe(true);
    expect(isValidDateTime('2026-06-15T14:30')).toBe(true);
    expect(isValidDateTime('2026-06-15T16:30:00+02:00')).toBe(true);
    expect(isValidDateTime('2026-06-15')).toBe(false);
    expect(isValidDateTime('2026-02-30T10:00:00Z')).toBe(false);
    expect(isValidDateTime('2026-06-15T25:00:00Z')).toBe(false);

    expect(normalizeDateTime('2026-06-15T16:30:00+02:00')).toBe('2026-06-15T14:30:00Z');
    expect(normalizeDateTime('2026-06-15T14:30')).toBe('2026-06-15T14:30:00Z');
    expect(normalizeDateTime('2026-06-15')).toBeNull();
  });

  it('validates date fields with includeTime in schemas and entries', () => {
    const schema: FieldDef[] = [
      { uid: 'title', displayName: 'Title', type: 'text', required: true },
      { uid: 'starts_at', displayName: 'Starts at', type: 'date', options: { includeTime: true, min: '2026-01-01T00:00:00Z', max: '2026-12-31T23:59:59Z' } },
    ];
    expect(validateSchema(schema).issues).toEqual([]);

    const bad = validateSchema([
      { uid: 'starts_at', displayName: 'Starts at', type: 'date', options: { includeTime: true, min: '2026-01-01' } },
    ]);
    expect(bad.issues.length).toBeGreaterThan(0);

    const validator = buildEntryValidator(schema);
    const ok = validator.safeParse({ title: 'Launch', starts_at: '2026-06-15T16:30:00+02:00' });
    expect(ok.success).toBe(true);
    if (ok.success) expect(ok.data.starts_at).toBe('2026-06-15T14:30:00Z');

    const dateOnly = validator.safeParse({ title: 'Launch', starts_at: '2026-06-15' });
    expect(dateOnly.success).toBe(false);

    const tooEarly = validator.safeParse({ title: 'Launch', starts_at: '2025-12-31T23:59:59Z' });
    expect(tooEarly.success).toBe(false);
  });

  it('marks toggling includeTime as a breaking schema change', () => {
    const dateOnly: FieldDef[] = [{ uid: 'when', displayName: 'When', type: 'date' }];
    const withTime: FieldDef[] = [{ uid: 'when', displayName: 'When', type: 'date', options: { includeTime: true } }];
    expect(diffSchemas(dateOnly, withTime).some(c => c.breaking)).toBe(true);
    expect(diffSchemas(withTime, dateOnly).some(c => c.breaking)).toBe(true);
  });
});

describe('field default values', () => {
  const schema: FieldDef[] = [
    { uid: 'title', displayName: 'Title', type: 'text', required: true },
    { uid: 'author', displayName: 'Author', type: 'text', defaultValue: 'Editorial Team' },
    { uid: 'summary', displayName: 'Summary', type: 'multiline', defaultValue: 'TBD' },
    { uid: 'priority', displayName: 'Priority', type: 'number', defaultValue: 3, options: { min: 1, max: 5, integer: true } },
    { uid: 'featured', displayName: 'Featured', type: 'boolean', defaultValue: true },
    { uid: 'state', displayName: 'State', type: 'select', defaultValue: 'open', options: { choices: [{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }] } },
    { uid: 'publish_date', displayName: 'Publish date', type: 'date', defaultValue: '2026-06-01' },
    { uid: 'meta', displayName: 'Meta', type: 'group', fields: [{ uid: 'robots', displayName: 'Robots', type: 'text', defaultValue: 'index,follow' }] },
    { uid: 'sections', displayName: 'Sections', type: 'blocks', blocks: [{ uid: 'hero', displayName: 'Hero', type: 'group', fields: [{ uid: 'cta', displayName: 'CTA', type: 'text', defaultValue: 'Learn more' }] }] },
  ];

  it('validates default values against field constraints', () => {
    expect(validateSchema(schema).issues).toEqual([]);

    const bad = validateSchema([
      { uid: 'priority', displayName: 'Priority', type: 'number', defaultValue: 10, options: { min: 1, max: 5 } },
      { uid: 'state', displayName: 'State', type: 'select', defaultValue: 'unknown', options: { choices: [{ value: 'open', label: 'Open' }] } },
      { uid: 'tags', displayName: 'Tags', type: 'text', multiple: true, defaultValue: 'a' },
      { uid: 'code', displayName: 'Code', type: 'text', unique: true, defaultValue: 'X-1' },
    ]);
    expect(bad.issues.map(i => i.path.join('.'))).toEqual(['0.defaultValue', '1.defaultValue', '2.defaultValue', '3.defaultValue']);
  });

  it('applies default values in initialValues, initialBlock, and applyDefaults', () => {
    expect(initialValues(schema)).toEqual({
      title: '',
      author: 'Editorial Team',
      summary: 'TBD',
      priority: 3,
      featured: true,
      state: 'open',
      publish_date: '2026-06-01',
      meta: { robots: 'index,follow' },
      sections: [],
    });

    const blocksField = schema[8] as Extract<FieldDef, { type: 'blocks' }>;
    expect(initialBlock(blocksField, 'hero')).toEqual({ _block: 'hero', cta: 'Learn more' });

    // Explicit values (including empty / false / null) are preserved; omitted keys receive defaults.
    expect(applyDefaults(schema, { title: 'Post', featured: false, author: '', sections: [{ _block: 'hero' }] })).toEqual({
      title: 'Post',
      author: '',
      summary: 'TBD',
      priority: 3,
      featured: false,
      state: 'open',
      publish_date: '2026-06-01',
      meta: { robots: 'index,follow' },
      sections: [{ _block: 'hero', cta: 'Learn more' }],
    });
  });

  it('treats changing a default value as non-breaking', () => {
    const before: FieldDef[] = [{ uid: 'author', displayName: 'Author', type: 'text', defaultValue: 'A' }];
    const after: FieldDef[] = [{ uid: 'author', displayName: 'Author', type: 'text', defaultValue: 'B' }];
    expect(diffSchemas(before, after).some(c => c.breaking)).toBe(false);
  });
});

describe('auto-generated slugs', () => {
  it('validates slugSource rules in validateSchema', () => {
    const ok: FieldDef[] = [
      { uid: 'title', displayName: 'Title', type: 'text', required: true },
      { uid: 'slug', displayName: 'Slug', type: 'text', options: { format: 'slug', slugSource: 'title' } },
    ];
    expect(validateSchema(ok).issues).toEqual([]);

    const bad = validateSchema([
      { uid: 'title', displayName: 'Title', type: 'text', required: true },
      { uid: 'count', displayName: 'Count', type: 'number' },
      { uid: 'self_slug', displayName: 'Self', type: 'text', options: { format: 'slug', slugSource: 'self_slug' } },
      { uid: 'num_slug', displayName: 'Num', type: 'text', options: { format: 'slug', slugSource: 'count' } },
      { uid: 'missing_slug', displayName: 'Missing', type: 'text', options: { format: 'slug', slugSource: 'nope' } },
      { uid: 'plain_slug', displayName: 'Plain', type: 'text', options: { slugSource: 'title' } },
    ]);
    expect(bad.issues.map(i => i.path.join('.'))).toEqual([
      '2.options.slugSource',
      '3.options.slugSource',
      '4.options.slugSource',
      '5.options.slugSource',
    ]);
  });

  it('auto-populates empty slugs from slugSource without overwriting explicit ones', () => {
    const schema: FieldDef[] = [
      { uid: 'title', displayName: 'Title', type: 'text', required: true },
      { uid: 'slug', displayName: 'Slug', type: 'text', options: { format: 'slug', slugSource: 'title', maxLength: 20 } },
    ];
    expect(applyAutoSlugs(schema, { title: 'Release 11: Content Modeling!' })).toEqual({
      title: 'Release 11: Content Modeling!',
      slug: 'release-11-content-m',
    });
    expect(applyAutoSlugs(schema, { title: 'Release 11', slug: 'custom-slug' })).toEqual({
      title: 'Release 11',
      slug: 'custom-slug',
    });
    expect(entryErrors(buildEntryValidator(schema).safeParse({ title: 'Hi', slug: 'bad slug!' }).error!)).toHaveProperty('slug');
  });
});

describe('singleton typegen', () => {
  it('emits SingletonContentTypeUid when singleton content types exist', () => {
    const out = generateTypes({
      project: 'Site',
      locales: ['en'],
      globalFields: [],
      contentTypes: [
        { uid: 'site_settings', title: 'Site Settings', singleton: true, schema: [{ uid: 'title', displayName: 'Title', type: 'text', required: true }] },
        { uid: 'article', title: 'Article', schema: [{ uid: 'title', displayName: 'Title', type: 'text', required: true }] },
      ],
    });
    expect(out).toContain("export type SingletonContentTypeUid = 'site_settings';");
    expect(out).toContain('/v1/delivery/content-types/:uid/singleton');
  });
});
