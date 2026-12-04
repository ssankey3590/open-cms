// The document editor's view: edit mode IR (where each part comes from), its HTML, and
// the entry paths the panel edits.
import { describe, expect, it } from 'vitest';
import { documentPaths, resolveDocument } from './document';
import type { FieldDef } from './fields';
import { renderHtml } from './renderHtml';
import { DEFAULT_PAGE, DEFAULT_THEME, defaultTemplate, type TemplateBlock } from './templates';
import { setValueAt, targetAt, valueAt } from './valuePaths';

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'version', displayName: 'Version', type: 'text' },
  { uid: 'status', displayName: 'Status', type: 'select', options: { choices: [{ value: 'ok', label: 'Approved' }] } },
  { uid: 'notes', displayName: 'Notes', type: 'rich_text' },
  { uid: 'tags', displayName: 'Tags', type: 'text', multiple: true },
  { uid: 'owner', displayName: 'Owner', type: 'group', fields: [{ uid: 'name', displayName: 'Name', type: 'text' }] },
  { uid: 'contacts', displayName: 'Contacts', type: 'group', multiple: true, fields: [
    { uid: 'name', displayName: 'Name', type: 'text' },
    { uid: 'email', displayName: 'Email', type: 'text' },
  ] },
  { uid: 'parts', displayName: 'Parts', type: 'blocks', blocks: [
    { uid: 'quote', displayName: 'Quote', type: 'group', fields: [{ uid: 'text', displayName: 'Text', type: 'multiline' }] },
  ] },
];

const values = {
  title: 'Apollo', version: '', status: '', notes: null, tags: ['a', 'b'], owner: { name: 'Ada' },
  contacts: [{ name: 'Bo', email: '' }, { name: 'Cy', email: 'cy@example.com' }],
  parts: [{ _block: 'quote', text: 'Hi' }],
};

const ir = (layout: TemplateBlock[], edit = true) =>
  resolveDocument({ layout, theme: DEFAULT_THEME, page: DEFAULT_PAGE }, schema, values, 'pdf', 'Apollo', {}, {}, { edit });

