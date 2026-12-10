// Removing fields that document templates print, in a real browser: the Confirm changes
// dialog names each field, the templates printing it and how many entries hold a value, and
// "Also remove these fields from the document templates" takes them out in the same save, for
// a content type and for a global field. (Updating content types to a reusable block's new
// version offers the same: reusableBlocks.test.ts.)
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

type Template = { id: string; version: number; theme: unknown; page: unknown; layout: { type: string; text?: string }[] };

let projectId: string;
const entryIds: string[] = [];

// A block template for the content type, with this layout.
async function template(contentType: string, name: string, layout: unknown[]) {
  const t = await ui.api<Template>(`/projects/${projectId}/templates`, 'POST', { contentType, name });
  await ui.api(`/projects/${projectId}/templates/${t.id}`, 'PUT', { name, version: t.version, theme: t.theme, page: t.page, layout });
  return t.id;
}

async function entry(contentType: string, fields: Record<string, unknown>) {
  entryIds.push((await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', { contentType, fields })).id);
}

// Polls until `check` holds: saves land a moment after the click.
async function until(check: () => Promise<boolean>, what: string) {
  for (let i = 0; i < 50; i++) {
    if (await check()) return;
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

// Deletes the field, saves, and confirms with the option ticked.
async function removeAndConfirm(field: string, listed: string) {
  await (await page.waitForSelector(`::-p-aria(Delete ${field})`))!.click();
  await ui.click(page, 'Save');
  const dialog = await ui.dialog();
  await ui.expectText('Confirm changes');
  await ui.expectText(listed);
  await ui.clickLabel(dialog, 'Also remove these fields from the document templates');
  await ui.click(dialog, 'Save anyway');
  await ui.dialogClosed();
}

describe('removing fields from the document templates too', () => {
  it('takes a content type’s removed field out of the templates that print it', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    await ui.api(`/projects/${projectId}/content-types`, 'POST', { title: 'Fact sheet', schema: [
      { uid: 'title', displayName: 'Title', type: 'text', required: true },
      { uid: 'summary', displayName: 'Summary', type: 'multiline' },
      { uid: 'notes', displayName: 'Notes', type: 'text' },
    ] });
    const kit = await template('fact_sheet', 'Fact kit', [
      { type: 'heading', level: 1, text: '{{title}}' },
      { type: 'heading', level: 2, text: 'Summary' },
      { type: 'text', text: '{{summary}}' },
      { type: 'text', text: 'Notes: {{notes}}' },
    ]);
    await entry('fact_sheet', { title: 'Harbor facts', summary: 'Opens in May.' });

    await ui.goto(`/projects/${projectId}/content-types/fact_sheet`);
    await removeAndConfirm('Summary', 'Summary in "Fact kit" (1 entry has a value)');
    await until(async () => (await ui.api<{ version: number }>(`/projects/${projectId}/content-types/fact_sheet`)).version === 2, 'the content type to save');

    // The block printing it went, with the heading just before it that names the field.
    expect((await ui.api<Template>(`/projects/${projectId}/templates/${kit}`)).layout).toEqual([
      expect.objectContaining({ type: 'heading', text: '{{title}}' }),
      expect.objectContaining({ type: 'text', text: 'Notes: {{notes}}' }),
    ]);
  });

  it('takes a global field’s removed field out of the templates of the content types using it', async () => {
    await ui.api(`/projects/${projectId}/global-fields`, 'POST', { title: 'Contact card', schema: [
      { uid: 'name', displayName: 'Name', type: 'text' },
      { uid: 'phone', displayName: 'Phone', type: 'text' },
    ] });
    await ui.api(`/projects/${projectId}/content-types`, 'POST', { title: 'Staff page', schema: [
      { uid: 'title', displayName: 'Title', type: 'text', required: true },
      { uid: 'contact', displayName: 'Contact card', type: 'global_field', globalFieldUid: 'contact_card' },
    ] });
    const kit = await template('staff_page', 'Staff kit', [
      { type: 'heading', level: 1, text: '{{title}}' },
      { type: 'text', text: '{{contact.name}}' },
      { type: 'text', text: '{{contact.phone}}' },
    ]);
    await entry('staff_page', { title: 'Ann', contact: { name: 'Ann Lee', phone: '555 0100' } });

    await ui.goto(`/projects/${projectId}/global-fields/contact_card`);
    await removeAndConfirm('Phone', 'Staff page › Contact card › Phone in "Staff kit" (1 entry has a value)');
    await until(async () => (await ui.api<{ version: number }>(`/projects/${projectId}/global-fields/contact_card`)).version === 2, 'the global field to save');

    expect((await ui.api<Template>(`/projects/${projectId}/templates/${kit}`)).layout).toEqual([
      expect.objectContaining({ type: 'heading', text: '{{title}}' }),
      expect.objectContaining({ type: 'text', text: '{{contact.name}}' }),
    ]);

    // The test files share the database: leave Demo Project as it was (templates go with their content type).
    for (const id of entryIds) {
      await ui.api(`/projects/${projectId}/entries/${id}`, 'DELETE');
      await ui.api(`/projects/${projectId}/trash/${id}`, 'DELETE');
    }
    await ui.api(`/projects/${projectId}/content-types/fact_sheet`, 'DELETE');
    await ui.api(`/projects/${projectId}/content-types/staff_page`, 'DELETE');
    await ui.api(`/projects/${projectId}/global-fields/contact_card`, 'DELETE');
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});
