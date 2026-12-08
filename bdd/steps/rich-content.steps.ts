// Rich field values: rich text, tables (and reading and writing spreadsheets for them),
// and draw.io diagrams.
import { createHash } from 'node:crypto';
import { Given, Then, When, type DataTable } from '@cucumber/cucumber';
import JSZip from 'jszip';
import request, { type Response } from 'supertest';
import { pastedMarkdown, tableToSpreadsheet, type RichTextDoc, type TableValue } from '@opencms/shared';
import { collections } from '../../server/src/db/mongo';
import { readSpreadsheet } from '../../server/src/services/spreadsheets';
import { renderers } from '../support/env';
import { assert, valueAt } from '../support/expect';
import { app, withCsrfToken, type OpenCMSWorld } from '../support/world';

// ── Entries' stored values ──────────────────────────────────────────────────────────

async function storedEntry(world: OpenCMSWorld, title: string) {
  const res = await world.must(await world.ownerOf(), 'GET', world.projectPath(`/entries/${world.entryId(title)}`));
  return res.body as { fields: Record<string, unknown>; diagrams: Record<string, unknown> };
}

// The value as saved, read back from the API: exactly this JSON (nothing more).
// Paths are dotted: "body", "body.content.1.attrs".
Then('the stored {string} of {string} is:', async function (this: OpenCMSWorld, path: string, title: string, expected: string) {
  const entry = await storedEntry(this, title);
  assert.deepStrictEqual(valueAt(entry.fields, path), this.json(expected));
});

Then('the stored {string} of {string} is empty', async function (this: OpenCMSWorld, path: string, title: string) {
  const entry = await storedEntry(this, title);
  assert.equal(valueAt(entry.fields, path) ?? null, null, JSON.stringify(entry.fields));
});

// An invalid entry (400, code invalid_entry): the message for one field, by its path as
// the API reports it ("body", "budget.rows.0").
Then('the field error at {string} says {string}', function (this: OpenCMSWorld, path: string, message: string) {
  const res = this.lastResponse();
  assert.equal(res.status, 400, `Expected 400, got ${res.status} ${JSON.stringify(res.body)}`);
  assert.equal(res.body?.details?.code, 'invalid_entry', JSON.stringify(res.body));
  assert.equal(res.body.details.errors?.[path], message, JSON.stringify(res.body.details.errors));
});

// ── Rich text ───────────────────────────────────────────────────────────────────────

When('{string} saves the entry {string} with {int} diagrams in its {string}', async function (this: OpenCMSWorld, actor: string, title: string, count: number, field: string) {
  const entry = await this.must(await this.ownerOf(), 'GET', this.projectPath(`/entries/${this.entryId(title)}`));
  const content = Array.from({ length: count }, (_, i) => ({ type: 'diagram', attrs: { xml: drawioXml(`Box ${i + 1}`) } }));
  await this.send(actor, 'PUT', this.projectPath(`/entries/${this.entryId(title)}`), {
    fields: { ...entry.body.fields, [field]: { type: 'doc', content } }, version: entry.body.version,
  });
});

// ── Diagrams ────────────────────────────────────────────────────────────────────────

// draw.io XML with one labeled box. Attributes are single-quoted, so the XML fits in a
// JSON doc string as {var:name}.
function drawioXml(label: string): string {
  return `<mxfile><diagram id='d' name='Page-1'><mxGraphModel><root><mxCell id='0'/><mxCell id='1' parent='0'/>` +
    `<mxCell id='s' value='${label}' vertex='1' parent='1'><mxGeometry width='120' height='60' as='geometry'/></mxCell></root></mxGraphModel></diagram></mxfile>`;
}

Given('a draw.io diagram with a box {string}, remembered as {string}', function (this: OpenCMSWorld, label: string, name: string) {
  this.vars.set(name, drawioXml(label));
});

