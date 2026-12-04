// Localization in a real browser: adding a language, translating an entry, previewing
// the document in that language, and reading the translation from the Delivery API.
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

describe('localization', () => {
  it('adds a language to the project', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    await ui.clickTab('Settings');
    const languages = await ui.card('Languages');
    await ui.fill(languages, 'Language code', 'fr-fr');
    await ui.fill(languages, 'Language name', 'French');
    await ui.click(languages, 'Add language');
    await ui.click(languages, 'Save languages');
    await ui.expectText('Saved');
  });

  it('translates an entry\'s translatable fields', async () => {
    await ui.api(`/projects/${projectId}/content-types`, 'POST', {
      title: 'Recipe',
      schema: [
        { uid: 'title', displayName: 'Title', type: 'text', required: true, localized: true },
        { uid: 'servings', displayName: 'Servings', type: 'number' },
      ],
    });
    entryId = (await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', { contentType: 'recipe', fields: { title: 'Pancakes', servings: 4 } })).id;
    await ui.goto(`/projects/${projectId}/entries/${entryId}`);

    await ui.select(page, 'Language', 'fr-fr');
    await ui.expectText('Not translated: readers in French see the English value “Pancakes”.');
    await ui.expectText('The same in every language (edit in English): Servings.');
    await ui.fill(page, 'Title', 'Crêpes');
    for (let i = 0; i < 50; i++) {
      const e = await ui.api<{ translations: Record<string, { title?: string }> }>(`/projects/${projectId}/entries/${entryId}`);
      if (e.translations['fr-fr']?.title === 'Crêpes') break;
      await new Promise(r => setTimeout(r, 200));
    }
    await ui.expectText('All changes saved');

    // The English values are untouched.
    await ui.select(page, 'Language', 'en-us');
    expect(await (await ui.byLabel(page, 'Title')).evaluate(i => (i as HTMLInputElement).value)).toBe('Pancakes');
  });

  it('previews the document in a language', async () => {
    await ui.click(page, 'Preview');
    await ui.select(await ui.card('Document'), 'Language', 'fr-fr');
    await page.waitForFunction(
      () => (document.querySelector('iframe[title="Document preview"]') as HTMLIFrameElement | null)?.srcdoc.includes('Crêpes'),
      { timeout: 5_000 },
    );
  });

  it('delivers the translation with ?locale=', async () => {
    const { version } = await ui.api<{ version: number }>(`/projects/${projectId}/entries/${entryId}`);
    await ui.api(`/projects/${projectId}/entries/${entryId}/publish`, 'POST', { environments: ['production'], version });
    const { token } = await ui.api<{ token: string }>(`/projects/${projectId}/tokens`, 'POST', { name: 'Recipes site', environment: 'production' });
    const fields = await page.evaluate(async (id, t) => {
      const res = await fetch(`/v1/delivery/content-types/recipe/entries/${id}?locale=fr-fr`, { headers: { Authorization: `Bearer ${t}` }, credentials: 'omit' });
      return (await res.json()).entry.fields;
    }, entryId, token);
    expect(fields).toEqual({ title: 'Crêpes', servings: 4 });
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});
