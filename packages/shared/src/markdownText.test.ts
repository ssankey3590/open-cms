import { describe, expect, it } from 'vitest';
import type { FieldDef } from './fields';
import { isMarkdownField, looksLikeMarkdown, markdownBlocks, markdownPlain, markdownToRichText, pastedMarkdown } from './markdownText';
import { sanitizeRichText } from './richText';

const text = (t: string, marks?: unknown[]) => ({ type: 'text', text: t, ...(marks && { marks }) });

describe('markdownToRichText', () => {
  it('turns paragraphs, emphasis, code, strikethrough and links into rich text', () => {
    expect(markdownToRichText('We **must** ship *by* `May` ~~or June~~, see [the plan](https://example.com/plan).').content).toEqual([
      { type: 'paragraph', content: [
        text('We '), text('must', [{ type: 'bold' }]), text(' ship '), text('by', [{ type: 'italic' }]), text(' '),
        text('May', [{ type: 'code' }]), text(' '), text('or June', [{ type: 'strike' }]), text(', see '),
        text('the plan', [{ type: 'link', attrs: { href: 'https://example.com/plan' } }]), text('.'),
      ] },
    ]);
  });

  it('keeps marks that overlap', () => {
    expect(markdownToRichText('***both*** and **bold _inside_**').content[0]!.content).toEqual([
      text('both', [{ type: 'italic' }, { type: 'bold' }]), text(' and '), text('bold ', [{ type: 'bold' }]), text('inside', [{ type: 'bold' }, { type: 'italic' }]),
    ]);
  });

  it('turns headings, lists and quotes into blocks, headings one level down', () => {
    const doc = markdownToRichText('# Plan\n\n## Steps\n\n- Tea\n- **Cake**\n\n3. Three\n4. Four\n\n> Said once');
    expect(doc.content).toEqual([
      { type: 'heading', attrs: { level: 2 }, content: [text('Plan')] },
      { type: 'heading', attrs: { level: 3 }, content: [text('Steps')] },
      { type: 'bulletList', content: [
        { type: 'listItem', content: [{ type: 'paragraph', content: [text('Tea')] }] },
        { type: 'listItem', content: [{ type: 'paragraph', content: [text('Cake', [{ type: 'bold' }])] }] },
      ] },
      { type: 'orderedList', attrs: { start: 3 }, content: [
        { type: 'listItem', content: [{ type: 'paragraph', content: [text('Three')] }] },
        { type: 'listItem', content: [{ type: 'paragraph', content: [text('Four')] }] },
      ] },
      { type: 'blockquote', content: [{ type: 'paragraph', content: [text('Said once')] }] },
    ]);
    expect(markdownToRichText('###### Deep').content[0]).toMatchObject({ type: 'heading', attrs: { level: 4 } });
  });

  it('keeps line breaks within a paragraph, as typed', () => {
    expect(markdownToRichText('Line one\nLine two').content).toEqual([
      { type: 'paragraph', content: [text('Line one'), { type: 'hardBreak' }, text('Line two')] },
    ]);
  });

  it('prints code blocks as code, line by line', () => {
    expect(markdownToRichText('```\nlet a = 1;\nlet b = 2;\n```').content).toEqual([
      { type: 'paragraph', content: [text('let a = 1;', [{ type: 'code' }]), { type: 'hardBreak' }, text('let b = 2;', [{ type: 'code' }])] },
    ]);
  });

  it('shows HTML as text, never as markup', () => {
    expect(markdownToRichText('<script>alert(1)</script>\n\nHi <b>there</b>').content).toEqual([
      { type: 'paragraph', content: [text('<script>alert(1)</script>')] },
      { type: 'paragraph', content: [text('Hi <b>there</b>')] },
    ]);
  });

  it('keeps links only to web pages and email addresses', () => {
    const links = (md: string) => JSON.stringify(markdownToRichText(md)).match(/"href":"[^"]*"/g) ?? [];
    expect(links('[a](javascript:alert(1)) [b](data:text/html,x) [c](/relative) [d](mailto:a@example.com) <https://example.com>'))
      .toEqual(['"href":"mailto:a@example.com"', '"href":"https://example.com"']);
  });

  it('shows pictures by their description: pictures come from the asset library', () => {
    expect(markdownToRichText('See ![the pier](https://example.com/pier.png)').content).toEqual([{ type: 'paragraph', content: [text('See '), text('the pier')] }]);
  });

  it('leaves out rules and empty Markdown', () => {
    expect(markdownToRichText('One\n\n---\n\nTwo').content).toEqual([
      { type: 'paragraph', content: [text('One')] }, { type: 'paragraph', content: [text('Two')] },
    ]);
    expect(markdownToRichText('  \n').content).toEqual([]);
  });

  it('reads one line of inline formatting for single-line text: no blocks', () => {
    expect(markdownToRichText('# Not **a** heading', { inline: true }).content).toEqual([
      { type: 'paragraph', content: [text('# Not '), text('a', [{ type: 'bold' }]), text(' heading')] },
    ]);
    expect(markdownToRichText('- not a list', { inline: true }).content).toEqual([{ type: 'paragraph', content: [text('- not a list')] }]);
  });

  it('is always rich text the sanitizer accepts unchanged', () => {
    const doc = markdownToRichText('# A\n\n- **b** [c](https://x.example)\n  1. d\n\n> e\n\n```\nf\n```');
    expect(sanitizeRichText(doc)).toEqual({ doc });
  });

  it('shows Markdown past the rich text limits as plain text rather than failing', () => {
    const busy = '*a* b '.repeat(6000);   // more parts than rich text holds
    expect(markdownToRichText(busy).content).toEqual([{ type: 'paragraph', content: [text(busy)] }]);
  });
});

