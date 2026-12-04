import { describe, expect, it } from 'vitest';
import { entriesToTable, nodeColumns, spreadsheetColumns, unknownColumns, type SpreadsheetEntry } from './entrySpreadsheet';
import type { FieldDef } from './fields';
import { tableToXlsx } from './tableExport';

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text' },
  { uid: 'summary', displayName: 'Summary', type: 'rich_text' },
  { uid: 'budget', displayName: 'Budget', type: 'number' },
  { uid: 'active', displayName: 'Active', type: 'boolean' },
  { uid: 'start', displayName: 'Start', type: 'date' },
  { uid: 'tags', displayName: 'Tags', type: 'text', multiple: true },
  { uid: 'color', displayName: 'Color', type: 'select', options: { choices: [{ value: 'red', label: 'Red' }, { value: 'blue', label: 'Blue' }] } },
  { uid: 'owner', displayName: 'Owner', type: 'reference', refTo: ['person'] },
  { uid: 'photo', displayName: 'Photo', type: 'asset' },
  { uid: 'costs', displayName: 'Costs', type: 'table' },
  { uid: 'flow', displayName: 'Flow', type: 'diagram' },
  { uid: 'contacts', displayName: 'Contacts', type: 'group', multiple: true, fields: [
    { uid: 'name', displayName: 'Name', type: 'text' },
    { uid: 'email', displayName: 'Email', type: 'text' },
    { uid: 'roles', displayName: 'Roles', type: 'text', multiple: true },
  ] },
  { uid: 'media', displayName: 'Media', type: 'group', fields: [{ uid: 'logo', displayName: 'Logo', type: 'asset' }] },
  { uid: 'pages', displayName: 'Pages', type: 'blocks', blocks: [
    { uid: 'quote', displayName: 'Quote', type: 'group', fields: [{ uid: 'text', displayName: 'Text', type: 'multiline' }, { uid: 'author', displayName: 'Author', type: 'text' }] },
    { uid: 'image', displayName: 'Image', type: 'group', fields: [{ uid: 'file', displayName: 'File', type: 'asset' }] },
  ] },
];

const entry = (fields: Record<string, unknown>): SpreadsheetEntry =>
  ({ id: '0123456789abcdef01234567', fields, workflowStage: 'in_review', publishedIn: ['production', 'staging'], updatedAt: '2026-11-10T14:03:22.123Z' });

describe('entry spreadsheets', () => {
  it('have a column per field that reads as text, under its groups and block types', () => {
    const { tree, columns } = spreadsheetColumns(schema);
    expect(columns.map(c => c.key)).toEqual([
      'title', 'summary', 'budget', 'active', 'start', 'tags', 'color', 'owner',
      'contacts.name', 'contacts.email', 'contacts.roles', 'pages.quote.text', 'pages.quote.author',
      '$id', '$stage', '$publishedIn', '$updatedAt',
    ]);
    expect(columns.find(c => c.key === 'pages.quote.author')!.label).toBe('Pages › Quote › Author');
    // Groups and block types with nothing to export are left out.
    expect(tree.map(n => n.key)).toEqual(['title', 'summary', 'budget', 'active', 'start', 'tags', 'color', 'owner', 'contacts', 'pages']);
    expect(tree.at(-1)!.children!.map(n => n.key)).toEqual(['pages.quote']);
    expect(nodeColumns(tree.at(-2)!)).toEqual(['contacts.name', 'contacts.email', 'contacts.roles']);
    expect(unknownColumns(schema, ['title', 'photo', '$id', '$nope'])).toEqual(['photo', '$nope']);
  });

  it('write each value as text', () => {
    const table = entriesToTable(schema, [entry({
      title: 'Alpha',
      summary: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'One' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'Two' }] }] },
      budget: 1200,
      active: false,
      start: '2026-01-31',
      tags: ['a', 'b, c'],
      color: 'blue',
      owner: 'aaaaaaaaaaaaaaaaaaaaaaaa',
      photo: 'bbbbbbbbbbbbbbbbbbbbbbbb',
    })], ['title', 'summary', 'budget', 'active', 'start', 'tags', 'color', 'owner', '$id', '$stage', '$publishedIn', '$updatedAt'],
    { aaaaaaaaaaaaaaaaaaaaaaaa: 'Ann Smith' });
    expect(table).toEqual({
      header: ['Title', 'Summary', 'Budget', 'Active', 'Start', 'Tags', 'Color', 'Owner', 'Entry ID', 'Stage', 'Live in', 'Last changed (UTC)'],
      rows: [['Alpha', 'One\nTwo', '1200', 'No', '2026-01-31', 'a\nb, c', 'Blue', 'Ann Smith', '0123456789abcdef01234567', 'In review', 'production, staging', '2026-11-10 14:03:22']],
    });
  });

  it('write a line per item of a list, keeping the lines of its columns side by side', () => {
    const table = entriesToTable(schema, [entry({
      contacts: [
        { name: 'Ann', email: '', roles: ['lead', 'design'] },
        { name: 'Bob', email: 'bob@example.com', roles: [] },
        { name: 'Cy', email: '' },
      ],
      pages: [
        { _block: 'quote', text: 'Hello', author: '' },
        { _block: 'image', file: null },
        { _block: 'quote', text: 'Bye', author: 'Dee' },
      ],
    }), entry({})], ['contacts.name', 'contacts.email', 'contacts.roles', 'pages.quote.text', 'pages.quote.author', 'owner']);
    expect(table.rows).toEqual([
      ['Ann\nBob\nCy', '\nbob@example.com', 'lead, design', 'Hello\nBye', '\nDee', ''],
      ['', '', '', '', '', ''],
    ]);
  });

  it('keeps the columns in the order asked for, and cells within Excel’s limit', () => {
    const table = entriesToTable(schema, [entry({ title: 'x'.repeat(40_000), budget: 3 })], ['budget', 'title', 'photo']);
    expect(table.header).toEqual(['Budget', 'Title']);
    expect(table.rows[0]![1]!.length).toBe(32_767);
    expect(table.rows[0]![1]!.endsWith('…')).toBe(true);
  });

  it('wraps cells of several lines in a workbook', () => {
    const sheet = String.fromCharCode(...tableToXlsx({ header: ['A', 'B'], rows: [['one\ntwo', 'one']] }));
    expect(sheet).toContain('<c r="A2" s="2" t="inlineStr">');
    expect(sheet).toContain('<c r="B2" t="inlineStr">');
  });
});