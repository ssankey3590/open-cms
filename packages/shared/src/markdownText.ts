// Markdown text fields (a text or multiline field with `options.markdown`): the value is the
// Markdown as typed, a string. To print or preview it, it's read with markdown-it (CommonMark
// plus strikethrough, raw HTML off) into rich text (richText.ts), which the sanitizer then
// checks like any rich text: so every renderer shows it with the code it already has for rich
// text, and only what rich text can hold gets through (no HTML, no pictures by URL, links only
// to web pages and email addresses). A placeholder gets its plain text.
//
// The rich text editor uses the same reading for Markdown pasted into it (pastedMarkdown).
import MarkdownIt, { type Token } from 'markdown-it';
import type { FieldDef } from './fields';
import {
  richTextPlain, richTextToIR, sanitizeRichText, type RichBlockIR, type RichTextDoc, type RichTextMark, type RichTextNode,
} from './richText';

// No linkify (it would turn plain text into links), no typographer (it would change what was typed).
const md = new MarkdownIt('commonmark', { html: false }).enable('strikethrough');

export function isMarkdownField(f: FieldDef | null | undefined): boolean {
  return !!f && (f.type === 'text' || f.type === 'multiline') && !!f.options?.markdown;
}

// Markdown heading levels move one down: documents print the field under its own heading,
// and rich text has levels 2 to 4.
const headingLevel = (tag: string) => Math.min(4, Number(tag.slice(1)) + 1);

function inline(tokens: Token[] = []): RichTextNode[] {
  const out: RichTextNode[] = [];
  let marks: RichTextMark[] = [];
  const add = (text: string, extra?: RichTextMark) => {
    if (!text) return;
    const m = extra ? [...marks, extra] : marks;
    out.push({ type: 'text', text, ...(m.length && { marks: m.map(x => ({ ...x })) }) });
  };
  const close = (type: RichTextMark['type']) => {
    const i = marks.map(m => m.type).lastIndexOf(type);
    if (i >= 0) marks = [...marks.slice(0, i), ...marks.slice(i + 1)];
  };
  for (const t of tokens) {
    switch (t.type) {
      case 'text': add(t.content); break;
      case 'code_inline': add(t.content, { type: 'code' }); break;
      case 'softbreak': case 'hardbreak': out.push({ type: 'hardBreak' }); break;
      case 'strong_open': marks = [...marks, { type: 'bold' }]; break;
      case 'strong_close': close('bold'); break;
      case 'em_open': marks = [...marks, { type: 'italic' }]; break;
      case 'em_close': close('italic'); break;
      case 's_open': marks = [...marks, { type: 'strike' }]; break;
      case 's_close': close('strike'); break;
      case 'link_open': marks = [...marks, { type: 'link', attrs: { href: t.attrGet('href') ?? '' } }]; break;
      case 'link_close': close('link'); break;
      // Pictures come from the asset library, never from a URL: shown by their description.
      case 'image': add(t.content); break;
      default: add(t.content);
    }
  }
  return out;
}

// Code as code-formatted lines (rich text has no code blocks).
function codeParagraph(code: string): RichTextNode {
  const content: RichTextNode[] = [];
  code.replace(/\n$/, '').split('\n').forEach((line, i) => {
    if (i > 0) content.push({ type: 'hardBreak' });
    if (line) content.push({ type: 'text', text: line, marks: [{ type: 'code' }] });
  });
  return { type: 'paragraph', ...(content.length && { content }) };
}

