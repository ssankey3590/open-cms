// Auto IDs in a real browser: a list of groups numbers its items as they're added, a
// Parent ID picks another item and the Child IDs follow, Recount IDs closes the gaps a
// removed item leaves, a new prefix in the builder rewrites the IDs entries hold, and
// the entries list finds an entry by an ID.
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

type Task = { id?: string; name?: string; parent?: string | null; children?: string[] };

// The IDs the form shows, in list order.
const shownIds = () => page.$$eval('input[aria-label="ID"]', els => els.map(e => (e as HTMLInputElement).value));
const showsIds = (ids: string) =>
  page.waitForFunction(want => [...document.querySelectorAll<HTMLInputElement>('input[aria-label="ID"]')].map(e => e.value).join() === want, {}, ids);
// The list's rows (each holds one item's fields).
const rows = () => page.$$('[role="group"][aria-label="Tasks"] [data-drag-row]');

// Autosave runs a moment after each change: waits until the saved list matches.
async function saved(want: Task[]) {
  for (let i = 0; ; i++) {
    const tasks = (await ui.api<{ fields: { tasks: Task[] } }>(`/projects/${projectId}/entries/${entryId}`)).fields.tasks;
    try {
      expect(tasks).toMatchObject(want);
      return;
    } catch (e) {
      if (i >= 40) throw e;
    }
    await new Promise(r => setTimeout(r, 250));
  }
}

describe('auto IDs', () => {
  it('numbers a list’s items as they’re added, with a parent and the children it gets', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    await ui.api(`/projects/${projectId}/content-types`, 'POST', {
      title: 'Work plan', uid: 'work_plan', titleField: 'title',
      schema: [
        { uid: 'title', displayName: 'Title', type: 'text', required: true },
        { uid: 'tasks', displayName: 'Tasks', type: 'group', multiple: true, fields: [
          { uid: 'id', displayName: 'ID', type: 'auto_id', options: { prefix: 'CAD-', digits: 3 } },
          { uid: 'parent', displayName: 'Parent ID', type: 'parent_id' },
          { uid: 'children', displayName: 'Child IDs', type: 'child_ids' },
          { uid: 'name', displayName: 'Name', type: 'text' },
        ] },
      ],
    });
    entryId = (await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', { contentType: 'work_plan', fields: { title: 'Launch plan' } })).id;

    await ui.goto(`/projects/${projectId}/entries/${entryId}`);
    await ui.expectText('Created by Demo Admin');
    for (let i = 0; i < 3; i++) await ui.click(page, '+ Add tasks');
    await showsIds('CAD-001,CAD-002,CAD-003');

    const [design, build, test] = await rows();
    await ui.fill(design!, 'Name', 'Design');
    await ui.fill(build!, 'Name', 'Build');
    await ui.fill(test!, 'Name', 'Test');
    await ui.select(test!, 'Parent ID', 'CAD-001');
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('input[aria-label="Child IDs"]')?.value === 'CAD-003');
    await ui.expectText('All changes saved', 10_000);
    await saved([
      { id: 'CAD-001', name: 'Design', parent: null, children: ['CAD-003'] },
      { id: 'CAD-002', name: 'Build', parent: null },
      { id: 'CAD-003', name: 'Test', parent: 'CAD-001' },
    ]);
  });

  it('keeps a removed item’s number unused until the list is recounted', async () => {
    await ui.clickLabel(page, 'Remove item 2');
    await showsIds('CAD-001,CAD-003');
    expect(await shownIds()).toEqual(['CAD-001', 'CAD-003']);
    await ui.expectText('All changes saved', 10_000);
    await saved([{ id: 'CAD-001', name: 'Design' }, { id: 'CAD-003', name: 'Test', parent: 'CAD-001' }]);

    await ui.click(page, 'Recount IDs…');
    const dialog = await ui.dialog();
    await ui.expectText('How should “Tasks” number its items again?');
    await ui.click(dialog, 'Recount');
    await ui.dialogClosed();
    await showsIds('CAD-001,CAD-002');
    await saved([
      { id: 'CAD-001', name: 'Design', parent: null, children: ['CAD-002'] },
      { id: 'CAD-002', name: 'Test', parent: 'CAD-001' },
    ]);
  });

  it('rewrites the IDs entries hold when the builder changes the prefix', async () => {
    await ui.goto(`/projects/${projectId}/content-types/work_plan`);
    await ui.expectText('uid work_plan');
    const button = await (await ui.card('Fields')).waitForSelector('::-p-xpath(.//button[span[1][normalize-space()="ID"]])');
    await button!.click();
    await ui.fill(await ui.card('Field: ID'), 'Prefix', 'T-');
    await ui.click(page, 'Save');
    await ui.expectText('Confirm changes');
    await ui.click(await ui.dialog(), 'Save anyway');
    await ui.expectText('v2');
    await saved([
      { id: 'T-001', name: 'Design', parent: null, children: ['T-002'] },
      { id: 'T-002', name: 'Test', parent: 'T-001' },
    ]);
  });

  it('finds the entry by an ID in the entries list', async () => {
    await ui.goto(`/projects/${projectId}`);
    await ui.clickTab('Entries');
    await ui.fill(page, 'Search', 'T-002');
    await ui.expectText('Launch plan');
  });

  it('cleans up for the other test files', async () => {
    await ui.api(`/projects/${projectId}/entries/${entryId}`, 'DELETE');
    await ui.api(`/projects/${projectId}/trash/${entryId}`, 'DELETE');
    await ui.api(`/projects/${projectId}/content-types/work_plan`, 'DELETE');
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});
