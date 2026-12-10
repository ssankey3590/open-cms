// Document templates (docs/design.md §6): a list of blocks bound to entry fields,
// plus page settings and a theme. resolveDocument() turns template + entry into the
// document IR; the HTML (PDF) and Word renderers only ever see the IR.
//
// Text in blocks may contain placeholders: {{project_title}}, {{event.from}} inside a
// repeat aliased "event", {{event.$index}} (1-based position), {{section.$block}} (the
// block type of a modular blocks item), and a fallback after a pipe: {{version|1.0}}.
// Placeholders are plain lookups, never expressions. A table field prints through its
// own block (tableField), not a placeholder.
import { z } from 'zod/mini';
import { UID_PATTERN, subfields, type FieldDef } from './fields';
import { NUMBER_FORMAT_MAX, NUMBER_START_PATTERN, NUMBER_STYLES, type HeadingNumbering } from './headingNumbers';
import { isMarkdownField } from './markdownText';

export const OUTPUT_FORMATS = ['pdf', 'docx', 'md'] as const;
export type OutputFormat = (typeof OUTPUT_FORMATS)[number];

export const OUTPUT_FORMAT_LABELS: Record<OutputFormat, string> = { pdf: 'PDF', docx: 'Word', md: 'Markdown' };
// A Markdown export is a zip: the .md file and a folder of its pictures.
export const OUTPUT_FORMAT_EXTENSIONS: Record<OutputFormat, string> = { pdf: 'pdf', docx: 'docx', md: 'zip' };

// 'blocks': designed in the editor; 'docx' and 'markdown': an uploaded file with
// {{placeholders}} (docxTemplates.ts, markdown.ts), which makes only its own kind of file.
export type TemplateKind = 'blocks' | 'docx' | 'markdown';
export const FILE_TEMPLATE_KINDS = { docx: { label: 'Word', format: 'docx' }, markdown: { label: 'Markdown', format: 'md' } } as const;

export const isFileTemplate = (kind: TemplateKind | undefined): kind is keyof typeof FILE_TEMPLATE_KINDS => kind === 'docx' || kind === 'markdown';

export function templateFormats(kind: TemplateKind | undefined): OutputFormat[] {
  return kind === 'docx' || kind === 'markdown' ? [FILE_TEMPLATE_KINDS[kind].format] : [...OUTPUT_FORMATS];
}

export const TEXT_STYLES = ['body', 'title', 'subtitle', 'label', 'value', 'caption', 'muted', 'bullet', 'code'] as const;
export type TextStyle = (typeof TEXT_STYLES)[number];

export const TEXT_STYLE_LABELS: Record<TextStyle, string> = {
  body: 'Body text',
  title: 'Title',
  subtitle: 'Subtitle',
  label: 'Label (small italic heading)',
  value: 'Value (indented)',
  caption: 'Caption',
  muted: 'Note (grey italic)',
  bullet: 'Single bullet point',
  code: 'Code (monospace)'
};

// `only` limits a block to one output format (e.g. a table of contents in Word only).
interface BlockBase {
  only?: OutputFormat;
}

