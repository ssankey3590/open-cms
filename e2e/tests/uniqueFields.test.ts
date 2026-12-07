// Unique fields in a real browser: ticking the builder's Unique box on a text field, then an
// entry whose value another entry already has (whatever its case and spaces) can't be saved.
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
const entryIds: string[] = [];

const createEntry = async (title: string, code: string) => {
  const { id } = await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', { contentType: 'product', fields: { title, code } });
  entryIds.push(id);
  return id;
};

describe('unique fields', () => {
  it('makes a field unique with the builder’s Unique box', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    await ui.api(`/projects/${projectId}/content-types`, 'POST', {
      title: 'Product', uid: 'product', titleField: 'title',
      schema: [{ uid: 'title', displayName: 'Title', type: 'text', required: true }, { uid: 'code', displayName: 'Code', type: 'text' }],
    });

    await ui.goto(`/projects/${projectId}/content-types/product`);
    await ui.expectText('uid product');
    const button = await (await ui.card('Fields')).waitForSelector('::-p-xpath(.//button[span[1][normalize-space()="Code"]])');
    await button!.click();
    await ui.clickLabel(await ui.card('Field: Code'), 'Unique (no two entries may share a value)');
    await ui.click(page, 'Save');
    await ui.expectText('v2');

    const saved = await ui.api<{ schema: { uid: string; unique?: boolean }[] }>(`/projects/${projectId}/content-types/product`);
    expect(saved.schema.find(f => f.uid === 'code')).toMatchObject({ unique: true });
  });

  it('won’t save an entry whose value another entry has, whatever its case', async () => {
    await createEntry('Blue mug', 'MUG-1');
    const red = await createEntry('Red mug', 'MUG-2');
    await ui.goto(`/projects/${projectId}/entries/${red}`);
    await ui.expectText('Created by Demo Admin');

    await ui.fill(page, 'Code', 'mug-1 ');
    await ui.expectText('Already used by "Blue mug"');
    expect((await ui.api<{ fields: { code: string } }>(`/projects/${projectId}/entries/${red}`)).fields.code).toBe('MUG-2');

    await ui.fill(page, 'Code', 'MUG-3');
    await ui.expectText('All changes saved');
    await page.waitForFunction(() => !document.body.innerText.includes('Already used by'));
    expect((await ui.api<{ fields: { code: string } }>(`/projects/${projectId}/entries/${red}`)).fields.code).toBe('MUG-3');
  });

  it('cleans up for the other test files', async () => {
    for (const id of entryIds) {
      await ui.api(`/projects/${projectId}/entries/${id}`, 'DELETE');
      await ui.api(`/projects/${projectId}/trash/${id}`, 'DELETE');
    }
    await ui.api(`/projects/${projectId}/content-types/product`, 'DELETE');
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});
