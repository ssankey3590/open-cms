// Rich text is stored as ProseMirror JSON (what the TipTap editor produces), never as
// HTML (docs/design.md §6). The server doesn't trust that JSON: sanitizeRichText()
// rebuilds it from an allowlist of nodes, marks and attributes, so stored rich text
// can only ever contain what the renderers know how to escape.
//
// Besides text, a document can hold pictures: images (project assets, by id) and draw.io
// diagrams, whose node's attributes are a diagram field's value ({ xml, caption, id, width,
// height }; the server renders them on save like diagram fields, see collectDiagrams). Both
// can have a caption (captions.ts).
import { captionOf, cleanCaption } from './captions';
import { cleanDiagramValue, type DiagramValue } from './diagrams';

export interface RichTextMark { type: 'bold' | 'italic' | 'underline' | 'strike' | 'code' | 'link'; attrs?: { href: string } }
export interface RichTextNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: RichTextNode[];
  text?: string;
  marks?: RichTextMark[];
}
export interface RichTextDoc { type: 'doc'; content: RichTextNode[] }

export const RICH_TEXT_LIMITS = {
  maxNodes: 10_000,
  maxDepth: 12,
  maxText: 100_000,
  maxDiagrams: 20,
  maxTableRows: 100,
  maxTableCols: 20,
  maxEmbeddedEntries: 50,
  maxLanguageLength: 40,
} as const;

const BLOCK_NODES = ['paragraph', 'heading', 'bulletList', 'orderedList', 'blockquote', 'codeBlock', 'table', 'image', 'diagram', 'embeddedEntry'] as const;