function blocks(tokens: Token[]): RichTextNode[] {
  const root: RichTextNode = { type: 'doc', content: [] };
  const stack = [root];
  const open = (n: RichTextNode) => { stack[stack.length - 1]!.content!.push(n); stack.push(n); };
  for (const t of tokens) {
    if (t.nesting === -1) { stack.pop(); continue; }
    switch (t.type) {
      case 'paragraph_open': open({ type: 'paragraph' }); break;
      case 'heading_open': open({ type: 'heading', attrs: { level: headingLevel(t.tag) } }); break;
      case 'bullet_list_open': open({ type: 'bulletList', content: [] }); break;
      case 'ordered_list_open': open({ type: 'orderedList', attrs: { start: Number(t.attrGet('start') ?? 1) }, content: [] }); break;
      case 'list_item_open': open({ type: 'listItem', content: [] }); break;
      case 'blockquote_open': open({ type: 'blockquote', content: [] }); break;
      case 'inline': {
        const content = inline(t.children ?? []);
        if (content.length) stack[stack.length - 1]!.content = content;
        break;
      }
      case 'fence': case 'code_block': stack[stack.length - 1]!.content!.push(codeParagraph(t.content)); break;
      default: break;   // rules ('hr'); raw HTML is off, so it arrives as text
    }
  }
  return root.content!;
}

// The Markdown as rich text. `inline`: single-line text, which holds one line of inline
// formatting (bold, italics, code, strikethrough, links) and no blocks. Markdown past rich
// text's limits (nested too deeply, too many parts) shows as plain text instead.
export function markdownToRichText(markdown: string, opts: { inline?: boolean } = {}): RichTextDoc {
  const source = typeof markdown === 'string' ? markdown : '';
  if (!source.trim()) return { type: 'doc', content: [] };
  const content = opts.inline
    ? [{ type: 'paragraph', content: inline(md.parseInline(source, {})[0]?.children ?? []) }].filter(p => p.content.length)
    : blocks(md.parse(source, {}));
  const clean = sanitizeRichText({ type: 'doc', content });
  if ('doc' in clean) return clean.doc;
  return { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: source }] }] };
}

// What a document prints for the Markdown (and the form's preview shows).
export function markdownBlocks(markdown: string, opts: { inline?: boolean } = {}): RichBlockIR[] {
  return richTextToIR(markdownToRichText(markdown, opts));
}

// Its text without the Markdown, a line per paragraph (for placeholders and spreadsheets).
export function markdownPlain(markdown: string, opts: { inline?: boolean } = {}): string {
  return richTextPlain(markdownToRichText(markdown, opts));
}

// A Markdown field's value as rich text: single-line text reads inline formatting only.
export const markdownFieldDoc = (f: FieldDef, value: unknown): RichTextDoc =>
  markdownToRichText(typeof value === 'string' ? value : '', { inline: f.type === 'text' });

// ── Pasting into the rich text editor ───────────────────────────────────────────────

const MARKDOWN_SIGNS = [
  /^#{1,6}\s+\S/m,                 // a heading
  /^\s*[-*+]\s+\S/m,               // a bulleted list
  /^\s*\d{1,3}[.)]\s+\S/m,         // a numbered list
  /^>\s?\S/m,                      // a quote
  /^```/m,                         // a code block
  /(\*\*|__)\S[\s\S]*?\S?\1/,      // bold
  /(^|[\s(])[*_][^*_\s][^*_\n]*[*_](?=$|[\s).,;:!?])/m,   // italics
  /`[^`\n]+`/,                     // code
  /\[[^\]\n]+\]\([^)\s]+\)/,       // a link
  /~~\S[^~\n]*~~/,                 // strikethrough
];

export function looksLikeMarkdown(text: string): boolean {
  return MARKDOWN_SIGNS.some(re => re.test(text));
}

// Formatting a page or a word processor puts on the clipboard, which the editor reads itself.
const FORMATTED_HTML = /<(strong|b|em|i|u|s|h[1-6]|ul|ol|li|a|blockquote|table|img)\b/i;

// The rich text to insert for a paste of `plain` text (with the clipboard's `html`, if any):
// Markdown becomes its formatting, unless the clipboard holds formatting of its own (a code
// editor copies plain colored text, which is still Markdown). null: paste as usual.
export function pastedMarkdown(plain: string, html: string): RichTextDoc | null {
  if (!plain || !looksLikeMarkdown(plain) || FORMATTED_HTML.test(html)) return null;
  const doc = markdownToRichText(plain);
  return doc.content.length ? doc : null;
}
