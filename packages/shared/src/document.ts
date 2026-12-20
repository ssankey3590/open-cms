// The intermediate document representation (IR) and the resolver that builds it from
// a template and an entry. Pure, so the browser previews exactly what the server
// renders. Every string in the IR is plain text; renderers escape it.
import { contextDiagramSvg } from './contextDiagram';
import { isMarkdownField, markdownFieldDoc } from './markdownText';
import { isRichTextDoc, isRichTextEmpty, richTextPlain, richTextToIR, type RichBlockIR } from './richText';
import type { EntryValues } from './entries';
import { BLOCK_KEY, subfields, type FieldDef } from './fields';
import { isTableEmpty, isTableValue } from './tables';
import { isDiagramValue } from './diagrams';
import { assetIdOf, captionOf } from './captions';
import { nextHeadingNumber, type Outline } from './headingNumbers';
import {
  PLACEHOLDER,
  placeholderPath,
  type DocumentTemplateDef,
  type OutputFormat,
  type PageSettings,
  type TemplateBlock,
  type TemplateTheme,
  type TextStyle,
} from './templates';

// Edit mode (resolveDocument's `edit` option, for the entry editor's document view) also
// says where each part comes from: `source` is the entry path of the field a node shows
// ('contacts.2.email'), `parts` a text split into literal text and field values. `slot`
// nodes stand for what the document leaves out: an empty field, a hidden section, the end
// of a list to add to. Exports never use edit mode, and only renderHtml reads these.
export interface TextPart {
  text: string;
  path?: string;        // the field this text is the value of
  label?: string;       // …its name
  empty?: boolean;      // the field is empty (text is the fallback, if any)
}

export type DocNode =
  | { kind: 'heading'; level: 1 | 2 | 3 | 4; number?: string; text: string; pageBreakBefore?: boolean; parts?: TextPart[] }
  | { kind: 'paragraph'; style: TextStyle; text: string; parts?: TextPart[] }      // text may contain line breaks
  | { kind: 'list'; ordered: boolean; items: string[]; source?: string }
  | { kind: 'rich'; blocks: RichBlockIR[]; source?: string }                      // a rich text field, formatting kept
  // An image asset. src is what the renderer embeds: a data: URI on the server, the public URL in a preview.
  | { kind: 'picture'; assetId: string; src: string; width: number; height: number; alt: string; widthPercent: number; caption?: string; source?: string }
  // labelColumn: no header row; each row's first cell names it. In edit mode, `cells` are
  // the rows' cells as parts and `rowSources` the list item each row shows.
  | { kind: 'table'; header: string[]; rows: string[][]; labelColumn?: boolean; source?: string; cells?: TextPart[][][]; rowSources?: string[] }
  | { kind: 'image'; svg: string; width: number; height: number; alt: string; caption?: string; source?: string }
  | { kind: 'cover'; nodes: DocNode[] }
  | { kind: 'toc' }
  | { kind: 'pageBreak' }
  | { kind: 'slot'; path: string; text: string; add?: boolean };

export interface DocumentIR {
  title: string;
  theme: TemplateTheme;
  // Header and footer texts are resolved, except {{$page}}, which renderers fill in.
  page: PageSettings;
  nodes: DocNode[];
}

// Bounds the output of nested repeats (500 × 500 × … items).
export const MAX_DOCUMENT_NODES = 20_000;

export class DocumentTooLargeError extends Error {
  constructor() {
    super(`The document would have more than ${MAX_DOCUMENT_NODES} parts. Shorten the lists or the template.`);
  }
}

// A value with the field that describes it (for select labels, Yes/No …), and where it is
// in the entry (when it's a field's value or a list item, not a $block).
interface Bound { value: unknown; field: FieldDef | null; fields: FieldDef[] | null; path?: string }
interface Scope { alias: string; item: Bound; index: number }

const isBlank = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

// Whether an `if` block shows: filled-in text, a list with a filled-in item, true, a number …
export function isFilled(v: unknown): boolean {
  if (isRichTextDoc(v)) return !isRichTextEmpty(v);
  if (isTableValue(v)) return !isTableEmpty(v);
  if (Array.isArray(v)) return v.some(isFilled);
  if (v && typeof v === 'object') return Object.values(v).some(isFilled);
  if (typeof v === 'boolean') return v;
  return !isBlank(v);
}

