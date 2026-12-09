// Comparing versions and finding entries by their text, in a real browser: the history's
// version dialog opens on its Changes tab (the version side by side with the entry as it is now,
// or with another version), and the entries list's search finds an entry by a field's text and
// shows that text under its title. Uses the seeded "Meeting notes" content type: Demo Admin owns
// the Demo Project, Demo User edits. The tests run in order and build on each other.
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Browser, Page } from 'puppeteer';
import { browserHelpers, launchBrowser, secondPerson } from '../browser';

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
  page.on('dialog', d => d.accept());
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

type Entry = { id: string; version: number; fields: Record<string, unknown> };
let projectId: string;
let entryId: string;
const fields = (summary: string) => ({ title: 'Compare me', date: '2026-12-07', summary });
const entry = () => ui.api<Entry>(`/projects/${projectId}/entries/${entryId}`);

// Opens the history and the version dialog of `version`, on its Changes tab.
async function viewVersion(version: number) {
  await ui.goto(`/projects/${projectId}/entries/${entryId}`);
  const drawer = await ui.openHistory();
  const view = await drawer.waitForSelector(`::-p-xpath(.//li[.//span[normalize-space()="Version ${version}"]]//button[normalize-space()="View"])`);
  await view!.click();
  const dialog = await ui.dialog();
  await dialog.waitForSelector('table[aria-label="Changes"]', { timeout: 10_000 });
  return dialog;
}
// Closes the version dialog, then (once it has gone: until then it takes every click) the history.
async function closeVersion(dialog: Awaited<ReturnType<typeof ui.dialog>>) {
  await ui.click(dialog, 'Close');
  await page.waitForFunction(() => document.querySelectorAll('[role="dialog"]').length === 1, { timeout: 10_000 });
  await ui.closeHistory();
  await ui.dialogClosed();
}
const rows = (dialog: Awaited<ReturnType<typeof ui.dialog>>) =>
  dialog.$$eval('table[aria-label="Changes"] tr', trs => trs.map(tr => [...tr.querySelectorAll('th, td')].map(c => (c as HTMLElement).innerText.replace(/\s+/g, ' ').trim())));

describe('comparing versions', () => {
  it('shows what changed between a version and the entry as it is now', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    entryId = (await ui.api<Entry>(`/projects/${projectId}/entries`, 'POST', { contentType: 'meeting_notes', fields: fields('First draft') })).id;

    // Demo User's save is a version of its own (one person's saves close together merge).
    const editor = await secondPerson(browser, inject('baseUrl'), 'user@opencms.dev');
    await editor.ui.api(`/projects/${projectId}/entries/${entryId}`, 'PUT', { fields: fields('Second draft'), version: 1 });
    await editor.close();

    const dialog = await viewVersion(1);
    const table = await rows(dialog);
    expect(table[0]).toEqual(['Field', 'Version 1', 'Now']);
    expect(table).toContainEqual(['Summary Changed', 'First draft', 'Second draft']);
    expect(table).toHaveLength(2);   // only the field that differs
    await ui.screenshot('version-compare-changes');
  });

  it('compares the version with another one, and shows its values on the Values tab', async () => {
    await closeVersion(await ui.dialog());
    await ui.api(`/projects/${projectId}/entries/${entryId}`, 'PUT', { fields: fields('Third draft'), version: (await entry()).version });

    const dialog = await viewVersion(1);
    expect(await rows(dialog)).toContainEqual(['Summary Changed', 'First draft', 'Third draft']);
    await ui.select(dialog, 'Compare with', '2');
    await page.waitForFunction(() => document.querySelector('table[aria-label="Changes"] th:last-child')?.textContent === 'Version 2');
    expect(await rows(dialog)).toContainEqual(['Summary Changed', 'First draft', 'Second draft']);

    await ui.clickTab('Values');
    const summary = await ui.byLabel(dialog, 'Summary');
    expect(await summary.evaluate(el => (el as HTMLTextAreaElement).value)).toBe('First draft');
    await closeVersion(dialog);
  });
});

describe('finding entries', () => {
  it('finds an entry by a field’s text and shows where it matched', async () => {
    await ui.goto(`/projects/${projectId}?tab=entries`);
    await ui.fill(page, 'Search', 'third draft');
    // The list shows every entry until the search has run.
    const cell = await page.waitForSelector('::-p-xpath(//td[a[normalize-space()="Compare me"]][contains(., "Summary:")])', { timeout: 10_000 });
    expect(await cell!.evaluate(td => (td as HTMLElement).innerText.replace(/\s+/g, ' '))).toBe('Compare me Summary: Third draft');
    await ui.fill(page, 'Search', 'first draft');   // what it said before: not found
    await ui.expectText('No entries match.');
  });

  it('cleans up for the other test files', async () => {
    await ui.api(`/projects/${projectId}/entries/${entryId}`, 'DELETE');
    await ui.api(`/projects/${projectId}/trash/${entryId}`, 'DELETE');
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});
