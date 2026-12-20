// Document IR → a standalone HTML page: the browser preview, and what Chromium prints
// to PDF. Every text is escaped; the only markup that isn't is the context diagram's
// SVG, which contextDiagramSvg() builds (and escapes) itself.
import type { DocNode, DocumentIR, TextPart } from './document';
import { SAFE_HREF, type RichBlockIR, type TextRunIR } from './richText';
import { FONTS, type TemplateTheme } from './templates';

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const lines = (s: string) => escapeHtml(s).replace(/\n/g, '<br>');

const FONT_STACKS: Record<(typeof FONTS)[number], string> = {
  Arial: 'Arial, Helvetica, sans-serif',
  Verdana: 'Verdana, Geneva, sans-serif',
  Helvetica: 'Helvetica, Arial, sans-serif',
  Georgia: 'Georgia, serif',
  'Times New Roman': '"Times New Roman", Times, serif',
  'Courier New': '"Courier New", Courier, monospace',
};

// Theme values reach CSS, so anything unexpected falls back to a safe default
// (templates are validated on save, but an IR could come from anywhere).
function safeTheme(t: TemplateTheme) {
  const font = (f: string) => FONT_STACKS[f as keyof typeof FONT_STACKS] ?? FONT_STACKS.Arial;
  return {
    heading: font(t.headingFont),
    body: font(t.bodyFont),
    color: /^#[0-9a-fA-F]{6}$/.test(t.color) ? t.color : '#1E293B',
    size: Number.isFinite(t.fontSize) ? Math.min(16, Math.max(8, t.fontSize)) : 11,
  };
}

// Number and text, as the heading reads: a non-breaking space apart, so the number
// never ends a line on its own.
export const headingText = (n: Extract<DocNode, { kind: 'heading' }>) => (n.number ? (n.text ? `${n.number}\u00a0${n.text}` : n.number) : n.text);

export interface RenderHtmlOptions {
  // Images may also load from this origin's public asset and diagram URLs (a browser preview);
  // otherwise only data: URIs are embedded (what the PDF renderer gets).
  imageOrigin?: string;
  // The entry editor's document view, from an edit mode IR: each part showing a field
  // carries data-path (its entry path) and can be focused, empty fields and hidden
  // sections show as slots, and the document is laid out on page sheets (one per explicit
  // page break) with the header and footer on each.
  edit?: boolean;
  // Page sheets without the marks: the document view's print view, from the export's own IR.
  // Implied by `edit`.
  sheets?: boolean;
}

// The attributes of an element showing the field at `path` (edit mode).
const pathAttrs = (path: string | undefined, edit: boolean) => (edit && path ? ` data-path="${escapeHtml(path)}" tabindex="0"` : '');

// A text with its field values marked (edit mode); an empty field without a fallback
// shows its name.
function partsHtml(parts: TextPart[]): string {
  return parts.map(p => {
    if (!p.path) return lines(p.text);
    const cls = p.empty ? 'field empty' : 'field';
    return `<span class="${cls}"${pathAttrs(p.path, true)}>${p.text ? lines(p.text) : escapeHtml(p.label ?? '')}</span>`;
  }).join('');
}

