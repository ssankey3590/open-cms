// Bulk actions in a real browser: ticking entries in the list and picking one thing to do to
// them all from the Actions menu, the results dialog ("2 approved, 1 skipped" with the
// reasons), then restoring and deleting forever from the Trash's ticked entries. Uses the
// seeded "Meeting notes" content type; admin@opencms.dev owns the Demo Project. The tests run
// in order and build on each other.
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Browser, Page } from 'puppeteer';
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

let projectId: string;
const ids: Record<string, string> = {};
const TITLES = ['Bulk one', 'Bulk two', 'Bulk three'];

type Entry = { workflowStage: string };
const stage = async (title: string) => (await ui.api<Entry>(`/projects/${projectId}/entries/${ids[title]}`)).workflowStage;

// The entries list, showing only this file's entries.
async function openList() {
  await ui.goto(`/projects/${projectId}?tab=entries`);
  await ui.fill(page, 'Search titles', 'Bulk');
  await page.waitForFunction(n => document.querySelectorAll('input[aria-label^="Select Bulk "]').length === n, {}, TITLES.length);
}
const tick = async (title: string) => (await page.waitForSelector(`input[aria-label="Select ${title}"]`))!.click();

// Picks the action in the selection's Actions menu, confirms it and returns the results.
async function act(item: string, confirm: string) {
  await ui.click(page, 'Actions');
  await ui.menuItem(item);
  const dialog = await ui.dialog();
  await ui.click(dialog, confirm);
  await dialog.waitForSelector('[role="alert"]');
  return dialog;
}

describe('bulk actions', () => {
  it('submits the ticked entries for review from the Actions menu', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    for (const title of TITLES) {
      ids[title] = (await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', {
        contentType: 'meeting_notes', fields: { title, date: '2026-12-01', summary: 'Done in one go.' },
      })).id;
    }

    await openList();
    await tick('Bulk one');
    await tick('Bulk two');
    await ui.expectText('2 selected');
    const dialog = await act('Submit for review…', 'Submit 2 entries');
    await ui.expectText('2 submitted for review');
    await ui.click(dialog, 'Done');
    await ui.dialogClosed();
    expect(await stage('Bulk one')).toBe('in_review');
    expect(await stage('Bulk two')).toBe('in_review');
    expect(await stage('Bulk three')).toBe('draft');
  });

  it('reports the entries it skipped, and why', async () => {
    await page.waitForFunction(() => !document.body.innerText.includes(' selected'));   // the list cleared it
    for (const title of TITLES) await tick(title);
    const dialog = await act('Approve…', 'Approve 3 entries');
    await ui.expectText('2 approved, 1 skipped');
    const skipped = await dialog.waitForSelector('ul[aria-label="Skipped entries"]');
    expect(await skipped!.evaluate(el => el.textContent)).toContain('Bulk three');
    await ui.click(dialog, 'Done');
    await ui.dialogClosed();
    expect(await stage('Bulk one')).toBe('approved');
    expect(await stage('Bulk three')).toBe('draft');
  });

  it('moves them all to the Trash', async () => {
    await openList();
    for (const title of TITLES) await tick(title);
    const dialog = await act('Move to the Trash…', 'Move to the Trash 3 entries');
    await ui.expectText('3 moved to the Trash');
    await ui.click(dialog, 'Done');
    await ui.dialogClosed();
    await ui.expectText('No entries match.');
  });

  it('restores ticked entries from the Trash', async () => {
    await ui.click(page, 'Trash');
    await page.waitForSelector('table[aria-label="Entries in the Trash"]');
    await tick('Bulk one');
    await ui.click(page, 'Restore…');
    const dialog = await ui.dialog();
    await ui.click(dialog, 'Restore 1 entry');
    await ui.expectText('1 restored');
    await ui.click(dialog, 'Done');
    await ui.dialogClosed();
    expect(await stage('Bulk one')).toBe('draft');
  });

  it('deletes ticked entries forever', async () => {
    await page.waitForFunction(() => !document.querySelector('input[aria-label="Select Bulk one"]'));
    await tick('Bulk two');
    await tick('Bulk three');
    await ui.click(page, 'Delete forever…');
    const dialog = await ui.dialog();
    await ui.click(dialog, 'Delete forever 2 entries');
    await ui.expectText('2 deleted forever');
    await ui.click(dialog, 'Done');
    await ui.dialogClosed();
    const trash = await ui.api<{ items: { id: string }[] }>(`/projects/${projectId}/trash`);
    expect(trash.items.map(i => i.id)).not.toContain(ids['Bulk two']);
    expect(trash.items.map(i => i.id)).not.toContain(ids['Bulk three']);
  });

  it('records each entry in the audit log', async () => {
    await ui.goto(`/projects/${projectId}?tab=audit`);
    await ui.expectText('approved entry "Bulk two"');
    await ui.expectText('deleted entry "Bulk three" forever');
  });

  it('cleans up for the other test files', async () => {
    await ui.api(`/projects/${projectId}/entries/${ids['Bulk one']}`, 'DELETE');
    await ui.api(`/projects/${projectId}/trash/${ids['Bulk one']}`, 'DELETE');
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});