export interface HeadingBlock extends BlockBase {
  type: 'heading';
  level: 1 | 2 | 3 | 4;
  text: string;
  numbered?: boolean;           // outline numbering: 1, 1.1, 1.1.1 …
  numbering?: HeadingNumbering; // a numbered heading's style, format, number set by hand …
  pageBreakBefore?: boolean;
}
export interface TextBlock extends BlockBase {
  type: 'text';
  text: string;
  style?: TextStyle;
  emptyText?: string;           // shown when the text comes out empty; otherwise the block is left out
}
export interface RichTextBlock extends BlockBase {
  type: 'richText';
  path: string;                 // a rich text field, rendered with its formatting
  emptyText?: string;
}
export interface ImageBlock extends BlockBase {
  type: 'image';
  path: string;                 // a file field holding an image, or a diagram field
  width?: number;               // % of the text width (default 100)
  caption?: string;
  emptyText?: string;
}
export interface ListBlock extends BlockBase {
  type: 'list';
  path: string;                 // a field with multiple values
  ordered?: boolean;
  emptyText?: string;
}
export interface TableColumn {
  header: string;
  text: string;                 // per row; in a `path` table, placeholders can use the row alias
}
export interface TableBlock extends BlockBase {
  type: 'table';
  columns: TableColumn[];
  path?: string;                // one row per item of this list…
  alias?: string;               // …named this in the column texts (default "row")
  rows?: string[][];            // …or fixed rows of cell texts
  emptyText?: string;           // shown instead of the table when there are no rows
  emptyCell?: string;           // shown in empty cells
  labelColumn?: boolean;        // no header row; the first column names each row (labels and values)
}
export interface TableFieldBlock extends BlockBase {
  type: 'tableField';
  path: string;                 // a table field, printed with its own columns and rows
  emptyText?: string;           // shown instead of the table when it has no rows
  emptyCell?: string;
}
export interface RepeatBlock extends BlockBase {
  type: 'repeat';
  path: string;
  alias: string;
  children: TemplateBlock[];
}
export interface IfBlock extends BlockBase {
  type: 'if';
  path: string;                 // shown when the value is filled in (a non-empty list, text, true …)
  equals?: string;              // …or when it equals this (a select's stored value, a block type's uid via $block)
  not?: boolean;                // …or when it isn't
  children: TemplateBlock[];
}
export interface CoverBlock extends BlockBase {
  type: 'cover';                // a title page, followed by a page break
  children: TemplateBlock[];
}
export interface DiagramBlock extends BlockBase {
  type: 'diagram';
  kind: 'context';              // work context diagram: who interacts with whom
  path: string;                 // list of interactions
  from: string;                 // field of each item naming the initiating party
  to: string;                   // …and the other party
  label: string;                // text in the central system box
  caption?: string;
  emptyText?: string;           // when there are no interactions
}
export interface TocBlock extends BlockBase {
  type: 'toc';
}
export interface PageBreakBlock extends BlockBase {
  type: 'pageBreak';
}

export type TemplateBlock =
  | HeadingBlock | TextBlock | RichTextBlock | ImageBlock | ListBlock | TableBlock | TableFieldBlock | RepeatBlock | IfBlock | CoverBlock | DiagramBlock | TocBlock | PageBreakBlock;
export type BlockType = TemplateBlock['type'];
export const BLOCK_TYPES: readonly BlockType[] = ['heading', 'text', 'richText', 'image', 'list', 'table', 'tableField', 'repeat', 'if', 'cover', 'diagram', 'toc', 'pageBreak'];

export const BLOCK_TYPE_LABELS: Record<BlockType, string> = {
  heading: 'Heading',
  text: 'Text',
  richText: 'Formatted text',
  image: 'Image or diagram',
  list: 'Bulleted list',
  table: 'Table',
  tableField: 'Table field',
  repeat: 'Repeat for each item',
  if: 'Show if filled in',
  cover: 'Cover page',
  diagram: 'Context diagram',
  toc: 'Table of contents',
  pageBreak: 'Page break',
};

export const hasChildren = (b: TemplateBlock): b is RepeatBlock | IfBlock | CoverBlock =>
  b.type === 'repeat' || b.type === 'if' || b.type === 'cover';

export interface TemplateTheme {
  headingFont: string;
  bodyFont: string;
  color: string;                // headings and table headers, #RRGGBB
  fontSize: number;             // body text, pt
}

export interface PageSettings {
  size: 'A4' | 'Letter';
  margins: { top: number; right: number; bottom: number; left: number };   // mm
  // Placeholders work here too, plus {{$page}} for the page number.
  header: { left: string; right: string };
  footer: { left: string; right: string };
}

export interface DocumentTemplateDef {
  layout: TemplateBlock[];
  theme: TemplateTheme;
  page: PageSettings;
}

export const DEFAULT_THEME: TemplateTheme = { headingFont: 'Arial', bodyFont: 'Arial', color: '#1E293B', fontSize: 12 };

