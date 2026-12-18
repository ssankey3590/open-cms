// Entries of one content type as a spreadsheet: a row per entry, a column per field
// (the entries list's "Export…"). The server builds the file (POST /entries/spreadsheet)
// with tableToSpreadsheet, for the browser and the Claude tools alike.
//
// Columns are the fields that read well as a cell of text: text, multi-line text, rich
// text (its plain text), numbers, checkboxes (Yes / No), dates, selects (the choice's
// label) and references (the linked entry's title). Files and images, tables and
// diagrams are left out. Groups and global fields give a column per field inside them
// ("Contact › Email"), modular blocks a column per field of each block type
// ("Pages › Quote › Author").
//
// In a cell, a field's several values are a line each. Inside a list of groups or of
// blocks, each item is a line (empty when the item has no value, so the lines of the
// list's columns stay side by side) and a field's several values in one item are
// separated by commas.
import { BLOCK_KEY, type FieldDef, type FieldType } from './fields';
import type { EntryValues } from './entries';
import { isMarkdownField, markdownFieldDoc } from './markdownText';
import { richTextPlain } from './richText';
import type { TableValue } from './tables';
import { termLabel, type TaxonomyMap } from './taxonomies';
import { stageLabel, type WorkflowStage } from './workflow';

export const ENTRY_SPREADSHEET_LIMITS = {
  maxEntries: 1000,
  maxCellLength: 32_767,   // Excel's limit for a cell
} as const;

// Child IDs are export only: the server works them out from the Parent IDs.
export const SPREADSHEET_FIELD_TYPES: readonly FieldType[] = ['text', 'multiline', 'rich_text', 'number', 'boolean', 'date', 'select', 'taxonomy', 'reference', 'auto_id', 'parent_id', 'child_ids'];

// One column: `key` is the field's uid path ("contact.email"; a block's fields include the
// block type: "pages.quote.author"), or one of the entry details ("$id"…).
export interface SpreadsheetColumn {
  key: string;
  label: string;   // the column's heading: "Contact › Email"
}

// The columns as the export dialog shows them: fields, with groups and blocks holding
// theirs. A leaf is a column; a node with `children` only groups them.
export interface SpreadsheetColumnNode {
  key: string;
  name: string;    // the field's (or block type's) own name
  label: string;   // the column's heading, for a leaf
  type: FieldType | 'block';
  children?: SpreadsheetColumnNode[];
}

// Details of the entry itself, not of its fields (keys can't clash with field uids).
export const ENTRY_DETAIL_COLUMNS: readonly SpreadsheetColumn[] = [
  { key: '$id', label: 'Entry ID' },
  { key: '$stage', label: 'Stage' },
  { key: '$publishedIn', label: 'Live in' },
  { key: '$updatedAt', label: 'Last changed (UTC)' },
];

// What a row is made from.
export interface SpreadsheetEntry {
  id: string;
  fields: EntryValues;
  workflowStage: WorkflowStage;
  stageName?: string;   // for a project's own stage (built-in ones are named here)
  publishedIn: string[];
  updatedAt: Date | string;
}

// How a column's values are reached from the entry's: a field, or a block type in a blocks field.
export type ColumnStep = { field: string } | { block: string };
type Step = ColumnStep;
// A field column with its path and field (entryImport.ts reads cells back through them).
export interface ColumnSpec extends SpreadsheetColumn { steps: ColumnStep[]; field: FieldDef }

const SEP = ' › ';

// `schema` is resolved (global fields as groups; resolveSchema).
function walk(fields: FieldDef[], key: string, label: string, steps: Step[], specs: ColumnSpec[]): SpreadsheetColumnNode[] {
  const nodes: SpreadsheetColumnNode[] = [];
  for (const f of fields) {
    const k = key ? `${key}.${f.uid}` : f.uid;
    const l = label ? `${label}${SEP}${f.displayName}` : f.displayName;
    const s = [...steps, { field: f.uid }];
    if (f.type === 'group') {
      const children = walk(f.fields, k, l, s, specs);
      if (children.length) nodes.push({ key: k, name: f.displayName, label: l, type: 'group', children });
    } else if (f.type === 'blocks') {
      const blocks = f.blocks.flatMap((b): SpreadsheetColumnNode[] => {
        const bk = `${k}.${b.uid}`;
        const bl = `${l}${SEP}${b.displayName}`;
        const children = walk(b.fields, bk, bl, [...s, { block: b.uid }], specs);
        return children.length ? [{ key: bk, name: b.displayName, label: bl, type: 'block', children }] : [];
      });
      if (blocks.length) nodes.push({ key: k, name: f.displayName, label: l, type: 'blocks', children: blocks });
    } else if (SPREADSHEET_FIELD_TYPES.includes(f.type)) {
      nodes.push({ key: k, name: f.displayName, label: l, type: f.type });
      specs.push({ key: k, label: l, steps: s, field: f });
    }
  }
  return nodes;
}

