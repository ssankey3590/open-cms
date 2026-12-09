// Custom workflow stages in a real browser: the project's Workflow tab adds a review stage
// between In review and Approved, an entry in review gets a "Send to <stage>" button and then
// Approve, and the stage is removed again once no entry is in it. admin@opencms.dev owns the
// Demo Project. The tests run in order and build on each other, and leave the Demo Project's
// workflow as they found it (other test files approve entries straight from review).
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

type Workflow = { stages: { key: string; name: string; enter: string[]; leave: string[]; entries: number }[]; workflow: { name: string }[] };
let projectId: string;
let entryId: string;
const workflow = () => ui.api<Workflow>(`/projects/${projectId}/workflow`);
// The stage chip, last after the title.
const stage = () => page.$eval('h1 ~ :last-child', el => el.textContent);
const chain = () => page.$eval('[aria-label="Workflow"]', el => (el as HTMLElement).innerText.replace(/\s+/g, ' ').trim());

async function move(button: string) {
  await ui.click(page, button);
  const dialog = await ui.dialog();
  await ui.click(dialog, button);
  await ui.dialogClosed();
}

describe('workflow stages', () => {
  it('adds a review stage on the Workflow tab', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    await ui.clickTab('Workflow');
    await ui.expectText('No stages of its own yet');
    expect(await chain()).toBe('Draft → In review → Approved');

    await ui.click(await ui.card('Workflow stages'), 'Add stage');
    const dialog = await ui.dialog();
    await ui.fill(dialog, 'Name', 'Legal check');
    await ui.click(dialog, 'Add stage');
    await ui.dialogClosed();
    await page.waitForSelector('table[aria-label="Workflow stages"]');
    expect(await chain()).toBe('Draft → In review → Legal check → Approved');
    const row = await page.$$eval('table[aria-label="Workflow stages"] tbody tr td', tds => tds.slice(0, 4).map(td => (td as HTMLElement).innerText));
    expect(row).toEqual(['Legal check', 'Owners, Editor', 'Owners, Editor', '0']);
    expect((await workflow()).stages).toMatchObject([{ name: 'Legal check', enter: ['editor'], leave: ['editor'] }]);
    await ui.screenshot('workflow-stages');
  });

  it('sends an entry in review to the stage, then approves it', async () => {
    const created = await ui.api<{ id: string; version: number }>(`/projects/${projectId}/entries`, 'POST', {
      contentType: 'meeting_notes', fields: { title: 'Contract notes', date: '2026-12-08', summary: 'Needs a legal look.' },
    });
    entryId = created.id;
    await ui.api(`/projects/${projectId}/entries/${entryId}/workflow`, 'POST', { to: 'in_review', version: created.version });
    await ui.goto(`/projects/${projectId}/entries/${entryId}`);
    await ui.expectText('Created by Demo Admin');
    expect(await stage()).toBe('In review');
    expect(await ui.hasButton('Approve')).toBe(false);   // not straight from review any more

    await move('Send to Legal check');
    await page.waitForFunction(() => document.querySelector('h1 ~ :last-child')?.textContent === 'Legal check');
    expect((await workflow()).stages[0]).toMatchObject({ entries: 1 });

    await move('Approve');
    await page.waitForFunction(() => document.querySelector('h1 ~ :last-child')?.textContent === 'Approved');
  });

  it('removes the stage once no entry is in it', async () => {
    await ui.goto(`/projects/${projectId}?tab=workflow`);
    await page.waitForSelector('table[aria-label="Workflow stages"]');
    await ui.click(page, 'Remove');
    await ui.expectText('No stages of its own yet');
    expect(await workflow()).toMatchObject({ stages: [] });
  });

  it('cleans up for the other test files', async () => {
    await ui.api(`/projects/${projectId}/entries/${entryId}`, 'DELETE');
    await ui.api(`/projects/${projectId}/trash/${entryId}`, 'DELETE');
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});
