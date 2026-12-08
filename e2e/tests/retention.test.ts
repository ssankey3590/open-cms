// Data retention in a real browser: the org admin's Data retention page (Days fields, "Keep
// forever", Save), then the daily clean-up (made due through the database, as tomorrow's run)
// expiring an old export, which the entry's history drawer shows as "Expired — export again".
// admin@opencms.dev is the org admin. The tests run in order and build on each other.
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Browser, Page } from 'puppeteer';
import { browserHelpers, launchBrowser } from '../browser';
import { ageExports, runCleanUpNow } from '../db';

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

type Overview = { settings: Record<string, number | null>; lastRun: { removed: Record<string, number> } | null };
const daysValue = async (label: string) => (await ui.byLabel(page, label)).evaluate(i => (i as HTMLInputElement).value);
let original: Overview['settings'];
let projectId: string;
let entryId: string;

describe('data retention', () => {
  it('shows each kind of record with how long it’s kept', async () => {
    await ui.login('admin@opencms.dev');
    original = (await ui.api<Overview>('/settings/retention')).settings;
    await ui.clickLink('Data retention');
    await page.waitForFunction(() => location.pathname === '/admin/retention');
    await ui.expectText('How long records are kept');
    expect(await daysValue('Finished jobs: days kept')).toBe(String(original.jobs));
    expect(await (await ui.byLabel(page, 'Keep exports forever')).evaluate(i => (i as HTMLInputElement).checked)).toBe(original.exports === null);
  });

  it('refuses a period outside the limits', async () => {
    await ui.fill(page, 'Finished jobs: days kept', '0');
    await ui.click(page, 'Save');
    await ui.expectText('Finished jobs: give a whole number of days from 1 to 3650, or keep forever');
    expect((await ui.api<Overview>('/settings/retention')).settings.jobs).toBe(original.jobs);
  });

  it('saves new periods, and a kept-forever kind given a period', async () => {
    await ui.fill(page, 'Finished jobs: days kept', '14');
    if (original.exports === null) await ui.clickLabel(page, 'Keep exports forever');
    await ui.fill(page, 'Exports: days kept', '30');
    await ui.click(page, 'Save');
    await page.waitForSelector('::-p-xpath(//*[@role="status"][normalize-space()="Saved."])');
    expect((await ui.api<Overview>('/settings/retention')).settings).toMatchObject({ jobs: 14, exports: 30 });

    await page.reload();
    await ui.expectText('How long records are kept');
    expect(await daysValue('Exports: days kept')).toBe('30');
  });

  it('expires an export older than its period, which the history drawer shows', async () => {
    await ui.goto('/');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    entryId = (await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', {
      contentType: 'meeting_notes', fields: { title: 'Old report', date: '2026-01-05', summary: 'Kept too long.' },
    })).id;
    await ui.goto(`/projects/${projectId}/entries/${entryId}`);
    await ui.expectText('Created by Demo Admin');
    await ui.exportAs('Export Markdown');
    await page.waitForSelector('::-p-xpath(//a[normalize-space()="Download Markdown"])', { timeout: 30_000 });

    // 40 days later, past the 30 days set above, the daily clean-up runs.
    await ageExports(entryId, 40);
    await runCleanUpNow();
    let status = '';
    for (let i = 0; i < 100 && status !== 'expired'; i++) {
      await new Promise(r => setTimeout(r, 200));
      status = (await ui.api<{ status: string }[]>(`/projects/${projectId}/entries/${entryId}/exports`))[0]!.status;
    }
    expect(status).toBe('expired');

    await page.reload();
    await ui.expectText('Created by Demo Admin');
    await ui.openHistory();
    await ui.expectText('Expired — export again');
    expect(await page.$('::-p-xpath(//a[normalize-space()="Download Markdown"])')).toBeNull();
    await ui.closeHistory();
  });

  it('shows what the last clean-up removed', async () => {
    await ui.clickLink('Data retention');
    await ui.expectText('Last clean-up');
    await ui.expectText('Exports: 1 removed');
  });

  it('puts the periods back for the other test files', async () => {
    await ui.api('/settings/retention', 'PUT', original);
    await ui.api(`/projects/${projectId}/entries/${entryId}`, 'DELETE');
    await ui.api(`/projects/${projectId}/trash/${entryId}`, 'DELETE');
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});
