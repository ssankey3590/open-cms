// Markdown exports (docs/design.md §6). An export is a zip holding "<entry>.md" and a
// folder "images/" with the pictures and diagrams it shows, which the Markdown links to.
// Two ways in:
//   - renderMarkdown: the document IR (the default template, or one designed in the
//     editor), like renderHtml and the Word renderer;
//   - Markdown templates: an uploaded .md with the same {{placeholders}} as Word templates
//     (docxTemplates.ts), filled on the server by docxtemplater's text templater with
//     markdownData and printMarkdownTag.
// Values are written as they were typed (escapeMarkdown adds no escape characters), with
// only table cells' "|" escaped so the tables keep their shape. Pure: the server turns the collected pictures into files.
import { formatValue, withImages, type DocNode, type DocumentImages, type DocumentIR, type ReferenceTitles } from './document';
import { DOCX_BLOCK_TAG, docxData, printTag, type DocxTag } from './docxTemplates';
import { isDiagramValue } from './diagrams';
import { assetIdOf, captionOf } from './captions';
import type { FieldDef } from './fields';
import { isMarkdownField, markdownFieldDoc } from './markdownText';
import { escapeHtml } from './renderHtml';
import { isRichTextDoc, isRichTextEmpty, richTextToIR, type RichBlockIR, type TextRunIR } from './richText';
import type { TextStyle } from './templates';

export const MARKDOWN_LIMITS = {
  maxBytes: 1024 * 1024,   // an uploaded template
};

export const MARKDOWN_TYPE = 'text/markdown; charset=utf-8';

// A name that is safe on every file system (as export file names are).
export function fileSafeName(s: string): string {
  return s.replace(/[^\p{L}\p{N} ._()-]+/gu, '_').replace(/\s+/g, ' ').trim().slice(0, 120);
}

// The Markdown file's name, from the entry's title, and its pictures folder's.
export function markdownExportNames(title: string): { file: string; folder: string } {
  const base = fileSafeName(title) || 'Untitled';
  return { file: `${base}.md`, folder: 'images' };
}

// ── Pictures ────────────────────────────────────────────────────────────────────────

export interface MarkdownMediaFile {
  path: string;      // in the zip: "<folder>/image-1.png"
  src?: string;      // a data: URI (pictures, diagram renders)
  svg?: string;      // an SVG drawn here (context diagrams)
}

// Diagram renders are named by the XML's sha256; assets by their 24-character id.
const isDiagramId = (id: string) => /^[a-f0-9]{64}$/.test(id);

const EXTENSIONS: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };

// Collects the pictures a Markdown file links to, each saved once, numbered in the order
// they're first shown ("image-1.png", "diagram-1.png"), and gives the link to each.
export class MarkdownMedia {
  readonly files: MarkdownMediaFile[] = [];
  private readonly links = new Map<string, string>();
  private readonly counts = { image: 0, diagram: 0 };
  readonly folder: string;

  constructor(folder: string) {
    this.folder = folder;
  }

  // A picture by its asset or diagram render id, with what the renderer embeds (a data: URI).
  add(id: string, src: string): string {
    const ext = EXTENSIONS[/^data:([^;,]+)/.exec(src)?.[1] ?? ''] ?? 'png';
    return this.save(`${id}\n${src.length}`, isDiagramId(id) ? 'diagram' : 'image', ext, { src });
  }

  svg(svg: string): string {
    return this.save(`svg\n${svg}`, 'diagram', 'svg', { svg });
  }

  private save(key: string, kind: 'image' | 'diagram', ext: string, content: { src: string } | { svg: string }): string {
    const known = this.links.get(key);
    if (known) return known;
    const name = `${kind}-${++this.counts[kind]}.${ext}`;
    this.files.push({ path: `${this.folder}/${name}`, ...content });
    const link = `${linkPart(this.folder)}/${linkPart(name)}`;
    this.links.set(key, link);
    return link;
  }
}