describe('markdownBlocks and markdownPlain', () => {
  it('give the blocks a document prints, and the text without its Markdown', () => {
    expect(markdownBlocks('We **must**')).toEqual([{ type: 'paragraph', runs: [{ text: 'We ' }, { text: 'must', bold: true }] }]);
    expect(markdownPlain('# Plan\n\nWe **must** ship [now](https://example.com).\n\n- Tea')).toBe('Plan\nWe must ship now.\nTea');
    expect(markdownPlain('*A* # b', { inline: true })).toBe('A # b');
    expect(markdownPlain('')).toBe('');
  });
});

describe('isMarkdownField', () => {
  it('is a single-line or multi-line text field with Markdown on', () => {
    const base = { uid: 'a', displayName: 'A' };
    expect(isMarkdownField({ ...base, type: 'multiline', options: { markdown: true } } as FieldDef)).toBe(true);
    expect(isMarkdownField({ ...base, type: 'text', options: { markdown: true } } as FieldDef)).toBe(true);
    expect(isMarkdownField({ ...base, type: 'text' } as FieldDef)).toBe(false);
    expect(isMarkdownField({ ...base, type: 'rich_text' } as FieldDef)).toBe(false);
    expect(isMarkdownField(null)).toBe(false);
  });
});

describe('pasting Markdown into rich text', () => {
  it('recognizes text written in Markdown', () => {
    for (const md of ['# Title', 'Some **bold**', '- one\n- two', '1. one', '> quote', 'a [link](https://x.example)', '`code`', '```\ncode\n```']) {
      expect(looksLikeMarkdown(md), md).toBe(true);
    }
    for (const plain of ['Just a sentence.', 'Price: 5 * 3 = 15', 'Line one\nLine two', 'C# and F#', '2024. A year']) {
      expect(looksLikeMarkdown(plain), plain).toBe(false);
    }
  });

  it('formats pasted Markdown, unless the clipboard holds formatting of its own', () => {
    expect(pastedMarkdown('Some **bold**', '')?.content).toEqual([{ type: 'paragraph', content: [text('Some '), text('bold', [{ type: 'bold' }])] }]);
    // A code editor copies its colors as HTML spans: still Markdown.
    expect(pastedMarkdown('Some **bold**', '<div><span style="color:red">Some **bold**</span></div>')).not.toBeNull();
    // A web page or a word processor gives formatting the editor reads itself.
    expect(pastedMarkdown('Some **bold**', '<p>Some <strong>**bold**</strong></p>')).toBeNull();
    expect(pastedMarkdown('Just a sentence.', '')).toBeNull();
  });
});
