// Block sections in a real browser: blocks of a type marked "Start new section" split the
// entry editor's modular blocks list into sections shown one at a time, moved between with
// Previous / Next and the Section list; the builder's "Start new section" box turns it off.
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

// The values of the blocks shown (the Section list's own hidden input left out).
const shownValues = () => page.$eval('[role="group"][aria-label="Body"]', el =>
  [...el.querySelectorAll<HTMLInputElement>('input:not([aria-hidden="true"])')].map(i => i.value).filter(Boolean));
const showsValues = (values: string[]) => page.waitForFunction(want =>
  [...document.querySelectorAll<HTMLInputElement>('[role="group"][aria-label="Body"] input:not([aria-hidden="true"])')]
    .map(i => i.value).filter(Boolean).join('|') === want, {}, values.join('|'));

describe('block sections', () => {
  it('shows a blocks list one section at a time', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    await ui.api(`/projects/${projectId}/content-types`, 'POST', {
      title: 'Handbook', uid: 'handbook', titleField: 'title',
      schema: [
        { uid: 'title', displayName: 'Title', type: 'text', required: true },
        { uid: 'body', displayName: 'Body', type: 'blocks', blocks: [
          { uid: 'chapter', displayName: 'Chapter', type: 'group', titleField: 'heading', startsSection: true,
            fields: [{ uid: 'heading', displayName: 'Heading', type: 'text' }] },
          { uid: 'paragraph', displayName: 'Paragraph', type: 'group', fields: [{ uid: 'text', displayName: 'Text', type: 'text' }] },
        ] },
      ],
    });
    entryId = (await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', { contentType: 'handbook', fields: {
      title: 'Team handbook',
      body: [
        { _block: 'chapter', heading: 'Getting started' }, { _block: 'paragraph', text: 'Install the app' },
        { _block: 'chapter', heading: 'Daily use' }, { _block: 'paragraph', text: 'Open it each morning' },
      ],
    } })).id;

    await ui.goto(`/projects/${projectId}/entries/${entryId}`);
    await ui.expectText('Created by Demo Admin');
    await ui.expectText('Section 1 of 2');
    expect(await shownValues()).toEqual(['Getting started', 'Install the app']);

    await ui.clickLabel(page, 'Next section of Body');
    await ui.expectText('Section 2 of 2');
    await showsValues(['Daily use', 'Open it each morning']);

    await ui.select(page, 'Section of Body', '0');
    await ui.expectText('Section 1 of 2');
    await showsValues(['Getting started', 'Install the app']);
  });

  it('shows the whole list once the builder’s “Start new section” box is cleared', async () => {
    await ui.goto(`/projects/${projectId}/content-types/handbook`);
    await ui.expectText('uid handbook');
    const button = await (await ui.card('Fields')).waitForSelector('::-p-xpath(.//button[span[1][normalize-space()="Chapter"]])');
    await button!.click();
    await ui.clickLabel(await ui.card('Block type: Chapter'), 'Start new section');
    await ui.click(page, 'Save');
    await ui.expectText('v2');
    const saved = await ui.api<{ schema: { uid: string; blocks?: { uid: string; startsSection?: boolean }[] }[] }>(`/projects/${projectId}/content-types/handbook`);
    expect(saved.schema[1]!.blocks![0]!.startsSection).toBeUndefined();

    await ui.goto(`/projects/${projectId}/entries/${entryId}`);
    await ui.expectText('Created by Demo Admin');
    await showsValues(['Getting started', 'Install the app', 'Daily use', 'Open it each morning']);
    expect(await page.$('nav[aria-label="Body sections"]')).toBeNull();
  });

  it('cleans up for the other test files', async () => {
    await ui.api(`/projects/${projectId}/entries/${entryId}`, 'DELETE');
    await ui.api(`/projects/${projectId}/trash/${entryId}`, 'DELETE');
    await ui.api(`/projects/${projectId}/content-types/handbook`, 'DELETE');
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});
