// Markdown text fields in documents, Word and Markdown templates, and spreadsheets: printed
// formatted where a template prints formatted text, as plain text everywhere else.
import { describe, expect, it } from 'vitest';
import { resolveDocument } from './document';
import { docxData } from './docxTemplates';
import { entriesToTable } from './entrySpreadsheet';
import type { FieldDef } from './fields';
import { MarkdownMedia, markdownData, printMarkdownTag, renderMarkdown } from './markdown';
import { renderHtml } from './renderHtml';
import { DEFAULT_PAGE, DEFAULT_THEME, defaultTemplate, validateTemplate, type TemplateBlock } from './templates';

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'tagline', displayName: 'Tagline', type: 'text', options: { markdown: true } },
  { uid: 'summary', displayName: 'Summary', type: 'multiline', options: { markdown: true } },
  { uid: 'plain', displayName: 'Plain', type: 'multiline' },
  { uid: 'pages', displayName: 'Pages', type: 'blocks', blocks: [
    { uid: 'note', displayName: 'Note', type: 'group', fields: [{ uid: 'text', displayName: 'Text', type: 'multiline', options: { markdown: true } }] },
  ] },
];
const values = {
  title: 'Apollo', tagline: 'The *first* one', summary: 'We **must** ship.\n\n- Tea\n- Cake', plain: 'Keep **this**',
  pages: [{ _block: 'note', text: '> Quoted' }],
};
const template = (layout: TemplateBlock[]) => ({ layout, theme: DEFAULT_THEME, page: DEFAULT_PAGE });
const nodes = (layout: TemplateBlock[]) => resolveDocument(template(layout), schema, values, 'pdf', 'Apollo').nodes;

