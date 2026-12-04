// A page that fails to render shows an error with a way out, instead of a blank page.
// The entry editor is made to fail by answering its request with an empty object.
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Browser, HTTPRequest, Page } from 'puppeteer';
import { browserHelpers, launchBrowser } from '../browser';

let browser: Browser;
let page: Page;
let ui: ReturnType<typeof browserHelpers>;
let entryPath: string;
// While set, the entry's own request gets `{}` back, which the editor can't render.
let breakEntry = false;

beforeAll(async () => {
  browser = await launchBrowser();
  page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 1000 });
  ui = browserHelpers(page, inject('baseUrl'));
  await page.setRequestInterception(true);
  page.on('request', (req: HTTPRequest) => {
    if (breakEntry && req.method() === 'GET' && new URL(req.url()).pathname === `/api${entryPath}`) {
      void req.respond({ status: 200, contentType: 'application/json', body: '{}' });
    } else {
      void req.continue();
    }
  });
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

describe('a page that fails to render', () => {
  it('shows an error instead of a blank page', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    const projectId = new URL(page.url()).pathname.split('/')[2]!;
    await ui.api(`/projects/${projectId}/content-types`, 'POST', {
      title: 'Crash note',
      schema: [{ uid: 'title', displayName: 'Title', type: 'text', required: true }],
    });
    const entry = await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', { contentType: 'crash_note', fields: { title: 'Fragile' } });
    entryPath = `/projects/${projectId}/entries/${entry.id}`;

    breakEntry = true;
    await ui.goto(entryPath);
    await ui.expectText('Something went wrong');
    expect(await ui.hasButton('Reload the page')).toBe(true);
  });

  it('recovers when leaving the page', async () => {
    breakEntry = false;
    await ui.clickLink('Go to the home page');
    await ui.expectText('Demo Project');
    // Back on the entry, which loads normally now.
    await page.goBack();
    await page.waitForSelector('::-p-aria(Title)');
    await ui.expectText('All changes saved');
  });

  it('recovers when reloaded', async () => {
    breakEntry = true;
    await page.reload();
    await ui.expectText('Something went wrong');
    breakEntry = false;
    await ui.click(page, 'Reload the page');
    await page.waitForSelector('::-p-aria(Title)');
    await ui.expectText('All changes saved');
  });
});