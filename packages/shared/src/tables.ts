// Table fields: a header row and rows of plain-text cells. Editors add, rename and
// remove columns themselves, unless the field fixes the columns (`options.columns`),
// in which case they only add rows. Spreadsheet data comes in as a grid of cells
// (pasted from Excel or Google Sheets, a CSV file, or an .xlsx read by the server) and
// becomes a table through tableFromGrid().

export interface TableValue {
  header: string[];
  rows: string[][];             // every row has as many cells as the header
}

export const TABLE_LIMITS = {
  maxColumns: 30,
  maxRows: 1000,
  maxCellLength: 2000,
  maxHeaderLength: 200,
} as const;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function isTableValue(v: unknown): v is TableValue {
  return isObject(v) && Array.isArray(v.header) && Array.isArray(v.rows);
}

// No row with a filled-in cell. A table with headers but no rows yet is empty too.
export function isTableEmpty(v: unknown): boolean {
  return !isTableValue(v) || !v.rows.some(r => Array.isArray(r) && r.some(c => typeof c === 'string' && c.trim() !== ''));
}

const key = (s: string) => s.trim().toLowerCase();

// The table with exactly `columns` as its header: cells move to the column with the
// same name (ignoring case); when no column name matches at all, cells are taken in
// order. Cells of other columns are dropped. Used when a field's columns are fixed.
export function conformTable(value: TableValue, columns: string[]): TableValue {
  const from = columns.map(c => value.header.findIndex(h => key(h) === key(c)));
  const byPosition = from.every(i => i < 0);
  return {
    header: [...columns],
    rows: value.rows.map(r => columns.map((_, i) => {
      const at = byPosition ? i : from[i]!;
      return at >= 0 ? r[at] ?? '' : '';
    })),
  };
}

// Whether a table's header is exactly the fixed columns.
export function matchesColumns(value: TableValue, columns: string[]): boolean {
  return value.header.length === columns.length && columns.every((c, i) => value.header[i] === c);
}

// ── Spreadsheet data ─────────────────────────────────────────────────────────

// CSV, TSV or cells copied from a spreadsheet (tab-separated) as rows of cells.
// Quoted cells may hold delimiters, quotes ("") and line breaks. The delimiter is
// guessed from the first line when not given.
export function parseDelimited(text: string, delimiter?: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const sep = delimiter ?? guessDelimiter(src);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') {
      quoted = true;
    } else if (ch === sep) {
      row.push(cell); cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

function guessDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const counts = ['\t', ',', ';'].map(d => ({ d, n: firstLine.split(d).length - 1 }));
  const best = counts.reduce((a, b) => (b.n > a.n ? b : a));
  return best.n > 0 ? best.d : ',';
}

export interface GridOptions {
  headerRow?: boolean;          // the first row holds the column names (default true)
  columns?: string[];           // the field's fixed columns
  maxRows?: number;
}

// A table from rows of cells: blank rows and trailing blank columns are dropped, rows
// are padded to the same length, and cells are trimmed of surrounding line breaks.
// With fixed columns, the header row's names pick the cells for each column (in order
// when none match). Returns what was cut to fit the limits.
export function tableFromGrid(grid: string[][], opts: GridOptions = {}): { table: TableValue | null; truncated: { rows: number; columns: number } } {
  const headerRow = opts.headerRow ?? true;
  const maxRows = Math.min(opts.maxRows ?? TABLE_LIMITS.maxRows, TABLE_LIMITS.maxRows);
  const cleaned = grid
    .map(r => r.map(c => String(c ?? '').replace(/^[\r\n]+|[\r\n]+$/g, '').slice(0, TABLE_LIMITS.maxCellLength)))
    .filter(r => r.some(c => c.trim() !== ''));
  const width = cleaned.reduce((w, r) => {
    let last = r.length;
    while (last > 0 && r[last - 1]!.trim() === '') last--;
    return Math.max(w, last);
  }, 0);
  if (width === 0) return { table: null, truncated: { rows: 0, columns: 0 } };

  const pad = (r: string[]) => Array.from({ length: width }, (_, i) => r[i] ?? '');
  const [first, ...rest] = cleaned.map(pad);
  let header = headerRow ? first!.map(h => h.trim().slice(0, TABLE_LIMITS.maxHeaderLength)) : Array.from({ length: width }, (_, i) => `Column ${i + 1}`);
  let rows = headerRow ? rest : [first!, ...rest];

  let droppedColumns = 0;
  if (opts.columns) {
    const conformed = conformTable({ header, rows }, opts.columns);
    droppedColumns = Math.max(0, width - opts.columns.length);
    ({ header, rows } = conformed);
  } else if (width > TABLE_LIMITS.maxColumns) {
    droppedColumns = width - TABLE_LIMITS.maxColumns;
    header = header.slice(0, TABLE_LIMITS.maxColumns);
    rows = rows.map(r => r.slice(0, TABLE_LIMITS.maxColumns));
  }
  const droppedRows = Math.max(0, rows.length - maxRows);
  return { table: { header, rows: rows.slice(0, maxRows) }, truncated: { rows: droppedRows, columns: droppedColumns } };
}