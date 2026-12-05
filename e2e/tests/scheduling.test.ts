// Scheduled publishing in a real browser: the Publish dialog's Later, the editor's
// "Scheduled:" line, cancelling, the project's Scheduled view, and an action the app's own
// job worker runs when its time comes. Uses the seeded "Meeting notes" content type;
// admin@opencms.dev owns the Demo Project. The tests run in order and build on each other.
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
let entryId: string;

const openEditor = async () => {
  await ui.goto(`/projects/${projectId}/entries/${entryId}`);
  await ui.expectText('Created by Demo Admin');
};

describe('scheduled publishing', () => {
  it('schedules a publish for later from the Publish dialog', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    entryId = (await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', {
      contentType: 'meeting_notes', fields: { title: 'Launch plan', date: '2026-12-01', summary: 'Go live in the morning.' },
    })).id;

    await openEditor();
    await ui.click(page, 'Publish');
    const dialog = await ui.dialog();
    await ui.click(dialog, 'Later');
    await ui.expectText('Your time zone:');   // the picker starts an hour or more ahead
    await (await ui.byLabel(dialog, 'Production')).click();
    await ui.click(dialog, 'Schedule publish');
    await ui.dialogClosed();
    await ui.expectText('Scheduled: Publish to production');
    expect(await page.evaluate(() => document.body.innerText.includes('Live in production'))).toBe(false);
  });

  it('lists it in the dialog, where it can be cancelled', async () => {
    await ui.click(page, 'Publish');
    const dialog = await ui.dialog();
    const cancel = await dialog.waitForSelector('[aria-label^="Cancel: Publish to production, "]');
    await cancel!.click();
    await page.waitForSelector('[aria-label="Scheduled for this entry"]', { hidden: true });
    await ui.click(dialog, 'Cancel');
    await ui.dialogClosed();
    await page.waitForFunction(() => !document.body.innerText.includes('Scheduled: Publish'));
  });

  it('shows what’s coming up in the project’s Scheduled view, and cancels from there', async () => {
    const at = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
    await ui.api(`/projects/${projectId}/entries/${entryId}/schedule`, 'POST', { action: 'publish', environment: 'staging', at });
    await ui.goto(`/projects/${projectId}?tab=entries`);
    await ui.click(page, 'Scheduled');
    await page.waitForSelector('table[aria-label="Upcoming scheduled actions"]');
    await ui.expectText('Publish to staging');
    // The button, not its table cell, which takes the same accessible name from it.
    await (await page.waitForSelector('button[aria-label="Cancel: Publish to staging, Launch plan"]:not([disabled])'))!.click();
    await ui.expectText('Nothing is scheduled.');
    await page.waitForSelector('table[aria-label="Recent scheduled actions"]');
    await ui.expectText('By Demo Admin');
  });

  it('publishes the entry when the time comes', async () => {
    // A few seconds ahead (the dialog's picker works to the minute); the app's job worker runs it.
    const at = new Date(Date.now() + 3_000).toISOString();
    await ui.api(`/projects/${projectId}/entries/${entryId}/schedule`, 'POST', { action: 'publish', environment: 'production', at });
    let published: { environment: string }[] = [];
    for (let i = 0; i < 75 && published.length === 0; i++) {
      await new Promise(r => setTimeout(r, 200));
      published = (await ui.api<{ published: { environment: string }[] }>(`/projects/${projectId}/entries/${entryId}`)).published;
    }
    expect(published.map(p => p.environment)).toEqual(['production']);

    await openEditor();
    await ui.expectText('Live in production (v1)');
    await ui.goto(`/projects/${projectId}?tab=entries&view=scheduled`);
    await page.waitForSelector('table[aria-label="Recent scheduled actions"]');
    const results = await page.$$eval('table[aria-label="Recent scheduled actions"] tbody tr',
      rows => rows.map(r => [r.children[2]!.textContent, r.children[3]!.textContent]));
    expect(results).toEqual(expect.arrayContaining([['Publish to production', 'Done'], expect.arrayContaining(['Publish to staging'])]));
  });

  it('leaves nothing published for the other test files', async () => {
    // Other files read production through the Delivery API: delete the entry for good.
    await ui.api(`/projects/${projectId}/entries/${entryId}`, 'DELETE');
    await ui.api(`/projects/${projectId}/trash/${entryId}`, 'DELETE');
    const live = await ui.api<{ total: number }>(`/projects/${projectId}/entries?contentType=meeting_notes&q=Launch%20plan`);
    expect(live.total).toBe(0);
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});
