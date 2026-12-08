// Table fields in a real browser: set up in the content model builder, filled in by
// typing, by pasting cells copied from a spreadsheet and by importing a CSV file, and
// printed as tables in the document preview.
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Browser, ElementHandle, Page } from 'puppeteer';
import { browserHelpers, launchBrowser } from '../browser';

let browser: Browser;
let page: Page;
let ui: ReturnType<typeof browserHelpers>;
const consoleErrors: string[] = [];

beforeAll(async () => {
  browser = await launchBrowser();
  page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 1000 });
  page.on('pageerror', e => consoleErrors.push(String(e)));
  page.on('console', m => {
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) consoleErrors.push(m.text());
  });
  ui = browserHelpers(page, inject('baseUrl'));
});

afterEach(async ({ task }) => {
  if (task.result?.state === 'fail') {
    const file = await ui.screenshot(task.name);
    console.error(`Screenshot of the failure: ${file}`);
  }
});

afterAll(async () => {
  await browser?.close();
});

let projectId: string;
let entryId: string;
type Table = { header: string[]; rows: string[][] } | null;

async function addField(type: string) {
  const fields = await ui.card('Fields');
  await ui.select(fields, 'Field type to add', type);
  await ui.click(fields, '+ Add field');
}

// What a spreadsheet puts on the clipboard: tab-separated cells, a line per row. The
// label finds the table cell (its accessible name comes from the input in it).
async function paste(target: ElementHandle, text: string) {
  await target.evaluate((cell, t) => {
    const el = cell.matches('input') ? cell : cell.querySelector('input')!;
    const data = new DataTransfer();
    data.setData('text/plain', t);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}

describe('table fields', () => {
  it('are added in the content model builder, with or without fixed columns', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    await ui.clickTab('Content model');
    const contentTypes = await ui.card('Content types');
    await ui.fill(contentTypes, 'New content type', 'Budget Sheet');
    await ui.click(contentTypes, 'Create');
    await ui.expectText('uid budget_sheet');

    await addField('table');
    let settings = await ui.card('Field: Table');
    await ui.fill(settings, 'Display name', 'Costs');
    await addField('table');
    settings = await ui.card('Field: Table');
    await ui.fill(settings, 'Display name', 'Prices');
    await (await ui.byLabel(settings, 'Fixed columns (editors only add rows)')).click();
    await ui.fill(settings, 'Column 1', 'Item');
    await ui.click(settings, '+ Add column');
    await ui.fill(settings, 'Column 2', 'Price');
    await ui.click(page, 'Save');
    await ui.expectText('v2');

    const ct = await ui.api<{ schema: object[] }>(`/projects/${projectId}/content-types/budget_sheet`);
    expect(ct.schema.slice(1)).toEqual([
      { uid: 'costs', displayName: 'Costs', type: 'table' },
      { uid: 'prices', displayName: 'Prices', type: 'table', options: { columns: ['Item', 'Price'] } },
    ]);
  });

  it('are filled in by typing, pasting cells and importing a spreadsheet', async () => {
    entryId = (await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', { contentType: 'budget_sheet', fields: { title: 'Q4' } })).id;
    await ui.goto(`/projects/${projectId}/entries/${entryId}`);

    await ui.click(page, 'Start a table');
    const costs = await ui.byLabel(page, 'Costs');
    await ui.fill(costs, 'Costs: column 1 name', 'Item');
    await ui.fill(costs, 'Costs: column 2 name', 'Cost');
    await ui.fill(costs, 'Costs row 1: Item', 'Rent');
    await ui.fill(costs, 'Costs row 1: Cost', '1200');
    // Two rows and three columns copied from a spreadsheet, pasted into a new row.
    await ui.click(costs, '+ Add row');
    await paste(await ui.byLabel(costs, 'Costs row 2: Item'), 'Food\t50\tweekly\nTravel\t300\t\n');
    await ui.byLabel(costs, 'Costs row 3: Item');
    await ui.click(costs, '+ Add column');   // a fourth, removed again
    await (await ui.byLabel(costs, 'Costs: remove column Column 4')).click();

    // A CSV whose columns are in another order fills the fixed columns by name.
    const dir = await mkdtemp(path.join(os.tmpdir(), 'opencms-tables-'));
    const csv = path.join(dir, 'prices.csv');
    await writeFile(csv, 'price,item,notes\n2.50,Tea,x\n3,"Cake, lemon",\n');
    await ui.click(await ui.byLabel(page, 'Prices'), 'Import spreadsheet…');
    const dialog = await ui.dialog();
    await (await dialog.waitForSelector('input[type=file]') as ElementHandle<HTMLInputElement>).uploadFile(csv);
    await ui.expectText('2 rows × 2 columns: Item, Price');
    await ui.click(dialog, 'Import');
    await ui.byLabel(page, 'Prices row 2: Item');

    let saved: { costs: Table; prices: Table } | null = null;
    for (let i = 0; i < 50; i++) {
      saved = (await ui.api<{ fields: { costs: Table; prices: Table } }>(`/projects/${projectId}/entries/${entryId}`)).fields;
      if (saved.prices?.rows.length === 2 && saved.costs?.header.length === 3) break;
      await new Promise(r => setTimeout(r, 200));
    }
    await ui.expectText('All changes saved');
    expect(saved).toMatchObject({
      costs: { header: ['Item', 'Cost', 'Column 3'], rows: [['Rent', '1200', ''], ['Food', '50', 'weekly'], ['Travel', '300', '']] },
      prices: { header: ['Item', 'Price'], rows: [['Tea', '2.50'], ['Cake, lemon', '3']] },
    });
  });

  it('reorder rows by dragging their grip', async () => {
    const costs = await ui.byLabel(page, 'Costs');
    const row = async (n: number) => (await ui.byLabel(costs, `Costs row ${n}: Item`)).evaluateHandle(el => el.closest('tr')!);
    const grip = await (await row(3)).evaluateHandle(tr => tr.querySelector('[title="Drag to move the row"]')!);
    await ui.drag(grip as ElementHandle, await row(1) as ElementHandle, 'before');

    let rows: string[] = [];
    for (let i = 0; i < 50; i++) {
      const saved = (await ui.api<{ fields: { costs: Table } }>(`/projects/${projectId}/entries/${entryId}`)).fields;
      rows = saved.costs!.rows.map(r => r[0]!);
      if (rows[0] === 'Travel') break;
      await new Promise(r => setTimeout(r, 200));
    }
    expect(rows).toEqual(['Travel', 'Rent', 'Food']);
    await ui.expectText('All changes saved');
  });

  it('export as an Excel workbook or a CSV file', async () => {
    const costs = await ui.byLabel(page, 'Costs');
    const exportAs = async (option: string) => ui.download(async () => {
      await ui.click(costs, 'Export spreadsheet…');
      await (await page.waitForSelector(`::-p-xpath(//li[@role="menuitem"][normalize-space()="${option}"])`))!.click();
    });
    const expected = [['Item', 'Cost', 'Column 3'], ['Travel', '300'], ['Rent', '1200'], ['Food', '50', 'weekly']];

    // The server's reader (what importing uses) reads the workbook back to the same table.
    const xlsx = await exportAs('Excel workbook (.xlsx)');
    expect(xlsx.name).toBe('Costs.xlsx');
    const sheets = await page.evaluate(async (p, bytes) => {
      const token = /(?:^|; )csrf_token=([^;]+)/.exec(document.cookie)?.[1] ?? '';
      const res = await fetch(`/api/projects/${p}/spreadsheets/read`, { method: 'POST', headers: { 'X-Filename': 'Costs.xlsx', 'X-CSRF-Token': token }, body: new Uint8Array(bytes) });
      return (await res.json()).sheets as { name: string; rows: string[][] }[];
    }, projectId, [...xlsx.data]);
    expect(sheets).toEqual([{ name: 'Costs', rows: expected }]);

    const csv = await exportAs('CSV file (.csv)');
    expect(csv.name).toBe('Costs.csv');
    expect(csv.data.toString('utf8')).toBe('\uFEFFItem,Cost,Column 3\r\nTravel,300,\r\nRent,1200,\r\nFood,50,weekly\r\n');
  });

  it('print as tables in the document', async () => {
    await page.reload();
    await ui.click(page, 'Preview');
    await page.waitForFunction(() => {
      const html = (document.querySelector('iframe[title="Document preview"]') as HTMLIFrameElement | null)?.srcdoc ?? '';
      return html.includes('<th>Cost</th>') && html.includes('<td>Travel</td>') && html.includes('<td>Cake, lemon</td>');
    }, { timeout: 10_000 });
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});