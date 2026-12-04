// Modular blocks in a real browser: block types in the schema builder, and building
// a page from blocks in the entry editor.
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

describe('modular blocks', () => {
  it('are defined as block types in the schema builder', async () => {
    await ui.login('admin@genovatech.com');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    await ui.api(`/projects/${projectId}/content-types`, 'POST', {
      title: 'Landing page',
      schema: [
        { uid: 'title', displayName: 'Title', type: 'text', required: true },
        { uid: 'sections', displayName: 'Sections', type: 'blocks', blocks: [
          { uid: 'hero', displayName: 'Hero', type: 'group', fields: [{ uid: 'heading', displayName: 'Heading', type: 'text' }] },
          { uid: 'quote', displayName: 'Quote', type: 'group', fields: [{ uid: 'quote', displayName: 'Quote text', type: 'multiline' }] },
        ] },
      ],
    });

    await ui.goto(`/projects/${projectId}/content-types/landing_page`);
    const fields = await ui.card('Fields');
    await ui.click(fields, '+ Add block type');
    const settings = await ui.card('Block type:');
    await ui.fill(settings, 'Display name', 'Banner');
    await ui.click(page, 'Save');
    await ui.expectText('v2');
  });

  it('build an entry from blocks of each type, in any order', async () => {
    entryId = (await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', { contentType: 'landing_page', fields: { title: 'Home' } })).id;
    await ui.goto(`/projects/${projectId}/entries/${entryId}`);

    await ui.click(page, '+ Hero');
    await ui.fill(page, 'Heading', 'Welcome aboard');
    await ui.click(page, '+ Quote');
    await ui.fill(page, 'Quote text', 'Best CMS ever.');
    await (await page.waitForSelector('::-p-aria(Move Quote 2 up)'))!.click();
    await ui.expectText('All changes saved');

    const saved = await ui.api<{ fields: { sections: { _block: string }[] } }>(`/projects/${projectId}/entries/${entryId}`);
    expect(saved.fields.sections).toEqual([
      { _block: 'quote', quote: 'Best CMS ever.' },
      { _block: 'hero', heading: 'Welcome aboard' },
    ]);
  });

  it('show in the document, block by block', async () => {
    await ui.click(page, 'Preview');
    await page.waitForFunction(() => {
      const html = (document.querySelector('iframe[title="Document preview"]') as HTMLIFrameElement | null)?.srcdoc ?? '';
      return html.indexOf('Best CMS ever.') !== -1 && html.indexOf('Best CMS ever.') < html.indexOf('Welcome aboard');
    }, { timeout: 5_000 });
  });

  it('reorder by dragging a block by its header', async () => {
    await ui.goto(`/projects/${projectId}/entries/${entryId}`);
    const header = async (label: string) => (await page.waitForSelector(`::-p-aria(${label})`))!.evaluateHandle(s => s.querySelector('header')!);
    const section = async (label: string) => (await page.waitForSelector(`::-p-aria(${label})`))!;
    await ui.drag(await header('Hero 2') as ElementHandle, await section('Quote 1'), 'before');

    let blocks: string[] = [];
    for (let i = 0; i < 50; i++) {
      const saved = await ui.api<{ fields: { sections: { _block: string }[] } }>(`/projects/${projectId}/entries/${entryId}`);
      blocks = saved.fields.sections.map(b => b._block);
      if (blocks[0] === 'hero') break;
      await new Promise(r => setTimeout(r, 200));
    }
    expect(blocks).toEqual(['hero', 'quote']);
    // The values moved with their blocks.
    expect(await (await ui.byLabel(await section('Hero 1'), 'Heading')).evaluate(i => (i as HTMLInputElement).value)).toBe('Welcome aboard');
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});
