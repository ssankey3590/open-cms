// Importing entries from a spreadsheet in a real browser: the entries list's Import… dialog
// previews what each row of a CSV file will do and what's wrong with it, imports nothing while a
// row has problems unless those rows are skipped, and makes a draft per good row. Uses the
// seeded "Meeting notes" content type; admin@opencms.dev owns the Demo Project. The tests run in
// order and build on each other.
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
let csvPath: string;

beforeAll(async () => {
  browser = await launchBrowser();
  page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 1000 });
  page.on('pageerror', e => consoleErrors.push(String(e)));
  page.on('console', m => {
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) consoleErrors.push(m.text());
  });
  page.on('dialog', d => d.accept());
  ui = browserHelpers(page, inject('baseUrl'));
  csvPath = path.join(await mkdtemp(path.join(os.tmpdir(), 'opencms-e2e-import-')), 'meetings.csv');
  // The export's columns: Title, Date, Summary; "Room" isn't a field.
  await writeFile(csvPath, 'Title,Date,Summary,Room\r\nImported planning,2026-12-05,Planned the quarter.,Blue\r\nImported retro,someday,Looked back.,Red\r\n');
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

type Listed = { items: { id: string; title: string; workflowStage: string }[]; total: number };
let projectId: string;
const imported = () => ui.api<Listed>(`/projects/${projectId}/entries?contentType=meeting_notes&q=Imported`);

describe('importing entries', () => {
  it('previews each row of the file and what’s wrong with it, saving nothing', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    await ui.clickTab('Entries');

    await ui.click(page, 'Import…');
    const dialog = await ui.dialog();
    await ui.select(dialog, 'Content type', 'meeting_notes');
    const input = (await dialog.waitForSelector('input[type=file][aria-label="Spreadsheet"]')) as ElementHandle<HTMLInputElement>;
    await input.uploadFile(csvPath);

    await ui.expectText('2 rows: 2 new entries, 1 with problems.', 10_000);
    await ui.expectText('Left out: “Room” (not a field of this content type).');
    const rows = await dialog.$$eval('table[aria-label="Rows"] tbody tr', trs => trs.map(tr => [...tr.querySelectorAll('td')].map(td => td.innerText.trim())));
    expect(rows[0]).toEqual(['2', 'Create', 'Imported planning', 'None']);
    expect(rows[1]!.slice(0, 3)).toEqual(['3', 'Create', 'Imported retro']);
    expect(rows[1]![3]).toMatch(/^Date: /);
    expect(await ui.isDisabled('Import 1 row')).toBe(true);   // not while a row has problems
    expect((await imported()).total).toBe(0);
    await ui.screenshot('entry-import-preview');
  });

  it('imports the good rows as drafts once the others are skipped', async () => {
    const dialog = await ui.dialog();
    await ui.clickLabel(dialog, 'Skip the 1 row with problems and import the rest');
    await ui.click(dialog, 'Import 1 row');
    await ui.expectText('1 entry made, 0 updated, 1 skipped.', 10_000);
    await ui.expectText('Row 3 (Imported retro)');
    await ui.click(dialog, 'Done');
    await ui.dialogClosed();

    const list = await imported();
    expect(list.items).toEqual([expect.objectContaining({ title: 'Imported planning', workflowStage: 'draft' })]);
    const entry = await ui.api<{ fields: Record<string, unknown> }>(`/projects/${projectId}/entries/${list.items[0]!.id}`);
    expect(entry.fields).toMatchObject({ title: 'Imported planning', date: '2026-12-05', summary: 'Planned the quarter.' });

    await ui.fill(page, 'Search', 'Imported');
    await page.waitForSelector('::-p-xpath(//a[normalize-space()="Imported planning"])', { timeout: 10_000 });
  });

  it('cleans up for the other test files', async () => {
    for (const { id } of (await imported()).items) {
      await ui.api(`/projects/${projectId}/entries/${id}`, 'DELETE');
      await ui.api(`/projects/${projectId}/trash/${id}`, 'DELETE');
    }
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});
