import { describe, expect, it } from 'vitest';
import type { FieldDef } from './fields';
import { SEARCH_LIMITS, searchExcerpt, searchParts, searchSignature } from './search';

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'summary', displayName: 'Summary', type: 'multiline', localized: true },
  { uid: 'body', displayName: 'Body', type: 'rich_text' },
  { uid: 'tags', displayName: 'Tags', type: 'text', multiple: true },
  { uid: 'budget', displayName: 'Budget', type: 'number' },
  { uid: 'kind', displayName: 'Kind', type: 'select', options: { choices: [{ value: 'a', label: 'Alpha' }] } },
  { uid: 'costs', displayName: 'Costs', type: 'table' },
  {
    uid: 'contacts', displayName: 'Contacts', type: 'group', multiple: true,
    fields: [{ uid: 'name', displayName: 'Name', type: 'text' }, { uid: 'phone', displayName: 'Phone', type: 'text' }],
  },
  {
    uid: 'pages', displayName: 'Pages', type: 'blocks',
    blocks: [{ uid: 'quote', displayName: 'Quote', type: 'group', fields: [{ uid: 'text', displayName: 'Text', type: 'multiline' }] }],
  },
];

const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

describe('searchParts', () => {
  it('collects the text of text, multiline, rich text and table fields, labelled by field', () => {
    const parts = searchParts(schema, {
      title: 'Launch plan',
      summary: 'Ships in May',
      body: doc('The budget is tight'),
      tags: ['urgent', 'q2'],
      budget: 1200,
      kind: 'a',
      costs: { header: ['Item', 'Cost'], rows: [['Venue', '900']] },
      contacts: [{ name: 'Ada Lovelace', phone: '' }],
      pages: [{ _block: 'quote', text: 'Less is more' }],
    });
    expect(parts).toEqual([
      { field: 'Title', text: 'Launch plan' },
      { field: 'Summary', text: 'Ships in May' },
      { field: 'Body', text: 'The budget is tight' },
      { field: 'Tags', text: 'urgent' },
      { field: 'Tags', text: 'q2' },
      { field: 'Costs', text: 'Item Cost\nVenue 900' },
      { field: 'Contacts › Name', text: 'Ada Lovelace' },
      { field: 'Pages › Quote › Text', text: 'Less is more' },
    ]);
  });

  it('adds the translations of localized fields, labelled with the language', () => {
    const parts = searchParts(schema, { title: 'Plan', summary: 'Hello' }, { fr: { summary: 'Bonjour', title: 'ignored' } });
    expect(parts).toContainEqual({ field: 'Summary (fr)', text: 'Bonjour' });
    expect(parts).not.toContainEqual(expect.objectContaining({ text: 'ignored' }));
  });

  it('skips empty values, values of the wrong type and fields the schema no longer has', () => {
    expect(searchParts(schema, { title: '  ', summary: 42, old: 'hidden text', pages: [{ _block: 'gone', text: 'x' }] })).toEqual([]);
  });

  it('keeps no more than the limit', () => {
    const parts = searchParts(schema, { title: 'a'.repeat(SEARCH_LIMITS.maxChars + 10), summary: 'more' });
    expect(parts).toEqual([{ field: 'Title', text: 'a'.repeat(SEARCH_LIMITS.maxChars) }]);
  });
});

describe('searchExcerpt', () => {
  const parts = [
    { field: 'Title', text: 'Launch plan' },
    { field: 'Body', text: `${'word '.repeat(30)}the BUDGET is tight\nand ${'more '.repeat(40)}` },
  ];

  it('shows the first matching value around the words found, without case', () => {
    const excerpt = searchExcerpt(parts, 'budget');
    expect(excerpt?.field).toBe('Body');
    expect(excerpt?.text).toMatch(/^….*the BUDGET is tight and .*…$/);
    expect(excerpt!.text.length).toBeLessThanOrEqual(SEARCH_LIMITS.excerptChars + 2);
  });

  it('shows short values whole', () => {
    expect(searchExcerpt(parts, 'PLAN')).toEqual({ field: 'Title', text: 'Launch plan' });
  });

  it('finds text in any Unicode form', () => {
    expect(searchExcerpt([{ field: 'Title', text: 'Caf\u00e9 menu' }], 'cafe\u0301')).toEqual({ field: 'Title', text: 'Café menu' });
  });

  it('is null when nothing matches', () => {
    expect(searchExcerpt(parts, 'nowhere')).toBeNull();
    expect(searchExcerpt(undefined, 'plan')).toBeNull();
  });
});

describe('searchSignature', () => {
  it('changes when the searched fields or their names change, not otherwise', () => {
    const renamed = schema.map(f => (f.uid === 'summary' ? { ...f, displayName: 'Abstract' } : f));
    const numberAdded = [...schema, { uid: 'n', displayName: 'N', type: 'number' } as FieldDef];
    const textAdded = [...schema, { uid: 't', displayName: 'T', type: 'text' } as FieldDef];
    expect(searchSignature(renamed)).not.toBe(searchSignature(schema));
    expect(searchSignature(textAdded)).not.toBe(searchSignature(schema));
    expect(searchSignature(numberAdded)).toBe(searchSignature(schema));
  });
});
