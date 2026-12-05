import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tableToSpreadsheet, type FieldDef, type TableValue } from '@opencms/shared';
import { readSpreadsheet } from '../src/services/spreadsheets';
import { runDueJobs } from '../src/services/jobs';
import { memoryStore, setStore } from '../src/services/storage';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

vi.mock('../src/services/render/pdf', () => ({
  htmlToPdf: vi.fn(async (html: string) => Buffer.from(html)),
  svgToPng: vi.fn(async () => Buffer.alloc(0)),
  closeBrowser: vi.fn(),
}));

let store: ReturnType<typeof memoryStore>;
beforeEach(() => { store = memoryStore(); setStore(store); });
afterEach(() => setStore(null));

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'budget', displayName: 'Budget', type: 'table' },
  { uid: 'prices', displayName: 'Prices', type: 'table', options: { columns: ['Item', 'Price'] } },
];

async function setup() {
  const owner = await createUser();
  const reader = await createUser();
  const project = await createProject((await createTeam())._id, [[owner, 'owner'], [reader, 'subscriber']]);
  const base = `/api/projects/${project._id}`;
  const cookie = await cookieFor(owner);
  const as = {
    get: (path: string) => api().get(base + path).set('Cookie', cookie),
    post: (path: string, b: object = {}) => api().post(base + path).set('Cookie', cookie).send(b),
    put: (path: string, b: object) => api().put(base + path).set('Cookie', cookie).send(b),
    file: (path: string) => api().get(base + path).set('Cookie', cookie).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    }),
    read: (data: Buffer, filename: string, c = cookie) => api().post(`${base}/spreadsheets/read`).set('Cookie', c)
      .set('Content-Type', 'application/octet-stream').set('X-Filename', encodeURIComponent(filename)).send(data),
  };
  await as.post('/content-types', { title: 'Plan', schema }).expect(201);
  return { as: { ...as, base, cookie }, reader: await cookieFor(reader) };
}

// A small workbook as Excel writes one: shared and inline strings, a date, a percentage,
// a formula's cached value, float noise, a boolean, and a hidden second sheet.
async function workbook(): Promise<Buffer> {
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
      <row r="5"><c r="A5" s="0"/></row>
    </sheetData></worksheet>`);
  zip.file('xl/worksheets/sheet2.xml', `<?xml version="1.0"?>
    <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="B1" t="inlineStr"><is><t>x</t></is></c></row></sheetData></worksheet>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}

describe('reading spreadsheets for tables', () => {
  it('reads every sheet of a workbook as displayed text', async () => {
    const { as } = await setup();
    const res = await as.read(await workbook(), 'budget.xlsx');
    expect(res.status).toBe(200);
    expect(res.body.sheets).toEqual([
      {
        name: 'Budget & costs',
        rows: [
          ['Item', 'Cost', 'Due', 'Share'],
          ['Rent & bills', '1200.5', '2024-11-01', '25%'],
          [],
          ['Total', '0.3', '2024-11-01 12:00', '', 'TRUE'],
        ],
      },
      { name: 'Notes', rows: [['', 'x']], hidden: true },
    ]);
  });

  it('reads CSV and TSV, in UTF-8 or Excel’s Windows encoding', async () => {
    const { as } = await setup();
    const latin = Buffer.concat([Buffer.from('Name;Place\r\nAnn;Caf'), Buffer.from([0xe9]), Buffer.from('\r\n')]);
    expect((await as.read(latin, 'people.csv')).body.sheets).toEqual([{ name: 'people', rows: [['Name', 'Place'], ['Ann', 'Café']] }]);
    expect((await as.read(Buffer.from('a,b\tc\n1,2\t3'), 'x.tsv')).body.sheets[0].rows).toEqual([['a,b', 'c'], ['1,2', '3']]);
  });

  it('refuses files it can’t read, and people who can’t edit entries', async () => {
    const { as, reader } = await setup();
    const xls = await as.read(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), 'old.xls');
    expect(xls.status).toBe(400);
    expect(xls.body.details.code).toBe('invalid_spreadsheet');
    expect(xls.body.error).toMatch(/\.xls/);
    expect((await as.read(Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2]), 'broken.xlsx')).status).toBe(400);
    expect((await as.read(Buffer.from('a\u0000b'), 'x.bin')).status).toBe(400);
    expect((await as.read(Buffer.from('a,b'), 'x.csv', reader)).status).toBe(403);
  });
});

