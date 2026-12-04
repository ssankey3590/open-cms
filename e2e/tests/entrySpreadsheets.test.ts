// Exporting entries to a spreadsheet from the entries list: ticking entries (of one
// content type only), choosing the columns in the dialog, and the file the browser saves.
// Uses the seeded "Meeting notes" content type (see server/src/seed.ts).
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Browser, Page } from 'puppeteer';
import { browserHelpers, launchBrowser } from '../browser';

let browser: Browser;
let page: Page;
let ui: ReturnType<typeof browserHelpers>;
let projectId = '';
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

const checked = (label: string) => ui.byLabel(page, label).then(el => el.evaluate(e => (e as HTMLInputElement).checked));

describe('exporting entries to a spreadsheet', () => {
  it('picks entries of one content type in the entries list', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;

    // Two meeting notes, made one after the other, and an entry of another content type.
    await ui.api(`/projects/${projectId}/entries`, 'POST', { contentType: 'meeting_notes', fields: {
      title: 'Sheet export A', date: '2026-11-01', attendees: ['Ann', 'Bob'], summary: 'Line one',
      actions: [{ task: 'Write, plan', owner: 'Ann' }, { task: 'Review' }],
    } });
    await ui.api(`/projects/${projectId}/entries`, 'POST', { contentType: 'meeting_notes', fields: { title: 'Sheet export B' } });
    const types = await ui.api<{ uid: string; titleField: string }[]>(`/projects/${projectId}/content-types`);
    const other = types.find(ct => ct.uid !== 'meeting_notes')!;
    await ui.api(`/projects/${projectId}/entries`, 'POST', { contentType: other.uid, fields: { [other.titleField]: 'Sheet export other' } });

    await ui.clickTab('Entries');
    await ui.fill(page, 'Search titles', 'Sheet export');
    await ui.clickLabel(page, 'Select Sheet export other');
    await ui.clickLabel(page, 'Select Sheet export A');
    await ui.expectText('entries are exported to a spreadsheet one content type at a time');
    expect(await ui.isDisabled('Export…')).toBe(true);

    await ui.clickLabel(page, 'Select Sheet export other');
    await ui.clickLabel(page, 'Select Sheet export B');
    await ui.expectText('2 selected');
    expect(await ui.isDisabled('Export…')).toBe(false);
  });

  it('chooses the columns and saves the file', async () => {
    await ui.click(page, 'Export…');
    const dialog = await ui.dialog();
    await ui.expectText('2 Meeting notes entries, a row each.');

    // Every field is ticked at first; a group's box ticks the fields inside it.
    expect(await checked('Action items › Owner')).toBe(true);
    expect(await checked('Stage')).toBe(false);
    await ui.clickLabel(dialog, 'Date');
    await ui.clickLabel(dialog, 'Action items');
    expect(await checked('Action items › Task')).toBe(false);
    await ui.clickLabel(dialog, 'Action items › Task');
    await ui.clickLabel(dialog, 'Action items › Owner');
    await ui.clickLabel(dialog, 'Stage');
    await ui.clickLabel(dialog, 'CSV file (.csv)');

    const file = await ui.download(() => ui.click(dialog, 'Export'));
    await ui.dialogClosed();
    expect(file.name).toBe('Meeting notes.csv');
    expect(file.data.toString('utf8')).toBe('﻿Title,Attendees,Summary,Action items › Task,Action items › Owner,Stage\r\n'
      + 'Sheet export B,,,,,Draft\r\n'
      + 'Sheet export A,"Ann\nBob",Line one,"Write, plan\nReview",Ann,Draft\r\n');
  });

  it('exports every entry that matches the filters', async () => {
    await ui.select(page, 'Content type', 'meeting_notes');
    await ui.click(page, 'Export all…');
    let dialog = await ui.dialog();
    await ui.expectText('All 2 Meeting notes entries that match the filters (titles with “Sheet export”), a row each.');
    await ui.click(dialog, 'Select none');
    await ui.clickLabel(dialog, 'Title');
    await ui.clickLabel(dialog, 'CSV file (.csv)');
    const file = await ui.download(() => ui.click(dialog, 'Export'));
    await ui.dialogClosed();
    expect(file.name).toBe('Meeting notes.csv');
    expect(file.data.toString('utf8')).toBe('\uFEFFTitle\r\nSheet export B\r\nSheet export A\r\n');

    // With every content type listed, the dialog asks which one.
    await ui.select(page, 'Content type', '');
    await ui.click(page, 'Export all…');
    dialog = await ui.dialog();
    await ui.select(dialog, 'Content type', 'meeting_notes');
    await ui.expectText('All 2 Meeting notes entries that match the filters');
    await ui.click(dialog, 'Cancel');
    await ui.dialogClosed();
  });

  it('shows as many entries on a page as chosen, and remembers it', async () => {
    await ui.fill(page, 'Search titles', '');
    const { total } = await ui.api<{ total: number }>(`/projects/${projectId}/entries?limit=1`);
    const rows = () => page.$$eval('tbody tr', r => r.length);
    await ui.select(page, 'Rows per page', '10');
    await ui.expectText(`1–${Math.min(10, total)} of ${total}`);
    expect(await rows()).toBe(Math.min(10, total));
    await ui.select(page, 'Rows per page', 'all');
    await ui.expectText(`1–${total} of ${total}`);
    expect(await rows()).toBe(total);

    await page.reload();
    await ui.clickTab('Entries');
    await ui.expectText(`1–${total} of ${total}`);
    expect(await ui.selectValue(page, 'Rows per page')).toBe('all');
    await ui.select(page, 'Rows per page', '25');   // as other tests expect
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});