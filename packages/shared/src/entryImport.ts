// Entries from a spreadsheet (docs/design.md §4 "Importing entries"): the entries list's
// "Import…" reads a file whose columns are the entry spreadsheet export's (entrySpreadsheet.ts)
// and makes a draft per row, or, for a row with an Entry ID, saves that entry. The server
// reads the file (services/entryImport.ts); this module turns its rows back into values,
// cell by cell, the way entriesToTable wrote them:
//
// - headings match a column's heading ("Contacts › Name") or key ("contacts.name"), in any
//   case; "Entry ID" says which entry a row updates; the other details (Stage, Live in, Last
//   changed) and unknown headings are left out, and the preview says so;
// - a field's several values are a line each; in a list of groups or blocks, each line is an
//   item, and several values in one item are separated by commas;
// - Yes / No for checkboxes, a choice's label (or value) for selects, the linked entry's title
//   (or ID) for references, plain lines (paragraphs) for rich text;
// - an empty cell empties the field.
//
// Blocks come back grouped by type, in the order of the file's columns: the export writes
// each type's blocks in its own columns, so their order across types isn't in the file.
import { BLOCK_KEY, type FieldDef } from './fields';
import { ENTRY_ID_PATTERN, type EntryValues } from './entries';
import { ENTRY_DETAIL_COLUMNS, ENTRY_SPREADSHEET_LIMITS, columnSpecs, type ColumnSpec } from './entrySpreadsheet';
import type { TableValue } from './tables';
import type { TaxonomyMap } from './taxonomies';

export const ENTRY_IMPORT_LIMITS = { maxRows: ENTRY_SPREADSHEET_LIMITS.maxEntries } as const;

// Why a heading isn't read: not a column of the content type, a detail the app sets itself,
// or a second heading for a column already read.
export type IgnoredColumn = 'unknown' | 'read_only' | 'duplicate';

export interface ImportColumn {
  heading: string;
  key: string | null;   // the column's key, or null when the heading is left out
  ignored?: IgnoredColumn;
}

export interface ImportProblem {
  column: string | null;   // the heading, when the problem is in one cell
  message: string;
}

// One row of the file, read.
export interface ImportRow {
  row: number;            // its row number in the file (the headings are row 1)
  id: string | null;      // its Entry ID: the entry to update
  values: EntryValues;    // the fields its columns hold
  problems: ImportProblem[];
}

// An entry a reference cell may name, by title.
export interface ReferenceCandidate { id: string; title: string; contentTypeUid: string }

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function importColumns(schema: FieldDef[], header: string[]): ImportColumn[] {
  const known = new Map<string, { key: string; readOnly: boolean }>();
  // Child IDs are worked out from the Parent IDs on save, so their column is export only.
  const derived = new Set(columnSpecs(schema).specs.filter(c => c.field.type === 'child_ids').map(c => c.key));
  for (const c of [...columnSpecs(schema).specs, ...ENTRY_DETAIL_COLUMNS]) {
    const entry = { key: c.key, readOnly: (c.key.startsWith('$') && c.key !== '$id') || derived.has(c.key) };
    known.set(norm(c.label), entry);
    known.set(norm(c.key), entry);
  }
  const seen = new Set<string>();
  return header.map((heading): ImportColumn => {
    const match = known.get(norm(heading));
    if (!match) return { heading, key: null, ignored: 'unknown' };
    if (match.readOnly) return { heading, key: null, ignored: 'read_only' };
    if (seen.has(match.key)) return { heading, key: null, ignored: 'duplicate' };
    seen.add(match.key);
    return { heading, key: match.key };
  });
}

// The empty value of a field, as forms hold it.
function emptyValue(f: FieldDef): unknown {
  if (f.multiple) return [];
  return ['text', 'multiline', 'date', 'select', 'taxonomy'].includes(f.type) ? '' : null;
}