// Titles of the entries references point at, and of the assets asset fields hold, by id.
export type ReferenceTitles = Record<string, string>;

// The images a document can show, by asset id (and diagrams by render id): where to get
// each one, and its size.
export type DocumentImages = Record<string, { src: string; width: number; height: number; alt: string }>;

export function formatValue(value: unknown, field: FieldDef | null, refs: ReferenceTitles = {}): string {
  if (Array.isArray(value)) return value.map(v => formatValue(v, field && { ...field, multiple: false } as FieldDef, refs)).filter(Boolean).join(', ');
  if (isBlank(value)) return '';
  if (field?.type === 'select') return field.options.choices.find(c => c.value === value)?.label ?? String(value);
  if (field?.type === 'taxonomy') return refs[`taxonomy:${field.taxonomy}:${String(value)}`] ?? String(value);
  if (field?.type === 'reference') return refs[String(value)] ?? '';   // a missing one prints nothing
  if (field?.type === 'asset') return refs[assetIdOf(value) ?? ''] ?? '';
  if (isRichTextDoc(value)) return richTextPlain(value);
  // Markdown prints as its text: formatted only where a template prints formatted text.
  if (field && isMarkdownField(field)) return richTextPlain(markdownFieldDoc(field, value));
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'object') return '';
  return String(value);
}

interface Context {
  schema: FieldDef[];
  values: EntryValues;
  refs: ReferenceTitles;
  images: DocumentImages;
  format: OutputFormat;
  count: number;
  edit: boolean;
}

// A modular blocks item's block type (its BLOCK_KEY), if it is one.
function blockTypeOf(v: unknown): unknown {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>)[BLOCK_KEY] : undefined;
}

function lookup(path: string, ctx: Context, scopes: Scope[]): Bound | { index: number } | null {
  const [first, ...rest] = path.split('.');
  const scope = [...scopes].reverse().find(s => s.alias === first);
  let current: Bound;
  if (scope) {
    if (rest.length === 1 && rest[0] === '$index') return { index: scope.index };
    current = scope.item;
  } else {
    const field = ctx.schema.find(f => f.uid === first) ?? null;
    current = { value: ctx.values[first!], field, fields: subfields(field ?? undefined), ...(field && { path: first }) };
  }
  for (const part of rest) {
    if (part === '$index') return null;
    // A modular blocks item's block type.
    if (part === '$block') return { value: blockTypeOf(current.value), field: null, fields: null };
    const obj = current.value;
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    const field = current.fields?.find(f => f.uid === part) ?? null;
    current = { value: (obj as Record<string, unknown>)[part], field, fields: subfields(field ?? undefined), ...(field && current.path && { path: `${current.path}.${part}` }) };
  }
  return current;
}

// A text with its placeholders filled in, as parts: literal text, and each placeholder's
// value with the field it comes from.
function interpolateParts(text: string, ctx: Context, scopes: Scope[], keep: string[] = []): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const m of text.matchAll(PLACEHOLDER)) {
    if (m.index > last) parts.push({ text: text.slice(last, m.index) });
    last = m.index + m[0].length;
    const [whole, captured, fallback] = m as unknown as [string, string, string | undefined];
    const path = placeholderPath(captured);
    if (keep.includes(path)) { parts.push({ text: whole }); continue; }
    const found = lookup(path, ctx, scopes);
    const out = !found ? '' : 'index' in found ? String(found.index) : formatValue(found.value, found.field, ctx.refs);
    const shown = out === '' ? (fallback ?? '').trim() : out;
    const source = found && !('index' in found) && found.path && found.field ? { path: found.path, label: found.field.displayName } : null;
    parts.push({ text: shown, ...(source && { ...source, ...(out === '' && { empty: true }) }) });
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}

const joinParts = (parts: TextPart[]) => parts.map(p => p.text).join('');

function interpolate(text: string, ctx: Context, scopes: Scope[], keep: string[] = []): string {
  return joinParts(interpolateParts(text, ctx, scopes, keep));
}

function listItems(path: string, ctx: Context, scopes: Scope[]): Bound[] {
  const found = lookup(path, ctx, scopes);
  if (!found || 'index' in found || !Array.isArray(found.value)) return [];
  const itemField = found.field && ({ ...found.field, multiple: false } as FieldDef);
  const blocks = found.field?.type === 'blocks' ? found.field.blocks : null;
  return found.value.map((value, i) => ({
    value, field: itemField,
    // A modular blocks item has its own block type's fields, not every block type's: a
    // template naming another type's field finds nothing there (in edit mode, no slot the
    // entry can't hold).
    fields: blocks ? blocks.find(b => b.uid === blockTypeOf(value))?.fields ?? null : found.fields,
    ...(found.path && { path: `${found.path}.${i}` }),
  }));
}

