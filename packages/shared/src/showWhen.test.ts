import { describe, expect, it } from 'vitest';
import { buildEntryValidator, entryErrors } from './entries';
import { validateSchema, type FieldDef } from './fields';
import { isFieldVisible, type ShowWhenCondition } from './showWhen';

describe('isFieldVisible', () => {
  const field = (showWhen?: ShowWhenCondition) => ({ showWhen });

  it('is always visible when no showWhen condition is set', () => {
    expect(isFieldVisible(field(), {})).toBe(true);
  });

  it('evaluates equals and not_equals across string, number, and boolean values', () => {
    expect(isFieldVisible(field({ field: 'kind', operator: 'equals', value: 'video' }), { kind: 'video' })).toBe(true);
    expect(isFieldVisible(field({ field: 'kind', operator: 'equals', value: 'video' }), { kind: 'article' })).toBe(false);
    expect(isFieldVisible(field({ field: 'kind', operator: 'not_equals', value: 'video' }), { kind: 'article' })).toBe(true);
    expect(isFieldVisible(field({ field: 'kind', operator: 'not_equals', value: 'video' }), { kind: 'video' })).toBe(false);
    expect(isFieldVisible(field({ field: 'featured', operator: 'equals', value: true }), { featured: true })).toBe(true);
    expect(isFieldVisible(field({ field: 'featured', operator: 'equals', value: true }), { featured: false })).toBe(false);
    expect(isFieldVisible(field({ field: 'rating', operator: 'equals', value: 5 }), { rating: 5 })).toBe(true);
    expect(isFieldVisible(field({ field: 'rating', operator: 'equals', value: 5 }), { rating: 3 })).toBe(false);
  });

  it('evaluates contains case-insensitively on strings and arrays', () => {
    expect(isFieldVisible(field({ field: 'title', operator: 'contains', value: 'guide' }), { title: 'OpenCMS Guide' })).toBe(true);
    expect(isFieldVisible(field({ field: 'title', operator: 'contains', value: 'guide' }), { title: 'Release Notes' })).toBe(false);
    expect(isFieldVisible(field({ field: 'tags', operator: 'contains', value: 'news' }), { tags: ['breaking-news', 'tech'] })).toBe(true);
  });

  it('evaluates is_set and is_empty', () => {
    expect(isFieldVisible(field({ field: 'subtitle', operator: 'is_set' }), { subtitle: 'Hello' })).toBe(true);
    expect(isFieldVisible(field({ field: 'subtitle', operator: 'is_set' }), { subtitle: '   ' })).toBe(false);
    expect(isFieldVisible(field({ field: 'subtitle', operator: 'is_empty' }), { subtitle: '' })).toBe(true);
    expect(isFieldVisible(field({ field: 'subtitle', operator: 'is_empty' }), {})).toBe(true);
    expect(isFieldVisible(field({ field: 'enabled', operator: 'is_set' }), { enabled: true })).toBe(true);
    expect(isFieldVisible(field({ field: 'enabled', operator: 'is_set' }), { enabled: false })).toBe(false);
    expect(isFieldVisible(field({ field: 'enabled', operator: 'is_empty' }), { enabled: false })).toBe(true);
    expect(isFieldVisible(field({ field: 'count', operator: 'is_set' }), { count: 0 })).toBe(true);
  });
});

describe('showWhen schema validation and conditional required fields', () => {
  const baseSchema: FieldDef[] = [
    { uid: 'title', displayName: 'Title', type: 'text', required: true },
    { uid: 'kind', displayName: 'Kind', type: 'select', options: { choices: [{ value: 'article', label: 'Article' }, { value: 'video', label: 'Video' }] } },
    { uid: 'video_url', displayName: 'Video URL', type: 'text', required: true, showWhen: { field: 'kind', operator: 'equals', value: 'video' } },
  ];

  it('accepts valid sibling scalar showWhen conditions', () => {
    const res = validateSchema(baseSchema);
    expect(res.issues).toEqual([]);
    expect(res.schema).not.toBeNull();
  });

  it('rejects self-referencing, missing, or non-scalar/multiple showWhen targets', () => {
    const selfRef = validateSchema([
      { uid: 'a', displayName: 'A', type: 'text', showWhen: { field: 'a', operator: 'is_set' } },
    ]);
    expect(selfRef.issues.some(i => i.path.includes('showWhen'))).toBe(true);

    const missing = validateSchema([
      { uid: 'a', displayName: 'A', type: 'text', showWhen: { field: 'ghost', operator: 'is_set' } },
    ]);
    expect(missing.issues.some(i => i.path.includes('showWhen'))).toBe(true);

    const nonScalar = validateSchema([
      { uid: 'grp', displayName: 'Group', type: 'group', fields: [{ uid: 'x', displayName: 'X', type: 'text' }] },
      { uid: 'a', displayName: 'A', type: 'text', showWhen: { field: 'grp', operator: 'is_set' } },
    ]);
    expect(nonScalar.issues.some(i => i.path.includes('showWhen'))).toBe(true);

    const multi = validateSchema([
      { uid: 'tags', displayName: 'Tags', type: 'text', multiple: true },
      { uid: 'a', displayName: 'A', type: 'text', showWhen: { field: 'tags', operator: 'is_set' } },
    ]);
    expect(multi.issues.some(i => i.path.includes('showWhen'))).toBe(true);
  });

  it('skips required check when a field is hidden by showWhen, and enforces it when visible', () => {
    const validator = buildEntryValidator(baseSchema);
    const errors = (vals: object) => {
      const r = validator.safeParse(vals);
      return r.success ? {} : entryErrors(r.error);
    };
    // Hidden (kind = article): video_url is not required
    expect(errors({ title: 'Hello', kind: 'article', video_url: '' })).toEqual({});
    // Visible (kind = video): video_url IS required
    expect(errors({ title: 'Hello', kind: 'video', video_url: '' })).toEqual({ video_url: 'Required' });
    expect(errors({ title: 'Hello', kind: 'video', video_url: 'https://example.com/v.mp4' })).toEqual({});
  });
});