describe('Markdown fields in documents', () => {
  it('print formatted in a formatted text block', () => {
    expect(nodes([{ type: 'richText', path: 'summary' }, { type: 'richText', path: 'tagline' }])).toEqual([
      { kind: 'rich', blocks: [
        { type: 'paragraph', runs: [{ text: 'We ' }, { text: 'must', bold: true }, { text: ' ship.' }] },
        { type: 'list', ordered: false, start: 1, items: [[{ type: 'paragraph', runs: [{ text: 'Tea' }] }], [{ type: 'paragraph', runs: [{ text: 'Cake' }] }]] },
      ] },
      { kind: 'rich', blocks: [{ type: 'paragraph', runs: [{ text: 'The ' }, { text: 'first', italic: true }, { text: ' one' }] }] },
    ]);
  });

  it('print as plain text in a placeholder, without their Markdown', () => {
    expect(nodes([{ type: 'heading', level: 2, text: '{{tagline}}' }, { type: 'text', text: '{{summary}}' }])).toEqual([
      { kind: 'heading', level: 2, text: 'The first one' },
      { kind: 'paragraph', style: 'body', text: 'We must ship.\nTea\nCake' },
    ]);
  });

  it('leave text that isn\'t Markdown as it is, and an empty one to emptyText', () => {
    expect(nodes([{ type: 'text', text: '{{plain}}' }])).toEqual([{ kind: 'paragraph', style: 'body', text: 'Keep **this**' }]);
    expect(resolveDocument(template([{ type: 'richText', path: 'summary', emptyText: '—' }]), schema, { summary: '  ' }, 'pdf').nodes)
      .toEqual([{ kind: 'paragraph', style: 'body', text: '—' }]);
  });

  it('print in list items and blocks too, and show where they come from in the document view', () => {
    const layout: TemplateBlock[] = [{ type: 'repeat', path: 'pages', alias: 'p', children: [{ type: 'richText', path: 'p.text' }] }];
    expect(resolveDocument(template(layout), schema, values, 'pdf', '', {}, {}, { edit: true }).nodes).toEqual([
      { kind: 'rich', source: 'pages.0.text', blocks: [{ type: 'quote', blocks: [{ type: 'paragraph', runs: [{ text: 'Quoted' }] }] }] },
      { kind: 'slot', path: 'pages', text: 'Pages', add: true },
    ]);
  });

  it('never print HTML in them as markup', () => {
    const html = renderHtml(resolveDocument(template([{ type: 'richText', path: 'summary' }]), schema, { summary: '<img src=x onerror=alert(1)> **b**' }, 'pdf'));
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt; <strong>b</strong>');
  });

  it('are printed formatted by the default template, which validates', () => {
    const def = defaultTemplate('Plan', 'title', schema);
    expect(validateTemplate(def, schema).warnings).toEqual([]);
    const html = renderHtml(resolveDocument(def, schema, values, 'pdf', 'Apollo'));
    expect(html).toContain('<p>We <strong>must</strong> ship.</p>');
    expect(html).toContain('<p>The <em>first</em> one</p>');
    expect(html).toContain('<p>Keep **this**</p>');
    expect(html).toContain('<blockquote><p>Quoted</p></blockquote>');
  });

  it('are printed formatted on a flexible document\'s pages too', () => {
    const flexible: FieldDef[] = [
      { uid: 'title', displayName: 'Title', type: 'text', required: true },
      { uid: 'pages', displayName: 'Pages', type: 'blocks', library: true, blocks: [
        { uid: 'intro', displayName: 'Intro', type: 'group', fields: [
          { uid: 'lead', displayName: 'Lead', type: 'text', options: { markdown: true } },
          { uid: 'body', displayName: 'Body', type: 'multiline', options: { markdown: true } },
        ] },
      ] },
    ];
    const html = renderHtml(resolveDocument(defaultTemplate('Plan', 'title', flexible), flexible,
      { title: 'A', pages: [{ _block: 'intro', lead: '*Now*', body: '**Go**' }] }, 'pdf'));
    expect(html).toContain('<p class="label">Lead</p>');
    expect(html).toContain('<p><em>Now</em></p>');
    expect(html).toContain('<p><strong>Go</strong></p>');
  });

  it('can be named by a formatted text block, unlike other text', () => {
    const warnings = validateTemplate(template([{ type: 'richText', path: 'summary' }, { type: 'richText', path: 'plain' }]), schema).warnings;
    expect(warnings).toEqual([{ path: [1], message: '"Plain" isn\'t a rich text or Markdown field' }]);
  });

  it('keep their formatting in Markdown exports', () => {
    const ir = resolveDocument(template([{ type: 'richText', path: 'summary' }]), schema, values, 'md');
    expect(renderMarkdown(ir, new MarkdownMedia('A_images'))).toBe('We **must** ship.\n\n- Tea\n- Cake\n');
  });
});

describe('Markdown fields in Word and Markdown templates', () => {
  const system = { title: 'Apollo', locale: 'en-us', date: '2026-12-02' };

  it('fill Word placeholders with plain text', () => {
    expect(docxData(schema, values, {}, system)).toMatchObject({ tagline: 'The first one', summary: 'We must ship.\nTea\nCake', plain: 'Keep **this**' });
  });

  it('fill Markdown placeholders with their Markdown, written again so only what documents print gets through', () => {
    const data = markdownData(schema, { ...values, summary: 'We **must** <b>x</b>' }, {}, system, {}, new MarkdownMedia('A_images'));
    expect(printMarkdownTag(data.summary)).toBe('We **must** \\<b\\>x\\</b\\>');
    expect(printMarkdownTag(data.tagline)).toBe('The *first* one');
    expect(printMarkdownTag(data.plain)).toBe('Keep \\*\\*this\\*\\*');
  });
});

describe('Markdown fields in entry spreadsheets', () => {
  it('are written as plain text, like rich text', () => {
    const entry = { id: '0123456789abcdef01234567', fields: values, workflowStage: 'draft' as const, publishedIn: [], updatedAt: '2026-12-02T00:00:00.000Z' };
    expect(entriesToTable(schema, [entry], ['tagline', 'summary', 'plain']).rows).toEqual([['The first one', 'We must ship.\nTea\nCake', 'Keep **this**']]);
  });
});