describe('edit mode', () => {
  it('splits texts into literal text and field values, with empty fields named', () => {
    expect(ir([{ type: 'text', text: 'Plan {{title}} v{{version|1.0}} by {{owner.name}}' }]).nodes).toEqual([{
      kind: 'paragraph', style: 'body', text: 'Plan Apollo v1.0 by Ada', parts: [
        { text: 'Plan ' }, { text: 'Apollo', path: 'title', label: 'Title' }, { text: ' v' },
        { text: '1.0', path: 'version', label: 'Version', empty: true }, { text: ' by ' }, { text: 'Ada', path: 'owner.name', label: 'Name' },
      ],
    }]);
    // A text with only empty fields stays, so they can be filled in (instead of its emptyText).
    expect(ir([{ type: 'text', text: '{{version}}', emptyText: '—' }]).nodes).toEqual([
      { kind: 'paragraph', style: 'body', text: '', parts: [{ text: '', path: 'version', label: 'Version', empty: true }] },
    ]);
  });

  it('gives repeated items their own paths, and a place to add one after them', () => {
    const nodes = ir([{ type: 'repeat', path: 'contacts', alias: 'c', children: [{ type: 'text', text: '{{c.$index}}. {{c.name}} {{c.email}}' }] }]).nodes;
    expect(nodes.map(n => (n.kind === 'paragraph' ? n.parts!.filter(p => p.path).map(p => p.path) : n))).toEqual([
      ['contacts.0.name', 'contacts.0.email'],
      ['contacts.1.name', 'contacts.1.email'],
      { kind: 'slot', path: 'contacts', text: 'Contacts', add: true },
    ]);
  });

  it('marks list tables row by row and cell by cell', () => {
    const [table] = ir([{ type: 'table', path: 'contacts', alias: 'r', columns: [{ header: 'Name', text: '{{r.name}}' }, { header: 'Email', text: '{{r.email}}' }], emptyCell: '—' }]).nodes;
    expect(table).toMatchObject({
      kind: 'table', source: 'contacts', rowSources: ['contacts.0', 'contacts.1'], rows: [['Bo', '—'], ['Cy', 'cy@example.com']],
    });
    expect(table!.kind === 'table' && table!.cells![0]![1]).toEqual([{ text: '', path: 'contacts.0.email', label: 'Email', empty: true }, { text: '—' }]);
  });

  it('shows empty fields and hidden sections as slots', () => {
    expect(ir([
      { type: 'richText', path: 'notes', emptyText: '—' },
      { type: 'if', path: 'version', children: [{ type: 'text', text: 'v{{version}}' }] },
      { type: 'if', path: 'status', equals: 'ok', children: [{ type: 'text', text: 'Approved' }] },
      { type: 'if', path: 'version', not: true, children: [{ type: 'text', text: 'Draft' }] },
      { type: 'repeat', path: 'parts', alias: 'p', children: [{ type: 'if', path: 'p.$block', equals: 'other', children: [] }] },
    ]).nodes).toEqual([
      { kind: 'slot', path: 'notes', text: 'Notes' },
      { kind: 'slot', path: 'version', text: 'Version' },
      { kind: 'slot', path: 'status', text: 'Shown when Status is Approved' },
      { kind: 'paragraph', style: 'body', text: 'Draft' },
      { kind: 'slot', path: 'parts', text: 'Parts', add: true },   // not one per block for its $block test
    ]);
  });

  it('shows a page only its own section type\'s fields, so every part opens in the panel', () => {
    const rich = (uid: string, displayName: string): FieldDef => ({ uid, displayName, type: 'rich_text' });
    const paged: FieldDef[] = [
      { uid: 'title', displayName: 'Title', type: 'text', required: true },
      { uid: 'pages', displayName: 'Pages', type: 'blocks', blocks: [
        { uid: 'text', displayName: 'Text', type: 'group', fields: [{ uid: 'title', displayName: 'Page title', type: 'text' }, rich('body', 'Body')] },
        { uid: 'code', displayName: 'Code sample', type: 'group', fields: [{ uid: 'title', displayName: 'Page title', type: 'text' }, rich('code', 'Code')] },
      ] },
    ];
    const pages = { title: 'SDD', pages: [{ _block: 'text', title: 'Introduction', body: null }, { _block: 'code', title: 'Sample', code: null }] };
    // A template that shows both section types' fields for every page, as one written by
    // hand might (no `if` on item.$block).
    const layout: TemplateBlock[] = [{ type: 'repeat', path: 'pages', alias: 'item', children: [
      { type: 'heading', level: 2, text: '{{item.title}}' },
      { type: 'richText', path: 'item.body' },
      { type: 'richText', path: 'item.code' },
    ] }];
    const doc = (edit: boolean) => resolveDocument({ layout, theme: DEFAULT_THEME, page: DEFAULT_PAGE }, paged, pages, 'pdf', 'SDD', {}, {}, { edit });

    const slots = doc(true).nodes.filter(n => n.kind === 'slot').map(n => n.kind === 'slot' && [n.path, n.text]);
    expect(slots).toEqual([['pages.0.body', 'Body'], ['pages.1.code', 'Code'], ['pages', 'Pages']]);
    for (const path of documentPaths(doc(true))) expect(targetAt(paged, pages, path), path).not.toBeNull();
    // Exports print nothing for a field the page's section type doesn't have, as before.
    expect(doc(false).nodes).toEqual([
      { kind: 'heading', level: 2, text: 'Introduction' },
      { kind: 'heading', level: 2, text: 'Sample' },
    ]);
  });

  it('is off unless asked for, so exports are unchanged', () => {
    const layout = defaultTemplate('Plan', 'title', schema).layout;
    const plain = ir(layout, false);
    expect(JSON.stringify(plain)).not.toMatch(/"(parts|source|slot|rowSources|cells)"/);
    expect(renderHtml(plain)).toBe(renderHtml(resolveDocument({ layout, theme: DEFAULT_THEME, page: DEFAULT_PAGE }, schema, values, 'pdf', 'Apollo')));
    // An edit mode IR rendered without `edit` shows no editor marks either.
    expect(renderHtml(ir(layout))).not.toMatch(/data-path|class="slot|class="sheet/);
  });

  it('reaches every field of the default template', () => {
    expect([...documentPaths(ir(defaultTemplate('Plan', 'title', schema).layout))].sort()).toEqual(expect.arrayContaining([
      'title', 'version', 'status', 'notes', 'tags', 'owner.name', 'contacts', 'contacts.0.name', 'contacts.1.email', 'parts', 'parts.0.text',
    ]));
  });
});