// The stand-in draw.io (support/env.ts) can't read XML containing "broken".
Given('a diagram draw.io can\'t read, remembered as {string}', function (this: OpenCMSWorld, name: string) {
  this.vars.set(name, drawioXml('broken'));
});

Given('draw.io isn\'t installed on this server', function () {
  renderers.diagramsAvailable = false;
});

// The diagram value at `path` carries the server's render: named after its XML (sha256),
// with the picture's size.
Then('the diagram at {string} of {string} has its picture, {int} by {int} pixels', async function (this: OpenCMSWorld, path: string, title: string, width: number, height: number) {
  const value = valueAt((await storedEntry(this, title)).fields, path) as { xml: string; id?: string; width?: number; height?: number };
  assert.ok(value && typeof value.xml === 'string', `No diagram at "${path}"`);
  assert.deepStrictEqual(value, { xml: value.xml, id: createHash('sha256').update(value.xml).digest('hex'), width, height });
});

Then('draw.io has drawn {int} diagram(s)', function (count: number) {
  assert.equal(renderers.diagramRenders, count);
});

Then('the file store holds {int} diagram picture(s)', function (this: OpenCMSWorld, count: number) {
  assert.equal([...this.store.files.keys()].filter(k => /\/diagrams\/[a-f0-9]{64}\.png$/.test(k)).length, count);
});

// Entry responses list their diagrams' pictures (by render id) for the form and previews.
Then('the entry {string} comes with the picture of the diagram at {string}', async function (this: OpenCMSWorld, title: string, path: string) {
  const entry = await storedEntry(this, title);
  const { id, width, height } = valueAt(entry.fields, path) as { id: string; width: number; height: number };
  const picture = entry.diagrams[id] as { url: string; width: number; height: number } | undefined;
  assert.ok(picture, `No picture for ${id}: ${JSON.stringify(entry.diagrams)}`);
  assert.deepStrictEqual({ width: picture.width, height: picture.height }, { width, height });
  assert.match(picture.url, new RegExp(`^/v1/diagrams/${this.projectNamed()._id.toHexString()}/${id}/[A-Za-z0-9_-]{32}\\.png$`));
});

// What the entry editor does when a diagram is saved in draw.io: the XML as the raw body.
When('{string} renders the XML {string} in the editor', async function (this: OpenCMSWorld, actor: string, xml: string) {
  await this.send(actor, 'POST', this.projectPath('/diagrams'), undefined, { headers: { 'Content-Type': 'text/plain' }, raw: this.interpolate(xml) });
});

Then('the response\'s {string} is a signed diagram picture URL', function (this: OpenCMSWorld, path: string) {
  const body = this.lastResponse().body;
  const url = String(valueAt(body, path));
  const id = url.split('/')[4];
  assert.match(url, new RegExp(`^/v1/diagrams/${this.projectNamed()._id.toHexString()}/[a-f0-9]{64}/[A-Za-z0-9_-]{32}\\.png$`));
  this.vars.set('diagram picture URL', url);
  this.vars.set('diagram render id', id);
});

// Files as bytes; JSON (an error) parsed, so the common error steps can read it.
function asBody(type: string | undefined, data: Buffer): unknown {
  return type?.includes('json') ? JSON.parse(data.toString('utf8')) : data;
}

async function load(world: OpenCMSWorld, url: string): Promise<Response> {
  const res = await request(app).get(url).buffer(true).parse((r, cb) => {
    const chunks: Buffer[] = [];
    r.on('data', (c: Buffer) => chunks.push(c));
    r.on('end', () => cb(null, asBody(r.headers['content-type'], Buffer.concat(chunks))));
  });
  world.response = res;
  return res;
}

// Without signing in, as a website or a document preview does.
When('a website loads the diagram picture', async function (this: OpenCMSWorld) {
  await load(this, String(this.vars.get('diagram picture URL')));
});

When('a website loads the diagram picture with a forged signature', async function (this: OpenCMSWorld) {
  const url = String(this.vars.get('diagram picture URL'));
  await load(this, url.replace(/[A-Za-z0-9_-]{32}\.png$/, `${'A'.repeat(32)}.png`));
});

