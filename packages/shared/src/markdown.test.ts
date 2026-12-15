import MarkdownIt from 'markdown-it';
import { describe, expect, it } from 'vitest';
import type { DocumentIR, DocNode } from './document';
import type { FieldDef } from './fields';
import {
  MarkdownMedia,
  MarkdownText,
  escapeMarkdown,
  markdownData,
  markdownExportNames,
  markdownStarter,
  markdownTemplateTags,
  printMarkdownTag,
  renderMarkdown,
  standaloneTags,
} from './markdown';
import { OUTPUT_FORMAT_EXTENSIONS, templateFormats } from './templates';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const JPEG = 'data:image/jpeg;base64,/9j/4AAQ';
const DIAGRAM_ID = 'a'.repeat(64);
const ASSET_ID = '6b0f1e2e4612283c9372479f';

const ir = (nodes: DocNode[]): DocumentIR => ({
  title: 'T',
  theme: {} as DocumentIR['theme'],
  page: {} as DocumentIR['page'],
  nodes,
});
const md = (nodes: DocNode[], media = new MarkdownMedia('T_images')) => renderMarkdown(ir(nodes), media);

describe('templateFormats', () => {
  it('lets designed templates make every format, file templates their own', () => {
    expect(templateFormats(undefined)).toEqual(['pdf', 'docx', 'md']);
    expect(templateFormats('blocks')).toEqual(['pdf', 'docx', 'md']);
    expect(templateFormats('docx')).toEqual(['docx']);
    expect(templateFormats('markdown')).toEqual(['md']);
  });

  it('saves Markdown exports as zip files', () => {
    expect(OUTPUT_FORMAT_EXTENSIONS).toEqual({ pdf: 'pdf', docx: 'docx', md: 'zip' });
  });
});

describe('markdownExportNames', () => {
  it('names the Markdown file and its images folder after the entry, safely', () => {
    expect(markdownExportNames('Harbor opens')).toEqual({ file: 'Harbor opens.md', folder: 'Harbor opens_images' });
    expect(markdownExportNames('Launch *now* <b>today</b>')).toEqual({ file: 'Launch _now_ _b_today_b_.md', folder: 'Launch _now_ _b_today_b__images' });
    expect(markdownExportNames('  ')).toEqual({ file: 'Untitled.md', folder: 'Untitled_images' });
  });
});

describe('escapeMarkdown', () => {
  it('keeps text as it was typed, with no escape characters', () => {
    expect(escapeMarkdown('this process_name_type.c')).toBe('this process_name_type.c');
    expect(escapeMarkdown('Launch *now* <b>today</b> [x](y) `c` ~s~ a|b _u_ \\ R&D &amp;')).toBe('Launch *now* <b>today</b> [x](y) `c` ~s~ a|b _u_ \\ R&D &amp;');
    expect(escapeMarkdown('# Not a heading')).toBe('# Not a heading');
    expect(escapeMarkdown('1. Not a list')).toBe('1. Not a list');
  });

  it('writes a line break as a hard break, with no backslash', () => {
    expect(escapeMarkdown('Line one\n# two')).toBe('Line one  \n# two');
    expect(escapeMarkdown('Line one\r\nLine two')).toBe('Line one  \nLine two');
  });

  it('keeps blank lines as one blank line between paragraphs', () => {
    expect(escapeMarkdown('Paragraph one.\n\nParagraph two.\nWith a second line.'))
      .toBe('Paragraph one.\n\nParagraph two.  \nWith a second line.');
    expect(escapeMarkdown('One.\r\n\r\n \n\nTwo.')).toBe('One.\n\nTwo.');
  });
});