// A path segment in a link: spaces and parentheses would end it.
const linkPart = (s: string) => encodeURIComponent(s).replace(/\(/g, '%28').replace(/\)/g, '%29');

const altText = (s: string) => s.replace(/\s+/g, ' ').trim().replace(/[\\[\]]/g, m => `\\${m}`);
const picture = (alt: string, link: string) => `![${altText(alt)}](${link})`;

// A picture with a caption is a <figure> holding it and its <figcaption>; the blank lines
// around the picture let Markdown viewers read it as Markdown inside the HTML. The caption
// is HTML-escaped (so "<", ">" and "&" stay text), a line break as <br>. Without a
// caption, the picture alone.
function figure(alt: string, link: string, caption = ''): string {
  if (!caption) return picture(alt, link);
  return `<figure>\n\n${picture(alt, link)}\n\n<figcaption>${caption.split(/\r?\n/).map(escapeHtml).join('<br>')}</figcaption>\n</figure>`;
}

// ── Escaping ────────────────────────────────────────────────────────────────────────

// A line break inside a paragraph: two spaces before the newline, which Markdown viewers
// show as a break with no visible mark.
const LINE_BREAK = '  \n';

// Text is written as it was typed: no escape characters, so "process_name_type.c" or
// "<b>" read the same in the .md file as in the entry. Blank lines separate paragraphs
// (written as one blank line), and other line breaks stay line breaks.
export function escapeMarkdown(text: string): string {
  return text.replace(/\r\n?/g, '\n').split(/\n(?:[ \t]*\n)+/).map(p => p.split('\n').join(LINE_BREAK)).join('\n\n');
}

// On one line: each run of whitespace holding a line break becomes one space. A run is
// matched whole and then checked: /\s*\n\s*/ would backtrack for ages over a long run of
// spaces with no line break in it.
const oneLine = (text: string) => text.replace(/\s+/g, run => (run.includes('\n') ? ' ' : run));

// A "|" escaped, so it doesn't end a table cell. A "\" just before a "|" would be read as
// escaping it too, so the backslashes there are doubled to stay text.
function pipes(text: string): string {
  const parts = text.split('|');
  return parts.map((part, i) => (i < parts.length - 1 ? part + '\\'.repeat(trailingBackslashes(part)) : part)).join('\\|');
}

function trailingBackslashes(text: string): number {
  let n = 0;
  while (n < text.length && text[text.length - 1 - n] === '\\') n++;
  return n;
}

// Text in a table cell: on one line.
const cellText = (text: string) => text.split(/\r?\n/).map(pipes).join('<br>');

