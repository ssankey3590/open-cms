// Phase 2 entries in a real browser, using the seeded "Meeting notes" content type
// (two form steps; see server/src/seed.ts). user@opencms.dev is an editor,
// admin@opencms.dev the owner. The tests run in order and build on each other.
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
  page.on('dialog', d => d.accept());   // window.confirm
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

// The stage chip, last after the title.
const stage = () => page.$eval('h1 ~ :last-child', el => el.textContent);
const saved = () => ui.expectText('All changes saved');

async function openEntries() {
  await ui.clickLink('Demo Project');
  await ui.clickTab('Entries');
}

async function confirmDialog(button: string, comment?: string) {
  const dialog = await ui.dialog();
  if (comment) await ui.fill(dialog, 'Comment (optional)', comment);
  await ui.click(dialog, button);
  // The dialog closes once the action is done; if it doesn't, fail here rather than in the next test.
  await ui.dialogClosed();
}

describe('entries', () => {
  it('creates an entry from a content type', async () => {
    await ui.login('user@opencms.dev');
    await openEntries();   // other test files may have added entries; this one doesn't rely on an empty list

    await ui.click(page, 'New entry');
    const dialog = await ui.dialog();
    await ui.select(dialog, 'Content type', 'meeting_notes');
    await ui.fill(dialog, 'Title', 'Kickoff');
    await ui.click(dialog, 'Create');

    await ui.expectText('Created by Demo User');
    expect(await page.$eval('h1', h => h.textContent)).toBe('Kickoff');
    expect(await stage()).toBe('Draft');
  });

  it('autosaves as the editor types', async () => {
    await ui.click(page, '+ Add item');
    await ui.fill(page, 'Attendees 1', 'Ada');
    await ui.expectText('Unsaved changes');
    await saved();

    // Survives a reload.
    await page.reload();
    await ui.expectText('Created by Demo User');
    expect(await (await ui.byLabel(page, 'Attendees 1')).evaluate(i => (i as HTMLInputElement).value)).toBe('Ada');
  });

  it('reorders a list of values by dragging an item’s grip', async () => {
    await ui.click(page, '+ Add item');
    await ui.fill(page, 'Attendees 2', 'Grace');
    const row = async (n: number) => (await ui.byLabel(page, `Attendees ${n}`)).evaluateHandle(el => el.closest('[data-drag-row]')!);
    const grip = await (await row(2)).evaluateHandle(r => r.querySelector('[title="Drag to move"]')!);
    await ui.drag(grip as ElementHandle, await row(1) as ElementHandle, 'before');
    await saved();

    await page.reload();
    await ui.expectText('Created by Demo User');
    const value = async (n: number) => (await ui.byLabel(page, `Attendees ${n}`)).evaluate(i => (i as HTMLInputElement).value);
    expect([await value(1), await value(2)]).toEqual(['Grace', 'Ada']);
  });

  it('won’t submit for review until the required fields are filled in', async () => {
    await ui.click(page, 'Submit for review');
    await ui.expectText('Some required fields are empty or invalid.');
    await ui.expectText('Required');   // the Date field, on the current step

    await ui.setValue(page, 'Date', '2026-11-02');
    await ui.click(page, 'Next');
    await ui.fill(page, 'Summary', 'Agreed on the scope.');
    await ui.click(page, '+ Add action items');
    await ui.fill(page, 'Task', 'Draft the plan');
    await saved();

    await ui.click(page, 'Submit for review');
    await confirmDialog('Submit for review');
    await ui.expectText('In review');
    expect(await stage()).toBe('In review');
  });

  it('lets a reviewer find and approve it', async () => {
    await ui.logout();
    await ui.login('admin@opencms.dev');
    await openEntries();
    await ui.select(page, 'Stage', 'in_review');
    await ui.clickLink('Kickoff');

    await ui.click(page, 'Approve');
    await confirmDialog('Approve', 'Looks good');
    await ui.expectText('This entry is approved. Changing it returns it to draft.');
    expect(await stage()).toBe('Approved');
  });

  it('returns an approved entry to draft when it is edited', async () => {
    await ui.click(page, 'Notes');
    await ui.fill(page, 'Summary', 'Agreed on the scope and budget.');
    await saved();
    expect(await stage()).toBe('Draft');
  });

  it('shows the history in a drawer over the page', async () => {
    const drawer = await ui.openHistory();
    // A modal panel: the page behind it dims (MUI's backdrop) and Escape closes it.
    expect(await drawer.evaluate(d => d.getAttribute('aria-modal'))).toBe('true');
    expect(await page.$('.MuiDrawer-root .MuiBackdrop-root')).not.toBeNull();
    await ui.expectText('Approved by Demo Admin');
    await page.keyboard.press('Escape');
    await page.waitForSelector('[aria-labelledby="history-title"]', { hidden: true, timeout: 10_000 });
  });

  it('restores an earlier version from the history', async () => {
    const drawer = await ui.openHistory();
    await ui.expectText('“Looks good”');

    // Version 1 is the entry as created: just a title.
    const v1 = await drawer.waitForSelector('::-p-xpath(.//li[.//span[normalize-space()="Version 1"]]//button[normalize-space()="View"])');
    await v1!.click();
    // Restoring closes the version and the drawer, to show the values brought back.
    await confirmDialog('Restore this version');
    await saved();
    expect(await (await ui.byLabel(page, 'Summary')).evaluate(t => (t as HTMLTextAreaElement).value)).toBe('');
    await ui.openHistory();
    await ui.expectText('Restored version 1 by Demo Admin');
    await ui.closeHistory();
  });

  it('shows the editor’s buttons all at once, so none moves under the pointer', async () => {
    // Add to release… depends on the project's permissions: shown later, it pushed History
    // along, and a click meant for History could open the Export menu instead.
    await page.reload();
    const shown = await page.waitForFunction(() => {
      const names = [...document.querySelectorAll('main button')].map(b => b.textContent?.trim());
      return names.includes('History') && names;
    });
    expect(await shown.jsonValue()).toContain('Add to release…');
  });

  it('shows entry activity in the audit log', async () => {
    await ui.clickLink('Entries');
    await ui.clickTab('Audit log');
    await ui.expectText('approved entry "Kickoff" (“Looks good”)');
    await ui.expectText('submitted entry "Kickoff" for review');
    await ui.expectText('restored entry "Kickoff" to version 1');
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});