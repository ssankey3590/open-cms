import { describe, expect, it } from 'vitest';
import type { FieldDef } from './fields';
import { compareValues, changeCounts } from './versionCompare';

const A = '0123456789abcdef01234567';
const B = '0123456789abcdef0123456b';

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text' },
  { uid: 'budget', displayName: 'Budget', type: 'number' },
  { uid: 'active', displayName: 'Active', type: 'boolean' },
  { uid: 'color', displayName: 'Color', type: 'select', options: { choices: [{ value: 'red', label: 'Red' }, { value: 'blue', label: 'Blue' }] } },
  { uid: 'tags', displayName: 'Tags', type: 'text', multiple: true },
  { uid: 'summary', displayName: 'Summary', type: 'rich_text' },
  { uid: 'owner', displayName: 'Owner', type: 'reference', refTo: ['person'] },
  { uid: 'photo', displayName: 'Photo', type: 'asset' },
  { uid: 'costs', displayName: 'Costs', type: 'table' },
  { uid: 'flow', displayName: 'Flow', type: 'diagram' },
  { uid: 'contact', displayName: 'Contact', type: 'group', fields: [
    { uid: 'name', displayName: 'Name', type: 'text' },
    { uid: 'email', displayName: 'Email', type: 'text' },
  ] },
  { uid: 'contacts', displayName: 'Contacts', type: 'group', multiple: true, fields: [
    { uid: 'name', displayName: 'Name', type: 'text' },
    { uid: 'email', displayName: 'Email', type: 'text' },
  ] },
  { uid: 'pages', displayName: 'Pages', type: 'blocks', blocks: [
    { uid: 'quote', displayName: 'Quote', type: 'group', fields: [{ uid: 'text', displayName: 'Text', type: 'multiline' }, { uid: 'author', displayName: 'Author', type: 'text' }] },
    { uid: 'note', displayName: 'Note', type: 'group', fields: [{ uid: 'text', displayName: 'Text', type: 'multiline' }] },
  ] },
];

const doc = (text: string, mark?: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text, ...(mark && { marks: [{ type: mark }] }) }] }],
});