// Emphasis can't start or end with a space ("** x**" isn't bold), so spaces go outside.
function wrap(text: string, mark: string): string {
  const [, lead, body, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!;
  return body ? `${lead}${mark}${body}${mark}${trail}` : text;
}

function codeSpan(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map(m => m.length));
  const fence = '`'.repeat(longest + 1);
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

function codeBlock(text: string, language?: string): string {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map(m => m.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}${language ?? ''}\n${text}\n${fence}`;
}

// ── Rich text ───────────────────────────────────────────────────────────────────────

const sameMarks = (a: TextRunIR, b: TextRunIR) =>
  a.bold === b.bold && a.italic === b.italic && a.strike === b.strike && a.code === b.code && a.href === b.href && a.underline === b.underline;

function inline(runs: TextRunIR[]): string {
  // Neighbors with the same marks become one run ("**a****b**" isn't bold).
  const merged: TextRunIR[] = [];
  for (const r of runs) {
    const last = merged.at(-1);
    if (last && sameMarks(last, r) && !r.text.includes('\n') && !last.text.includes('\n')) merged[merged.length - 1] = { ...last, text: last.text + r.text };
    else merged.push(r);
  }
  return merged.map(r => {
    const lines = r.text.split('\n');
    const md = lines.map(line => {
      let t = r.code ? (line ? codeSpan(line) : '') : line;
      if (r.strike) t = wrap(t, '~~');
      if (r.italic) t = wrap(t, '*');
      if (r.bold) t = wrap(t, '**');
      if (r.href && t.trim()) t = `[${t}](${r.href.replace(/\(/g, '%28').replace(/\)/g, '%29')})`;
      return t;
    }).join(LINE_BREAK);
    return md;
  }).join('');
}

const indent = (text: string, by: string) => text.split('\n').map(l => (l ? by + l : l)).join('\n');

function richBlocks(blocks: RichBlockIR[], media: MarkdownMedia): string[] {
  return blocks.flatMap((b): string[] => {
    switch (b.type) {
      case 'paragraph': {
        const t = inline(b.runs);
        return t.trim() ? [t] : [];
      }
      case 'heading': return [`${'#'.repeat(b.level)} ${oneLine(inline(b.runs))}`];
      case 'list': {
        const items = b.items.map((item, i) => {
          const marker = b.ordered ? `${b.start + i}. ` : '- ';
          const body = richBlocks(item, media).join('\n\n') || '';
          return marker + indent(body, ' '.repeat(marker.length)).slice(marker.length);
        });
        return items.length ? [items.join('\n')] : [];
      }
      case 'quote': {
        const body = richBlocks(b.blocks, media).join('\n\n');
        return body ? [body.split('\n').map(l => (l ? `> ${l}` : '>')).join('\n')] : [];
      }
      case 'codeBlock':
        return [codeBlock(b.code, b.language)];
      case 'table': {
        if (!b.rows.length) return [];
        const cellLine = (cellBlocks: RichBlockIR[]) => richBlocks(cellBlocks, media).join(' ').replace(/\n+/g, ' ').trim();
        const [first, ...rest] = b.rows;
        const header = first!.cells.map(c => cellLine(c.blocks));
        const rows = rest.map(r => r.cells.map(c => cellLine(c.blocks)));
        return [table(header, rows, false)];
      }
      case 'embeddedEntry':
        return [`> **Embedded entry:** ${escapeMarkdown(b.title || b.entryId)}`];
      case 'image':
        return b.src ? [figure(b.alt || (isDiagramId(b.assetId) ? 'Diagram' : ''), media.add(b.assetId, b.src), b.caption)] : [];
    }
  });
}

export function richTextMarkdown(blocks: RichBlockIR[], media: MarkdownMedia): string {
  return richBlocks(blocks, media).join('\n\n');
}

// ── The document IR ─────────────────────────────────────────────────────────────────

function styled(style: TextStyle, text: string): string {
  switch (style) {
    case 'title': return `# ${oneLine(escapeMarkdown(text))}`;
    case 'label': return wrap(escapeMarkdown(text), '**');
    case 'subtitle': case 'caption': case 'muted': return wrap(escapeMarkdown(text), '*');
    case 'bullet': return `- ${indent(escapeMarkdown(text), '  ').trimStart()}`;
    case 'code': return codeBlock(text);
    default: return escapeMarkdown(text);
  }
}

const headingText = (n: { number?: string; text: string }) => escapeMarkdown(oneLine([n.number, n.text].filter(Boolean).join(' ')));

function table(header: string[], rows: string[][], labelColumn: boolean): string {
  const row = (cells: string[]) => `| ${cells.join(' | ')} |`;
  const width = Math.max(header.length, ...rows.map(r => r.length));
  return [
    row(Array.from({ length: width }, (_, i) => (labelColumn ? '' : cellText(header[i] ?? '')))),
    row(Array.from({ length: width }, () => '---')),
    ...rows.map(r => row(Array.from({ length: width }, (_, i) => {
      const t = cellText(r[i] ?? '');
      return labelColumn && i === 0 && t ? `**${t}**` : t;
    }))),
  ].join('\n');
}