When('a website loads the diagram picture at the response\'s {string}', async function (this: OpenCMSWorld, path: string) {
  await load(this, String(valueAt(this.lastResponse().body, path)));
});

Then('the website gets a PNG picture', function (this: OpenCMSWorld) {
  const res = this.lastResponse();
  assert.equal(res.status, 200, `Expected 200, got ${res.status}`);
  assert.equal(res.headers['content-type'], 'image/png');
  assert.ok(Buffer.isBuffer(res.body) && res.body.subarray(1, 4).toString('latin1') === 'PNG', 'Not a PNG');
});

// ── Tables ──────────────────────────────────────────────────────────────────────────

async function putTable(world: OpenCMSWorld, actor: string, title: string, field: string, table: unknown) {
  const entry = await world.must(await world.ownerOf(), 'GET', world.projectPath(`/entries/${world.entryId(title)}`));
  await world.send(actor, 'PUT', world.projectPath(`/entries/${world.entryId(title)}`), {
    fields: { ...entry.body.fields, [field]: table }, version: entry.body.version,
  });
}

When('{string} puts a table of {int} columns and {int} rows in the {string} of {string}', async function (this: OpenCMSWorld, actor: string, columns: number, rows: number, field: string, title: string) {
  const header = Array.from({ length: columns }, (_, i) => `Column ${i + 1}`);
  await putTable(this, actor, title, field, { header, rows: Array.from({ length: rows }, () => header.map(() => 'x')) });
});

When('{string} puts a table with a cell of {int} characters in the {string} of {string}', async function (this: OpenCMSWorld, actor: string, length: number, field: string, title: string) {
  await putTable(this, actor, title, field, { header: ['Notes'], rows: [['x'.repeat(length)]] });
});

// Spreadsheet files a scenario has at hand, by file name.
function file(world: OpenCMSWorld, name: string): Buffer {
  const data = world.vars.get(`file:${name}`);
  if (!Buffer.isBuffer(data)) throw new Error(`No file called "${name}" in this scenario`);
  return data;
}

// First row: the column names. Written by the app's own spreadsheet writer.
Given('a workbook {string} with a sheet {string}:', function (this: OpenCMSWorld, name: string, sheet: string, table: DataTable) {
  const [header = [], ...rows] = table.raw();
  this.vars.set(`file:${name}`, Buffer.from(tableToSpreadsheet({ header, rows }, 'xlsx', sheet)));
});

// A small workbook as Excel writes one: shared and rich strings, a date, a percentage,
// formulas' last values (one with float noise), a date and time, a boolean, and a
// hidden second sheet "Notes".
Given('an Excel workbook {string} with dates, a percentage, formulas and a hidden sheet', async function (this: OpenCMSWorld, name: string) {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
  zip.file('xl/workbook.xml', `<?xml version="1.0"?>
    <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
      <sheets><sheet name="Budget &amp; costs" sheetId="1" r:id="rId1"/><sheet name="Notes" sheetId="2" state="hidden" r:id="rId2"/></sheets>
    </workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
      <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet2.xml"/>
    </Relationships>`);
  zip.file('xl/sharedStrings.xml', `<?xml version="1.0"?>
    <sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
      <si><t>Item</t></si><si><t>Cost</t></si><si><r><t>Rent </t></r><r><rPr><b/></rPr><t>&amp; bills</t></r></si>
    </sst>`);
  zip.file('xl/styles.xml', `<?xml version="1.0"?>
    <styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
      <numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy\\ hh:mm"/></numFmts>
      <cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="9"/><xf numFmtId="164"/></cellXfs>
    </styleSheet>`);
  zip.file('xl/worksheets/sheet1.xml', `<?xml version="1.0"?>
    <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
      <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><t>Due</t></is></c><c r="D1" t="inlineStr"><is><t>Share</t></is></c></row>
      <row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>1200.5</v></c><c r="C2" s="1"><v>45597</v></c><c r="D2" s="2"><v>0.25</v></c></row>
      <row r="4"><c r="A4" t="str"><f>"To"&amp;"tal"</f><v>Total</v></c><c r="B4"><f>0.1+0.2</f><v>0.30000000000000004</v></c><c r="C4" s="3"><v>45597.5</v></c><c r="E4" t="b"><v>1</v></c></row>
    </sheetData></worksheet>`);
  zip.file('xl/worksheets/sheet2.xml', `<?xml version="1.0"?>
    <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Draft figures</t></is></c></row></sheetData></worksheet>`);
  this.vars.set(`file:${name}`, await zip.generateAsync({ type: 'nodebuffer' }));
});