describe('exporting tables as spreadsheets', () => {
  // No trailing blank cells: the reader leaves those out (importing pads rows out again).
  const table: TableValue = {
    header: ['Item', 'Cost', 'Notes', '2026'],
    rows: [
      ['Rent', '1200', 'monthly', 'x'],
      ['Cake, lemon', '2.50', 'say "hi" & <b>', '007'],
      ['Café ☕', '-3.5', 'two\nlines', '=1+1'],
      ['', '', '', 'last'],
    ],
  };

  it('writes workbooks that read back to the same table, numbers included', async () => {
    const [sheet, ...others] = readSpreadsheet(Buffer.from(tableToSpreadsheet(table, 'xlsx', 'Costs: Q4 [draft]')), 'costs.xlsx');
    expect(others).toEqual([]);
    expect(sheet!.name).toBe('Costs  Q4  draft');
    expect(sheet!.rows).toEqual([table.header, ...table.rows]);

    const zip = await JSZip.loadAsync(tableToSpreadsheet(table, 'xlsx'));
    const xml = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
    expect(xml).toContain('<c r="B2"><v>1200</v></c>');                     // a number Excel can add up
    expect(xml).toContain('<c r="B3" t="inlineStr"><is><t xml:space="preserve">2.50</t>');   // text: it would read back as 2.5
    expect(xml).toContain('<c r="D4" t="inlineStr"><is><t xml:space="preserve">=1+1</t>');  // text, never a formula
  });

  it('are written by the API for the Claude tools, for anyone who can read entries', async () => {
    const { as, reader } = await setup();
    const write = (format: string, body: string, c = reader, name = 'Q4 costs') => api().post(`${as.base}/spreadsheets/write`)
      .query({ format, name }).set('Cookie', c).set('Content-Type', 'text/plain').send(body)
      .buffer(true).parse((r, cb) => { const chunks: Buffer[] = []; r.on('data', (x: Buffer) => chunks.push(x)); r.on('end', () => cb(null, Buffer.concat(chunks))); });

    const xlsx = await write('xlsx', JSON.stringify(table));
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers['content-type']).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(xlsx.headers['content-disposition']).toContain('filename="Q4 costs.xlsx"');
    expect(readSpreadsheet(xlsx.body as Buffer, 'x.xlsx')).toEqual([{ name: 'Q4 costs', rows: [table.header, ...table.rows] }]);
    expect(Buffer.from(tableToSpreadsheet(table, 'xlsx', 'Q4 costs')).equals(xlsx.body as Buffer)).toBe(true);   // what the browser makes

    const csv = await write('csv', JSON.stringify(table));
    expect(csv.headers['content-type']).toBe('text/csv;charset=utf-8');
    expect((csv.body as Buffer).toString('utf8').startsWith('\uFEFFItem,Cost,Notes,2026\r\n')).toBe(true);

    expect((await write('xlsx', 'not json')).status).toBe(400);
    expect((await write('xlsx', JSON.stringify({ header: Array(31).fill('c'), rows: [] }))).status).toBe(400);
    expect((await write('xlsx', JSON.stringify({ ...table, extra: 1 }))).status).toBe(400);
    expect((await write('pdf', JSON.stringify(table))).status).toBe(400);
    expect((await write('xlsx', JSON.stringify(table), await cookieFor(await createUser()))).status).toBe(404);   // not in the project
  });

  it('writes CSV that reads back to the same table, formula-like cells aside', () => {
    const [sheet] = readSpreadsheet(Buffer.from(tableToSpreadsheet(table, 'csv')), 'costs.csv');
    const expected = [table.header, ...table.rows].map(r => r.map(c => (c === '=1+1' ? "'=1+1" : c)));
    expect(sheet!.rows).toEqual(expected);
  });
});