function nodes(list: DocNode[], media: MarkdownMedia, all: DocNode[]): string[] {
  return list.flatMap((n): string[] => {
    switch (n.kind) {
      case 'heading': return [`${'#'.repeat(n.level)} ${headingText(n)}`];
      case 'paragraph': return n.text.trim() ? [styled(n.style, n.text)] : [];
      case 'list':
        return n.items.length ? [n.items.map((item, i) => {
          const marker = n.ordered ? `${i + 1}. ` : '- ';
          return marker + indent(escapeMarkdown(item), ' '.repeat(marker.length)).slice(marker.length);
        }).join('\n')] : [];
      case 'rich': {
        const t = richTextMarkdown(n.blocks, media);
        return t ? [t] : [];
      }
      case 'picture': {
        const alt = n.alt || (isDiagramId(n.assetId) ? 'Diagram' : '');
        return [figure(alt, media.add(n.assetId, n.src), n.caption)];
      }
      case 'image': return [figure(n.alt, media.svg(n.svg), n.caption)];
      case 'table': return [table(n.header, n.rows, !!n.labelColumn)];
      case 'cover': return [...nodes(n.nodes, media, all), '---'];
      case 'toc': {
        const headings = all.filter((h): h is Extract<DocNode, { kind: 'heading' }> => h.kind === 'heading');
        return headings.length ? [headings.map(h => `${'  '.repeat(h.level - 1)}- ${headingText(h)}`).join('\n')] : [];
      }
      case 'pageBreak': case 'slot': return [];
    }
  });
}

// The document as Markdown. Its pictures are added to `media`.
export function renderMarkdown(ir: DocumentIR, media: MarkdownMedia): string {
  const parts = nodes(ir.nodes, media, ir.nodes);
  return parts.length ? `${parts.join('\n\n')}\n` : '';
}

// ── Markdown templates ──────────────────────────────────────────────────────────────

// Markdown made here, printed as it is (values are escaped). Made when it's printed, so
// only the pictures a template shows are saved, in the order it shows them.
export class MarkdownText {
  private made?: string;
  private readonly make: () => string;
  constructor(make: () => string) {
    this.make = make;
  }
  get markdown(): string {
    return (this.made ??= this.make());
  }
}

// How a value prints in a plain placeholder: as typed, but with "|" escaped, since the
// placeholder may be in one of the template's tables.
export function printMarkdownTag(v: unknown): string {
  if (v instanceof MarkdownText) return v.markdown;
  if (Array.isArray(v)) {
    if (v.length && v.every(x => x instanceof MarkdownText)) return v.map(x => (x as MarkdownText).markdown).join('\n\n');
    return v.flatMap(x => (x instanceof MarkdownText ? [x.markdown] : typeof x === 'string' || typeof x === 'number' ? [pipes(escapeMarkdown(String(x)))] : [])).join(', ');
  }
  return pipes(escapeMarkdown(printTag(v)));
}

// Like docxData, but pictures, diagrams and rich text are Markdown (MarkdownText).
// `images`: what the document can show, by asset id and diagram render id.
export function markdownData(
  schema: FieldDef[], values: Record<string, unknown>, refs: ReferenceTitles, system: { title: string; locale: string; date: string },
  images: DocumentImages, media: MarkdownMedia,
): Record<string, unknown> {
  return docxData(schema, values, refs, system, (f, v) => {
    if (f.type === 'asset') {
      const id = assetIdOf(v);
      const img = id ? images[id] : undefined;
      return img ? new MarkdownText(() => figure(img.alt, media.add(id!, img.src), captionOf(v))) : formatValue(v, { ...f, multiple: false } as FieldDef, refs);
    }
    if (f.type === 'diagram') {
      const img = isDiagramValue(v) && v.id ? images[v.id] : undefined;
      return img ? new MarkdownText(() => figure(f.displayName, media.add((v as { id: string }).id, img.src), captionOf(v))) : '';
    }
    if (f.type === 'rich_text') {
      return isRichTextDoc(v) && !isRichTextEmpty(v) ? new MarkdownText(() => richTextMarkdown(withImages(richTextToIR(v), images, refs), media)) : '';
    }
    // Written again from what documents print, so nothing else gets through (HTML stays text).
    if (isMarkdownField(f)) {
      const doc = markdownFieldDoc(f, v);
      return isRichTextEmpty(doc) ? '' : new MarkdownText(() => richTextMarkdown(richTextToIR(doc), media));
    }
    return undefined;
  });
}

