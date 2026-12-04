// Reading spreadsheets for table fields: an .xlsx workbook (every worksheet) or a CSV /
// TSV file, as rows of text cells. Only the cell values are read, as they display:
// numbers without float noise, dates as YYYY-MM-DD (with the time when the format shows
// one), percentages with %, and a formula's last calculated value. Nothing in the file
// is run, and formatting, charts and pictures are ignored. The browser (import dialog),
// the Claude skills and the MCP server all read files through this.
import PizZip from 'pizzip';
import { parseDelimited } from '@opencms/shared';
import { badRequest } from '../http/errors';

export const SPREADSHEET_LIMITS = {
  maxBytes: 10 * 1024 * 1024,
  maxUnzippedBytes: 100 * 1024 * 1024,   // against zip bombs
  maxFiles: 5_000,
  maxSheets: 100,
  maxRows: 5_000,                        // per sheet; more is cut off (truncated: true)
  maxColumns: 200,
  maxCells: 500_000,                     // across the workbook
};

export interface Sheet {
  name: string;
  rows: string[][];       // trailing blank cells and rows left out
  hidden?: boolean;
  truncated?: boolean;    // the sheet had more rows or columns than the limits
}

const invalid = (message: string) => badRequest(message, { code: 'invalid_spreadsheet' });

export function readSpreadsheet(data: Buffer, filename = ''): Sheet[] {
  if (data.length === 0) throw invalid('The file is empty');
  if (data.length > SPREADSHEET_LIMITS.maxBytes) throw invalid('A spreadsheet can be at most 10 MB');
  const ext = filename.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '';
  if (data[0] === 0x50 && data[1] === 0x4b) {
    if (ext === 'ods') throw invalid('OpenDocument spreadsheets (.ods) can’t be read. Save it as .xlsx or .csv first.');
    return readXlsx(data);
  }
  if (data.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0])) || ext === 'xls') {
    throw invalid('Old Excel files (.xls) can’t be read. Save it as .xlsx (Excel Workbook) or .csv first.');
  }
  const text = decodeText(data);
  const name = filename.replace(/\.[^.]*$/, '') || 'Sheet1';
  const { rows, truncated } = clip(parseDelimited(text, ext === 'tsv' || ext === 'tab' ? '\t' : undefined));
  return [{ name, rows, ...(truncated && { truncated }) }];
}

// UTF-8 (with or without a byte order mark), else Windows-1252, which is what Excel's
// "CSV" (not "CSV UTF-8") saves on Windows.
function decodeText(data: Buffer): string {
  if (data.includes(0)) throw invalid('This isn’t a spreadsheet: use an .xlsx, .csv or .tsv file');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    return new TextDecoder('windows-1252').decode(data);
  }
}

// Trailing blank cells and rows dropped, and the limits applied.
function clip(grid: string[][]): { rows: string[][]; truncated: boolean } {
  let truncated = grid.length > SPREADSHEET_LIMITS.maxRows;
  const rows = grid.slice(0, SPREADSHEET_LIMITS.maxRows).map(r => {
    let end = r.length;
    while (end > 0 && (r[end - 1] ?? '').trim() === '') end--;
    if (end > SPREADSHEET_LIMITS.maxColumns) truncated = true;
    return Array.from({ length: Math.min(end, SPREADSHEET_LIMITS.maxColumns) }, (_, i) => r[i] ?? '');
  });
  while (rows.length && rows[rows.length - 1]!.length === 0) rows.pop();
  return { rows, truncated };
}

// ── .xlsx ────────────────────────────────────────────────────────────────────
// SpreadsheetML is machine-written XML. The few elements needed are read with one tag
// scanner that moves forward only (each tag's pattern stops at its ">"), so the time it
// takes grows with the file's size, however the file is made.

interface Tag { name: string; attrs: string; close: boolean; selfClosing: boolean; start: number; end: number }

function* tags(xml: string): Generator<Tag> {
  const pattern = /<(\/?)([A-Za-z_][\w.:-]*)([^>]*?)(\/?)>/g;
  for (let m = pattern.exec(xml); m; m = pattern.exec(xml)) {
    const name = m[2]!.slice(m[2]!.indexOf(':') + 1);   // without a namespace prefix
    yield { name, attrs: m[3]!, close: m[1] === '/', selfClosing: m[4] === '/', start: m.index, end: pattern.lastIndex };
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    return ENTITIES[e] ?? whole;
  }).replace(/_x([0-9A-F]{4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));   // Excel's escapes for control characters
}