// Only images we embedded ourselves, or this app's signed asset and diagram URLs.
function safeImageSrc(src: string, imageOrigin?: string): string | null {
  if (/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(src)) return src;
  if (imageOrigin && (src.startsWith(`${imageOrigin}/v1/assets/`) || src.startsWith(`${imageOrigin}/v1/diagrams/`)) && !/["'<>\s]/.test(src)) return src;
  return null;
}

function imgHtml(src: string, alt: string, widthPercent: number, caption: string | undefined, imageOrigin?: string): string {
  const safe = safeImageSrc(src, imageOrigin);
  if (!safe) return '';
  const w = Math.min(100, Math.max(10, Math.round(widthPercent)));
  return `<figure class="picture"><img src="${escapeHtml(safe)}" alt="${escapeHtml(alt)}" style="width:${w}%">` +
    (caption ? `<figcaption class="caption">${lines(caption)}</figcaption>` : '') + '</figure>';
}

function runHtml(r: TextRunIR): string {
  let html = r.text === '\n' ? '<br>' : lines(r.text);
  if (r.code) html = `<code>${html}</code>`;
  if (r.bold) html = `<strong>${html}</strong>`;
  if (r.italic) html = `<em>${html}</em>`;
  if (r.underline) html = `<u>${html}</u>`;
  if (r.strike) html = `<s>${html}</s>`;
  // Hrefs were checked when saved; check again, since an IR could come from anywhere.
  if (r.href && SAFE_HREF.test(r.href)) html = `<a href="${escapeHtml(r.href)}" rel="noopener noreferrer">${html}</a>`;
  return html;
}

function richHtml(blocks: RichBlockIR[], imageOrigin?: string): string {
  return blocks.map(b => {
    switch (b.type) {
      case 'paragraph': return `<p>${b.runs.map(runHtml).join('')}</p>`;
      case 'heading': return `<h${b.level} class="rich-heading">${b.runs.map(runHtml).join('')}</h${b.level}>`;
      case 'list': {
        const tag = b.ordered ? 'ol' : 'ul';
        const start = b.ordered && b.start !== 1 ? ` start="${Math.trunc(b.start)}"` : '';
        return `<${tag}${start}>${b.items.map(i => `<li>${richHtml(i, imageOrigin)}</li>`).join('')}</${tag}>`;
      }
      case 'quote': return `<blockquote>${richHtml(b.blocks, imageOrigin)}</blockquote>`;
      case 'codeBlock': {
        const lang = b.language ? ` data-language="${escapeHtml(b.language)}"` : '';
        return `<pre class="rich-code"${lang}><code>${escapeHtml(b.code)}</code></pre>`;
      }
      case 'table':
        return `<table class="rich-table"><tbody>${b.rows.map(r =>
          `<tr>${r.cells.map(c => {
            const tag = c.header ? 'th' : 'td';
            return `<${tag}>${richHtml(c.blocks, imageOrigin)}</${tag}>`;
          }).join('')}</tr>`).join('')}</tbody></table>`;
      case 'embeddedEntry':
        return `<div class="embedded-entry">${escapeHtml(b.title || b.entryId)}</div>`;
      case 'image': return b.src ? imgHtml(b.src, b.alt, 100, b.caption, imageOrigin) : '';
    }
  }).join('');
}

function tocHtml(nodes: DocNode[]): string {
  const items = nodes.filter((n): n is Extract<DocNode, { kind: 'heading' }> => n.kind === 'heading' && n.level <= 2);
  return `<ul class="toc">${items.map(h => `<li class="toc-${h.level}">${escapeHtml(headingText(h))}</li>`).join('')}</ul>`;
}

function nodeHtml(n: DocNode, all: DocNode[], imageOrigin: string | undefined, edit: boolean): string {
  // In edit mode, a text with fields in it shows them marked.
  const textHtml = (text: string, parts: TextPart[] | undefined) => (edit && parts ? partsHtml(parts) : lines(text));
  switch (n.kind) {
    case 'heading': {
      const inner = edit && n.parts ? (n.number ? `${escapeHtml(n.number)}\u00a0` : '') + partsHtml(n.parts) : escapeHtml(headingText(n));
      return `<h${n.level}${n.pageBreakBefore ? ' class="page-break-before"' : ''}>${inner}</h${n.level}>`;
    }
    case 'paragraph':
      if (n.style === 'bullet') return `<ul><li>${textHtml(n.text, n.parts)}</li></ul>`;
      return `<p${n.style === 'body' ? '' : ` class="${n.style}"`}>${textHtml(n.text, n.parts)}</p>`;
    case 'rich':
      return `<div class="rich"${pathAttrs(n.source, edit)}>${richHtml(n.blocks, imageOrigin)}</div>`;
    case 'picture': {
      const img = imgHtml(n.src, n.alt, n.widthPercent, n.caption, imageOrigin);
      return edit && n.source ? `<div${pathAttrs(n.source, edit)}>${img}</div>` : img;
    }
    case 'list': {
      const tag = n.ordered ? 'ol' : 'ul';
      return `<${tag}${pathAttrs(n.source, edit)}>${n.items.map(i => `<li>${lines(i)}</li>`).join('')}</${tag}>`;
    }
    case 'table': {
      const cell = (r: number, c: number) => { const parts = n.cells?.[r]?.[c]; return edit && parts ? partsHtml(parts) : lines(n.rows[r]?.[c] ?? ''); };
      const rowAttrs = (r: number) => pathAttrs(n.rowSources?.[r], edit);
      if (n.labelColumn) {
        return `<table class="labels"${pathAttrs(n.source, edit)}><tbody>` +
          n.rows.map((row, r) => `<tr${rowAttrs(r)}><th scope="row">${cell(r, 0)}</th>` + row.slice(1).map((_, c) => `<td>${cell(r, c + 1)}</td>`).join('') + '</tr>').join('') + '</tbody></table>';
      }
      return `<table${pathAttrs(n.source, edit)}><thead><tr>` + n.header.map(h => `<th>${escapeHtml(h)}</th>`).join('') + '</tr></thead><tbody>' +
        n.rows.map((row, r) => `<tr${rowAttrs(r)}>` + row.map((_, c) => `<td>${cell(r, c)}</td>`).join('') + '</tr>').join('') + '</tbody></table>';
    }
    case 'image':
      return `<div class="figure" role="img" aria-label="${escapeHtml(n.alt)}"${pathAttrs(n.source, edit)}>${n.svg}</div>` +
        (n.caption ? `<p class="caption">${lines(n.caption)}</p>` : '');
    case 'cover':
      return `<div class="cover"><div class="cover-inner">${n.nodes.map(c => nodeHtml(c, all, imageOrigin, edit)).join('\n')}</div></div>`;
    case 'toc':
      return tocHtml(all);
    case 'pageBreak':
      return '<div class="page-break"></div>';
    case 'slot':
      return edit ? `<div class="slot${n.add ? ' add' : ''}"${pathAttrs(n.path, edit)}>${n.add ? 'Add to ' : ''}${escapeHtml(n.text)}</div>` : '';
  }
}

// Edit mode and the print view: the nodes on page sheets. A sheet ends at a page break and after a cover;
// a heading with pageBreakBefore starts one (unless the sheet is still empty).
function sheets(doc: DocumentIR, imageOrigin: string | undefined, edit: boolean): string {
  const groups: DocNode[][] = [[]];
  const current = () => groups[groups.length - 1]!;
  for (const n of doc.nodes) {
    if (n.kind === 'heading' && n.pageBreakBefore && current().length) groups.push([]);
    if (n.kind !== 'pageBreak') current().push(n);
    if (n.kind === 'pageBreak' || n.kind === 'cover') groups.push([]);
  }
  if (groups.length > 1 && current().length === 0) groups.pop();
  const band = (cls: string, b: { left: string; right: string }, page: number) => {
    const fill = (s: string) => escapeHtml(s.replace(/\{\{\s*\$page\s*\}\}/g, String(page)));
    return b.left || b.right ? `<div class="${cls}"><span>${fill(b.left)}</span><span>${fill(b.right)}</span></div>` : '';
  };
  return groups.map((nodes, i) =>
    `<section class="sheet" aria-label="Page ${i + 1}">${band('sheet-header', doc.page.header, i + 1)}` +
    nodes.map(n => nodeHtml(n, doc.nodes, imageOrigin, edit)).join('\n') +
    `${band('sheet-footer', doc.page.footer, i + 1)}</section>`).join('\n');
}

export function renderHtml(doc: DocumentIR, options: RenderHtmlOptions = {}): string {
  // It goes into the CSP, so only a plain origin is accepted.
  const imageOrigin = options.imageOrigin && /^https?:\/\/[a-z0-9.:[\]-]+$/i.test(options.imageOrigin) ? options.imageOrigin : undefined;
  const t = safeTheme(doc.theme);
  const { margins } = doc.page;
  const mm = (v: number) => (Number.isFinite(v) ? Math.min(60, Math.max(0, v)) : 20);
  const edit = !!options.edit;
  const onSheets = edit || !!options.sheets;
  const [pageWidth, pageHeight] = doc.page.size === 'Letter' ? [215.9, 279.4] : [210, 297];
  // The document view's page sheets.
  const sheetCss = `
html { background: #e5e7eb; }
body { background: transparent; padding: 24px 0; }
.sheet { position: relative; width: ${pageWidth}mm; min-height: ${pageHeight}mm; margin: 0 auto 24px; background: white;
  padding: ${mm(margins.top)}mm ${mm(margins.right)}mm ${mm(margins.bottom)}mm ${mm(margins.left)}mm; box-shadow: 0 1px 4px rgba(0,0,0,.25); }
.sheet-header, .sheet-footer { position: absolute; left: ${mm(margins.left)}mm; right: ${mm(margins.right)}mm; display: flex; justify-content: space-between;
  gap: 1em; font-size: 9pt; color: #555; }
.sheet-header { top: ${Math.max(4, mm(margins.top) / 2 - 2)}mm; }
.sheet-footer { bottom: ${Math.max(4, mm(margins.bottom) / 2 - 2)}mm; }
.cover { min-height: ${pageHeight - mm(margins.top) - mm(margins.bottom) - 2}mm; }
a { pointer-events: none; }
`;
  // Edit mode's marks on what can be clicked.
  const editCss = `
[data-path] { cursor: pointer; border-radius: 2px; }
[data-path]:hover { outline: 2px dashed #93c5fd; outline-offset: 2px; }
[data-path]:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }
[data-path].selected { outline: 2px solid #2563eb; outline-offset: 2px; background-color: rgba(37, 99, 235, 0.08); }
tr[data-path].selected { outline-offset: -2px; }
.field.empty { color: #64748b; font-style: italic; background: #f1f5f9; padding: 0 0.2em; }
.field.empty:empty::before { content: '…'; }
.slot { margin: 0.4em 0; padding: 0.35em 0.7em; border: 1px dashed #94a3b8; border-radius: 4px; color: #475569;
  font-family: Arial, Helvetica, sans-serif; font-size: 9.5pt; font-style: normal; }
.slot.add { border-style: dotted; color: #64748b; }
.slot.add::before { content: '+ '; }
`;
  const css = `
*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
@page { size: ${doc.page.size === 'Letter' ? 'Letter' : 'A4'}; margin: ${mm(margins.top)}mm ${mm(margins.right)}mm ${mm(margins.bottom)}mm ${mm(margins.left)}mm; }
body { font-family: ${t.body}; font-size: ${t.size}pt; color: #111; background: white; }
h1, h2, h3, h4 { font-family: ${t.heading}; color: ${t.color}; }
h1 { font-size: ${t.size + 5}pt; font-weight: bold; margin: 1.4em 0 0.6em; }
h2 { font-size: ${t.size + 2}pt; margin: 1.2em 0 0.3em; }
h3 { font-size: ${t.size + 1}pt; font-style: italic; margin: 1em 0 0.2em; }
h4 { font-size: ${t.size}pt; margin: 0.8em 0 0.2em; }
p, li { line-height: 1.5; }
p { margin: 0.4em 0 0.2em; }
ul, ol { margin: 0.3em 0 0.5em 1.4em; }
li { margin-bottom: 0.15em; }
.title { font-size: ${t.size * 2}pt; font-weight: bold; color: ${t.color}; line-height: 1.3; margin-bottom: 0.4em; }
.subtitle { font-size: ${t.size + 3}pt; color: #333; margin-top: 0.5em; }
.label { font-family: ${t.heading}; font-size: ${t.size - 0.5}pt; font-style: italic; color: ${t.color}; margin: 0.5em 0 0; }
.value { margin: 0.1em 0 0.4em 1em; color: #222; }
.caption { font-size: ${t.size - 1}pt; font-weight: bold; color: #444; text-align: center; margin-top: 0.3em; }
.muted { color: #888; font-style: italic; }
.code { color: #111111; font-family: "Courier New", Courier, monospace; font-size: 8pt }
.picture { margin: 0.8em 0; text-align: center; break-inside: avoid; }
.picture img { max-width: 100%; height: auto; }
.rich li > p { margin: 0; }
.rich blockquote { margin: 0.5em 0 0.5em 1em; padding-left: 0.8em; border-left: 3px solid #ccc; color: #444; }
.rich code { font-family: "Courier New", Courier, monospace; font-size: 0.95em; }
.rich pre.rich-code { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 4px; padding: 8px 10px; margin: 0.5em 0; overflow-x: auto; white-space: pre-wrap; }
.rich .embedded-entry { border-left: 3px solid ${t.color}; background: #f8fafc; padding: 6px 10px; margin: 0.5em 0; font-weight: bold; }
.rich a { color: ${t.color}; }
table { width: 100%; border-collapse: collapse; margin: 0.5em 0 0.8em; font-size: ${t.size - 1}pt; }
th { background: ${t.color}; color: white; font-weight: bold; text-align: left; padding: 5px 8px; }
td { padding: 4px 8px; border-bottom: 1px solid #ddd; vertical-align: top; }
tr:last-child td { border-bottom: none; }
table.labels th { background: #f3f4f6; color: inherit; width: 32%; vertical-align: top; border-bottom: 1px solid #ddd; }
table.labels tr:last-child th { border-bottom: none; }
.figure { text-align: center; margin: 1em 0 0; }
.figure svg { max-width: 100%; height: auto; }
.cover { display: flex; align-items: center; justify-content: center; min-height: 24cm; text-align: center; break-after: page; }
.cover-inner { max-width: 14cm; }
.toc { list-style: none; margin-left: 0; }
.toc-2 { margin-left: 1.5em; }
.page-break-before { break-before: page; }
.page-break { break-after: page; }
${onSheets ? sheetCss : ''}${edit ? editCss : ''}`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:${imageOrigin ? ` ${escapeHtml(imageOrigin)}` : ''}">
<title>${escapeHtml(doc.title)}</title>
<style>${css}</style>
</head>
<body>
${onSheets ? sheets(doc, imageOrigin, edit) : doc.nodes.map(n => nodeHtml(n, doc.nodes, imageOrigin, false)).join('\n')}
</body>
</html>`;
}