// Lines that hold only section tags ({{#x}}, {{^x}}, {{/x}}) are left out of the result,
// line break and all, so a repeated list item or table row doesn't bring blank lines.
export function standaloneTags(template: string): string {
  return template.replace(/\r\n/g, '\n').replace(/^[ \t]*((?:\{\{[#^/][^{}\n]*\}\}[ \t]*)+)\n/gm, (_, tags: string) => tags.replace(/[ \t]+/g, ''));
}

// The template's placeholders, as Word templates list theirs (loops hold the tags inside
// them). The template has been checked by the templater, so the tags are balanced.
export function markdownTemplateTags(template: string): DocxTag[] {
  const root: DocxTag[] = [];
  const stack: DocxTag[][] = [root];
  for (const m of template.matchAll(/\{\{([\s\S]*?)\}\}/g)) {
    const raw = m[1]!.trim();
    const kind = raw[0];
    if (kind === '/') {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const loop = kind === '#' || kind === '^';
    const tag: DocxTag = { tag: loop ? raw.slice(1).trim() : raw, loop, ...(kind === '^' && { inverted: true }), children: [] };
    stack.at(-1)!.push(tag);
    if (loop) stack.push(tag.children);
  }
  return root;
}

// A template with every field of a content type, which fills in as it is.
export function markdownStarter(title: string, schema: FieldDef[]): string {
  const out: string[] = ['# {{$title}}', '', `*${escapeMarkdown(title)}*`, ''];
  const walk = (list: FieldDef[], level: number, prefix: string) => {
    const heading = (f: { displayName: string }) => out.push(`${'#'.repeat(Math.min(level, 6))} ${escapeMarkdown(f.displayName)}`, '');
    for (const f of list) {
      const tag = `${prefix}${f.uid}`;
      if (f.type === 'blocks') {
        heading(f);
        out.push(`{{#${tag}}}`);
        for (const b of f.blocks) {
          out.push(`{{#${DOCX_BLOCK_TAG}=${b.uid}}}`);
          out.push(`${'#'.repeat(Math.min(level + 1, 6))} ${escapeMarkdown(b.displayName)}`, '');
          walk(b.fields, level + 2, '');
          out.push(`{{/${DOCX_BLOCK_TAG}=${b.uid}}}`);
        }
        out.push(`{{/${tag}}}`, '');
      } else if (f.type === 'table') {
        heading(f);
        out.push(
          `|{{#${tag}.header}} {{.}} |{{/${tag}.header}}`,
          `|{{#${tag}.header}} --- |{{/${tag}.header}}`,
          `{{#${tag}.rows}}`, '|{{#cells}} {{.}} |{{/cells}}', `{{/${tag}.rows}}`, '',
        );
      } else if (f.type === 'group' && f.multiple) {
        heading(f);
        out.push(`{{#${tag}}}`);
        walk(f.fields, level + 1, '');
        out.push(`{{/${tag}}}`);
      } else if (f.type === 'group') {
        heading(f);
        walk(f.fields, level + 1, `${tag}.`);
      } else if (f.multiple) {
        heading(f);
        out.push(`{{#${tag}}}`, '- {{.}}', `{{/${tag}}}`, '');
      } else if (f.type === 'rich_text' || f.type === 'diagram' || f.type === 'asset') {
        // Paragraphs and pictures: on lines of their own.
        heading(f);
        out.push(`{{${tag}}}`, '');
      } else {
        out.push(`**${escapeMarkdown(f.displayName)}:** {{${tag}}}`, '');
      }
    }
  };
  walk(schema, 2, '');
  return out.join('\n');
}
