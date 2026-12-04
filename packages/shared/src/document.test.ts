import { describe, expect, it } from 'vitest';
import { MAX_DOCUMENT_NODES, DocumentTooLargeError, resolveDocument } from './document';
import type { FieldDef } from './fields';
import { DEFAULT_PAGE, DEFAULT_THEME, defaultTemplate, validateTemplate, type TemplateBlock } from './templates';
import { renderHtml } from './renderHtml';

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'version', displayName: 'Version', type: 'text' },
  { uid: 'rating', displayName: 'Rating', type: 'select', options: { choices: [{ value: 'high', label: 'Highest' }] } },
  { uid: 'signed', displayName: 'Signed', type: 'boolean' },
  { uid: 'risks', displayName: 'Risks', type: 'text', multiple: true },
  { uid: 'events', displayName: 'Events', type: 'group', multiple: true, fields: [
    { uid: 'from', displayName: 'From', type: 'text' },
    { uid: 'to', displayName: 'To', type: 'text' },
    { uid: 'items', displayName: 'Items', type: 'group', multiple: true, fields: [{ uid: 'name', displayName: 'Name', type: 'text' }] },
  ] },
];

const values = {
  title: 'Apollo', version: '', rating: 'high', signed: true, risks: ['Scope', ''],
  events: [
    { from: 'User', to: 'System', items: [{ name: 'Log in' }, { name: '' }] },
    { from: 'Admin', to: 'User', items: [] },
  ],
};

const doc = (layout: TemplateBlock[], format: 'pdf' | 'docx' = 'pdf') =>
  resolveDocument({ layout, theme: DEFAULT_THEME, page: DEFAULT_PAGE }, schema, values, format).nodes;

describe('resolveDocument', () => {
  it('fills placeholders, with fallbacks, select labels and Yes/No', () => {
    expect(doc([{ type: 'text', text: 'Plan for {{title}}, version {{version|1.0}}. {{rating}}, signed: {{signed}}. {{missing|?}}' }])).toEqual([
      { kind: 'paragraph', style: 'body', text: 'Plan for Apollo, version 1.0. Highest, signed: Yes. ?' },
    ]);
  });

  it('leaves out empty text unless it has emptyText', () => {
    expect(doc([{ type: 'text', text: '{{version}}' }, { type: 'text', text: '{{version}}', emptyText: '—' }])).toEqual([
      { kind: 'paragraph', style: 'body', text: '—' },
    ]);
  });

  it('numbers headings in outline order, skipping unnumbered ones', () => {
    const nodes = doc([
      { type: 'heading', level: 1, text: 'Revision History' },
      { type: 'heading', level: 1, text: 'Intro', numbered: true },
      { type: 'heading', level: 2, text: 'A', numbered: true },
      { type: 'heading', level: 3, text: 'Note' },
      { type: 'heading', level: 2, text: 'B', numbered: true },
      { type: 'heading', level: 3, text: 'B1', numbered: true },
      { type: 'heading', level: 1, text: 'Events', numbered: true },
      { type: 'heading', level: 2, text: 'E1', numbered: true },
    ]);
    expect(nodes.map(n => n.kind === 'heading' && (n.number ?? '-'))).toEqual(['-', '1', '1.1', '-', '1.2', '1.2.1', '2', '2.1']);
  });

  it('numbers headings with their numbering settings, through repeats', () => {
    const nodes = doc([
      { type: 'heading', level: 1, text: 'Chapter 2', numbered: true, numbering: { hidden: true, start: '2' } },
      { type: 'repeat', path: 'events', alias: 'event', children: [
        { type: 'heading', level: 2, text: '{{event.from}}', numbered: true, numbering: { style: 'upper-alpha', format: 'Part #:' } },
      ] },
      { type: 'heading', level: 3, text: 'Notes', numbered: true, numbering: { style: 'lower-roman', levelOnly: true } },
      { type: 'heading', level: 2, text: 'Not numbered', numbering: { start: '9' } },
    ]);
    expect(nodes.map(n => n.kind === 'heading' && (n.number ?? '-'))).toEqual(['-', 'Part 2.A:', 'Part 2.B:', 'i', '-']);
  });

  it('repeats blocks per item, with aliases and 1-based positions at every level', () => {
    const nodes = doc([{
      type: 'repeat', path: 'events', alias: 'event', children: [
        { type: 'heading', level: 2, text: '{{event.from}} to {{event.to}}', numbered: true },
        { type: 'repeat', path: 'event.items', alias: 'item', children: [
          { type: 'if', path: 'item.name', children: [{ type: 'text', text: 'Use Case {{event.$index}}.{{item.$index}}: {{item.name}}' }] },
          { type: 'if', path: 'item.name', not: true, children: [{ type: 'text', text: 'Use Case {{event.$index}}.{{item.$index}}' }] },
        ] },
      ],
    }]);
    expect(nodes.map(n => ('text' in n ? n.text : n.kind))).toEqual([
      'User to System', 'Use Case 1.1: Log in', 'Use Case 1.2', 'Admin to User',
    ]);
  });

  it('builds lists and tables, skipping empty values', () => {
    expect(doc([
      { type: 'list', path: 'risks' },
      { type: 'table', columns: [{ header: 'From', text: '{{e.from}}' }, { header: '#', text: '{{e.$index}}' }], path: 'events', alias: 'e' },
      { type: 'table', columns: [{ header: 'Dimension', text: '' }, { header: 'Rating', text: '' }], rows: [['Scope', '{{rating}}'], ['Cost', '{{version}}']], emptyCell: '—' },
    ])).toEqual([
      { kind: 'list', ordered: false, items: ['Scope'] },
      { kind: 'table', header: ['From', '#'], rows: [['User', '1'], ['Admin', '2']] },
      { kind: 'table', header: ['Dimension', 'Rating'], rows: [['Scope', 'Highest'], ['Cost', '—']] },
    ]);
  });

  it('keeps blocks marked for the other format out', () => {
    expect(doc([{ type: 'toc', only: 'docx' }, { type: 'pageBreak' }], 'pdf')).toEqual([{ kind: 'pageBreak' }]);
    expect(doc([{ type: 'toc', only: 'docx' }], 'docx')).toEqual([{ kind: 'toc' }]);
  });

  it('draws the context diagram from the interactions', () => {
    const [node] = doc([{ type: 'diagram', kind: 'context', path: 'events', from: 'from', to: 'to', label: '{{title}}', caption: 'Figure 1' }]);
    expect(node).toMatchObject({ kind: 'image', width: 800, height: 460, caption: 'Figure 1' });
    expect(node!.kind === 'image' && node!.svg).toContain('>Admin</text>');
  });

  it('fills header and footer placeholders, keeping {{$page}} for the renderer', () => {
    const ir = resolveDocument({ layout: [], theme: DEFAULT_THEME, page: { ...DEFAULT_PAGE, header: { left: 'Plan for {{title}}', right: '{{$page}}' } } }, schema, values, 'pdf');
    expect(ir.page.header).toEqual({ left: 'Plan for Apollo', right: '{{$page}}' });
  });

  it('refuses to build an enormous document', () => {
    const many = { ...values, risks: Array.from({ length: 500 }, (_, i) => `r${i}`) };
    const layout: TemplateBlock[] = [{ type: 'repeat', path: 'risks', alias: 'a', children: [
      { type: 'repeat', path: 'risks', alias: 'b', children: [{ type: 'text', text: '{{a}}{{b}}' }] },
    ] }];
    expect(() => resolveDocument({ layout, theme: DEFAULT_THEME, page: DEFAULT_PAGE }, schema, many, 'pdf')).toThrow(DocumentTooLargeError);
    expect(MAX_DOCUMENT_NODES).toBeLessThan(500 * 500);
  });
});