export const DEFAULT_PAGE: PageSettings = {
  size: 'Letter',
  margins: { top: 20, right: 20, bottom: 20, left: 20 },
  header: { left: '', right: '' },
  footer: { left: '', right: 'Page {{$page}}' },
};

// Fonts every renderer can rely on (Word substitutes; the PDF image has these installed).
export const FONTS = ['Arial', 'Verdana', 'Helvetica', 'Georgia', 'Times New Roman', 'Courier New'] as const;

export const TEMPLATE_LIMITS = {
  maxBlocks: 500,
  maxDepth: 8,
  maxText: 5000,
  maxColumns: 12,
  maxRows: 50,
} as const;

// ── Structure (Zod) ──────────────────────────────────────────────────────────

// A field path: uids (or a repeat alias first) joined by dots. `$index` only as the last part.
export const PATH_PATTERN = /^[a-z][a-z0-9_]{0,63}(\.[a-z][a-z0-9_]{0,63})*(\.\$(index|block))?$/;

const text = z.string().check(z.maxLength(TEMPLATE_LIMITS.maxText));
const path = z.string().check(z.regex(PATH_PATTERN, 'Use a field uid, or uids joined by dots'));
const alias = z.string().check(z.regex(UID_PATTERN, 'Use lowercase letters, numbers and underscores, starting with a letter'));
const only = z.optional(z.enum(OUTPUT_FORMATS));
const headingNumbering = z.strictObject({
  style: z.optional(z.enum(NUMBER_STYLES)),
  format: z.optional(z.string().check(z.maxLength(NUMBER_FORMAT_MAX), z.regex(/#/, 'Put # where the number goes, like Section #'))),
  levelOnly: z.optional(z.boolean()),
  start: z.optional(z.string().check(z.regex(NUMBER_START_PATTERN, 'Use numbers joined by dots, like 2.1'))),
  hidden: z.optional(z.boolean()),
});

export const templateBlockSchema: z.ZodMiniType<TemplateBlock> = z.lazy(() =>
  z.discriminatedUnion('type', [
    z.strictObject({
      type: z.literal('heading'), only,
      level: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
      text, numbered: z.optional(z.boolean()), numbering: z.optional(headingNumbering), pageBreakBefore: z.optional(z.boolean()),
    }),
    z.strictObject({ type: z.literal('text'), only, text, style: z.optional(z.enum(TEXT_STYLES)), emptyText: z.optional(text) }),
    z.strictObject({ type: z.literal('richText'), only, path, emptyText: z.optional(text) }),
    z.strictObject({
      type: z.literal('image'), only, path, width: z.optional(z.number().check(z.minimum(10), z.maximum(100))),
      caption: z.optional(text), emptyText: z.optional(text),
    }),
    z.strictObject({ type: z.literal('list'), only, path, ordered: z.optional(z.boolean()), emptyText: z.optional(text) }),
    z.strictObject({
      type: z.literal('table'), only,
      columns: z.array(z.strictObject({ header: text, text })).check(z.minLength(1, 'Add at least one column'), z.maxLength(TEMPLATE_LIMITS.maxColumns)),
      path: z.optional(path), alias: z.optional(alias),
      rows: z.optional(z.array(z.array(text).check(z.maxLength(TEMPLATE_LIMITS.maxColumns))).check(z.maxLength(TEMPLATE_LIMITS.maxRows))),
      emptyText: z.optional(text), emptyCell: z.optional(text), labelColumn: z.optional(z.boolean()),
    }),
    z.strictObject({ type: z.literal('tableField'), only, path, emptyText: z.optional(text), emptyCell: z.optional(text) }),
    z.strictObject({ type: z.literal('repeat'), only, path, alias, children: z.array(templateBlockSchema) }),
    z.strictObject({ type: z.literal('if'), only, path, equals: z.optional(z.string().check(z.maxLength(200))), not: z.optional(z.boolean()), children: z.array(templateBlockSchema) }),
    z.strictObject({ type: z.literal('cover'), only, children: z.array(templateBlockSchema) }),
    z.strictObject({
      type: z.literal('diagram'), only, kind: z.literal('context'),
      path, from: alias, to: alias, label: text, caption: z.optional(text), emptyText: z.optional(text),
    }),
    z.strictObject({ type: z.literal('toc'), only }),
    z.strictObject({ type: z.literal('pageBreak'), only }),
  ]),
);

const mm = z.number().check(z.minimum(0), z.maximum(60));
const headerText = z.string().check(z.maxLength(200));

export const templateDefSchema = z.strictObject({
  layout: z.array(templateBlockSchema),
  theme: z.strictObject({
    headingFont: z.enum(FONTS),
    bodyFont: z.enum(FONTS),
    color: z.string().check(z.regex(/^#[0-9a-fA-F]{6}$/, 'Use a color like #1A5276')),
    fontSize: z.number().check(z.minimum(8), z.maximum(16)),
  }),
  page: z.strictObject({
    size: z.enum(['A4', 'Letter']),
    margins: z.strictObject({ top: mm, right: mm, bottom: mm, left: mm }),
    header: z.strictObject({ left: headerText, right: headerText }),
    footer: z.strictObject({ left: headerText, right: headerText }),
  }),
});

// ── Checks against the content type ──────────────────────────────────────────

// path: from the layout root, e.g. [3, 'children', 0] is the first block inside the
// fourth top-level block. The template editor uses it to highlight blocks.
export interface TemplateIssue {
  path: (string | number)[];
  message: string;
}

// Placeholders in a text: {{ path }} or {{ path | fallback }}. The path is captured with
// the spaces around it (read it through placeholderPath): no two parts of the pattern may
// match the same characters, or an unclosed {{ before a long run of spaces backtracks for ages.
export const PLACEHOLDER = /\{\{([^{}|]+)(?:\|([^{}]*))?\}\}/g;

// A placeholder's path without the spaces around it; one of only spaces keeps its last.
export const placeholderPath = (captured: string) => captured.trim() || captured.slice(-1);

interface Scope { alias: string; fields: FieldDef[] | null; field: FieldDef }

// Fields that hold a list of items: `multiple` ones, and modular blocks.
const isList = (f: FieldDef) => !!f.multiple || f.type === 'blocks';

// Follows `path` through the schema. Returns the field it names, '$index' for an
// alias's position, or an error message.
function lookupPath(path: string, schema: FieldDef[], scopes: Scope[]): FieldDef | '$index' | string {
  const [first, ...rest] = path.split('.');
  const scope = [...scopes].reverse().find(s => s.alias === first);
  let field: FieldDef | undefined;
  let fields: FieldDef[] | null;
  if (scope) {
    if (rest[0] === '$index' && rest.length === 1) return '$index';
    if (rest[0] === '$block' && rest.length === 1) {
      return scope.field.type === 'blocks' ? '$index' : '$block only works on an item of a modular blocks field';
    }
    if (rest.length === 0) return scope.field;
    fields = scope.fields;
  } else {
    if (first === '$page') return 'Page numbers ({{$page}}) only work in page headers and footers';
    field = schema.find(f => f.uid === first);
    if (!field) return `There's no field "${first}"`;
    fields = subfields(field);
  }
  for (const part of rest) {
    if (part === '$index' || part === '$block') return `${part} only works on a repeat alias, e.g. {{event.${part}}}`;
    if (field?.type === 'reference') return `"${field.uid}" is a reference: it prints the linked entry's title, and its fields can't be reached from a template`;
    if (field?.type === 'asset') return `"${field.uid}" is a file: it prints the file's title`;
    if (field?.type === 'table') return `"${field.uid}" is a table: print it with a "Table field" block`;
    if (field?.type === 'diagram') return `"${field.uid}" is a diagram: print it with an "Image or diagram" block`;
    if (!fields) return `"${path}" goes inside a field that has no subfields`;
    if (field && isList(field)) return `"${field.uid}" holds a list; repeat over it to reach its items`;
    field = fields.find(f => f.uid === part);
    if (!field) return `There's no field "${part}" in "${path}"`;
    fields = subfields(field);
  }
  return field!;
}

// Structural validation plus the paths each block refers to. Paths that don't match
// the schema are reported as issues but don't make the template invalid: fields can
// be removed after a template is written, and they then render as empty.
export function validateTemplate(input: unknown, schema: FieldDef[]): {
  template: DocumentTemplateDef | null;
  errors: TemplateIssue[];
  warnings: TemplateIssue[];
} {
  const parsed = templateDefSchema.safeParse(input);
  if (!parsed.success) {
    return {
      template: null,
      errors: parsed.error.issues.map(i => ({ path: i.path.slice(1) as (string | number)[], message: i.message })),
      warnings: [],
    };
  }
  const tpl = parsed.data as DocumentTemplateDef;
  const errors: TemplateIssue[] = [];
  const warnings: TemplateIssue[] = [];
  let count = 0;

  const checkText = (s: string, at: (string | number)[], scopes: Scope[]) => {
    for (const m of s.matchAll(PLACEHOLDER)) {
      const p = placeholderPath(m[1]!);
      if (!PATH_PATTERN.test(p)) { warnings.push({ path: at, message: `"{{${p}}}" isn't a field path` }); continue; }
      const found = lookupPath(p, schema, scopes);
      if (typeof found === 'string' && found !== '$index') warnings.push({ path: at, message: found });
      else if (typeof found !== 'string' && found.type === 'table') warnings.push({ path: at, message: `{{${p}}} is a table, which prints nothing here: use a "Table field" block` });
      else if (typeof found !== 'string' && found.type === 'diagram') warnings.push({ path: at, message: `{{${p}}} is a diagram, which prints nothing here: use an "Image or diagram" block` });
    }
  };
  const checkList = (p: string, at: (string | number)[], scopes: Scope[]): FieldDef | null => {
    const found = lookupPath(p, schema, scopes);
    if (typeof found === 'string') { warnings.push({ path: at, message: found === '$index' ? `"${p}" isn't a list` : found }); return null; }
    if (!isList(found)) { warnings.push({ path: at, message: `"${found.displayName}" doesn't hold multiple values` }); return null; }
    return found;
  };
  const itemScope = (alias: string, list: FieldDef | null): Scope | null =>
    list && { alias, field: { ...list, multiple: false } as FieldDef, fields: subfields(list) };

  const walk = (blocks: TemplateBlock[], at: (string | number)[], scopes: Scope[], depth: number) => {
    if (depth > TEMPLATE_LIMITS.maxDepth) {
      errors.push({ path: at, message: `Blocks can be nested at most ${TEMPLATE_LIMITS.maxDepth} levels deep` });
      return;
    }
    blocks.forEach((b, i) => {
      const here = [...at, i];
      count++;
      switch (b.type) {
        case 'heading': {
          checkText(b.text, here, scopes);
          const parts = b.numbering?.start?.split('.').length ?? 0;
          if (parts > b.level) errors.push({ path: here, message: `A level ${b.level} heading's number has at most ${b.level} part${b.level > 1 ? 's, like 2.1' : ', like 2'}` });
          if (b.numbering && !b.numbered) warnings.push({ path: here, message: 'Numbering settings only apply to a numbered heading' });
          break;
        }
        case 'text': checkText(b.text, here, scopes); break;
        case 'list': checkList(b.path, here, scopes); break;
        case 'image': {
          const found = lookupPath(b.path, schema, scopes);
          if (typeof found === 'string') warnings.push({ path: here, message: found === '$index' ? `"${b.path}" isn't a file or diagram field` : found });
          else if (found.type !== 'asset' && found.type !== 'diagram') warnings.push({ path: here, message: `"${found.displayName}" isn't a file or diagram field` });
          if (b.caption) checkText(b.caption, here, scopes);
          break;
        }
        case 'richText': {
          const found = lookupPath(b.path, schema, scopes);
          if (typeof found === 'string') warnings.push({ path: here, message: found === '$index' ? `"${b.path}" isn't a rich text or Markdown field` : found });
          else if (found.type !== 'rich_text' && !isMarkdownField(found)) warnings.push({ path: here, message: `"${found.displayName}" isn't a rich text or Markdown field` });
          break;
        }
        case 'table': {
          if (!!b.path === !!b.rows) errors.push({ path: here, message: 'A table takes its rows from a list or from fixed rows, not both' });
          const rowScope = b.path ? itemScope(b.alias ?? 'row', checkList(b.path, here, scopes)) : null;
          const inner = rowScope ? [...scopes, rowScope] : scopes;
          b.columns.forEach(c => { checkText(c.header, here, scopes); checkText(c.text, here, inner); });
          b.rows?.forEach(r => r.forEach(cell => checkText(cell, here, scopes)));
          break;
        }
        case 'tableField': {
          const found = lookupPath(b.path, schema, scopes);
          if (typeof found === 'string') warnings.push({ path: here, message: found === '$index' ? `"${b.path}" isn't a table field` : found });
          else if (found.type !== 'table') warnings.push({ path: here, message: `"${found.displayName}" isn't a table field` });
          break;
        }
        case 'repeat': {
          const s = itemScope(b.alias, checkList(b.path, here, scopes));
          walk(b.children, [...here, 'children'], s ? [...scopes, s] : scopes, depth + 1);
          break;
        }
        case 'if': {
          const found = lookupPath(b.path, schema, scopes);
          if (typeof found === 'string' && found !== '$index') warnings.push({ path: here, message: found });
          // A block type test: without Equals it passes for every block type.
          const blocks = found === '$index' && b.path.endsWith('.$block') ? [...scopes].reverse().find(s => s.alias === b.path.split('.')[0])?.field : null;
          if (blocks?.type === 'blocks') {
            if (b.equals === undefined) warnings.push({ path: here, message: 'A "$block" test needs Equals: the block type whose blocks it shows' });
            else if (!blocks.blocks.some(t => t.uid === b.equals)) warnings.push({ path: here, message: `"${b.equals}" isn't a block type of "${blocks.displayName}"` });
          }
          walk(b.children, [...here, 'children'], scopes, depth + 1);
          break;
        }
        case 'cover': walk(b.children, [...here, 'children'], scopes, depth + 1); break;
        case 'diagram': {
          const list = checkList(b.path, here, scopes);
          if (list && list.type !== 'group') warnings.push({ path: here, message: 'A context diagram needs a list of groups' });
          if (list?.type === 'group') {
            for (const key of [b.from, b.to]) {
              if (!list.fields.some(f => f.uid === key)) warnings.push({ path: here, message: `"${list.displayName}" has no field "${key}"` });
            }
          }
          checkText(b.label, here, scopes);
          if (b.caption) checkText(b.caption, here, scopes);
          break;
        }
        default: break;
      }
    });
  };
  walk(tpl.layout, [], [], 1);
  if (count > TEMPLATE_LIMITS.maxBlocks) errors.push({ path: [], message: `A template can have at most ${TEMPLATE_LIMITS.maxBlocks} blocks` });

  return { template: errors.length ? null : tpl, errors, warnings };
}

// ── The template every content type gets without writing one ─────────────────

// Values a table cell can show.
const isCellField = (f: FieldDef) => !f.multiple && ['text', 'number', 'date', 'select', 'boolean'].includes(f.type);

// ── Groups printed as tables (printAs: 'table') ─────────────────────────────

export interface TableCellPath { header: string; path: string }   // path: from the group, e.g. 'contact.email'

// The group's fields a table cell can show, as text: values, lists of values (joined),
// rich text (as plain text), linked entries and files (their titles), and the fields of
// a single group inside it (named "Group › Field"). `left` gets the ones it can't:
// tables, diagrams, images and lists of groups.
export function tableCells(fields: FieldDef[], left: FieldDef[] = [], prefix = '', label = ''): TableCellPath[] {
  return fields.flatMap((f): TableCellPath[] => {
    const path = prefix ? `${prefix}.${f.uid}` : f.uid;
    const header = `${label}${f.displayName}`;
    if (f.type === 'group' && !f.multiple) return tableCells(f.fields, left, path, `${header} › `);
    const fits = f.type !== 'table' && f.type !== 'diagram' && f.type !== 'blocks' && f.type !== 'group' && f.type !== 'global_field'
      && !(f.type === 'asset' && f.options?.kind === 'image');
    if (!fits) { left.push(f); return []; }
    return [{ header, path }];
  });
}

// The table a group with printAs 'table' prints as, at path `p` (null when none of its
// fields fit in a cell). A list: a row per item, a column per field (up to the template
// limit). A single group: its fields' names and values.
function groupTable(f: Extract<FieldDef, { type: 'group' }>, p: string): TemplateBlock | null {
  const cells = tableCells(f.fields);
  if (cells.length === 0) return null;
  if (f.multiple) {
    const alias = `${f.uid}_row`.slice(0, 64);
    return {
      type: 'table', path: p, alias, emptyText: '—',
      columns: cells.slice(0, TEMPLATE_LIMITS.maxColumns).map(c => ({ header: c.header, text: `{{${alias}.${c.path}}}` })),
    };
  }
  return {
    type: 'table', labelColumn: true, emptyCell: '—',
    columns: [{ header: 'Field', text: '' }, { header: 'Value', text: '' }],
    rows: cells.slice(0, TEMPLATE_LIMITS.maxRows).map(c => [c.header, `{{${p}.${c.path}}}`]),
  };
}

// The fields of a section page: content (formatted text, tables, pictures, paragraphs)
// with no field headings, since the page has its own; short values as a label and the
// value, left out when empty; a list of short values as a table.
function pageBlocks(fields: FieldDef[], prefix: string, level: 2 | 3 | 4): TemplateBlock[] {
  return fields.flatMap((f): TemplateBlock[] => {
    const p = `${prefix}.${f.uid}`;
    const alias = `${f.uid}_item`.slice(0, 64);
    switch (f.type) {
      case 'rich_text': return [{ type: 'richText', path: p }];
      case 'table': return [{ type: 'tableField', path: p }];
      case 'diagram': return [{ type: 'image', path: p }];
      case 'multiline':
        if (isMarkdownField(f)) return [{ type: 'richText', path: p }];
        return f.multiple ? [{ type: 'list', path: p }] : [{ type: 'text', text: `{{${p}}}` }];
      case 'asset':
        if (f.options?.kind === 'image') return f.multiple ? [{ type: 'repeat', path: p, alias, children: [{ type: 'image', path: alias }] }] : [{ type: 'image', path: p }];
        break;
      case 'group': {
        const table = f.printAs === 'table' ? groupTable(f, p) : null;
        if (table) return [{ type: 'heading', level, text: f.displayName }, table];
        if (f.multiple && f.fields.every(isCellField)) {
          return [{ type: 'table', path: p, alias, columns: f.fields.map(sub => ({ header: sub.displayName, text: `{{${alias}.${sub.uid}}}` })) }];
        }
        if (f.multiple) return [{ type: 'repeat', path: p, alias, children: [{ type: 'heading', level, text: `${f.displayName} {{${alias}.$index}}` }, ...pageBlocks(f.fields, alias, Math.min(level + 1, 4) as 2 | 3 | 4)] }];
        return [{ type: 'heading', level, text: f.displayName }, ...pageBlocks(f.fields, p, Math.min(level + 1, 4) as 2 | 3 | 4)];
      }
      default: break;
    }
    const value: TemplateBlock = f.multiple && f.type !== 'select' ? { type: 'list', path: p }
      : isMarkdownField(f) ? { type: 'richText', path: p } : { type: 'text', text: `{{${p}}}`, style: 'value' };
    return [{ type: 'if', path: p, children: [{ type: 'text', text: f.displayName, style: 'label' }, value] }];
  });
}

// The entry's fields in schema order: each becomes a heading and its value(s).
export function defaultTemplate(contentTypeTitle: string, titleField: string, schema: FieldDef[]): DocumentTemplateDef {
  const blocksFor = (fields: FieldDef[], prefix: string, level: 2 | 3 | 4): TemplateBlock[] =>
    fields.flatMap((f): TemplateBlock[] => {
      if (prefix === '' && f.uid === titleField) return [];
      const p = prefix ? `${prefix}.${f.uid}` : f.uid;
      const heading: TemplateBlock = { type: 'heading', level, text: f.displayName };
      const table = f.type === 'group' && f.printAs === 'table' ? groupTable(f, p) : null;
      if (table) return [heading, table];
      if (f.type === 'group' && f.multiple) {
        const alias = `${f.uid}_item`.slice(0, 64);
        return [heading, {
          type: 'repeat', path: p, alias,
          children: [
            { type: 'heading', level: Math.min(level + 1, 4) as 2 | 3 | 4, text: `${f.displayName} {{${alias}.$index}}` },
            ...blocksFor(f.fields, alias, Math.min(level + 2, 4) as 2 | 3 | 4),
          ],
        }];
      }
      if (f.type === 'blocks' && f.library) {
        // Flexible documents: each page (a section) starts a new page, under its title.
        const alias = `${f.uid}_page`.slice(0, 64);
        return [{
          type: 'repeat', path: p, alias,
          children: f.blocks.map((b): TemplateBlock => ({
            type: 'if', path: `${alias}.$block`, equals: b.uid,
            children: [
              { type: 'heading', level, pageBreakBefore: true, text: b.titleField ? `{{${alias}.${b.titleField}|${b.displayName.replace(/[{}]/g, '')}}}` : b.displayName },
              ...pageBlocks(b.fields.filter(x => x.uid !== b.titleField), alias, Math.min(level + 1, 4) as 2 | 3 | 4),
            ],
          })),
        }];
      }
      if (f.type === 'blocks') {
        const alias = `${f.uid}_item`.slice(0, 64);
        const inner = Math.min(level + 1, 4) as 2 | 3 | 4;
        return [heading, {
          type: 'repeat', path: p, alias,
          children: f.blocks.map((b): TemplateBlock => ({
            type: 'if', path: `${alias}.$block`, equals: b.uid,
            children: [{ type: 'heading', level: inner, text: b.displayName }, ...blocksFor(b.fields, alias, Math.min(level + 2, 4) as 2 | 3 | 4)],
          })),
        }];
      }
      if (f.type === 'group' || f.type === 'global_field') {
        return f.type === 'group' ? [heading, ...blocksFor(f.fields, p, Math.min(level + 1, 4) as 2 | 3 | 4)] : [];
      }
      if (f.type === 'rich_text' || isMarkdownField(f)) return [heading, { type: 'richText', path: p, emptyText: '—' }];
      if (f.type === 'table') return [heading, { type: 'tableField', path: p, emptyText: '—' }];
      if (f.type === 'diagram') return [heading, { type: 'image', path: p, emptyText: '—' }];
      if (f.type === 'asset' && f.options?.kind === 'image') {
        if (!f.multiple) return [heading, { type: 'image', path: p, emptyText: '—' }];
        const alias = `${f.uid}_item`.slice(0, 64);
        return [heading, { type: 'repeat', path: p, alias, children: [{ type: 'image', path: alias }] }];
      }
      if (f.multiple && f.type !== 'select') return [heading, { type: 'list', path: p, emptyText: '—' }];
      return [heading, { type: 'text', text: `{{${p}}}`, emptyText: '—' }];
    });

  return {
    layout: [
      { type: 'heading', level: 1, text: `{{${titleField}|Untitled}}` },
      { type: 'text', text: contentTypeTitle, style: 'muted' },
      ...blocksFor(schema, '', 2),
    ],
    theme: DEFAULT_THEME,
    page: DEFAULT_PAGE,
  };
}