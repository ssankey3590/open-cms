import { describe, expect, it } from 'vitest';
import { resolveDocument } from './document';
import { checkDocxTags, docxData, docxGuide } from './docxTemplates';
import { buildEntryValidator, entryErrors, initialValues } from './entries';
import { validateSchema, type FieldDef } from './fields';
import { diffSchemas } from './schemaDiff';
import { conformTable, isTableEmpty, parseDelimited, tableFromGrid, TABLE_LIMITS } from './tables';
import { DEFAULT_PAGE, DEFAULT_THEME, defaultTemplate, validateTemplate, type TemplateBlock } from './templates';
import { generateTypes } from './typegen';

const free: FieldDef = { uid: 'budget', displayName: 'Budget', type: 'table' };
const fixed: FieldDef = { uid: 'prices', displayName: 'Prices', type: 'table', options: { columns: ['Item', 'Price'], maxRows: 3 } };
const schema: FieldDef[] = [{ uid: 'title', displayName: 'Title', type: 'text', required: true }, free, fixed];

describe('table fields in a schema', () => {
  it('take optional fixed columns and a row limit', () => {
    expect(validateSchema(schema).issues).toEqual([]);
  });

  it('refuse multiple, duplicate or empty columns, and limits out of range', () => {
    const { issues } = validateSchema([
      { ...free, multiple: true },
      { uid: 'a', displayName: 'A', type: 'table', options: { columns: ['Name', 'name'] } },
      { uid: 'b', displayName: 'B', type: 'table', options: { columns: [' '] } },
      { uid: 'c', displayName: 'C', type: 'table', options: { maxRows: TABLE_LIMITS.maxRows + 1 } },
    ]);
    expect(issues.map(i => i.path.join('.'))).toEqual(['2.options.columns.0', '3.options.maxRows']);
    const semantic = validateSchema([{ ...free, multiple: true }, { uid: 'a', displayName: 'A', type: 'table', options: { columns: ['Name', 'name'] } }]).issues;
    expect(semantic).toEqual([
      { path: [0, 'multiple'], message: expect.stringContaining('one table') },
      { path: [1, 'options', 'columns', 1], message: '"name" is listed twice' },
    ]);
  });

  it('flag changed columns and a lower row limit as breaking', () => {
    const changes = diffSchemas([fixed], [{ ...fixed, options: { columns: ['Item', 'Cost'], maxRows: 2 } }]);
    expect(changes.map(c => c.breaking)).toEqual([true, true]);
    expect(changes[1]!.message).toMatch(/^Columns are now Item, Cost/);
  });
});

describe('table values', () => {
  const draft = buildEntryValidator(schema, {}, { partial: true });
  const full = buildEntryValidator(schema);

  it('start empty and accept null', () => {
    expect(initialValues(schema)).toEqual({ title: '', budget: null, prices: null });
    expect(full.parse({ title: 'x', budget: null })).toEqual({ title: 'x', budget: null, prices: null });
  });

  it('pad short rows and turn numbers into text', () => {
    const r = draft.parse({ budget: { header: ['A', 'B'], rows: [['1'], [2, true], [null, 'x']] } });
    expect(r.budget).toEqual({ header: ['A', 'B'], rows: [['1', ''], ['2', 'true'], ['', 'x']] });
  });

  it('refuse rows longer than the header, objects in cells and too many rows', () => {
    const r = draft.safeParse({ budget: { header: ['A'], rows: [['1', '2'], [{}]] }, prices: { header: ['Item', 'Price'], rows: [[], [], [], []] } });
    expect(r.success).toBe(false);
    expect(entryErrors(r.error!)).toEqual({
      'budget.rows.0': 'Row 1 has more cells than the table has columns',
      'budget.rows.1.0': 'Cells hold text',
      prices: 'At most 3 rows',
    });
    expect(draft.safeParse({ budget: 'a,b' }).success).toBe(false);
  });

  it('need the fixed columns before review, but not in drafts', () => {
    const old = { header: ['Item', 'Cost'], rows: [['Tea', '2']] };
    expect(draft.safeParse({ prices: old }).success).toBe(true);
    const r = full.safeParse({ title: 'x', prices: old });
    expect(entryErrors(r.error!)).toEqual({ prices: 'The columns must be: Item, Price' });
  });

  it('count as empty without a filled-in cell, for required fields', () => {
    const required = buildEntryValidator([{ ...free, required: true }]);
    expect(entryErrors(required.safeParse({ budget: { header: ['A'], rows: [['  ']] } }).error!)).toEqual({ budget: 'Add at least one row' });
    expect(required.safeParse({ budget: { header: ['A'], rows: [['x']] } }).success).toBe(true);
    expect(isTableEmpty({ header: ['A'], rows: [] })).toBe(true);
  });
});