// The field a block shows (edit mode), when it is one of the entry's fields.
function sourceOf(path: string, ctx: Context, scopes: Scope[]): { path: string; field: FieldDef } | null {
  if (!ctx.edit) return null;
  const found = lookup(path, ctx, scopes);
  return found && !('index' in found) && found.path && found.field ? { path: found.path, field: found.field } : null;
}

function resolveBlocks(blocks: TemplateBlock[], ctx: Context, scopes: Scope[], outline: Outline): DocNode[] {
  const out: DocNode[] = [];
  const push = (n: DocNode) => {
    if (++ctx.count > MAX_DOCUMENT_NODES) throw new DocumentTooLargeError();
    out.push(n);
  };
  const text = (s: string, s2: Scope[] = scopes) => interpolate(s, ctx, s2);
  // Edit mode: an empty field the block would show, as a place to fill it in.
  const slotFor = (path: string, s2: Scope[] = scopes): boolean => {
    const src = sourceOf(path, ctx, s2);
    if (src) push({ kind: 'slot', path: src.path, text: src.field.displayName });
    return !!src;
  };

  for (const b of blocks) {
    if (b.only && b.only !== ctx.format) continue;
    switch (b.type) {
      case 'heading': {
        const number = b.numbered ? nextHeadingNumber(outline, b.level, b.numbering) : undefined;
        const parts = interpolateParts(b.text, ctx, scopes);
        push({
          kind: 'heading', level: b.level, text: joinParts(parts), ...(number && { number }), ...(b.pageBreakBefore && { pageBreakBefore: true }),
          ...(ctx.edit && parts.some(p => p.path) && { parts }),
        });
        break;
      }
      case 'text': {
        const parts = interpolateParts(b.text, ctx, scopes);
        const t = joinParts(parts);
        // Edit mode keeps a text with an empty field in it, so the field can be filled in.
        if (t.trim() || (ctx.edit && parts.some(p => p.path))) push({ kind: 'paragraph', style: b.style ?? 'body', text: t, ...(ctx.edit && parts.some(p => p.path) && { parts }) });
        else if (b.emptyText) push({ kind: 'paragraph', style: b.style ?? 'body', text: text(b.emptyText) });
        break;
      }
      case 'richText': {
        const found = lookup(b.path, ctx, scopes);
        const value = found && !('index' in found) ? found.value : null;
        const field = found && !('index' in found) ? found.field : null;
        // Rich text, or a Markdown field's text read as rich text.
        const doc = isRichTextDoc(value) ? value : field && isMarkdownField(field) ? markdownFieldDoc(field, value) : null;
        const source = sourceOf(b.path, ctx, scopes)?.path;
        if (doc && !isRichTextEmpty(doc)) push({ kind: 'rich', blocks: withImages(richTextToIR(doc), ctx.images, ctx.refs), ...(source && { source }) });
        else if (!slotFor(b.path) && b.emptyText) push({ kind: 'paragraph', style: 'body', text: text(b.emptyText) });
        break;
      }
      case 'image': {
        const found = lookup(b.path, ctx, scopes);
        const value = found && !('index' in found) ? found.value : null;
        // A file field holds an asset id; a diagram field a value naming its render. The
        // picture's own caption comes before the template's.
        const id = assetIdOf(value) ?? (isDiagramValue(value) ? value.id ?? '' : '');
        const img = ctx.images[id];
        const source = sourceOf(b.path, ctx, scopes)?.path;
        if (img) {
          const caption = captionOf(value) || (b.caption ? text(b.caption) : '');
          push({
            kind: 'picture', assetId: id, src: img.src, width: img.width, height: img.height, alt: img.alt,
            widthPercent: b.width ?? 100, ...(caption && { caption }), ...(source && { source }),
          });
        } else if (id && ctx.refs[id]) {
          // A file that isn't an image: its title.
          push({ kind: 'paragraph', style: 'body', text: ctx.refs[id]!, ...(source && { parts: [{ text: ctx.refs[id]!, path: source }] }) });
        } else if (id && source) {
          // Not drawn yet (a diagram before its render arrives): still something to click.
          push({ kind: 'slot', path: source, text: sourceOf(b.path, ctx, scopes)!.field.displayName });
        } else if (!slotFor(b.path) && b.emptyText) {
          push({ kind: 'paragraph', style: 'body', text: text(b.emptyText) });
        }
        break;
      }
      case 'list': {
        const items = listItems(b.path, ctx, scopes).map(i => formatValue(i.value, i.field, ctx.refs)).filter(Boolean);
        const source = sourceOf(b.path, ctx, scopes)?.path;
        if (items.length) push({ kind: 'list', ordered: !!b.ordered, items, ...(source && { source }) });
        else if (!slotFor(b.path) && b.emptyText) push({ kind: 'list', ordered: false, items: [text(b.emptyText)] });
        break;
      }
      case 'table': {
        // A cell's text, and in edit mode its parts (an empty cell shows emptyCell).
        const cellParts = (s: string, s2: Scope[] = scopes): TextPart[] => {
          const parts = interpolateParts(s, ctx, s2);
          return joinParts(parts) ? parts : [...parts, { text: b.emptyCell ?? '' }];
        };
        const items = b.path ? listItems(b.path, ctx, scopes) : [];
        const cells = b.path
          ? items.map((item, i) => {
              const s2 = [...scopes, { alias: b.alias ?? 'row', item, index: i + 1 }];
              return b.columns.map(c => cellParts(c.text, s2));
            })
          : (b.rows ?? []).map(r => b.columns.map((_, i) => cellParts(r[i] ?? '')));
        const rows = cells.map(r => r.map(joinParts));
        const source = b.path ? sourceOf(b.path, ctx, scopes)?.path : undefined;
        if (rows.length) {
          push({
            kind: 'table', header: b.columns.map(c => text(c.header)), rows, ...(b.labelColumn && { labelColumn: true }),
            ...(ctx.edit && { cells, ...(source && { source, rowSources: items.map(i => i.path ?? '') }) }),
          });
        } else if (!(b.path && slotFor(b.path)) && b.emptyText) push({ kind: 'paragraph', style: 'body', text: text(b.emptyText) });
        break;
      }
      case 'tableField': {
        const found = lookup(b.path, ctx, scopes);
        const value = found && !('index' in found) ? found.value : null;
        if (isTableValue(value) && !isTableEmpty(value)) {
          const cell = (c: unknown) => (typeof c === 'string' && c.trim() !== '' ? c : b.emptyCell ?? '');
          const rows = value.rows.filter(r => r.some(c => typeof c === 'string' && c.trim() !== ''));
          const source = sourceOf(b.path, ctx, scopes)?.path;
          push({ kind: 'table', header: value.header.map(h => String(h ?? '')), rows: rows.map(r => value.header.map((_, i) => cell(r[i]))), ...(source && { source }) });
        } else if (!slotFor(b.path) && b.emptyText) {
          push({ kind: 'paragraph', style: 'body', text: text(b.emptyText) });
        }
        break;
      }
      case 'repeat': {
        listItems(b.path, ctx, scopes).forEach((item, i) => {
          out.push(...resolveBlocks(b.children, ctx, [...scopes, { alias: b.alias, item, index: i + 1 }], outline));
        });
        // Edit mode: after the items, a place to add one.
        const src = sourceOf(b.path, ctx, scopes);
        if (src && (src.field.multiple || src.field.type === 'blocks')) push({ kind: 'slot', path: src.path, text: src.field.displayName, add: true });
        break;
      }
      case 'if': {
        const found = lookup(b.path, ctx, scopes);
        const value = found && ('index' in found ? found.index : found.value);
        const filled = b.equals !== undefined
          ? (Array.isArray(value) ? value.map(String).includes(b.equals) : value !== undefined && value !== null && String(value) === b.equals)
          : !!found && ('index' in found || isFilled(found.value));
        if (filled !== !!b.not) out.push(...resolveBlocks(b.children, ctx, scopes, outline));
        else if (!b.not) {
          // Edit mode: a hidden section shows what it waits for (not a block type's $block test,
          // which picks what a list item shows).
          const src = sourceOf(b.path, ctx, scopes);
          if (src) {
            const label = b.equals !== undefined && src.field.type === 'select' ? src.field.options.choices.find(c => c.value === b.equals)?.label ?? b.equals : b.equals;
            push({ kind: 'slot', path: src.path, text: label === undefined ? src.field.displayName : `Shown when ${src.field.displayName} is ${label}` });
          }
        }
        break;
      }
      case 'cover':
        push({ kind: 'cover', nodes: resolveBlocks(b.children, ctx, scopes, outline) });
        break;
      case 'diagram': {
        const pairs = listItems(b.path, ctx, scopes).map(i => {
          const o = (i.value && typeof i.value === 'object' ? i.value : {}) as Record<string, unknown>;
          return { from: String(o[b.from] ?? ''), to: String(o[b.to] ?? '') };
        });
        const svg = contextDiagramSvg(pairs, text(b.label) || 'System');
        const source = sourceOf(b.path, ctx, scopes)?.path;
        if (svg) push({ kind: 'image', svg: svg.svg, width: svg.width, height: svg.height, alt: 'Context diagram', ...(b.caption && { caption: text(b.caption) }), ...(source && { source }) });
        else if (!slotFor(b.path) && b.emptyText) push({ kind: 'paragraph', style: 'muted', text: text(b.emptyText) });
        break;
      }
      case 'toc':
        push({ kind: 'toc' });
        break;
      case 'pageBreak':
        push({ kind: 'pageBreak' });
        break;
    }
  }
  return out;
}

