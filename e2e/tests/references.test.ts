// Reference fields in a real browser: the builder's link settings, picking a linked
// entry in the entry editor, and the linked entry's title in the document preview.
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
let talkId: string;

describe('reference fields', () => {
  it('are set up in the schema builder', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    const title = { uid: 'title', displayName: 'Title', type: 'text', required: true };
    await ui.api(`/projects/${projectId}/content-types`, 'POST', { title: 'Person', schema: [title] });
    await ui.api(`/projects/${projectId}/content-types`, 'POST', {
      title: 'Talk', schema: [title, { uid: 'speaker', displayName: 'Speaker', type: 'reference', refTo: ['person'] }],
    });
    for (const name of ['Ada Lovelace', 'Grace Hopper']) {
      await ui.api(`/projects/${projectId}/entries`, 'POST', { contentType: 'person', fields: { title: name } });
    }
    talkId = (await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', { contentType: 'talk', fields: { title: 'Engines' } })).id;

    await ui.goto(`/projects/${projectId}/content-types/talk`);
    await (await page.waitForSelector('::-p-xpath(//button[span[1][normalize-space()="Speaker"]])'))!.click();
    const settings = await ui.card('Field: Speaker');
    expect(await (await ui.byLabel(settings, 'Person')).evaluate(c => (c as HTMLInputElement).checked)).toBe(true);
    expect(await (await ui.byLabel(settings, 'Talk')).evaluate(c => (c as HTMLInputElement).checked)).toBe(false);
  });

  it('link to an entry picked by searching', async () => {
    await ui.goto(`/projects/${projectId}/entries/${talkId}`);
    await ui.fill(page, 'Speaker', 'Ada');
    const option = await page.waitForSelector('::-p-xpath(//ul[@role="listbox"]//button[span[1]="Ada Lovelace"])');
    await option!.click();
    await ui.expectText('All changes saved');

    // The link and its title survive a reload.
    await page.reload();
    await page.waitForSelector('::-p-aria(Remove Ada Lovelace)');
  });

  it('print the linked entry\'s title in the document', async () => {
    await ui.click(page, 'Preview');
    await page.waitForFunction(
      () => (document.querySelector('iframe[title="Document preview"]') as HTMLIFrameElement | null)?.srcdoc.includes('Ada Lovelace'),
      { timeout: 5_000 },
    );
  });

  it('can be removed again', async () => {
    await (await page.waitForSelector('::-p-aria(Remove Ada Lovelace)'))!.click();
    await ui.expectText('All changes saved');
    const saved = await ui.api<{ fields: { speaker?: string } }>(`/projects/${projectId}/entries/${talkId}`);
    expect(saved.fields.speaker ?? '').toBe('');
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});