describe('spreadsheet data', () => {
  it('parses CSV with quotes, line breaks and the delimiter guessed', () => {
    expect(parseDelimited('﻿Name,Note\r\n"Smith, J","said ""hi""\nthen left"\n')).toEqual([['Name', 'Note'], ['Smith, J', 'said "hi"\nthen left']]);
    expect(parseDelimited('a;b\n1;2')).toEqual([['a', 'b'], ['1', '2']]);
    expect(parseDelimited('a\tb\n1\t2\n')).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('becomes a table without blank rows and trailing blank columns', () => {
    const { table } = tableFromGrid([['Item', 'Price', '', ''], ['', '', ''], ['Tea', '2'], ['Cake']]);
    expect(table).toEqual({ header: ['Item', 'Price'], rows: [['Tea', '2'], ['Cake', '']] });
    expect(tableFromGrid([['1', '2']], { headerRow: false }).table).toEqual({ header: ['Column 1', 'Column 2'], rows: [['1', '2']] });
    expect(tableFromGrid([['', ''], []]).table).toBeNull();
  });

  it('fits fixed columns by name, or in order when no name matches', () => {
    expect(tableFromGrid([['price', 'Other', 'ITEM'], ['2', 'x', 'Tea']], { columns: ['Item', 'Price'] }).table)
      .toEqual({ header: ['Item', 'Price'], rows: [['Tea', '2']] });
    expect(conformTable({ header: ['A', 'B', 'C'], rows: [['1', '2', '3']] }, ['Item', 'Price'])).toEqual({ header: ['Item', 'Price'], rows: [['1', '2']] });
  });

  it('reports what doesn’t fit', () => {
    const grid = [Array.from({ length: 35 }, (_, i) => `c${i}`), ...Array.from({ length: 5 }, () => Array.from({ length: 35 }, () => 'x'))];
    const { table, truncated } = tableFromGrid(grid, { maxRows: 3 });
    expect(table!.header).toHaveLength(TABLE_LIMITS.maxColumns);
    expect(table!.rows).toHaveLength(3);
    expect(truncated).toEqual({ rows: 2, columns: 5 });
  });
});

describe('tables in documents', () => {
  const values = { title: 'Plan', budget: { header: ['Item', 'Cost'], rows: [['Rent', '1200'], ['', ''], ['Food', '']] }, prices: null };
  const tpl = (layout: TemplateBlock[]) => ({ layout, theme: DEFAULT_THEME, page: DEFAULT_PAGE });

  it('print through a table field block, leaving out blank rows', () => {
    const doc = resolveDocument(tpl([{ type: 'tableField', path: 'budget', emptyCell: '—' }, { type: 'tableField', path: 'prices', emptyText: 'No prices' }]), schema, values, 'pdf');
    expect(doc.nodes).toEqual([
      { kind: 'table', header: ['Item', 'Cost'], rows: [['Rent', '1200'], ['Food', '—']] },
      { kind: 'paragraph', style: 'body', text: 'No prices' },
    ]);
  });

  it('are in the default template, and warn when used as a placeholder', () => {
    expect(defaultTemplate('Plan', 'title', schema).layout).toContainEqual({ type: 'tableField', path: 'budget', emptyText: '—' });
    const { warnings } = validateTemplate(tpl([{ type: 'text', text: '{{budget}}' }, { type: 'tableField', path: 'title' }]), schema);
    expect(warnings.map(w => w.message)).toEqual([
      '{{budget}} is a table, which prints nothing here: use a "Table field" block',
      '"Title" isn\'t a table field',
    ]);
  });

  it('fill Word templates row by row', () => {
    const data = docxData(schema, values, {}, { title: 'Plan', locale: 'en-us', date: '2026-10-30' });
    expect(data.budget).toEqual({
      header: ['Item', 'Cost'],
      rows: [{ cells: ['Rent', '1200'], c1: 'Rent', c2: '1200' }, { cells: ['Food', ''], c1: 'Food', c2: '' }],
    });
    expect(data.prices).toBeNull();
    const lines = docxGuide('Plan', schema).map(l => l.text);
    expect(lines).toEqual(expect.arrayContaining(['{{#budget.rows}}', '{{#cells}}{{.}} | {{/cells}}', 'Item | Price', '{{c1}} | {{c2}}']));
    const tag = (t: string, children: { tag: string; loop: boolean; children: never[] }[] = [], loop = true) => ({ tag: t, loop, children });
    const warnings = checkDocxTags([
      tag('budget.rows', [tag('c1', [], false), tag('cells', [tag('.', [], false)] as never)] as never),
      tag('budget.header', [tag('.', [], false)] as never),
      tag('c1', [], false),
    ], schema);
    expect(warnings.map(w => w.message)).toEqual(["{{c1}} doesn't match a field"]);
  });
});

describe('typegen', () => {
  it('declares tables', () => {
    const out = generateTypes({ project: 'P', contentTypes: [{ uid: 'plan', title: 'Plan', schema }], globalFields: [], locales: [] });
    expect(out).toContain('export interface Table {');
    expect(out).toContain('  budget?: Table | null;');
  });
});