// Attaches src and size to rich text images and live titles to embedded entries; images that can't be shown are left out.
export function withImages(blocks: RichBlockIR[], images: DocumentImages, refs: ReferenceTitles = {}): RichBlockIR[] {
  return blocks.flatMap((b): RichBlockIR[] => {
    if (b.type === 'image') {
      const img = images[b.assetId];
      return img ? [{ ...b, src: img.src, width: img.width, height: img.height, alt: b.alt || img.alt }] : [];
    }
    if (b.type === 'embeddedEntry') {
      const liveTitle = refs[b.entryId];
      return [{ ...b, title: liveTitle || b.title }];
    }
    if (b.type === 'table') {
      return [{ ...b, rows: b.rows.map(r => ({ cells: r.cells.map(c => ({ ...c, blocks: withImages(c.blocks, images, refs) })) })) }];
    }
    if (b.type === 'quote') return [{ ...b, blocks: withImages(b.blocks, images, refs) }];
    if (b.type === 'list') return [{ ...b, items: b.items.map(i => withImages(i, images, refs)) }];
    return [b];
  });
}

// `schema` should be resolved (no global field references); `values` are the entry's
// fields; `refs` the titles of entries and assets it links to; `images` the image
// assets it can show. `edit`: the IR for the document editor (see TextPart).
export function resolveDocument(
  template: DocumentTemplateDef, schema: FieldDef[], values: EntryValues, format: OutputFormat, title = '',
  refs: ReferenceTitles = {}, images: DocumentImages = {}, options: { edit?: boolean } = {},
): DocumentIR {
  const ctx: Context = { schema, values, refs, images, format, count: 0, edit: !!options.edit };
  const pageText = (s: string) => interpolate(s, ctx, [], ['$page']);
  const { page } = template;
  return {
    title,
    theme: template.theme,
    page: {
      ...page,
      header: { left: pageText(page.header.left), right: pageText(page.header.right) },
      footer: { left: pageText(page.footer.left), right: pageText(page.footer.right) },
    },
    nodes: resolveBlocks(template.layout, ctx, [], []),
  };
}
// The entry paths an edit mode IR shows (its sources, field parts and slots): what the
// document editor can reach by clicking.
export function documentPaths(ir: DocumentIR): Set<string> {
  const paths = new Set<string>();
  const parts = (ps: TextPart[] | undefined) => ps?.forEach(p => p.path && paths.add(p.path));
  const visit = (n: DocNode) => {
    switch (n.kind) {
      case 'heading': case 'paragraph': parts(n.parts); break;
      case 'table':
        if (n.source) paths.add(n.source);
        n.cells?.forEach(r => r.forEach(parts));
        n.rowSources?.forEach(p => p && paths.add(p));
        break;
      case 'list': case 'rich': case 'picture': case 'image': if (n.source) paths.add(n.source); break;
      case 'slot': paths.add(n.path); break;
      case 'cover': n.nodes.forEach(visit); break;
      default: break;
    }
  };
  ir.nodes.forEach(visit);
  return paths;
}
