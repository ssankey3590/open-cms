// Help in a real browser: the help icon opens the articles in a new tab, where the
// category tree, links between articles and search work, without signing in, and the
// button at the top right leads back to the page help was opened from.
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Browser, Page } from 'puppeteer';
import { browserHelpers, launchBrowser } from '../browser';

let browser: Browser;
let page: Page;
let ui: ReturnType<typeof browserHelpers>;
let help: Page;
let h: ReturnType<typeof browserHelpers>;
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

// The help site's button back to the app (shown once it knows who is signed in): its text and address.
async function wayBack(tab: Page) {
  const link = await tab.waitForSelector('header a:not([href^="/help"])');
  return link!.evaluate(a => [a.textContent, a.getAttribute('href')]);
}

describe('help', () => {
  it('opens in a new tab from the help icon, naming the page it was opened from', async () => {
    await ui.login('admin@opencms.dev');
    await ui.goto('/account/settings');
    // By aria-label: Puppeteer's ::-p-aria() names can't contain parentheses.
    const icon = await page.waitForSelector('header a[aria-label^="Help"]');
    expect(await icon!.evaluate(a => [(a as HTMLAnchorElement).getAttribute('href'), (a as HTMLAnchorElement).target])).toEqual(['/help?from=%2Faccount%2Fsettings', '_blank']);

    const opened = new Promise<Page>(resolve => browser.once('targetcreated', async t => resolve((await t.page())!)));
    await icon!.click();
    help = await opened;
    help.on('pageerror', e => consoleErrors.push(String(e)));
    await help.waitForFunction(() => location.pathname === '/help' && document.body.innerText.includes('OpenCMS help'), { timeout: 10_000 });
    h = browserHelpers(help, inject('baseUrl'));
    expect(await wayBack(help)).toEqual(['Return to Settings', '/account/settings']);
  });

  it('browses categories and articles, and follows links between them', async () => {
    await h.clickLink('Working with entries');
    await help.waitForFunction(() => location.pathname === '/help/entries');
    await h.clickLink('Creating and editing entries');
    await help.waitForFunction(() => location.pathname === '/help/entries/creating-and-editing');
    await h.expectText('changes are saved automatically');

    // A link inside an article, to another category's article.
    await h.goto('/help/entries/publishing');
    await h.clickLink('Environments');
    await help.waitForFunction(() => location.pathname === '/help/delivery/environments');
    await h.expectText('New projects start with Development');

    // Three levels deep, opened in the tree.
    await h.goto('/help/content-model/sharing/between-installations/exporting-and-importing');
    await h.expectText('Exporting and importing a library');
    expect(await help.$eval('nav[aria-label="Help topics"] [aria-current="page"]', a => a.textContent)).toBe('Exporting and importing a library');

    // The way back stays while reading, also after typing addresses in the tab.
    expect(await wayBack(help)).toEqual(['Return to Settings', '/account/settings']);
  });

  it('searches articles', async () => {
    await h.fill(help, 'Search help', 'webhook secret');
    await help.waitForSelector('ul[aria-label="Search results"]');
    await h.clickLink('Webhooks');
    await help.waitForFunction(() => location.pathname === '/help/delivery/for-developers/webhooks');
  });

  it('leads back to the page it was opened from', async () => {
    await h.clickLink('Return to Settings');
    await help.waitForFunction(() => location.pathname === '/account/settings');
  });

  it('says so when a page does not exist, and needs no sign-in', async () => {
    await h.goto('/help/no/such/page');
    await h.expectText('There’s no help page here');

    const guest = await browser.createBrowserContext();
    const page2 = await guest.newPage();
    await page2.goto(`${inject('baseUrl')}/help/getting-started/signing-in`);
    await page2.waitForFunction(() => document.querySelector('article h1')?.textContent === 'Signing in');
    expect(new URL(page2.url()).pathname).toBe('/help/getting-started/signing-in');
    // Signed out, the way back is the sign-in page.
    expect(await wayBack(page2)).toEqual(['Return to login', '/login']);
    await guest.close();
    expect(consoleErrors).toEqual([]);
  });
});