export function columnSpecs(schema: FieldDef[]): { tree: SpreadsheetColumnNode[]; specs: ColumnSpec[] } {
  const specs: ColumnSpec[] = [];
  const tree = walk(schema, '', '', [], specs);
  return { tree, specs };
}

// The columns a content type's entries can be exported with: `tree` for choosing them,
// `columns` the same fields' columns in order followed by the entry details.
export function spreadsheetColumns(schema: FieldDef[]): { tree: SpreadsheetColumnNode[]; columns: SpreadsheetColumn[] } {
  const { tree, specs } = columnSpecs(schema);
  return { tree, columns: [...specs.map(({ key, label }) => ({ key, label })), ...ENTRY_DETAIL_COLUMNS] };
}

// The field columns under a node (itself, for a leaf).
export function nodeColumns(node: SpreadsheetColumnNode): string[] {
  return node.children ? node.children.flatMap(nodeColumns) : [node.key];
}

// Keys in `keys` that aren't columns of `schema`.
export function unknownColumns(schema: FieldDef[], keys: string[]): string[] {
  const known = new Set(spreadsheetColumns(schema).columns.map(c => c.key));
  return keys.filter(k => !known.has(k));
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// One value as text ('' when there's nothing to show).
function formatOne(value: unknown, field: FieldDef, refs: Record<string, string>, taxonomies: TaxonomyMap): string {
  if (value === undefined || value === null || value === '') return '';
  switch (field.type) {
    case 'select': return field.options.choices.find(c => c.value === value)?.label ?? String(value);
    case 'taxonomy': return termLabel(taxonomies[field.taxonomy]?.terms, String(value));
    case 'reference': return refs[String(value)] ?? '';   // a missing entry shows nothing, as in documents
    case 'boolean': return typeof value === 'boolean' ? (value ? 'Yes' : 'No') : '';
    case 'rich_text': return richTextPlain(value);
    default:
      if (isMarkdownField(field)) return richTextPlain(markdownFieldDoc(field, value));
      return typeof value === 'object' ? '' : String(value);
  }
}

function lines(value: unknown, steps: Step[], i: number, fmt: (v: unknown) => string): string[] {
  if (i === steps.length) return (Array.isArray(value) ? value : [value]).map(fmt).filter(s => s !== '');
  const step = steps[i]!;
  if (Array.isArray(value)) {
    // A list of groups, or of blocks: a line per item (per block of this type).
    return value
      .filter(item => !('block' in step) || (isObject(item) && item[BLOCK_KEY] === step.block))
      .map(item => lines(item, steps, i, fmt).join(', '));
  }
  if (!isObject(value)) return [];
  if ('block' in step) return value[BLOCK_KEY] === step.block ? lines(value, steps, i + 1, fmt) : [];
  return lines(value[step.field], steps, i + 1, fmt);
}

function fit(text: string): string {
  const max = ENTRY_SPREADSHEET_LIMITS.maxCellLength;
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

const utc = (d: Date | string) => new Date(d).toISOString().slice(0, 19).replace('T', ' ');

function detail(key: string, e: SpreadsheetEntry): string {
  switch (key) {
    case '$id': return e.id;
    case '$stage': return e.stageName ?? stageLabel(e.workflowStage);
    case '$publishedIn': return e.publishedIn.join(', ');
    case '$updatedAt': return utc(e.updatedAt);
    default: return '';
  }
}

// The table to write: a heading row, then a row per entry. `keys` are columns of
// `schema` (unknown ones are left out; check with unknownColumns first), in the order
// given; `refs` the titles of referenced entries, by id.
export function entriesToTable(schema: FieldDef[], entries: SpreadsheetEntry[], keys: string[], refs: Record<string, string> = {}, taxonomies: TaxonomyMap = {}): TableValue {
  const fields = new Map(columnSpecs(schema).specs.map(c => [c.key, c]));
  const details = new Map(ENTRY_DETAIL_COLUMNS.map(c => [c.key, c]));
  const columns = keys.flatMap((k): { label: string; cell: (e: SpreadsheetEntry) => string }[] => {
    const f = fields.get(k);
    if (f) {
      return [{ label: f.label, cell: e => {
        const out = lines(e.fields, f.steps, 0, v => formatOne(v, f.field, refs, taxonomies));
        while (out.length && out[out.length - 1] === '') out.pop();
        return fit(out.join('\n'));
      } }];
    }
    const d = details.get(k);
    return d ? [{ label: d.label, cell: e => detail(k, e) }] : [];
  });
  return { header: columns.map(c => c.label), rows: entries.map(e => columns.map(c => c.cell(e))) };
}