// As Excel's "CSV" (not "CSV UTF-8") saves on Windows: Windows-1252, CRLF line ends.
Given('a CSV file {string} saved in the Windows encoding:', function (this: OpenCMSWorld, name: string, text: string) {
  this.vars.set(`file:${name}`, Buffer.from(`${text.replace(/\r?\n/g, '\r\n')}\r\n`, 'latin1'));
});

Given('a tab-separated file {string}:', function (this: OpenCMSWorld, name: string, table: DataTable) {
  this.vars.set(`file:${name}`, Buffer.from(table.raw().map(r => r.join('\t')).join('\n'), 'utf8'));
});

const NOT_SPREADSHEETS: Record<string, () => Buffer | Promise<Buffer>> = {
  'an old Excel workbook': () => Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]),
  'a damaged workbook': () => Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]),
  'an OpenDocument spreadsheet': () => Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]),
  'a zip without a workbook': () => new JSZip().file('readme.txt', 'Hello').generateAsync({ type: 'nodebuffer' }),
  'binary data': () => Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x00, 0x00]),
};

Given('a file {string} holding {string}', async function (this: OpenCMSWorld, name: string, kind: string) {
  const make = NOT_SPREADSHEETS[kind];
  if (!make) throw new Error(`Unknown kind of file "${kind}" (${Object.keys(NOT_SPREADSHEETS).join(', ')})`);
  this.vars.set(`file:${name}`, await make());
});

// What a table field's "Import spreadsheet…" does: the file as the raw body.
When('{string} reads the spreadsheet {string}', async function (this: OpenCMSWorld, actor: string, name: string) {
  await this.send(actor, 'POST', this.projectPath('/spreadsheets/read'), undefined, {
    headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(name) },
    raw: file(this, name),
  });
});

// Blank cells at the end of a row don't count (the reader leaves them out).
const trimRow = (row: string[]) => {
  const out = [...row];
  while (out.length && out[out.length - 1] === '') out.pop();
  return out;
};

function sheetNamed(world: OpenCMSWorld, name: string) {
  const sheets = world.lastResponse().body?.sheets as { name: string; rows: string[][]; hidden?: boolean }[] | undefined;
  const sheet = sheets?.find(s => s.name === name);
  assert.ok(sheet, `No sheet "${name}" in ${JSON.stringify(world.lastResponse().body)}`);
  return sheet;
}

// A row of blank cells stands for a blank row.
Then('the spreadsheet has a sheet {string}:', function (this: OpenCMSWorld, name: string, table: DataTable) {
  assert.deepStrictEqual(sheetNamed(this, name).rows.map(trimRow), table.raw().map(trimRow));
});

Then('the sheet {string} is hidden', function (this: OpenCMSWorld, name: string) {
  assert.equal(sheetNamed(this, name).hidden, true);
});

Then('the spreadsheet has {int} sheet(s)', function (this: OpenCMSWorld, count: number) {
  assert.equal((this.lastResponse().body?.sheets as unknown[]).length, count);
});

Then('nothing of the spreadsheet was kept', async function (this: OpenCMSWorld) {
  assert.equal(this.store.files.size, 0, `Files kept: ${[...this.store.files.keys()].join(', ')}`);
  assert.equal(await collections().assets.countDocuments({}), 0);
});