describe('renderHtml in edit mode', () => {
  it('marks fields with their paths, escaped, and makes them focusable', () => {
    const html = renderHtml(ir([{ type: 'text', text: 'By {{owner.name}}: {{version}}' }]), { edit: true });
    expect(html).toContain('By <span class="field" data-path="owner.name" tabindex="0">Ada</span>: <span class="field empty" data-path="version" tabindex="0">Version</span>');
    const evil = resolveDocument({ layout: [{ type: 'text', text: '{{title}}' }], theme: DEFAULT_THEME, page: DEFAULT_PAGE }, schema, { title: '<img src=x onerror=alert(1)>' }, 'pdf', '', {}, {}, { edit: true });
    expect(renderHtml(evil, { edit: true })).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('lays the document out on a sheet per explicit page, with the header and footer on each', () => {
    const doc = resolveDocument({
      layout: [
        { type: 'cover', children: [{ type: 'text', text: 'Cover' }] },
        { type: 'text', text: 'One' }, { type: 'pageBreak' }, { type: 'text', text: 'Two' },
        { type: 'heading', level: 2, text: 'Three', pageBreakBefore: true },
      ],
      theme: DEFAULT_THEME, page: { ...DEFAULT_PAGE, footer: { left: '{{title}}', right: 'Page {{$page}}' } },
    }, schema, values, 'pdf', 'Apollo', {}, {}, { edit: true });
    const html = renderHtml(doc, { edit: true });
    expect(html.match(/<section class="sheet"/g)).toHaveLength(4);
    expect(html).toContain('<div class="sheet-footer"><span>Apollo</span><span>Page 4</span></div>');
    expect(html).not.toContain('class="page-break"');
  });
});

// The document view's print view: the export's own IR on the same page sheets.
describe('renderHtml on sheets, without edit mode', () => {
  const layout: TemplateBlock[] = [
    { type: 'text', text: 'Plan {{title}} v{{version|1.0}}' },
    { type: 'repeat', path: 'contacts', alias: 'c', children: [{ type: 'text', text: '{{c.name}} {{c.email}}' }] },
    { type: 'pageBreak' },
    { type: 'richText', path: 'notes', emptyText: '—' },
  ];
  const doc = resolveDocument({ layout, theme: DEFAULT_THEME, page: { ...DEFAULT_PAGE, footer: { left: '{{title}}', right: 'Page {{$page}}' } } }, schema, values, 'pdf', 'Apollo');

  it('shows the pages with their header and footer, and nothing to click or fill in', () => {
    const html = renderHtml(doc, { sheets: true });
    expect(html.match(/<section class="sheet"/g)).toHaveLength(2);
    expect(html).toContain('<div class="sheet-footer"><span>Apollo</span><span>Page 2</span></div>');
    expect(html).toContain('<p>Plan Apollo v1.0</p>');
    expect(html).not.toMatch(/data-path|tabindex|class="slot|class="field|class="page-break"|\[data-path\]|\.slot/);
  });

  it('holds exactly what the export prints, page by page', () => {
    const body = (html: string) => html.split('<body>')[1]!.split('</body>')[0]!;
    const onSheets = body(renderHtml(doc, { sheets: true }))
      .replace(/<div class="sheet-(header|footer)">.*?<\/div>/g, '').replace(/<\/?section[^>]*>/g, '').replace(/\s*\n\s*/g, '');
    const exported = body(renderHtml(doc)).replace('<div class="page-break"></div>', '').replace(/\s*\n\s*/g, '');
    expect(onSheets).toBe(exported);
  });

  it('leaves the export unchanged when not asked for', () => {
    expect(renderHtml(doc)).not.toMatch(/class="sheet/);
  });
});

describe('entry paths', () => {
  it('lead to a field, or to an item of a list of groups or blocks, with the way there', () => {
    expect(targetAt(schema, values, 'contacts.1.email')).toEqual({
      target: { kind: 'field', path: 'contacts.1.email', field: expect.objectContaining({ uid: 'email' }), parentPath: 'contacts.1' },
      crumbs: [{ label: 'Contacts', path: 'contacts' }, { label: 'Item 2', path: 'contacts.1' }, { label: 'Email', path: 'contacts.1.email' }],
    });
    expect(targetAt(schema, values, 'parts.0')).toMatchObject({ target: { kind: 'item', index: 0 }, crumbs: [{ label: 'Parts' }, { label: 'Quote 1', path: 'parts.0' }] });
    expect(targetAt(schema, values, 'owner.name')?.target).toMatchObject({ kind: 'field', parentPath: 'owner' });
    expect(targetAt(schema, values, 'tags.1')?.target).toMatchObject({ kind: 'field', path: 'tags' });
    expect(targetAt(schema, values, 'contacts.5.name')).toBeNull();
    expect(targetAt(schema, values, 'nope')).toBeNull();
    expect(targetAt(schema, values, 'title.x')).toBeNull();
  });

  it('read and set values, copying what they change', () => {
    expect(valueAt(values, 'contacts.1.email')).toBe('cy@example.com');
    const next = setValueAt(values, 'contacts.0.email', 'bo@example.com');
    expect(valueAt(next, 'contacts.0.email')).toBe('bo@example.com');
    expect(values.contacts[0]!.email).toBe('');
    expect(next.contacts).not.toBe(values.contacts);
    expect(next.parts).toBe(values.parts);
    expect(setValueAt({}, 'owner.name', 'Ed')).toEqual({ owner: { name: 'Ed' } });
  });
});