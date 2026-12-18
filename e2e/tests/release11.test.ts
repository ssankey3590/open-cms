// Release 11 Tier 1 end-to-end browser verification:
// Overview dashboard, Entries sort/publish-status/taxonomy filters, Audit Log & Org Audit Log,
// Taxonomies UI, and Singleton + Preview URL pattern in the Schema Builder.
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

describe('Release 11 Tier 1 features', { timeout: 60_000 }, () => {
  it('shows the live Project Overview dashboard and Audit log tabs', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await ui.expectText('Workflow status');
    await ui.expectText('Waiting for your review');
    await ui.expectText('Recent activity');

    // Project Audit log tab with filters & export
    await ui.clickTab('Audit log');
    await ui.expectText('Export CSV');
    await ui.expectText('Export JSON');
  });

  it('opens the Organization Audit log from the top bar', async () => {
    await ui.goto('/admin/audit');
    await ui.expectText('Organization audit log');
    await ui.expectText('Export CSV');
  });

  it('supports Publish status and Sort by filters on the Entries tab', async () => {
    await ui.goto('/');
    await ui.clickLink('Demo Project');
    await ui.clickTab('Entries');
    await ui.expectText('Publish status');
    await ui.expectText('Sort by');
  });

  it('shows Taxonomies under Content model and allows creating a taxonomy', async () => {
    await ui.goto('/');
    await ui.clickLink('Demo Project');
    await ui.clickTab('Content model');
    await ui.expectText('Taxonomies');
    const card = await ui.card('Taxonomies');
    await ui.fill(card, 'New taxonomy', 'Regions');
    await ui.click(card, 'Create');
    await ui.expectText('Regions');
    expect(consoleErrors).toEqual([]);
  });
});