describe('renderMarkdown', () => {
  it('writes headings, paragraphs in their styles, and lists', () => {
    expect(md([
      { kind: 'heading', level: 1, text: 'Harbor *opens*' },
      { kind: 'paragraph', style: 'muted', text: 'Page' },
      { kind: 'heading', level: 2, number: '1.2', text: 'Numbered' },
      { kind: 'paragraph', style: 'body', text: 'Line one\nLine two' },
      { kind: 'paragraph', style: 'label', text: 'Label' },
      { kind: 'paragraph', style: 'bullet', text: 'Point' },
      { kind: 'paragraph', style: 'code', text: 'x = `1`' },
      { kind: 'list', ordered: false, items: ['a', 'b\nc'] },
      { kind: 'list', ordered: true, items: ['one', 'two'] },
    ])).toBe([
      '# Harbor *opens*',
      '*Page*',
      '## 1.2 Numbered',
      'Line one  \nLine two',
      '**Label**',
      '- Point',
      '```\nx = `1`\n```',
      '- a\n- b  \n  c',
      '1. one\n2. two',
    ].join('\n\n') + '\n');
  });

  it('writes tables, with label columns and escaped cells', () => {
    expect(md([
      { kind: 'table', header: ['Item', 'Cost'], rows: [['Boats', '1200'], ['Fuel\nand oil', '']] },
      { kind: 'table', header: ['Name', 'Value'], rows: [['State', 'Draft | final']], labelColumn: true },
    ])).toBe([
      '| Item | Cost |\n| --- | --- |\n| Boats | 1200 |\n| Fuel<br>and oil |  |',
      '|  |  |\n| --- | --- |\n| **State** | Draft \\| final |',
    ].join('\n\n') + '\n');
  });

  it('keeps backslashes before a "|" in a cell as text', () => {
    const out = md([{ kind: 'table', header: ['Path', 'Note'], rows: [['C:\\ | D:\\', 'x\\|y and a\\\\|b']] }]);
    expect(out).toBe('| Path | Note |\n| --- | --- |\n| C:\\ \\| D:\\ | x\\\\\\|y and a\\\\\\\\\\|b |\n');
    const cells = [...new MarkdownIt().render(out).matchAll(/<td>(.*?)<\/td>/g)].map(m => m[1]);
    expect(cells).toEqual(['C:\\ | D:\\', 'x\\|y and a\\\\|b']);
  });

  it('escapes <, > and & in a caption, so it stays text in the <figcaption>', () => {
    const out = md([
      { kind: 'picture', assetId: ASSET_ID, src: PNG, width: 40, height: 30, alt: 'Pier', widthPercent: 100, caption: 'Fish & <chips>\n"Fresh"' },
    ], new MarkdownMedia('H_images'));
    expect(out).toBe('<figure>\n\n![Pier](H_images/image-1.png)\n\n<figcaption>Fish &amp; &lt;chips&gt;<br>&quot;Fresh&quot;</figcaption>\n</figure>\n');
    expect(new MarkdownIt({ html: true }).render(out)).toContain('<figcaption>Fish &amp; &lt;chips&gt;<br>&quot;Fresh&quot;</figcaption>');
  });

  it('saves pictures and diagrams in the folder once each, and links to them', () => {
    const media = new MarkdownMedia('Harbor opens_images');
    const out = md([
      { kind: 'picture', assetId: ASSET_ID, src: PNG, width: 40, height: 30, alt: 'The [pier]', widthPercent: 100, caption: 'At dawn' },
      { kind: 'picture', assetId: DIAGRAM_ID, src: PNG, width: 40, height: 30, alt: '', widthPercent: 100 },
      { kind: 'picture', assetId: ASSET_ID, src: PNG, width: 40, height: 30, alt: 'Again', widthPercent: 50 },
      { kind: 'image', svg: '<svg/>', width: 10, height: 10, alt: 'Context diagram', caption: 'Figure 1\nSystem' },
    ], media);
    expect(out).toBe([
      '<figure>\n\n![The \\[pier\\]](Harbor%20opens_images/image-1.png)\n\n<figcaption>At dawn</figcaption>\n</figure>',
      '![Diagram](Harbor%20opens_images/diagram-1.png)',
      '![Again](Harbor%20opens_images/image-1.png)',
      '<figure>\n\n![Context diagram](Harbor%20opens_images/diagram-2.svg)\n\n<figcaption>Figure 1<br>System</figcaption>\n</figure>',
    ].join('\n\n') + '\n');
    expect(media.files).toEqual([
      { path: 'Harbor opens_images/image-1.png', src: PNG },
      { path: 'Harbor opens_images/diagram-1.png', src: PNG },
      { path: 'Harbor opens_images/diagram-2.svg', svg: '<svg/>' },
    ]);
  });

  it('names JPEG pictures .jpg and keeps parentheses out of links', () => {
    const media = new MarkdownMedia('Plan (draft)_images');
    expect(md([{ kind: 'picture', assetId: ASSET_ID, src: JPEG, width: 1, height: 1, alt: 'x', widthPercent: 100 }], media))
      .toBe('![x](Plan%20%28draft%29_images/image-1.jpg)\n');
  });

  it('writes titles and rich text headings on one line, with no backslash', () => {
    expect(md([
      { kind: 'paragraph', style: 'title', text: 'Harbor\nopens\n\nsoon' },
      { kind: 'rich', blocks: [{ type: 'heading', level: 2, runs: [{ text: 'Opening\ntimes' }] }] },
    ])).toBe('# Harbor opens soon\n\n## Opening times\n');
  });

  it('keeps spaces away from line breaks as they are when writing a heading on one line', () => {
    expect(md([
      { kind: 'heading', level: 1, number: '2', text: 'Harbor  \t\n  opens  soon' },
      { kind: 'rich', blocks: [{ type: 'heading', level: 2, runs: [{ text: 'Opening \n times' }] }] },
    ])).toBe('# 2 Harbor opens  soon\n\n## Opening times\n');
  });

  // Titles and headings come from what people type, and the server writes the exports: a
  // long run of spaces must not make the one-line pattern backtrack for ages.
  it('writes titles and headings holding a long run of spaces quickly', () => {
    const text = 'a' + ' '.repeat(50_000) + 'b';
    const start = Date.now();
    md([
      { kind: 'paragraph', style: 'title', text },
      { kind: 'heading', level: 1, text },
      { kind: 'rich', blocks: [{ type: 'heading', level: 2, runs: [{ text }] }] },
    ]);
    expect(Date.now() - start).toBeLessThan(250);
  });

  it('writes rich text with its formatting', () => {
    const media = new MarkdownMedia('F');
    expect(md([{
      kind: 'rich', blocks: [
        { type: 'heading', level: 2, runs: [{ text: 'Times' }] },
        { type: 'paragraph', runs: [
          { text: '# We open ' }, { text: 'Monday ', bold: true }, { text: 'at', italic: true, bold: true }, { text: ' the ' },
          { text: 'harbor', href: 'https://example.com/a_(b)' }, { text: ' ' }, { text: 'x`y', code: true }, { text: ' ' }, { text: 'old', strike: true },
          { text: '\nnext' },
        ] },
        { type: 'list', ordered: false, start: 1, items: [[{ type: 'paragraph', runs: [{ text: 'Boats' }] }], [{ type: 'paragraph', runs: [{ text: 'Ferries', italic: true }] }, { type: 'paragraph', runs: [{ text: 'More' }] }]] },
        { type: 'list', ordered: true, start: 3, items: [[{ type: 'paragraph', runs: [{ text: 'Book' }] }], [{ type: 'paragraph', runs: [{ text: 'Sail' }] }]] },
        { type: 'quote', blocks: [{ type: 'paragraph', runs: [{ text: 'Finally.' }] }, { type: 'paragraph', runs: [{ text: 'Really.' }] }] },
        { type: 'image', assetId: ASSET_ID, alt: 'Pier', src: PNG, width: 1, height: 1 },
        { type: 'image', assetId: DIAGRAM_ID, alt: '' },
      ],
    }], media)).toBe([
      '## Times',
      '# We open **Monday** ***at*** the [harbor](https://example.com/a_%28b%29) ``x`y`` ~~old~~  \nnext',
      '- Boats\n- *Ferries*\n\n  More',
      '3. Book\n4. Sail',
      '> Finally.\n>\n> Really.',
      '![Pier](F/image-1.png)',
    ].join('\n\n') + '\n');
  });

  it('writes a cover\'s contents then a rule, and a table of contents as a list of headings', () => {
    expect(md([
      { kind: 'cover', nodes: [{ kind: 'paragraph', style: 'title', text: 'Plan' }] },
      { kind: 'toc' },
      { kind: 'heading', level: 1, text: 'One' },
      { kind: 'pageBreak' },
      { kind: 'heading', level: 2, number: '1.1', text: 'Two' },
    ])).toBe([
      '# Plan',
      '---',
      '- One\n  - 1.1 Two',
      '# One',
      '## 1.1 Two',
    ].join('\n\n') + '\n');
  });

  it('leaves out the document view\'s slots', () => {
    expect(md([{ kind: 'slot', path: 'x', text: 'X' }, { kind: 'paragraph', style: 'body', text: 'a' }])).toBe('a\n');
  });
});