describe('table fields', () => {
  it('save, check fixed columns before review, and print in Word exports', async () => {
    const { as } = await setup();
    const created = await as.post('/entries', {
      contentType: 'plan',
      fields: { title: 'Q4', budget: { header: ['Item', 'Cost'], rows: [['Rent', 1200], ['Food']] }, prices: { header: ['Item', 'Cost'], rows: [['Tea', '2']] } },
    });
    expect(created.status).toBe(201);
    expect(created.body.fields.budget).toEqual({ header: ['Item', 'Cost'], rows: [['Rent', '1200'], ['Food', '']] });

    const review = await as.post(`/entries/${created.body.id}/workflow`, { to: 'in_review', version: 1 });
    expect(review.status).toBe(400);
    expect(review.body.details.errors).toEqual({ prices: 'The columns must be: Item, Price' });

    const bad = await as.put(`/entries/${created.body.id}`, { fields: { title: 'Q4', budget: { header: ['A'], rows: [['1', '2']] } }, version: 1 });
    expect(bad.body.details.errors).toEqual({ 'budget.rows.0': 'Row 1 has more cells than the table has columns' });

    await as.put(`/entries/${created.body.id}`, { fields: { ...created.body.fields, prices: { header: ['Item', 'Price'], rows: [['Tea', '2.50']] } }, version: 1 }).expect(200);
    const exp = (await as.post(`/entries/${created.body.id}/exports`, { format: 'docx' })).body;
    await runDueJobs();
    expect((await as.get(`/exports/${exp.id}`)).body.status).toBe('done');
    const xml = await (await JSZip.loadAsync([...store.files.values()][0]!)).file('word/document.xml')!.async('string');
    expect(xml).toMatch(/<w:tbl>[\s\S]*Rent[\s\S]*1200[\s\S]*<\/w:tbl>/);
    expect(xml).toMatch(/<w:tbl>[\s\S]*Tea[\s\S]*2\.50[\s\S]*<\/w:tbl>/);
  });

  it('fill in Word templates, starting from the generated starter file', async () => {
    const { as } = await setup();
    const starter = (await as.file('/templates/starter?contentType=plan')).body as Buffer;
    const t = (await api().post(`${as.base}/templates/docx?contentType=plan&name=Starter`).set('Cookie', as.cookie)
      .set('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document').set('X-Filename', 'Starter.docx').send(starter)).body;
    expect(t.warnings).toEqual([]);
    const { id } = (await as.post('/entries', { contentType: 'plan', fields: {
      title: 'Q4', budget: { header: ['Item', 'Cost'], rows: [['Rent', '1200'], ['Food', '50']] }, prices: { header: ['Item', 'Price'], rows: [['Tea', '2.50']] },
    } })).body;
    const exp = (await as.post(`/entries/${id}/exports`, { format: 'docx', templateId: t.id })).body;
    await runDueJobs();
    expect((await as.get(`/exports/${exp.id}`)).body.status).toBe('done');
    const xml = await (await JSZip.loadAsync([...store.files.values()].at(-1)!)).file('word/document.xml')!.async('string');
    const paragraphs = xml.split('</w:p>').map(p => [...p.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map(m => m[1]).join(''));
    expect(paragraphs).toEqual(expect.arrayContaining(['Rent | 1200 | ', 'Food | 50 | ', 'Item | Price', 'Tea | 2.50']));
    expect(paragraphs.join('\n')).not.toContain('{{');
  });

  it('are delivered as they are, over REST and GraphQL, and can’t be queried', async () => {
    const { as } = await setup();
    const budget = { header: ['Item', 'Cost'], rows: [['Rent', '1200']] };
    const { id } = (await as.post('/entries', { contentType: 'plan', fields: { title: 'Q4', budget } })).body;
    await as.post(`/entries/${id}/publish`, { environments: ['production'], version: 1 }).expect(200);
    const token = (await as.post('/tokens', { name: 'Site', environment: 'production' })).body.token as string;
    const get = (path: string) => api().get(`/v1/delivery${path}`).set('Authorization', `Bearer ${token}`);

    expect((await get(`/content-types/plan/entries/${id}`)).body.entry.fields.budget).toEqual(budget);
    const q = await get(`/content-types/plan/entries?where=${encodeURIComponent('{"budget":"Rent"}')}`);
    expect(q.status).toBe(400);
    expect(q.body.error).toBe('"budget" is a table, which can\'t be queried');

    const gql = await api().post('/v1/delivery/graphql').set('Authorization', `Bearer ${token}`)
      .send({ query: '{ planList { items { fields { budget { header rows } prices { header } } } } }' });
    expect(gql.body.errors).toBeUndefined();
    expect(gql.body.data.planList.items).toEqual([{ fields: { budget, prices: null } }]);
  });
});