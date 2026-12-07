// The Trash in a real browser: deleting an entry moves it there (it leaves production at
// once), it can be restored as a draft, deleted forever, or the Trash emptied. Uses the
// seeded "Meeting notes" content type; admin@opencms.dev owns the Demo Project. The tests
// run in order and build on each other.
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
  page.on('dialog', d => d.accept());   // window.confirm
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
const FIELDS = { date: '2026-11-04', summary: 'Nothing left to discuss.' };

const createEntry = async (title: string) =>
  (await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', { contentType: 'meeting_notes', fields: { title, ...FIELDS } })).id;
const trashTitles = async () => {
  await page.waitForSelector('table[aria-label="Entries in the Trash"]');
  // The title is the second column, after the checkbox that picks entries for bulk actions.
  return page.$$eval('table[aria-label="Entries in the Trash"] tbody tr td:nth-child(2)', tds => tds.map(td => td.textContent));
};

async function openTrash() {
  await ui.goto(`/projects/${projectId}?tab=entries`);
  await ui.click(page, 'Trash');
  await page.waitForFunction(() => new URLSearchParams(location.search).get('view') === 'trash');
}

describe('the Trash', () => {
  it('moves a deleted entry to the Trash, taking it out of production', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    entryId = await createEntry('Retro minutes');
    await ui.api(`/projects/${projectId}/entries/${entryId}/publish`, 'POST', { environments: ['production'], version: 1 });

    await ui.goto(`/projects/${projectId}/entries/${entryId}`);
    await ui.expectText('Live in production (v1)');
    await ui.click(page, 'Delete');   // confirmed
    await page.waitForFunction(() => new URLSearchParams(location.search).get('tab') === 'entries');
    const list = await ui.api<{ items: { id: string }[] }>(`/projects/${projectId}/entries`);
    expect(list.items.map(e => e.id)).not.toContain(entryId);
  });

  it('lists it in the Trash, with who deleted it', async () => {
    await openTrash();
    expect(await trashTitles()).toContain('Retro minutes');
    await ui.expectText('by Demo Admin');
  });

  it('restores it as a draft that isn’t published again', async () => {
    await (await ui.byLabel(page, 'Restore Retro minutes')).click();
    await ui.expectText('Restored Retro minutes as a draft.');
    await ui.clickLink('Retro minutes');
    await page.waitForFunction(id => location.pathname.endsWith(`/entries/${id}`), {}, entryId);
    await ui.expectText('Created by Demo Admin');
    expect(await page.$eval('h1 ~ :last-child', el => el.textContent)).toBe('Draft');
    expect(await page.evaluate(() => document.body.innerText.includes('Live in production'))).toBe(false);
  });

  it('deletes one entry forever', async () => {
    await ui.api(`/projects/${projectId}/entries/${entryId}`, 'DELETE');
    await openTrash();
    expect(await trashTitles()).toContain('Retro minutes');
    await (await ui.byLabel(page, 'Delete Retro minutes forever')).click();   // confirmed
    await page.waitForFunction(() => !document.body.innerText.includes('Retro minutes'));
    const trash = await ui.api<{ items: { id: string }[] }>(`/projects/${projectId}/trash`);
    expect(trash.items.map(e => e.id)).not.toContain(entryId);
  });

  it('empties the Trash', async () => {
    for (const title of ['Standup one', 'Standup two']) {
      await ui.api(`/projects/${projectId}/entries/${await createEntry(title)}`, 'DELETE');
    }
    await openTrash();
    expect(await trashTitles()).toEqual(expect.arrayContaining(['Standup one', 'Standup two']));
    await ui.click(page, 'Empty trash');   // confirmed
    await ui.expectText('The Trash is empty.');
  });

  it('records it all in the audit log', async () => {
    await ui.goto(`/projects/${projectId}?tab=audit`);
    await ui.expectText('moved entry "Retro minutes" to the Trash');
    await ui.expectText('restored entry "Retro minutes" from the Trash');
    await ui.expectText('deleted entry "Retro minutes" forever');
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});