// An image or embedded entry is referenced by its 24-character ObjectId; never a URL.
const ASSET_ID = /^[0-9a-f]{24}$/;
const CODE_LANGUAGE = /^[a-z0-9_+#.-]{1,40}$/i;
const CONTENT_TYPE_UID = /^[a-z][a-z0-9_]{0,63}$/;
const MARKS = ['bold', 'italic', 'underline', 'strike', 'code', 'link'] as const;

// Links may only go to web pages or e-mail addresses (no javascript:, data: …).
export const SAFE_HREF = /^(https?:\/\/|mailto:)[^\s<>"']+$/i;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function isRichTextDoc(v: unknown): v is RichTextDoc {
  return isObject(v) && v.type === 'doc' && Array.isArray(v.content);
}

// The text of a document, a line per paragraph (for placeholders, search and "is it empty").
// `diagram`: a line for each rendered diagram (Word templates put a marker there).
export function richTextPlain(doc: unknown, opts: { diagram?: (id: string) => string } = {}): string {
  if (!isRichTextDoc(doc)) return '';
  const lines: string[] = [];
  const inline = (nodes: RichTextNode[] = []) => nodes.map(n => (n.type === 'hardBreak' ? '\n' : n.text ?? '')).join('');
  const walk = (nodes: RichTextNode[] = []) => nodes.forEach(n => {
    if (n.type === 'paragraph' || n.type === 'heading' || n.type === 'codeBlock') lines.push(inline(n.content));
    else if (n.type === 'embeddedEntry') { if (typeof n.attrs?.title === 'string' && n.attrs.title.trim()) lines.push(n.attrs.title.trim()); }
    else if (n.type === 'diagram') { if (opts.diagram && typeof n.attrs?.id === 'string') lines.push(opts.diagram(n.attrs.id)); }
    else walk(n.content);
  });
  walk(doc.content);
  return lines.join('\n').trim();
}

// Not filled in: nothing, or a document without text, images, diagrams or embedded entries. Anything else
// (say, an HTML string) isn't empty, so validation reports it instead of treating it as blank.
export const isRichTextEmpty = (v: unknown) => v === undefined || v === null || v === '' ||
  (isRichTextDoc(v) && richTextPlain(v) === '' && richTextImages(v).length === 0 && richTextDiagrams(v).length === 0 && richTextEmbeddedEntries(v).length === 0);

// Rebuilds `input` from what's allowed. Unknown marks and attributes are dropped (and
// unsafe links lose their link); an unknown node type, or a document that is too big,
// is an error.
export function sanitizeRichText(input: unknown): { doc: RichTextDoc } | { error: string } {
  if (!isRichTextDoc(input)) return { error: 'Not a rich text document' };
  let nodes = 0;
  let textLength = 0;
  let diagrams = 0;
  let embeddedEntries = 0;

  const fail = (error: string): never => { throw new RichTextError(error); };
  const count = () => { if (++nodes > RICH_TEXT_LIMITS.maxNodes) fail('The text is too long'); };

  const marks = (raw: unknown): RichTextMark[] | undefined => {
    if (!Array.isArray(raw)) return undefined;
    const out: RichTextMark[] = [];
    for (const m of raw) {
      if (!isObject(m) || !(MARKS as readonly string[]).includes(String(m.type))) continue;
      if (out.some(o => o.type === m.type)) continue;
      if (m.type === 'link') {
        const href = isObject(m.attrs) && typeof m.attrs.href === 'string' ? m.attrs.href.trim() : '';
        if (SAFE_HREF.test(href) && href.length <= 2000) out.push({ type: 'link', attrs: { href } });
        continue;
      }
      out.push({ type: m.type as RichTextMark['type'] });
    }
    return out.length ? out : undefined;
  };

  const inline = (raw: unknown): RichTextNode[] => {
    if (raw === undefined) return [];
    if (!Array.isArray(raw)) return fail('Malformed rich text');
    return raw.map((n): RichTextNode => {
      count();
      if (!isObject(n)) return fail('Malformed rich text');
      if (n.type === 'hardBreak') return { type: 'hardBreak' };
      if (n.type !== 'text' || typeof n.text !== 'string' || n.text === '') return fail(`Unsupported content in rich text: ${String(n.type)}`);
      textLength += n.text.length;
      if (textLength > RICH_TEXT_LIMITS.maxText) fail('The text is too long');
      const m = marks(n.marks);
      return { type: 'text', text: n.text, ...(m && { marks: m }) };
    });
  };

  const plainTextContent = (raw: unknown): RichTextNode[] => {
    if (raw === undefined) return [];
    if (!Array.isArray(raw)) return fail('Malformed rich text');
    const out: RichTextNode[] = [];
    for (const n of raw) {
      count();
      if (!isObject(n) || n.type !== 'text' || typeof n.text !== 'string') return fail('Code blocks can only contain plain text');
      if (n.text === '') continue;
      textLength += n.text.length;
      if (textLength > RICH_TEXT_LIMITS.maxText) fail('The text is too long');
      out.push({ type: 'text', text: n.text });
    }
    return out;
  };

  const blocks = (raw: unknown, depth: number, inTable = false): RichTextNode[] => {
    if (depth > RICH_TEXT_LIMITS.maxDepth) fail('Lists and quotes are nested too deeply');
    if (!Array.isArray(raw)) return fail('Malformed rich text');
    return raw.map(n => block(n, depth, inTable));
  };

  const block = (n: unknown, depth: number, inTable = false): RichTextNode => {
    count();
    if (!isObject(n) || !(BLOCK_NODES as readonly string[]).includes(String(n.type))) {
      return fail(`Unsupported content in rich text: ${isObject(n) ? String(n.type) : typeof n}`);
    }
    switch (n.type) {
      case 'codeBlock': {
        const attrs = isObject(n.attrs) ? n.attrs : {};
        const rawLang = typeof attrs.language === 'string' ? attrs.language.trim().slice(0, RICH_TEXT_LIMITS.maxLanguageLength) : '';
        const language = rawLang && CODE_LANGUAGE.test(rawLang) ? rawLang : undefined;
        const content = plainTextContent(n.content);
        return {
          type: 'codeBlock',
          ...(language && { attrs: { language } }),
          ...(content.length && { content }),
        };
      }
      case 'table': {
        if (inTable) return fail('Tables cannot be nested inside tables');
        if (!Array.isArray(n.content) || n.content.length === 0) return fail('A table must have at least one row');
        if (n.content.length > RICH_TEXT_LIMITS.maxTableRows) return fail(`A table can have at most ${RICH_TEXT_LIMITS.maxTableRows} rows`);
        const rows = n.content.map((row): RichTextNode => {
          count();
          if (!isObject(row) || row.type !== 'tableRow' || !Array.isArray(row.content) || row.content.length === 0) {
            return fail('Malformed table row in rich text');
          }
          if (row.content.length > RICH_TEXT_LIMITS.maxTableCols) {
            return fail(`A table can have at most ${RICH_TEXT_LIMITS.maxTableCols} columns`);
          }
          const cells = row.content.map((cell): RichTextNode => {
            count();
            if (!isObject(cell) || (cell.type !== 'tableHeader' && cell.type !== 'tableCell')) {
              return fail('Malformed table cell in rich text');
            }
            const cellBlocks = cell.content === undefined ? [] : blocks(cell.content, depth + 1, true);
            return { type: cell.type, content: cellBlocks };
          });
          return { type: 'tableRow', content: cells };
        });
        return { type: 'table', content: rows };
      }
      case 'embeddedEntry': {
        if (++embeddedEntries > RICH_TEXT_LIMITS.maxEmbeddedEntries) {
          fail(`Rich text can hold at most ${RICH_TEXT_LIMITS.maxEmbeddedEntries} embedded entries`);
        }
        const attrs = isObject(n.attrs) ? n.attrs : {};
        if (typeof attrs.entryId !== 'string' || !ASSET_ID.test(attrs.entryId)) {
          return fail('An embedded entry in the rich text has no valid entry ID');
        }
        const contentTypeUid = typeof attrs.contentTypeUid === 'string' && CONTENT_TYPE_UID.test(attrs.contentTypeUid)
          ? attrs.contentTypeUid
          : undefined;
        const title = typeof attrs.title === 'string' && attrs.title.trim() ? attrs.title.trim().slice(0, 300) : undefined;
        return {
          type: 'embeddedEntry',
          attrs: {
            entryId: attrs.entryId,
            ...(contentTypeUid && { contentTypeUid }),
            ...(title && { title }),
          },
        };
      }
      case 'image': {
        const attrs = isObject(n.attrs) ? n.attrs : {};
        if (typeof attrs.assetId !== 'string' || !ASSET_ID.test(attrs.assetId)) return fail('An image in the rich text has no file');
        const alt = typeof attrs.alt === 'string' ? attrs.alt.slice(0, 500) : '';
        const caption = cleanCaption(attrs.caption);
        if ('error' in caption) return fail(`An image in the rich text: ${caption.error}`);
        return { type: 'image', attrs: { assetId: attrs.assetId, alt, ...(caption.caption && { caption: caption.caption }) } };
      }
      case 'diagram': {
        if (++diagrams > RICH_TEXT_LIMITS.maxDiagrams) fail(`Rich text can hold at most ${RICH_TEXT_LIMITS.maxDiagrams} diagrams`);
        const r = cleanDiagramValue(n.attrs);
        if ('error' in r) return fail(`A diagram in the rich text: ${r.error}`);
        return { type: 'diagram', attrs: { ...r.value } };
      }
      case 'paragraph': {
        const content = inline(n.content);
        return { type: 'paragraph', ...(content.length && { content }) };
      }
      case 'heading': {
        const level = isObject(n.attrs) ? Number(n.attrs.level) : 2;
        const content = inline(n.content);
        return { type: 'heading', attrs: { level: Math.min(4, Math.max(2, Number.isInteger(level) ? level : 2)) }, ...(content.length && { content }) };
      }
      case 'bulletList':
      case 'orderedList': {
        if (!Array.isArray(n.content)) return fail('Malformed rich text');
        const items = n.content.map((item): RichTextNode => {
          count();
          if (!isObject(item) || item.type !== 'listItem') return fail('Malformed rich text');
          return { type: 'listItem', content: blocks(item.content, depth + 1) };
        });
        const start = isObject(n.attrs) ? Number(n.attrs.start) : 1;
        return n.type === 'orderedList'
          ? { type: 'orderedList', attrs: { start: Number.isInteger(start) && start > 0 && start < 100_000 ? start : 1 }, content: items }
          : { type: 'bulletList', content: items };
      }
      default:   // blockquote
        return { type: 'blockquote', content: blocks(n.content, depth + 1) };
    }
  };

  try {
    return { doc: { type: 'doc', content: blocks(input.content, 0) } };
  } catch (err) {
    if (err instanceof RichTextError) return { error: err.message };
    throw err;
  }
}

class RichTextError extends Error {}

// ── For the document IR ──────────────────────────────────────────────────────

// A stretch of text with its formatting; '\n' is a line break.
export interface TextRunIR { text: string; bold?: true; italic?: true; underline?: true; strike?: true; code?: true; href?: string }

export interface RichTableCellIR {
  header: boolean;
  blocks: RichBlockIR[];
}

export interface RichTableRowIR {
  cells: RichTableCellIR[];
}

export type RichBlockIR =
  | { type: 'paragraph'; runs: TextRunIR[] }
  | { type: 'heading'; level: 2 | 3 | 4; runs: TextRunIR[] }
  | { type: 'list'; ordered: boolean; start: number; items: RichBlockIR[][] }
  | { type: 'quote'; blocks: RichBlockIR[] }
  | { type: 'codeBlock'; language?: string; code: string }
  | { type: 'table'; rows: RichTableRowIR[] }
  | { type: 'embeddedEntry'; entryId: string; contentTypeUid?: string; title: string }
  // The renderer gets src and size from the document's images (resolveDocument); without them it's left out.
  // A diagram is an image too, named by its render id (like a diagram field's picture node).
  | { type: 'image'; assetId: string; alt: string; caption?: string; src?: string; width?: number; height?: number };

const withCaption = (attrs: unknown) => { const caption = captionOf(attrs); return caption ? { caption } : {}; };

export function richTextToIR(doc: RichTextDoc): RichBlockIR[] {
  const runs = (nodes: RichTextNode[] = []): TextRunIR[] => nodes.map(n => {
    if (n.type === 'hardBreak') return { text: '\n' };
    const run: TextRunIR = { text: n.text ?? '' };
    for (const m of n.marks ?? []) {
      if (m.type === 'link') { if (m.attrs && SAFE_HREF.test(m.attrs.href)) run.href = m.attrs.href; }
      else run[m.type] = true;
    }
    return run;
  });
  const blocks = (nodes: RichTextNode[] = []): RichBlockIR[] => nodes.map((n): RichBlockIR => {
    switch (n.type) {
      case 'heading': return { type: 'heading', level: (Math.min(4, Math.max(2, Number(n.attrs?.level) || 2))) as 2 | 3 | 4, runs: runs(n.content) };
      case 'bulletList':
      case 'orderedList':
        return { type: 'list', ordered: n.type === 'orderedList', start: Number(n.attrs?.start) || 1, items: (n.content ?? []).map(i => blocks(i.content)) };
      case 'blockquote': return { type: 'quote', blocks: blocks(n.content) };
      case 'codeBlock': {
        const language = typeof n.attrs?.language === 'string' && n.attrs.language ? n.attrs.language : undefined;
        const code = (n.content ?? []).map(c => c.text ?? '').join('');
        return { type: 'codeBlock', ...(language && { language }), code };
      }
      case 'table':
        return {
          type: 'table',
          rows: (n.content ?? []).map(row => ({
            cells: (row.content ?? []).map(cell => ({
              header: cell.type === 'tableHeader',
              blocks: blocks(cell.content),
            })),
          })),
        };
      case 'embeddedEntry':
        return {
          type: 'embeddedEntry',
          entryId: String(n.attrs?.entryId ?? ''),
          ...(typeof n.attrs?.contentTypeUid === 'string' && { contentTypeUid: n.attrs.contentTypeUid }),
          title: typeof n.attrs?.title === 'string' ? n.attrs.title : '',
        };
      case 'image': return { type: 'image', assetId: String(n.attrs?.assetId ?? ''), alt: String(n.attrs?.alt ?? ''), ...withCaption(n.attrs) };
      case 'diagram': return { type: 'image', assetId: typeof n.attrs?.id === 'string' ? n.attrs.id : '', alt: '', ...withCaption(n.attrs) };
      default: return { type: 'paragraph', runs: runs(n.content) };
    }
  });
  return blocks(doc.content);
}
// The asset ids of the images in a document.
export function richTextImages(doc: unknown): string[] {
  if (!isRichTextDoc(doc)) return [];
  const out: string[] = [];
  const walk = (nodes: RichTextNode[] = []) => nodes.forEach(n => {
    if (n.type === 'image' && typeof n.attrs?.assetId === 'string') out.push(n.attrs.assetId);
    walk(n.content);
  });
  walk(doc.content);
  return out;
}

// The diagrams in a document: each diagram node's attributes, the objects themselves (the
// server fills in each render's id and size in place, as for diagram fields).
export function richTextDiagrams(doc: unknown): DiagramValue[] {
  if (!isRichTextDoc(doc)) return [];
  const out: DiagramValue[] = [];
  const walk = (nodes: RichTextNode[] = []) => nodes.forEach(n => {
    if (n.type === 'diagram' && n.attrs && typeof n.attrs.xml === 'string') out.push(n.attrs as unknown as DiagramValue);
    if (Array.isArray(n.content)) walk(n.content);
  });
  walk(doc.content);
  return out;
}

// The embedded entries in a document (by entryId).
export function richTextEmbeddedEntries(doc: unknown): { entryId: string; contentTypeUid?: string; title?: string }[] {
  if (!isRichTextDoc(doc)) return [];
  const out: { entryId: string; contentTypeUid?: string; title?: string }[] = [];
  const walk = (nodes: RichTextNode[] = []) => nodes.forEach(n => {
    if (n.type === 'embeddedEntry' && n.attrs && typeof n.attrs.entryId === 'string' && ASSET_ID.test(n.attrs.entryId)) {
      out.push({
        entryId: n.attrs.entryId,
        ...(typeof n.attrs.contentTypeUid === 'string' && { contentTypeUid: n.attrs.contentTypeUid }),
        ...(typeof n.attrs.title === 'string' && { title: n.attrs.title }),
      });
    }
    if (Array.isArray(n.content)) walk(n.content);
  });
  walk(doc.content);
  return out;
}