describe('comparing two versions of an entry', () => {
  it('finds nothing when the values are the same', () => {
    const values = { title: 'Kickoff', tags: ['a'], contact: { name: 'Ann' } };
    expect(compareValues(schema, values, JSON.parse(JSON.stringify(values)))).toEqual([]);
  });

  it('treats every kind of empty value as the same', () => {
    expect(compareValues(schema, { title: '', tags: [], summary: null }, { budget: null })).toEqual([]);
  });

  it('marks fields changed, added and removed, as text', () => {
    expect(compareValues(schema,
      { title: 'Kickoff', active: true, color: 'red' },
      { title: 'Launch', budget: 5, color: 'blue' },
    )).toEqual([
      { path: 'title', label: 'Title', kind: 'changed', before: 'Kickoff', after: 'Launch' },
      { path: 'budget', label: 'Budget', kind: 'added', before: '', after: '5' },
      { path: 'active', label: 'Active', kind: 'removed', before: 'Yes', after: '' },
      { path: 'color', label: 'Color', kind: 'changed', before: 'Red', after: 'Blue' },
    ]);
  });

  it("shows a field's several values a line each", () => {
    expect(compareValues(schema, { tags: ['a', 'b'] }, { tags: ['a', 'c'] })).toEqual([
      { path: 'tags', label: 'Tags', kind: 'changed', before: 'a\nb', after: 'a\nc' },
    ]);
  });

  it('goes into groups, field by field', () => {
    expect(compareValues(schema, { contact: { name: 'Ann', email: 'a@x.org' } }, { contact: { name: 'Ann', email: 'ann@x.org' } })).toEqual([
      { path: 'contact.email', label: 'Contact › Email', kind: 'changed', before: 'a@x.org', after: 'ann@x.org' },
    ]);
  });

  it('compares a list item by item, numbered from 1, with whole items added or removed', () => {
    expect(compareValues(schema,
      { contacts: [{ name: 'Ann', email: 'a@x.org' }, { name: 'Bob' }] },
      { contacts: [{ name: 'Ann', email: 'ann@x.org' }, { name: 'Bob' }, { name: 'Cy', email: 'c@x.org' }] },
    )).toEqual([
      { path: 'contacts.0.email', label: 'Contacts › 1 › Email', kind: 'changed', before: 'a@x.org', after: 'ann@x.org' },
      { path: 'contacts.2', label: 'Contacts › 3', kind: 'added', before: '', after: 'Name: Cy\nEmail: c@x.org' },
    ]);
  });

  it('names the block type of a page, and replaces a page whose type changed as a whole', () => {
    expect(compareValues(schema,
      { pages: [{ _block: 'quote', text: 'Hi', author: 'Ann' }, { _block: 'quote', text: 'Bye' }, { _block: 'note', text: 'PS' }] },
      { pages: [{ _block: 'quote', text: 'Hi', author: 'Bob' }, { _block: 'note', text: 'Bye' }] },
    )).toEqual([
      { path: 'pages.0.author', label: 'Pages › 1 (Quote) › Author', kind: 'changed', before: 'Ann', after: 'Bob' },
      { path: 'pages.1', label: 'Pages › 2', kind: 'changed', before: 'Quote\nText: Bye', after: 'Note\nText: Bye' },
      { path: 'pages.2', label: 'Pages › 3 (Note)', kind: 'removed', before: 'Note\nText: PS', after: '' },
    ]);
  });

  it('shows linked entries and files by name, and says when one is missing', () => {
    expect(compareValues(schema, { owner: A, photo: A }, { owner: B, photo: B }, { refs: { [A]: 'Ann' }, assets: { [B]: 'harbor.png' } })).toEqual([
      { path: 'owner', label: 'Owner', kind: 'changed', before: 'Ann', after: 'Missing entry' },
      { path: 'photo', label: 'Photo', kind: 'changed', before: 'Missing file', after: 'harbor.png' },
    ]);
  });

  it("shows rich text and tables as text, and notes a change that text can't show", () => {
    expect(compareValues(schema,
      { summary: doc('Hello'), costs: { header: ['Item', 'Cost'], rows: [['Venue', '100']] }, flow: { xml: '<mxfile>1</mxfile>' } },
      { summary: doc('Hello', 'bold'), costs: { header: ['Item', 'Cost'], rows: [['Venue', '120']] }, flow: { xml: '<mxfile>2</mxfile>' } },
    )).toEqual([
      { path: 'summary', label: 'Summary', kind: 'changed', before: 'Hello', after: 'Hello', note: 'Formatting, pictures or diagrams changed' },
      { path: 'costs', label: 'Costs', kind: 'changed', before: 'Item | Cost\nVenue | 100', after: 'Item | Cost\nVenue | 120' },
      { path: 'flow', label: 'Flow', kind: 'changed', before: 'Diagram', after: 'Diagram', note: 'Formatting, pictures or diagrams changed' },
    ]);
  });

  it('includes values of fields no longer in the content type, by their uid', () => {
    expect(compareValues(schema, { title: 'A', old: 'x' }, { title: 'A', old: 'y' })).toEqual([
      { path: 'old', label: 'old (no longer in the content type)', kind: 'changed', before: 'x', after: 'y' },
    ]);
  });

  it('counts the changes by kind', () => {
    expect(changeCounts([
      { path: 'a', label: 'A', kind: 'changed', before: '1', after: '2' },
      { path: 'b', label: 'B', kind: 'added', before: '', after: '2' },
      { path: 'c', label: 'C', kind: 'changed', before: '1', after: '3' },
    ])).toEqual({ changed: 2, added: 1, removed: 0 });
  });
});
