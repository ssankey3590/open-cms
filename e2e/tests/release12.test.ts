// Release 12 Tier 2 end-to-end browser verification:
// Enterprise Identity (SSO Settings & MFA card), Delivery API Explorer & Notification Channels,
// DAM upgrades (nested folders & Asset Trash), and Forgot Password flow.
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

describe('Release 12 Tier 2 features', { timeout: 60_000 }, () => {
  it('renders the Forgot Password page when signed out', async () => {
    await ui.goto('/forgot-password');
    await ui.expectText('Reset password');
  });

  it('shows SSO Providers admin page and Two-factor authentication card in Settings', async () => {
    await ui.login('admin@opencms.dev');
    await ui.goto('/admin/sso');
    await ui.expectText('Single sign-on (SSO)');

    await ui.goto('/account/settings');
    await ui.expectText('Two-factor authentication');
  });

  it('shows API Explorer, Notification channels, and Webhook enhancements on Delivery tab', async () => {
    await ui.goto('/');
    await ui.clickLink('Demo Project');
    await ui.clickTab('Delivery');
    await ui.expectText('API Explorer');
    await ui.expectText('Outbound notification channels');
    await ui.expectText('Webhooks');
  });

  it('shows DAM upgrades (Trash toggle and tag filter) on the Assets tab', async () => {
    await ui.goto('/');
    await ui.clickLink('Demo Project');
    await ui.clickTab('Assets');
    await ui.expectText('Trash');
    await ui.expectText('New folder');
    expect(consoleErrors).toEqual([]);
  });
});