async function writeSpreadsheet(world: OpenCMSWorld, actor: string, format: string, name: string, body: string) {
  const res = await request(app).post(world.projectPath(`/spreadsheets/write`))
    .query({ format, name }).set('Cookie', await world.cookie(actor)).use(withCsrfToken).set('Content-Type', 'text/plain').send(body)
    .buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, asBody(r.headers['content-type'], Buffer.concat(chunks))));
    });
  world.response = res;
  world.vars.set('exported format', format);
}

// What "Export spreadsheet…" makes, through the API the Claude tools use. First row: the
// column names.
When('{string} exports a table as {string} named {string}:', async function (this: OpenCMSWorld, actor: string, format: string, name: string, table: DataTable) {
  const [header = [], ...rows] = table.raw();
  await writeSpreadsheet(this, actor, format, name, JSON.stringify({ header, rows } satisfies TableValue));
});

const BAD_TABLES: Record<string, string> = {
  'text that isn\'t JSON': 'Item,Cost',
  'a table of 31 columns': JSON.stringify({ header: Array.from({ length: 31 }, (_, i) => `C${i + 1}`), rows: [] }),
  'a table with an unknown key': JSON.stringify({ header: ['Item'], rows: [['Tea']], style: 'bold' }),
  'a table without columns': JSON.stringify({ header: [], rows: [] }),
  'a two-column table': JSON.stringify({ header: ['Item', 'Cost'], rows: [['Tea', '2.50']] }),
};

When('{string} exports {string} as {string}', async function (this: OpenCMSWorld, actor: string, kind: string, format: string) {
  const body = BAD_TABLES[kind];
  if (body === undefined) throw new Error(`Unknown table "${kind}" (${Object.keys(BAD_TABLES).join(', ')})`);
  await writeSpreadsheet(this, actor, format, 'Table', body);
});

Then('the exported file reads back as:', function (this: OpenCMSWorld, table: DataTable) {
  const res = this.lastResponse();
  assert.equal(res.status, 200, `Expected 200, got ${res.status} ${String(res.body)}`);
  const [sheet, ...others] = readSpreadsheet(res.body as Buffer, `export.${String(this.vars.get('exported format'))}`);
  assert.equal(others.length, 0);
  assert.deepStrictEqual(sheet!.rows.map(trimRow), table.raw().map(trimRow));
});

// UTF-8 with a byte order mark (so Excel reads it right) and CRLF line ends.
Then('the exported CSV file says:', function (this: OpenCMSWorld, expected: string) {
  const text = (this.lastResponse().body as Buffer).toString('utf8');
  assert.ok(text.startsWith('﻿'), 'No byte order mark');
  assert.ok(!/[^\r]\n/.test(text), 'Lines don\'t end with CRLF');
  assert.equal(text.slice(1).replace(/\r\n/g, '\n'), `${expected}\n`);
});

// ── Pasting Markdown into the rich text editor (pastedMarkdown, as the editor runs it) ──

const PASTED = 'rich content: pasted';

When('someone pastes into the rich text editor:', function (this: OpenCMSWorld, text: string) {
  this.vars.set(PASTED, pastedMarkdown(text, ''));
});

When('someone pastes {string} into the rich text editor, copied with the formatting {string}', function (this: OpenCMSWorld, text: string, html: string) {
  this.vars.set(PASTED, pastedMarkdown(text, html));
});

// The nodes inserted where the cursor is, as JSON.
Then('the editor inserts:', function (this: OpenCMSWorld, nodes: string) {
  const doc = this.vars.get(PASTED) as RichTextDoc | null;
  assert.ok(doc, 'The editor pasted it as usual');
  assert.deepEqual(doc.content, this.json(nodes));
});

// As the editor pastes without the app: HTML as formatting, plain text as text.
Then('the editor pastes it as usual', function (this: OpenCMSWorld) {
  assert.equal(this.vars.get(PASTED), null);
});