describe('Markdown templates', () => {
  it('drops lines that hold only section tags, so repeats stay tight', () => {
    expect(standaloneTags('A\n{{#list}}\n- {{.}}\n  {{/list}}  \n{{/a}}{{#b}}\nB {{#x}}y{{/x}}\n')).toBe('A\n{{#list}}- {{.}}\n{{/list}}{{/a}}{{#b}}B {{#x}}y{{/x}}\n');
    expect(standaloneTags('A\r\n{{#x}}\r\nB\r\n')).toBe('A\n{{#x}}B\n');
  });

  it('lists the placeholders, loops holding theirs', () => {
    expect(markdownTemplateTags('# {{title}}\n{{#contacts}}- {{ email }}{{^ok}}no{{/ok}}{{/contacts}}{{$date}}')).toEqual([
      { tag: 'title', loop: false, children: [] },
      { tag: 'contacts', loop: true, children: [
        { tag: 'email', loop: false, children: [] },
        { tag: 'ok', loop: true, inverted: true, children: [] },
      ] },
      { tag: '$date', loop: false, children: [] },
    ]);
  });

  it('prints values as they were typed, and generated Markdown as it is', () => {
    expect(printMarkdownTag('*a* process_name')).toBe('*a* process_name');
    expect(printMarkdownTag(['*a*', '<b>'])).toBe('*a*, <b>');
    expect(printMarkdownTag(true)).toBe('Yes');
    expect(printMarkdownTag(new MarkdownText(() => '**x**'))).toBe('**x**');
    expect(printMarkdownTag([new MarkdownText(() => '![a](a.png)'), new MarkdownText(() => '![b](b.png)')])).toBe('![a](a.png)\n\n![b](b.png)');
  });

  const schema: FieldDef[] = [
    { uid: 'title', displayName: 'Title', type: 'text' },
    { uid: 'photo', displayName: 'Photo', type: 'asset' },
    { uid: 'file', displayName: 'File', type: 'asset' },
    { uid: 'body', displayName: 'Body', type: 'rich_text' },
    { uid: 'flow', displayName: 'Flow', type: 'diagram' },
  ] as FieldDef[];
  const images = {
    [ASSET_ID]: { src: PNG, width: 1, height: 1, alt: 'harbor' },
    [DIAGRAM_ID]: { src: PNG, width: 1, height: 1, alt: '' },
  };

  it('fills pictures, diagrams and rich text as Markdown, saving only the pictures printed, in the order printed', () => {
    const media = new MarkdownMedia('H_images');
    const data = markdownData(schema, {
      title: '*T*', photo: ASSET_ID, file: '6b0f1e2e4612283c937247a0',
      body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hi', marks: [{ type: 'bold' }] }] }] },
      flow: { xml: '<mxGraphModel/>', id: DIAGRAM_ID, width: 1, height: 1 },
    }, { '6b0f1e2e4612283c937247a0': 'Brochure' }, { title: 'T', locale: 'en-us', date: '2026-12-01' }, images, media);
    expect(media.files).toEqual([]);
    expect(printMarkdownTag(data.flow)).toBe('![Flow](H_images/diagram-1.png)');
    expect(printMarkdownTag(data.photo)).toBe('![harbor](H_images/image-1.png)');
    expect(printMarkdownTag(data.file)).toBe('Brochure');
    expect(printMarkdownTag(data.body)).toBe('**Hi**');
    expect(printMarkdownTag(data.title)).toBe('*T*');
    expect(data.$title).toBe('T');
    expect(media.files.map(f => f.path)).toEqual(['H_images/diagram-1.png', 'H_images/image-1.png']);
  });

  it('leaves empty rich text, missing pictures and undrawn diagrams empty, so conditions hide them', () => {
    const data = markdownData(schema, { body: { type: 'doc', content: [{ type: 'paragraph' }] }, flow: { xml: '<x/>' } }, {}, { title: '', locale: '', date: '' }, images, new MarkdownMedia('F'));
    expect([data.photo, data.body, data.flow]).toEqual(['', '', '']);
  });

  it('starts a template with a placeholder for every field', () => {
    const starter = markdownStarter('Brief', [
      { uid: 'title', displayName: 'Title', type: 'text' },
      { uid: 'tags', displayName: 'Tags', type: 'text', multiple: true },
      { uid: 'body', displayName: 'Body', type: 'rich_text' },
      { uid: 'specs', displayName: 'Specs', type: 'group', fields: [{ uid: 'weight', displayName: 'Weight', type: 'number' }] },
      { uid: 'contacts', displayName: 'Contacts', type: 'group', multiple: true, fields: [{ uid: 'email', displayName: 'Email', type: 'text' }] },
      { uid: 'budget', displayName: 'Budget', type: 'table' },
      { uid: 'sections', displayName: 'Sections', type: 'blocks', blocks: [{ uid: 'quote', displayName: 'Quote', type: 'group', fields: [{ uid: 'text', displayName: 'Text', type: 'text' }] }] },
    ] as FieldDef[]);
    expect(starter).toBe([
      '# {{$title}}',
      '',
      '*Brief*',
      '',
      '**Title:** {{title}}',
      '',
      '## Tags',
      '',
      '{{#tags}}',
      '- {{.}}',
      '{{/tags}}',
      '',
      '## Body',
      '',
      '{{body}}',
      '',
      '## Specs',
      '',
      '**Weight:** {{specs.weight}}',
      '',
      '## Contacts',
      '',
      '{{#contacts}}',
      '**Email:** {{email}}',
      '',
      '{{/contacts}}',
      '## Budget',
      '',
      '|{{#budget.header}} {{.}} |{{/budget.header}}',
      '|{{#budget.header}} --- |{{/budget.header}}',
      '{{#budget.rows}}',
      '|{{#cells}} {{.}} |{{/cells}}',
      '{{/budget.rows}}',
      '',
      '## Sections',
      '',
      '{{#sections}}',
      '{{#$block=quote}}',
      '### Quote',
      '',
      '**Text:** {{text}}',
      '',
      '{{/$block=quote}}',
      '{{/sections}}',
      '',
    ].join('\n'));
  });
});