const plainToRichText = (text: string) => ({
  type: 'doc',
  content: text.split('\n').map(line => line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' }),
});

type Parsed = { value: unknown } | { problem: string };

const YES = ['yes', 'true', '1', 'y'];
const NO = ['no', 'false', '0', 'n'];

function parseOne(text: string, f: FieldDef, refs: ReferenceCandidate[], taxonomies: TaxonomyMap): Parsed {
  const t = text.trim();
  switch (f.type) {
    case 'number': {
      const n = Number(t);
      return t !== '' && Number.isFinite(n) ? { value: n } : { problem: `"${t}" isn’t a number` };
    }
    case 'boolean':
      if (YES.includes(t.toLowerCase())) return { value: true };
      if (NO.includes(t.toLowerCase())) return { value: false };
      return { problem: `"${t}" isn’t Yes or No` };
    case 'select': {
      const choice = f.options.choices.find(c => norm(c.label) === norm(t)) ?? f.options.choices.find(c => norm(c.value) === norm(t));
      return choice ? { value: choice.value } : { problem: `"${t}" isn’t one of the choices (${f.options.choices.map(c => c.label).join(', ')})` };
    }
    case 'taxonomy': {
      const terms = taxonomies[f.taxonomy]?.terms ?? [];
      const found = terms.find(x => norm(x.name) === norm(t)) ?? terms.find(x => norm(x.uid) === norm(t));
      if (found) return { value: found.uid };
      return terms.length ? { problem: `"${t}" isn’t a term in "${taxonomies[f.taxonomy]?.name ?? f.taxonomy}"` } : { value: t };
    }
    case 'reference': {
      if (ENTRY_ID_PATTERN.test(t)) return { value: t };
      const found = refs.filter(r => f.refTo.includes(r.contentTypeUid) && norm(r.title) === norm(t));
      if (found.length === 1) return { value: found[0]!.id };
      return { problem: found.length ? `${found.length} entries are called "${t}": use the entry ID` : `No entry it can link to is called "${t}"` };
    }
    case 'rich_text': return { value: plainToRichText(text) };
    case 'date': return { value: t };
    default: return { value: text };
  }
}

const split = (text: string, depth: number) => text.split(depth === 0 ? '\n' : ', ');

// Puts a cell's text at `steps` under `target`, reading it per field; `depth` is how many
// lists the path has gone through (the first splits lines, the next commas).
function place(target: Record<string, unknown>, fields: FieldDef[], steps: ColumnSpec['steps'], i: number, text: string, depth: number,
  refs: ReferenceCandidate[], taxonomies: TaxonomyMap, problem: (message: string) => void) {
  const step = steps[i]!;
  if (!('field' in step)) return;
  const f = fields.find(x => x.uid === step.field);
  if (!f) return;
  // Saved schemas only hold valid uids, but this never writes onto Object.prototype either way.
  const key = f.uid;
  if (key === '__proto__') return;
  if (i === steps.length - 1) {
    if (text.trim() === '') { target[key] = emptyValue(f); return; }
    const parts = f.multiple ? split(text, depth).filter(p => p.trim() !== '') : [text];
    const values: unknown[] = [];
    for (const part of parts) {
      const parsed = parseOne(part, f, refs, taxonomies);
      if ('problem' in parsed) problem(parsed.problem);
      else values.push(parsed.value);
    }
    target[key] = f.multiple ? values : values[0] ?? emptyValue(f);
    return;
  }
  if (f.type === 'group' && !f.multiple) {
    const inner = isObject(target[key]) ? target[key] as Record<string, unknown> : (target[key] = {}) as Record<string, unknown>;
    place(inner, f.fields, steps, i + 1, text, depth, refs, taxonomies, problem);
    return;
  }
  const list = Array.isArray(target[key]) ? target[key] as Record<string, unknown>[] : (target[key] = []) as Record<string, unknown>[];
  if (text === '') return;
  const parts = split(text, depth);
  if (f.type === 'group') {
    parts.forEach((part, j) => place(list[j] ??= {}, f.fields, steps, i + 1, part, depth + 1, refs, taxonomies, problem));
  } else if (f.type === 'blocks') {
    const b = steps[i + 1];
    const def = b && 'block' in b ? f.blocks.find(x => x.uid === b.block) : undefined;
    if (!def) return;
    const ofType = list.filter(item => item[BLOCK_KEY] === def.uid);
    parts.forEach((part, j) => {
      let item = ofType[j];
      if (!item) list.push(item = ofType[j] = { [BLOCK_KEY]: def.uid });
      place(item, def.fields, steps, i + 2, part, depth + 1, refs, taxonomies, problem);
    });
  }
}

const cellsOf = (table: TableValue, row: string[]) => table.header.map((_, i) => row[i] ?? '');

// The titles reference cells name (not IDs), for looking up the entries they mean.
export function referenceTitles(schema: FieldDef[], table: TableValue): string[] {
  const specs = new Map(columnSpecs(schema).specs.map(s => [s.key, s]));
  const refColumns = importColumns(schema, table.header).flatMap((c, i) => c.key && specs.get(c.key)?.field.type === 'reference' ? [i] : []);
  const titles = new Set<string>();
  for (const row of table.rows) {
    for (const i of refColumns) {
      for (const part of (row[i] ?? '').split(/\n|, /)) {
        const t = part.trim();
        if (t && !ENTRY_ID_PATTERN.test(t)) titles.add(t);
      }
    }
  }
  return [...titles];
}

// Each row that isn't empty, read into values (only the fields its columns hold), with what
// couldn't be read. `refs`: the entries reference cells may name (by title).
export function importRows(schema: FieldDef[], table: TableValue, refs: ReferenceCandidate[], taxonomies: TaxonomyMap = {}): ImportRow[] {
  const columns = importColumns(schema, table.header);
  const specs = new Map(columnSpecs(schema).specs.map(s => [s.key, s]));
  const out: ImportRow[] = [];
  table.rows.forEach((raw, r) => {
    const cells = cellsOf(table, raw);
    if (cells.every(c => c.trim() === '')) return;
    const row: ImportRow = { row: r + 2, id: null, values: {}, problems: [] };
    columns.forEach((c, i) => {
      if (!c.key) return;
      // A CSV export writes a formula-like cell with a ' first (tableExport.ts): read it without.
      const text = cells[i]!.replace(/\r\n?/g, '\n').replace(/^'(?=[=+\-@])/, '');
      const problem = (message: string) => row.problems.push({ column: c.heading, message });
      if (c.key === '$id') {
        const id = text.trim();
        if (id && !ENTRY_ID_PATTERN.test(id)) problem(`"${id}" isn’t an entry ID`);
        else if (id) row.id = id;
        return;
      }
      const spec = specs.get(c.key)!;
      place(row.values, schema, spec.steps, 0, text, 0, refs, taxonomies, problem);
    });
    out.push(row);
  });
  return out;
}

// A row's values over an entry's (an update): single groups field by field, lists of groups
// item by item (as many items as the row has, each keeping the fields the file doesn't
// hold), anything else (blocks, values, lists of values) as the row has it.
export function mergeImported(saved: EntryValues, imported: EntryValues): EntryValues {
  const merge = (before: unknown, after: unknown): unknown => {
    if (isObject(after)) return isObject(before) && !(BLOCK_KEY in after) ? mergeImported(before, after) : after;
    if (Array.isArray(after) && after.every(item => isObject(item) && !(BLOCK_KEY in item))) {
      const old = Array.isArray(before) ? before : [];
      return after.map((item, j) => merge(old[j], item));
    }
    return after;
  };
  const out: EntryValues = { ...saved };
  for (const [k, v] of Object.entries(imported)) out[k] = merge(saved[k], v);
  return out;
}

// The field a validation error's path ("contacts.0.email") is in, as a column key without
// block types ("contacts.email"), for naming its column.
export const errorColumnPath = (path: string) => path.split('.').filter(p => !/^\d+$/.test(p)).join('.');
export const specColumnPath = (spec: ColumnSpec) => spec.steps.flatMap(s => 'field' in s ? [s.field] : []).join('.');
