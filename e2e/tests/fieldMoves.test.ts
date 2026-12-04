// Moving fields in the content type builder takes their values along, in a real browser:
// into a group (no confirmation needed), and out of a list (confirmed: only the first
// item's value moves).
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
let entryId: string;
type Fields = { fields: Record<string, unknown>; published: { version: number }[]; version: number };

async function selectField(name: string) {
  const fields = await ui.card('Fields');
  await (await fields.waitForSelector(`::-p-xpath(.//button[span[1][normalize-space()="${name}"]])`))!.click();
}

describe('moving fields with their values', () => {
  it('moves a field’s values into a group when it’s moved there', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    await ui.api(`/projects/${projectId}/content-types`, 'POST', {
      title: 'Work order',
      schema: [
        { uid: 'title', displayName: 'Title', type: 'text', required: true },
        { uid: 'phase', displayName: 'Phase', type: 'text' },
        { uid: 'details', displayName: 'Details', type: 'group', fields: [{ uid: 'owner', displayName: 'Owner', type: 'text' }] },
        { uid: 'contacts', displayName: 'Contacts', type: 'group', multiple: true, fields: [
          { uid: 'name', displayName: 'Name', type: 'text' }, { uid: 'email', displayName: 'Email', type: 'text' },
        ] },
      ],
    });
    const entry = await ui.api<Fields & { id: string }>(`/projects/${projectId}/entries`, 'POST', { contentType: 'work_order', fields: {
      title: 'Pump repair', phase: 'Build', details: { owner: 'Ada' }, contacts: [{ name: 'Grace', email: 'g@x.org' }, { name: 'Alan', email: 'a@x.org' }],
    } });
    entryId = entry.id;
    await ui.api(`/projects/${projectId}/entries/${entryId}/publish`, 'POST', { environments: ['production'], version: entry.version });

    await ui.goto(`/projects/${projectId}/content-types/work_order`);
    await selectField('Phase');
    // Into Details, after Owner (Details is the third field: index 2).
    await ui.select(await ui.card('Field: Phase'), 'Place after', '2|0');
    await ui.click(page, 'Save');
    await ui.expectText('v2');   // no confirmation: nothing is lost

    const saved = await ui.api<Fields>(`/projects/${projectId}/entries/${entryId}`);
    expect(saved.fields).toMatchObject({ details: { owner: 'Ada', phase: 'Build' } });
    expect(saved.fields).not.toHaveProperty('phase');
    expect(saved.published).toEqual([expect.objectContaining({ version: saved.version })]);   // still live, moved too

    // The entry's form has it in the group, and its history says what happened.
    await ui.goto(`/projects/${projectId}/entries/${entryId}`);
    expect(await (await ui.byLabel(page, 'Phase')).evaluate(i => (i as HTMLInputElement).value)).toBe('Build');
    await ui.openHistory();
    await ui.expectText('Fields moved in the content type');
  });

  it('asks before moving a field out of a list, whose first item’s value moves', async () => {
    await ui.goto(`/projects/${projectId}/content-types/work_order`);
    const fields = await ui.card('Fields');
    const email = await fields.waitForSelector('::-p-xpath(.//button[span[1][normalize-space()="Email"]]/..)');
    const title = await fields.waitForSelector('::-p-xpath(.//button[span[1][normalize-space()="Title"]]/..)');
    await ui.drag(email!, title!, 'after');
    await ui.click(page, 'Save');
    await ui.expectText('Confirm changes');
    await ui.expectText('out of the list Contacts: the first item\'s value moves with it');
    await ui.click(await ui.dialog(), 'Save anyway');
    await ui.expectText('v3');

    const saved = await ui.api<Fields>(`/projects/${projectId}/entries/${entryId}`);
    expect(saved.fields).toMatchObject({ email: 'g@x.org', contacts: [{ name: 'Grace' }, { name: 'Alan', email: 'a@x.org' }] });
  });

  it('moves values inside a global field, in the content types using it', async () => {
    await ui.api(`/projects/${projectId}/global-fields`, 'POST', { title: 'Location', schema: [
      { uid: 'city', displayName: 'City', type: 'text' },
      { uid: 'more', displayName: 'More', type: 'group', fields: [{ uid: 'note', displayName: 'Note', type: 'text' }] },
    ] });
    await ui.api(`/projects/${projectId}/content-types`, 'POST', { title: 'Site visit', schema: [
      { uid: 'title', displayName: 'Title', type: 'text', required: true },
      { uid: 'location', displayName: 'Location', type: 'global_field', globalFieldUid: 'location' },
    ] });
    const visit = await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', { contentType: 'site_visit', fields: { title: 'Dam', location: { city: 'Oslo' } } });

    await ui.goto(`/projects/${projectId}/global-fields/location`);
    await selectField('City');
    await ui.select(await ui.card('Field: City'), 'Place after', '1|-1');   // at the start of More
    await ui.click(page, 'Save');
    await ui.expectText('v2');
    expect((await ui.api<Fields>(`/projects/${projectId}/entries/${visit.id}`)).fields).toEqual({ title: 'Dam', location: { more: { city: 'Oslo' } } });
  });

  it('moves values inside a team section, in the pages of every flexible document', async () => {
    const teamId = (await ui.api<{ teamId: string }>(`/projects/${projectId}`)).teamId;
    await ui.api(`/teams/${teamId}/sections`, 'POST', { title: 'Inspection', titleField: 'title', fields: [
      { uid: 'title', displayName: 'Page title', type: 'text', required: true },
      { uid: 'inspector', displayName: 'Inspector', type: 'text' },
      { uid: 'extra', displayName: 'Extra', type: 'group', fields: [{ uid: 'note', displayName: 'Note', type: 'text' }] },
    ] });
    await ui.api(`/projects/${projectId}/content-types`, 'POST', { title: 'Inspection report', schema: [
      { uid: 'title', displayName: 'Title', type: 'text', required: true },
      { uid: 'pages', displayName: 'Pages', type: 'blocks', library: true, blocks: [] },
    ] });
    const report = await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', { contentType: 'inspection_report', fields: {
      title: 'Bridge', pages: [{ _block: 'inspection', title: 'Deck', inspector: 'Ada' }],
    } });

    await ui.goto(`/teams/${teamId}/sections/inspection`);
    await selectField('Inspector');
    await ui.select(await ui.card('Field: Inspector'), 'Place after', '2|-1');   // at the start of Extra
    await ui.click(page, 'Save');
    await ui.expectText('v2');
    expect((await ui.api<Fields>(`/projects/${projectId}/entries/${report.id}`)).fields.pages)
      .toEqual([{ _block: 'inspection', title: 'Deck', extra: { inspector: 'Ada' } }]);

    // The test files share the database: leave Demo Team's sections as they were.
    expect(await page.evaluate(async u => (await fetch(u, { method: 'DELETE' })).status, `/api/teams/${teamId}/sections/inspection?acknowledgeBreakingChanges=true`)).toBe(204);
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});