const attrPatterns = new Map<string, RegExp>();
function attr(attrs: string, name: string): string | undefined {
  let pattern = attrPatterns.get(name);
  if (!pattern) attrPatterns.set(name, pattern = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`));
  const m = attrs.match(pattern);
  return m ? decodeXml(m[1] ?? m[2] ?? '') : undefined;
}

// The text of string items (<si> in the shared strings): every <t> in each, leaving out
// phonetic runs (<rPh>).
function sharedStrings(xml: string | undefined): string[] {
  const out: string[] = [];
  let parts: string[] | null = null;
  let textStart = -1;
  let phonetic = false;
  for (const t of tags(xml ?? '')) {
    if (t.name === 'si') {
      if (t.selfClosing) out.push('');
      else if (!t.close) parts = [];
      else if (parts) { out.push(parts.join('')); parts = null; }
    } else if (t.name === 'rPh' && !t.selfClosing) {
      phonetic = !t.close;
    } else if (t.name === 't' && parts && !phonetic && !t.selfClosing) {
      if (!t.close) textStart = t.end;
      else if (textStart >= 0) { parts.push(decodeXml(xml!.slice(textStart, t.start))); textStart = -1; }
    }
  }
  return out;
}

// Built-in number formats that show dates or times, and those that show percentages.
const DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
const TIME_FORMATS = new Set([18, 19, 20, 21, 22, 45, 46, 47]);
const PERCENT_FORMATS = new Set([9, 10]);

type CellFormat = 'number' | 'date' | 'datetime' | 'time' | 'percent';

function customFormat(code: string): CellFormat {
  // Literal text, colors and conditions don't count.
  const bare = code.split(';')[0]!.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '');
  const hasTime = /[hs]/i.test(bare);
  const hasDate = /[dy]/i.test(bare) || (/m/i.test(bare) && !hasTime);   // with hours or seconds, m is minutes
  if (hasDate && hasTime) return 'datetime';
  if (hasDate) return 'date';
  if (hasTime) return 'time';
  if (bare.includes('%')) return 'percent';
  return 'number';
}

function cellFormats(xml: string | undefined): CellFormat[] {
  const custom = new Map<number, CellFormat>();
  const xfs: number[] = [];
  let inCellXfs = false;
  for (const t of tags(xml ?? '')) {
    if (t.name === 'numFmt' && !t.close) {
      const id = Number(attr(t.attrs, 'numFmtId'));
      const code = attr(t.attrs, 'formatCode');
      if (Number.isFinite(id) && code !== undefined) custom.set(id, customFormat(code));
    } else if (t.name === 'cellXfs' && !t.selfClosing) {
      inCellXfs = !t.close;
    } else if (t.name === 'xf' && inCellXfs && !t.close) {
      xfs.push(Number(attr(t.attrs, 'numFmtId') ?? 0));
    }
  }
  return xfs.map(id => {
    if (custom.has(id)) return custom.get(id)!;
    if (TIME_FORMATS.has(id)) return id === 22 ? 'datetime' : 'time';
    if (DATE_FORMATS.has(id)) return 'date';
    if (PERCENT_FORMATS.has(id)) return 'percent';
    return 'number';
  });
}

const plainNumber = (n: number) => String(Number(n.toPrecision(15)));
const pad2 = (n: number) => String(n).padStart(2, '0');

// A date serial as text. 1900 system: day 1 is 1900-01-01 and Excel counts a 29 February
// 1900 that never was, so serials from 61 on are one day ahead.
function serialDate(serial: number, format: CellFormat, date1904: boolean): string {
  const days = Math.floor(serial);
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : days < 61 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30);
  const seconds = Math.round((serial - days) * 86_400);
  const d = new Date(epoch + days * 86_400_000 + seconds * 1000);
  if (Number.isNaN(d.getTime())) return plainNumber(serial);
  const date = `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
  const time = `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}${d.getUTCSeconds() ? `:${pad2(d.getUTCSeconds())}` : ''}`;
  if (format === 'time') return time;
  if (format === 'datetime' || seconds !== 0) return `${date} ${time}`;
  return date;
}

// A cell's displayed text from its type (t), style (s), value (<v>) and inline string (<is>).
function cellText(attrs: string, v: string | undefined, inline: string, strings: string[], formats: CellFormat[], date1904: boolean): string {
  const type = attr(attrs, 't') ?? 'n';
  switch (type) {
    case 's': return strings[Number(v)] ?? '';
    case 'inlineStr': return inline;
    case 'b': return v === undefined ? '' : v.trim() === '1' ? 'TRUE' : 'FALSE';
    case 'str': case 'e': return v ?? '';
    case 'd': return (v ?? '').replace(/T00:00:00(\.0+)?Z?$/, '').replace('T', ' ');
    default: {
      if (v === undefined || v.trim() === '') return '';
      const n = Number(v);
      if (!Number.isFinite(n)) return v;
      const format = formats[Number(attr(attrs, 's') ?? 0)] ?? 'number';
      if (format === 'percent') return `${plainNumber(n * 100)}%`;
      if (format !== 'number' && n >= 0) return serialDate(n, format, date1904);
      return plainNumber(n);
    }
  }
}

// "BC12" → column 54 (0-based), row 11 (0-based).
function cellRef(ref: string | undefined): { row: number; col: number } | null {
  const m = ref?.match(/^\$?([A-Z]{1,3})\$?(\d+)$/i);
  if (!m) return null;
  const col = [...m[1]!.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  return { row: Number(m[2]) - 1, col };
}

// One worksheet's cells as rows of text.
function readSheet(xml: string, strings: string[], formats: CellFormat[], date1904: boolean, count: { cells: number }): { grid: string[][]; truncated: boolean } {
  const grid: string[][] = [];
  let truncated = false;
  let row = -1;
  let nextRow = 0;
  let nextCol = 0;
  let cell: { attrs: string; col: number; v?: string; inline: string[] } | null = null;
  let textStart = -1;
  let inInline = false;
  let phonetic = false;
  const put = (text: string, col: number) => {
    if (text === '' || row < 0) return;
    if (col >= SPREADSHEET_LIMITS.maxColumns) { truncated = true; return; }
    if (++count.cells > SPREADSHEET_LIMITS.maxCells) throw invalid('The workbook has too many filled-in cells to read');
    (grid[row] ??= [])[col] = text;
  };
  for (const t of tags(xml)) {
    switch (t.name) {
      case 'row': {
        if (t.close) break;
        const r = Number(attr(t.attrs, 'r'));
        row = Number.isInteger(r) && r >= 1 ? r - 1 : nextRow;
        nextRow = row + 1;
        nextCol = 0;
        if (row >= SPREADSHEET_LIMITS.maxRows) return { grid, truncated: true };
        break;
      }
      case 'c': {
        if (t.close) {
          if (cell) put(cellText(cell.attrs, cell.v, cell.inline.join(''), strings, formats, date1904), cell.col);
          cell = null;
          break;
        }
        const col = cellRef(attr(t.attrs, 'r'))?.col ?? nextCol;
        nextCol = col + 1;
        cell = { attrs: t.attrs, col, inline: [] };
        if (t.selfClosing) cell = null;   // no value
        break;
      }
      case 'is': if (!t.selfClosing) inInline = !t.close; break;
      case 'rPh': if (!t.selfClosing) phonetic = !t.close; break;
      case 'v': case 't':
        if (!cell || t.selfClosing || (t.name === 't' && (!inInline || phonetic))) break;
        if (!t.close) textStart = t.end;
        else if (textStart >= 0) {
          const text = decodeXml(xml.slice(textStart, t.start));
          if (t.name === 'v') cell.v = text;
          else cell.inline.push(text);
          textStart = -1;
        }
        break;
    }
  }
  return { grid, truncated };
}

function readXlsx(data: Buffer): Sheet[] {
  let zip: PizZip;
  try {
    zip = new PizZip(data);
  } catch {
    throw invalid('This file can’t be opened as a spreadsheet: use an .xlsx, .csv or .tsv file');
  }
  const files = Object.values(zip.files);
  if (files.length > SPREADSHEET_LIMITS.maxFiles) throw invalid('The file has too many parts to be a workbook');
  const unzipped = files.reduce((n, f) => n + ((f as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0), 0);
  if (unzipped > SPREADSHEET_LIMITS.maxUnzippedBytes) throw invalid('The workbook unpacks to more than 100 MB');
  const read = (name: string) => zip.file(name)?.asText();

  const workbook = read('xl/workbook.xml');
  if (!workbook) throw invalid('This isn’t an Excel workbook (.xlsx)');
  const targets = new Map<string, string>();
  for (const t of tags(read('xl/_rels/workbook.xml.rels') ?? '')) {
    const id = t.name === 'Relationship' ? attr(t.attrs, 'Id') : undefined;
    const target = id && attr(t.attrs, 'Target');
    if (id && target) targets.set(id, target.startsWith('/') ? target.slice(1) : `xl/${target}`.replace(/\/\.\//g, '/'));
  }
  const strings = sharedStrings(read('xl/sharedStrings.xml'));
  const formats = cellFormats(read('xl/styles.xml'));

  const sheets: Sheet[] = [];
  const count = { cells: 0 };
  let date1904 = false;
  for (const t of tags(workbook)) {
    if (t.name === 'workbookPr') date1904 = /^(1|true)$/.test(attr(t.attrs, 'date1904') ?? '');
    if (t.name !== 'sheet' || t.close) continue;
    if (sheets.length >= SPREADSHEET_LIMITS.maxSheets) break;
    const name = attr(t.attrs, 'name') ?? `Sheet${sheets.length + 1}`;
    const rid = t.attrs.match(/\s[\w]+:id\s*=\s*["']([^"']*)["']/)?.[1];   // r:id, whatever the prefix
    const xml = rid ? read(targets.get(rid) ?? '') : undefined;
    if (!xml || !/<(\w+:)?worksheet\b/.test(xml)) continue;   // a chart sheet, or a missing part
    const { grid, truncated } = readSheet(xml, strings, formats, date1904, count);
    const clipped = clip(Array.from({ length: grid.length }, (_, i) => Array.from(grid[i] ?? [], c => c ?? '')));
    const hidden = /^(hidden|veryHidden)$/.test(attr(t.attrs, 'state') ?? '');
    sheets.push({ name, rows: clipped.rows, ...(hidden && { hidden }), ...((truncated || clipped.truncated) && { truncated: true }) });
  }
  if (sheets.length === 0) throw invalid('The workbook has no worksheets');
  return sheets;
}
