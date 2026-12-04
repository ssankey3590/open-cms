import { describe, expect, it } from 'vitest';
import { resolveDocument } from './document';
import { resolveSchema, validateSchema, type FieldDef } from './fields';
import { renderHtml } from './renderHtml';
import { defaultTemplate, tableCells, validateTemplate } from './templates';

const revisions: FieldDef = {
  uid: 'revision_history', displayName: 'Revision history', type: 'group', multiple: true, printAs: 'table',
  fields: [
    { uid: 'revision', displayName: 'Revision', type: 'text' },
    { uid: 'date', displayName: 'Date', type: 'date' },
    { uid: 'author', displayName: 'Author', type: 'group', fields: [{ uid: 'name', displayName: 'Name', type: 'text' }, { uid: 'email', displayName: 'Email', type: 'text' }] },
    { uid: 'changes', displayName: 'Changes', type: 'multiline' },
    { uid: 'diagram', displayName: 'Diagram', type: 'diagram' },
  ],
};
const metadata: FieldDef = {
  uid: 'metadata', displayName: 'Document details', type: 'group', printAs: 'table',
  fields: [
    { uid: 'number', displayName: 'Document number', type: 'text' },
    { uid: 'state', displayName: 'Status', type: 'select', options: { choices: [{ value: 'draft', label: 'Draft' }, { value: 'final', label: 'Final' }] } },
    { uid: 'owner', displayName: 'Owner', type: 'text' },
  ],
};
const schema: FieldDef[] = [{ uid: 'title', displayName: 'Title', type: 'text', required: true }, revisions, metadata];
const values = {
  title: 'Software development plan',
  revision_history: [
    { revision: '1.0', date: '2026-10-01', author: { name: 'Ada', email: 'ada@example.com' }, changes: 'First issue' },
    { revision: '1.1', date: '2026-11-02', author: { name: 'Grace' }, changes: '' },
  ],
  metadata: { number: 'SDP-7', state: 'final' },
};

describe('groups printed as tables', () => {
  it('is a setting of groups and global fields, carried through resolution', () => {
    expect(validateSchema(schema).issues).toEqual([]);
    expect(validateSchema([{ ...metadata, printAs: 'list' }]).issues).toHaveLength(1);
    const ref: FieldDef = { uid: 'addr', displayName: 'Address', type: 'global_field', globalFieldUid: 'address', printAs: 'table' };
    expect(validateSchema([ref], { globalFields: { address: { title: 'Address', schema: [{ uid: 'city', displayName: 'City', type: 'text' }] } } }).issues).toEqual([]);
    expect(resolveSchema([ref], { address: { title: 'Address', schema: [] } })[0]).toMatchObject({ type: 'group', printAs: 'table' });
  });

  it('say which fields fit in a cell, and which are left out', () => {
    const left: FieldDef[] = [];
    expect(tableCells(revisions.type === 'group' ? revisions.fields : [], left)).toEqual([
      { header: 'Revision', path: 'revision' }, { header: 'Date', path: 'date' },
      { header: 'Author › Name', path: 'author.name' }, { header: 'Author › Email', path: 'author.email' }, { header: 'Changes', path: 'changes' },
    ]);
    expect(left.map(f => f.uid)).toEqual(['diagram']);
  });

  it('print a list as a row per item, and a single group as names and values', () => {
    const tpl = defaultTemplate('Plan', 'title', schema);
    expect(validateTemplate(tpl, schema)).toMatchObject({ errors: [], warnings: [] });
    const tables = resolveDocument(tpl, schema, values, 'pdf').nodes.filter(n => n.kind === 'table');
    expect(tables).toEqual([
      {
        kind: 'table', header: ['Revision', 'Date', 'Author › Name', 'Author › Email', 'Changes'],
        rows: [['1.0', '2026-10-01', 'Ada', 'ada@example.com', 'First issue'], ['1.1', '2026-11-02', 'Grace', '', '']],
      },
      { kind: 'table', header: ['Field', 'Value'], rows: [['Document number', 'SDP-7'], ['Status', 'Final'], ['Owner', '—']], labelColumn: true },
    ]);
  });

  it('render a label table without a header row, each row named by its first cell', () => {
    const tpl = defaultTemplate('Plan', 'title', schema);
    const html = renderHtml(resolveDocument(tpl, schema, values, 'pdf'));
    expect(html).toContain('<table class="labels"><tbody><tr><th scope="row">Document number</th><td>SDP-7</td></tr>');
    expect(html).toContain('<thead><tr><th>Revision</th><th>Date</th>');
  });

  it('leave a group as it was without the setting, or when nothing fits in a cell', () => {
    const plain = defaultTemplate('Plan', 'title', [schema[0]!, { ...revisions, printAs: undefined } as FieldDef]);
    expect(plain.layout.some(b => b.type === 'table')).toBe(false);
    const pictures: FieldDef = { uid: 'gallery', displayName: 'Gallery', type: 'group', multiple: true, printAs: 'table', fields: [{ uid: 'img', displayName: 'Image', type: 'asset', options: { kind: 'image' } }] };
    expect(defaultTemplate('Plan', 'title', [schema[0]!, pictures]).layout.some(b => b.type === 'table')).toBe(false);
  });
});