describe('renderHtml', () => {
  it('escapes every value, so entry content cannot inject markup', () => {
    const evil = { ...values, title: '<script>alert(1)</script>', events: [{ from: '<img src=x onerror=alert(1)>', to: 'System', items: [] }] };
    const ir = resolveDocument({
      layout: [
        { type: 'heading', level: 1, text: '{{title}}' },
        { type: 'diagram', kind: 'context', path: 'events', from: 'from', to: 'to', label: '{{title}}' },
      ],
      theme: DEFAULT_THEME, page: DEFAULT_PAGE,
    }, schema, evil, 'pdf', '"></title><script>');
    const html = renderHtml(ir);
    expect(html).not.toMatch(/<script|<img/i);
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('prints a heading\'s number and text a single space apart', () => {
    const layout: TemplateBlock[] = [
      { type: 'toc' },
      { type: 'heading', level: 1, text: 'Scope', numbered: true },
      { type: 'heading', level: 2, text: '{{title}}', numbered: true, numbering: { format: 'Section #' } },
    ];
    const html = renderHtml(resolveDocument({ layout, theme: DEFAULT_THEME, page: DEFAULT_PAGE }, schema, values, 'pdf'));
    expect(html).toContain('<h1>1\u00a0Scope</h1>');
    expect(html).toContain('<h2>Section 1.1\u00a0Apollo</h2>');
    expect(html).toContain('<li class="toc-1">1\u00a0Scope</li>');
    const edit = renderHtml(resolveDocument({ layout, theme: DEFAULT_THEME, page: DEFAULT_PAGE }, schema, values, 'pdf', '', {}, {}, { edit: true }), { edit: true });
    expect(edit).toMatch(/<h2>Section 1\.1\u00a0<span class="field"[^>]*>Apollo<\/span><\/h2>/);
  });

  it('falls back to safe theme values', () => {
    const ir = resolveDocument({ layout: [], theme: { ...DEFAULT_THEME, color: 'red;}body{display:none', headingFont: 'x' as never }, page: DEFAULT_PAGE }, schema, values, 'pdf');
    const html = renderHtml(ir);
    expect(html).not.toContain('display:none');
    expect(html).toContain('#1E293B');
  });
});

describe('validateTemplate', () => {
  const def = (layout: unknown) => ({ layout, theme: DEFAULT_THEME, page: DEFAULT_PAGE });

  it('warns about paths that do not match the content type, without rejecting the template', () => {
    const r = validateTemplate(def([
      { type: 'text', text: '{{nope}} {{events.from}} {{title.x}}' },
      { type: 'repeat', path: 'events', alias: 'event', children: [{ type: 'text', text: '{{event.from}} {{event.$index}} {{event.zip}}' }] },
      { type: 'list', path: 'title' },
    ]), schema);
    expect(r.template).not.toBeNull();
    expect(r.warnings.map(w => [w.path, w.message])).toEqual([
      [[0], 'There\'s no field "nope"'],
      [[0], '"events" holds a list; repeat over it to reach its items'],
      [[0], '"title.x" goes inside a field that has no subfields'],
      [[1, 'children', 0], 'There\'s no field "zip" in "event.zip"'],
      [[2], '"Title" doesn\'t hold multiple values'],
    ]);
  });

  it('rejects malformed templates', () => {
    expect(validateTemplate(def([{ type: 'script', src: 'x' }]), schema).template).toBeNull();
    expect(validateTemplate(def([{ type: 'list', path: '$where' }]), schema).template).toBeNull();
    expect(validateTemplate({ ...def([]), theme: { ...DEFAULT_THEME, color: 'red' } }, schema).template).toBeNull();
    const both = validateTemplate(def([{ type: 'table', columns: [{ header: 'a', text: 'b' }], path: 'risks', rows: [['x']] }]), schema);
    expect(both.errors).toEqual([{ path: [0], message: 'A table takes its rows from a list or from fixed rows, not both' }]);
  });

  it('warns about a block type test without a block type, or with one the field doesn\'t have', () => {
    const withBlocks: FieldDef[] = [{ uid: 'parts', displayName: 'Parts', type: 'blocks', blocks: [
      { uid: 'quote', displayName: 'Quote', type: 'group', fields: [{ uid: 'text', displayName: 'Text', type: 'text' }] },
      { uid: 'list', displayName: 'List', type: 'group', fields: [{ uid: 'items', displayName: 'Items', type: 'text', multiple: true }] },
    ] }];
    const test = (equals?: string) => validateTemplate(def([{ type: 'repeat', path: 'parts', alias: 'part', children: [
      { type: 'if', path: 'part.$block', ...(equals !== undefined && { equals }), children: [{ type: 'text', text: '{{part.text}}' }] },
    ] }]), withBlocks);
    expect(test('quote').warnings).toEqual([]);
    expect(test().warnings).toEqual([{ path: [0, 'children', 0], message: 'A "$block" test needs Equals: the block type whose blocks it shows' }]);
    expect(test('lists').warnings).toEqual([{ path: [0, 'children', 0], message: '"lists" isn\'t a block type of "Parts"' }]);
  });

  it('checks heading numbering settings', () => {
    const heading = (level: number, numbering: unknown, numbered = true) => def([{ type: 'heading', level, text: 'X', numbered, numbering }]);
    expect(validateTemplate(heading(2, { style: 'upper-roman', format: 'Part #:', start: '2.1', hidden: false, levelOnly: false }), schema).errors).toEqual([]);
    expect(validateTemplate(heading(1, { format: 'Section' }), schema).errors.map(e => e.message)).toEqual(['Put # where the number goes, like Section #']);
    expect(validateTemplate(heading(1, { start: '2.a' }), schema).template).toBeNull();
    expect(validateTemplate(heading(1, { style: 'greek' }), schema).template).toBeNull();
    expect(validateTemplate(heading(1, { colour: 'red' }), schema).template).toBeNull();
    expect(validateTemplate(heading(2, { start: '1.2.3' }), schema).errors)
      .toEqual([{ path: [0], message: 'A level 2 heading\'s number has at most 2 parts, like 2.1' }]);
    expect(validateTemplate(heading(1, { start: '2' }, false), schema).warnings)
      .toEqual([{ path: [0], message: 'Numbering settings only apply to a numbered heading' }]);
  });
});

describe('defaultTemplate', () => {
  it('is valid for its schema and renders every field', () => {
    const tpl = defaultTemplate('Brief', 'title', schema);
    const r = validateTemplate(tpl, schema);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);

    const texts = resolveDocument(tpl, schema, values, 'pdf').nodes.map(n => ('text' in n ? n.text : 'items' in n ? n.items.join('|') : n.kind));
    expect(texts).toEqual([
      'Apollo', 'Brief', 'Version', '—', 'Rating', 'Highest', 'Signed', 'Yes', 'Risks', 'Scope',
      'Events', 'Events 1', 'From', 'User', 'To', 'System', 'Items', 'Items 1', 'Name', 'Log in', 'Items 2', 'Name', '—',
      'Events 2', 'From', 'Admin', 'To', 'User', 'Items',
    ]);
  });
});
