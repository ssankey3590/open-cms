// Flexible documents in a real browser: the team's sections, a content type that uses
// them, and writers adding, moving and removing pages as they write.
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

type Pages = { fields: { pages: { _block: string; title: string; facts?: { item: string; detail: string }[] }[] } };

// The page's move buttons are off while another page is being shown: wait for them.
async function movePage(direction: 'up' | 'down') {
  await (await page.waitForSelector(`::-p-xpath(//button[@aria-label="Move page ${direction}"][not(@disabled)])`))!.click();
}

async function addPage(section: string) {
  await ui.click(page, '+ Add page');
  await (await ui.byLabel(await ui.dialog(), section)).click();
  await ui.dialogClosed();
}

describe('flexible documents', () => {
  it('use sections the team starts with, and team admins add more', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Team');
    await ui.clickTab('Sections');
    await ui.expectText('Key facts');

    await ui.fill(await ui.card('New section'), 'Section name', 'Risks');
    await ui.click(page, 'Create section');
    await page.waitForFunction(() => location.pathname.endsWith('/sections/risks'));
    await ui.expectText('Team section');
    await ui.fill(await ui.card('Details'), 'Description', 'What could go wrong');
    await ui.click(page, 'Save');
    await ui.expectText('v2');
  });

  it('come from a blocks field set to use the team’s sections', async () => {
    await ui.goto('/');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    await ui.api(`/projects/${projectId}/content-types`, 'POST', {
      title: 'Proposal',
      schema: [
        { uid: 'title', displayName: 'Title', type: 'text', required: true },
        { uid: 'client', displayName: 'Client', type: 'text' },
        { uid: 'pages', displayName: 'Pages', type: 'blocks', blocks: [{ uid: 'note', displayName: 'Note', type: 'group', fields: [{ uid: 'text', displayName: 'Text', type: 'text' }] }] },
      ],
    });

    await ui.goto(`/projects/${projectId}/content-types/proposal`);
    const fields = await ui.card('Fields');
    await (await fields.waitForSelector('::-p-xpath(.//button[span[1][normalize-space()="Pages"]])'))!.click();
    await (await ui.byLabel(await ui.card('Field:'), 'Pages from the team’s sections (a flexible document)')).click();
    // The built-in sections first; other test files may have added sections of their own.
    await ui.expectText('Pages from the team’s sections: Text, Table, Diagram, Image, Key facts');
    await ui.expectText(', Risks');
    await ui.click(page, 'Save');
    // Its own block type goes away, which could affect entries: confirm.
    await ui.expectText('Confirm changes');
    await ui.click(await ui.dialog(), 'Save anyway');
    await ui.expectText('v2');
  });

  it('let writers add pages as they write, and move them', async () => {
    entryId = (await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', { contentType: 'proposal', fields: { title: 'Harbor bid' } })).id;
    await ui.goto(`/projects/${projectId}/entries/${entryId}`);
    await ui.expectText('Details');

    await addPage('Text');
    await ui.fill(page, 'Page title', 'Background');
    await addPage('Key facts');
    await ui.fill(page, 'Page title', 'In numbers');
    await ui.click(page, '+ Add facts');
    await ui.fill(page, 'Item', 'Budget');
    await ui.fill(page, 'Detail', '2.4M');
    await movePage('up');
    await ui.expectText('All changes saved');

    const saved = await ui.api<Pages>(`/projects/${projectId}/entries/${entryId}`);
    expect(saved.fields.pages.map(p => [p._block, p.title])).toEqual([['key_facts', 'In numbers'], ['text', 'Background']]);
    expect(saved.fields.pages[0]!.facts).toEqual([{ item: 'Budget', detail: '2.4M' }]);

    // The steps list names each page by its title.
    const nav = await page.waitForSelector('nav[aria-label="Form steps"]');
    expect(await nav!.evaluate(n => n.textContent)).toBe('DetailsPagesIn numbersBackground+ Add page');
  });

  it('reorder by dragging a page in the list, keeping the open page open', async () => {
    await addPage('Text');
    await ui.fill(page, 'Page title', 'Summary');
    await ui.expectText('All changes saved');
    const row = async (name: string) => (await page.waitForSelector(`::-p-xpath(//nav[@aria-label="Form steps"]//button[normalize-space()="${name}"])`))!;
    await ui.drag(await row('Summary'), await row('In numbers'), 'before');

    let titles: string[] = [];
    for (let i = 0; i < 50; i++) {
      titles = (await ui.api<Pages>(`/projects/${projectId}/entries/${entryId}`)).fields.pages.map(p => p.title);
      if (titles[0] === 'Summary') break;
      await new Promise(r => setTimeout(r, 200));
    }
    expect(titles).toEqual(['Summary', 'In numbers', 'Background']);
    // Summary was open, and still is, with its value.
    expect(await (await ui.byLabel(await ui.card('Summary'), 'Page title')).evaluate(i => (i as HTMLInputElement).value)).toBe('Summary');

    // Back to where it was, with the arrows.
    await movePage('down');
    await page.waitForFunction(() => document.querySelector('nav[aria-label="Form steps"]')?.textContent?.includes('In numbersSummaryBackground'));
    await movePage('down');
    await ui.expectText('All changes saved');
    expect((await ui.api<Pages>(`/projects/${projectId}/entries/${entryId}`)).fields.pages.map(p => p.title)).toEqual(['In numbers', 'Background', 'Summary']);
  });

  it('let team admins make a new kind of page without leaving the entry', async () => {
    await ui.click(page, '+ Add page');
    await ui.click(await ui.dialog(), 'New section…');
    // The Add a page dialog may still be closing: find the new one by its title.
    const dialog = (await page.waitForSelector('::-p-xpath(//div[@role="dialog"][.//h2[normalize-space()="New section"]])'))!;
    await ui.fill(dialog, 'Section name', 'Timeline');
    await ui.fill(dialog, 'Field 1 name', 'Milestones');
    await ui.select(dialog, 'Field 1 type', 'table');
    await ui.click(dialog, '+ Add field');
    await ui.fill(dialog, 'Field 2 name', '');
    await ui.expectText('Display name is required');
    expect(await dialog.$('::-p-xpath(.//button[normalize-space()="Create and add page"][@disabled])')).not.toBeNull();
    await (await ui.byLabel(dialog, 'Remove field 2')).click();
    await ui.click(dialog, 'Create and add page');

    // The entry reloads on the new page, and the team has the section.
    await page.waitForSelector('::-p-xpath(//section[header//h2[normalize-space()="Timeline"]])');
    await ui.fill(page, 'Page title', 'Plan');
    await ui.expectText('All changes saved');
    const saved = await ui.api<Pages>(`/projects/${projectId}/entries/${entryId}`);
    expect(saved.fields.pages.map(p => [p._block, p.title])).toEqual([['key_facts', 'In numbers'], ['text', 'Background'], ['text', 'Summary'], ['timeline', 'Plan']]);
    const teamId = (await ui.api<{ teamId: string }>(`/projects/${projectId}`)).teamId;
    expect((await ui.api<{ fields: { uid: string; type: string }[] }>(`/teams/${teamId}/sections/timeline`)).fields.map(f => [f.uid, f.type]))
      .toEqual([['title', 'text'], ['milestones', 'table']]);
  });

  it('start each page on a new page of the document', async () => {
    await ui.click(page, 'Preview');
    await page.waitForFunction(() => {
      const html = (document.querySelector('iframe[title="Document preview"]') as HTMLIFrameElement | null)?.srcdoc ?? '';
      const numbers = html.indexOf('class="page-break-before">In numbers');
      return numbers !== -1 && html.indexOf('class="page-break-before">Background') > numbers && html.includes('2.4M');
    }, { timeout: 5_000 });
  });

  it('remove pages', async () => {
    await ui.click(page, 'Background');
    // The page shown is the one removed, once it's there.
    await page.waitForSelector('::-p-xpath(//section[header//h2[normalize-space()="Background"]])');
    await ui.click(page, 'Remove page');
    await ui.expectText('All changes saved');
    const saved = await ui.api<Pages>(`/projects/${projectId}/entries/${entryId}`);
    expect(saved.fields.pages.map(p => p.title)).toEqual(['In numbers', 'Summary', 'Plan']);
  });

  it('become a fixed content type once their shape has settled, with a copy of the entry', async () => {
    await ui.click(page, 'Make content type…');
    const dialog = await ui.dialog();
    await ui.fill(dialog, 'Content type name', 'Harbor proposal');
    const steps = await (await ui.byLabel(dialog, 'Form steps of the new content type')).evaluate(ol => [...ol.children].map(li => li.textContent));
    expect(steps).toEqual(['Details', 'In numbers', 'Summary', 'Plan']);
    await ui.click(dialog, 'Make content type');

    // The copy opens, as a draft of the new content type, with the pages as steps.
    await page.waitForFunction(id => location.pathname.includes('/entries/') && !location.pathname.endsWith(id), {}, entryId);
    await ui.expectText('Harbor proposal');
    const nav = await page.waitForSelector('nav[aria-label="Form steps"]');
    expect(await nav!.evaluate(n => n.textContent)).toBe('DetailsIn numbersSummaryPlan');
    const copyId = new URL(page.url()).pathname.split('/').at(-1)!;
    const copy = await ui.api<{ contentType: { uid: string }; fields: Record<string, unknown> }>(`/projects/${projectId}/entries/${copyId}`);
    expect(copy.contentType.uid).toBe('harbor_proposal');
    expect(copy.fields).toMatchObject({ title: 'Harbor bid', in_numbers: { facts: [{ item: 'Budget', detail: '2.4M' }] } });
    // The flexible original is still there, as it was.
    expect((await ui.api<Pages>(`/projects/${projectId}/entries/${entryId}`)).fields.pages).toHaveLength(3);
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});