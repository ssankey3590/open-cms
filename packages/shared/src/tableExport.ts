// Writing a table field's value as a spreadsheet file, in the browser (the table's
// "Export spreadsheet" menu). An Excel workbook (.xlsx) with one sheet, the column names
// in bold on a frozen first row, or a CSV file. The server's reader
// (services/spreadsheets.ts) reads both back to the same table.
//
// Cells are written as text, except whole numbers and plain decimals that read back
// exactly as written ("1200", "-3.5"), which become numbers so Excel can add them up;
// "007" and "2.50" stay text. A workbook's text cells are never run as formulas. In a
// CSV file, which Excel would, a cell that starts like a formula (=, +, -, @) gets a
// leading apostrophe, unless it's a number.
import type { TableValue } from './tables';

export type SpreadsheetFormat = 'xlsx' | 'csv';

export const SPREADSHEET_TYPES: Record<SpreadsheetFormat, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv;charset=utf-8',
};

// A file name for a download: the name without characters Windows refuses (or `fallback`
// when nothing is left), plus the extension.
export function safeFilename(name: string, ext: string, fallback = 'file'): string {
  const base = name.replace(/[\\/:*?"<>|\p{Cc}]/gu, '_').replace(/^[\s.]+|[\s.]+$/g, '').slice(0, 100) || fallback;
  return `${base}.${ext}`;
}

export function spreadsheetFilename(name: string, format: SpreadsheetFormat): string {
  return safeFilename(name, format, 'table');
}

export function tableToSpreadsheet(table: TableValue, format: SpreadsheetFormat, sheetName = 'Sheet1'): Uint8Array<ArrayBuffer> {
  return format === 'xlsx' ? tableToXlsx(table, sheetName) : utf8(tableToCsv(table));
}

// UTF-8 bytes (TextEncoder isn't in this package's ES-only lib). An unpaired surrogate
// becomes U+FFFD, as TextEncoder does.
export function utf8(s: string): Uint8Array<ArrayBuffer> {
  const out: number[] = [];
  for (const ch of s) {
    let c = ch.codePointAt(0)!;
    if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 0x3f), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
  }
  return new Uint8Array(out);
}

const isNumber = (s: string) => /^-?(0|[1-9]\d{0,14})(\.\d{1,15})?$/.test(s) && String(Number(s)) === s;

// ---- CSV ----

// UTF-8 with a byte order mark (so Excel doesn't read it as Windows-1252), CRLF line ends,
// and quotes around cells with a comma, quote or line break.
export function tableToCsv(table: TableValue): string {
  const cell = (s: string) => {
    const safe = /^[=+\-@\t\r]/.test(s) && !isNumber(s) ? `'${s}` : s;
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return `\uFEFF${[table.header, ...table.rows].map(r => r.map(cell).join(',')).join('\r\n')}\r\n`;
}

// ---- Excel workbook ----

// Characters XML 1.0 can't hold (most control characters, unpaired surrogates) are dropped.
const xmlText = (s: string) =>
  // eslint-disable-next-line no-control-regex -- matching control characters is the point
  s.replace(/[\0-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// 0 → A, 25 → Z, 26 → AA.
function columnName(n: number): string {
  let s = '';
  for (let i = n + 1; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
}

// Excel's rules: at most 31 characters, none of []:*?/\, not starting or ending with '.
function sheetTitle(name: string): string {
  return name.replace(/[[\]:*?/\\]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31).trim() || 'Sheet1';
}

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';

function sheetXml(table: TableValue): string {
  const width = Math.max(table.header.length, ...table.rows.map(r => r.length));
  const grid = [table.header, ...table.rows];
  const rows = grid.map((row, r) => {
    const cells = row.map((v, c) => {
      if (v === '') return '';
      const ref = `${columnName(c)}${r + 1}`;
      // Headings bold; a cell of several lines wraps, so they show as lines.
      const style = r === 0 ? ' s="1"' : v.includes('\n') ? ' s="2"' : '';
      return r > 0 && isNumber(v)
        ? `<c r="${ref}"${style}><v>${v}</v></c>`
        : `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${xmlText(v)}</t></is></c>`;
    });
    return `<row r="${r + 1}">${cells.join('')}</row>`;
  });
  // Columns as wide as their longest line, within reason.
  const cols = Array.from({ length: width }, (_, c) => {
    const longest = Math.max(0, ...grid.map(row => Math.max(0, ...(row[c] ?? '').split('\n').map(l => l.length))));
    const w = Math.min(60, Math.max(8, longest + 2));
    return `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`;
  });
  const pane = '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>';
  return `${XML_HEAD}<worksheet xmlns="${NS}">${pane}${cols.length ? `<cols>${cols.join('')}</cols>` : ''}<sheetData>${rows.join('')}</sheetData></worksheet>`;
}

const STYLES = `${XML_HEAD}<styleSheet xmlns="${NS}">`
  + '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
  + '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
  + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
  + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs>'
  + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
  + '</styleSheet>';

export function tableToXlsx(table: TableValue, sheetName = 'Sheet1'): Uint8Array<ArrayBuffer> {
  return zip([
    ['[Content_Types].xml', `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
      + '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
      + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
      + '</Types>'],
    ['_rels/.rels', `${XML_HEAD}<Relationships xmlns="${PKG_REL_NS}">`
      + `<Relationship Id="rId1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${XML_HEAD}<workbook xmlns="${NS}" xmlns:r="${REL_NS}">`
      + `<sheets><sheet name="${xmlText(sheetTitle(sheetName))}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${XML_HEAD}<Relationships xmlns="${PKG_REL_NS}">`
      + `<Relationship Id="rId1" Type="${REL_NS}/worksheet" Target="worksheets/sheet1.xml"/>`
      + `<Relationship Id="rId2" Type="${REL_NS}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/worksheets/sheet1.xml', sheetXml(table)],
    ['xl/styles.xml', STYLES],
  ].map(([name, content]) => ({ name: name!, data: utf8(content!) })));
}

// ---- A zip archive (stored, not compressed: the files are small, and it needs no library) ----

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of data) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zip(files: { name: string; data: Uint8Array }[]): Uint8Array<ArrayBuffer> {
  const DOS_DATE = (1 << 5) | 1;   // 1980-01-01, 00:00
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = utf8(f.name);
    const crc = crc32(f.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);            // version needed
    local.setUint16(10, 0, true);            // time
    local.setUint16(12, DOS_DATE, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, f.data.length, true);
    local.setUint32(22, f.data.length, true);
    local.setUint16(26, name.length, true);
    parts.push(new Uint8Array(local.buffer), name, f.data);

    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);            // version made by
    entry.setUint16(6, 20, true);            // version needed
    entry.setUint16(14, DOS_DATE, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, f.data.length, true);
    entry.setUint32(24, f.data.length, true);
    entry.setUint16(28, name.length, true);
    entry.setUint32(42, offset, true);
    central.push(new Uint8Array(entry.buffer), name);
    offset += 30 + name.length + f.data.length;
  }
  const centralSize = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);

  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) { out.set(p, at); at += p.length; }
  return out;
}