// The entry editor's document view: the entry laid out as its template prints it, on
// pages, where clicking a part (or Enter on it) opens its field in the panel beside it.
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Browser, ElementHandle, Frame, Page } from 'puppeteer';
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
  // The view is a setting of the account: leave it as the other tests expect.
  await ui?.api('/account/preferences', 'PATCH', { entryView: 'form' }).catch(() => {});
  await browser?.close();
});

let projectId: string;
let entryId: string;

// The document's frame, once its page is there.
async function documentFrame(): Promise<Frame> {
  const el = await page.waitForSelector('iframe[title="Document editor"]', { timeout: 10_000 });
  const frame = (await el!.contentFrame())!;
  await frame.waitForSelector('section.sheet');
  return frame;
}
const inFrame = (frame: Frame, path: string) => frame.waitForSelector(`[data-path="${path}"]`, { timeout: 5_000 }) as Promise<ElementHandle>;
// The frame runs no scripts, so it's read from the page, as the editor does (same origin).
const partOf = (path: string) => page.evaluate(p => {
  const el = document.querySelector<HTMLIFrameElement>('iframe[title="Document editor"]')?.contentDocument?.querySelector(`[data-path="${p}"]`);
  return el ? { text: el.textContent, selected: el.classList.contains('selected') } : null;
}, path);
const waitForText = (path: string, text: string) => page.waitForFunction((p, t) =>
  document.querySelector<HTMLIFrameElement>('iframe[title="Document editor"]')?.contentDocument?.querySelector(`[data-path="${p}"]`)?.textContent === t,
{ timeout: 5_000 }, path, text);
const panel = () => page.waitForSelector('aside[aria-label="Edit field"]') as Promise<ElementHandle>;

describe('the document view', () => {
  it('shows the entry as its template prints it, on pages', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    await ui.api(`/projects/${projectId}/content-types`, 'POST', {
      title: 'Document view brief',
      schema: [
        { uid: 'title', displayName: 'Title', type: 'text', required: true },
        { uid: 'summary', displayName: 'Summary', type: 'multiline', required: true },
        { uid: 'contacts', displayName: 'Contacts', type: 'group', multiple: true, fields: [
          { uid: 'name', displayName: 'Name', type: 'text' },
          { uid: 'email', displayName: 'Email', type: 'text' },
        ] },
        { uid: 'notes', displayName: 'Notes', type: 'rich_text' },
        { uid: 'priority', displayName: 'Priority', type: 'select', options: { choices: [{ value: 'ok', label: 'OK' }] } },
      ],
    });
    const template = await ui.api<{ id: string; version: number; theme: unknown; page: unknown }>(`/projects/${projectId}/templates`, 'POST', { contentType: 'document_view_brief', name: 'Brief' });
    await ui.api(`/projects/${projectId}/templates/${template.id}`, 'PUT', {
      name: 'Brief', version: template.version, theme: template.theme, page: template.page,
      layout: [
        { type: 'heading', level: 1, text: '{{title|Untitled}}' },
        { type: 'text', text: '{{summary}}', emptyText: '—' },
        { type: 'repeat', path: 'contacts', alias: 'c', children: [{ type: 'text', text: '{{c.name}}: {{c.email}}' }] },
        { type: 'pageBreak' },
        { type: 'heading', level: 2, text: 'Notes' },
        { type: 'richText', path: 'notes' },
      ],
    });
    entryId = (await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', {
      contentType: 'document_view_brief', fields: { title: 'Harbor brief', contacts: [{ name: 'Bo', email: '' }] },
    })).id;

    await ui.goto(`/projects/${projectId}/entries/${entryId}`);
    await ui.click(page, 'Document');
    const frame = await documentFrame();
    expect((await frame.$$('section.sheet')).length).toBe(2);
    expect(await partOf('title')).toEqual({ text: 'Harbor brief', selected: false });
    // Empty fields are there to click on, named.
    expect(await partOf('contacts.0.email')).toMatchObject({ text: 'Email' });
    await inFrame(frame, 'notes');
    // A field the template doesn't print is still reachable.
    const side = await page.waitForSelector('aside[aria-label="Document"]');
    await ui.expectText('Not in this document');
    await (await side!.waitForSelector('::-p-xpath(.//button[normalize-space()="Priority"])'))!.click();
    await (await panel()).waitForSelector('::-p-aria(Priority)');
    await ui.click(page, 'Done');
  });

  it('edits what is clicked in the panel, and the page follows', async () => {
    const frame = await documentFrame();
    // Submitting lists what's missing; each opens its field.
    await ui.click(page, 'Submit for review');
    await ui.expectText('Needs attention');
    await (await page.waitForSelector('::-p-xpath(//aside//button[normalize-space()="Summary"])'))!.click();
    await ui.fill(await panel(), 'Summary', 'A short brief');
    await waitForText('summary', 'A short brief');
    await ui.click(page, 'Done');

    await (await inFrame(frame, 'contacts.0.email')).click();
    await ui.fill(await panel(), 'Email', 'bo@example.com');
    await waitForText('contacts.0.email', 'bo@example.com');
    expect(await partOf('contacts.0.email')).toMatchObject({ selected: true });
    // The way to the field opens its list, to add an item.
    await (await (await panel()).waitForSelector('::-p-xpath(.//nav//button[normalize-space()="Contacts"])'))!.click();
    await ui.click(await panel(), '+ Add contacts');
    await inFrame(frame, 'contacts.1.name');

    // From the keyboard too.
    await (await inFrame(frame, 'title')).focus();
    await page.keyboard.press('Enter');
    await (await panel()).waitForSelector('::-p-xpath(.//*[@aria-current="location"][normalize-space()="Title"])');

    await ui.expectText('All changes saved', 10_000);
    const saved = await ui.api<{ fields: Record<string, unknown> }>(`/projects/${projectId}/entries/${entryId}`);
    expect(saved.fields).toMatchObject({ summary: 'A short brief', contacts: [{ name: 'Bo', email: 'bo@example.com' }, { name: '', email: '' }] });
  });

  it('shows in print view the pages as the export prints them, with nothing to click', async () => {
    const frame = await documentFrame();
    await inFrame(frame, 'contacts.1.name');   // the empty item added above, named
    const shown = () => page.evaluate(() => {
      const doc = document.querySelector<HTMLIFrameElement>('iframe[title="Document editor"]')!.contentDocument!;
      return { text: doc.body.textContent, parts: doc.querySelectorAll('[data-path]').length, sheets: doc.querySelectorAll('section.sheet').length };
    });
    await ui.clickLabel(page, 'Print view');
    await page.waitForFunction(() => !document.querySelector<HTMLIFrameElement>('iframe[title="Document editor"]')?.contentDocument?.querySelector('[data-path]'));
    const print = await shown();
    expect(print).toMatchObject({ parts: 0, sheets: 2 });
    expect(print.text).toContain('Harbor brief');
    expect(print.text).not.toMatch(/Add to|Name/);   // no list end, no empty field's name
    expect(await page.$('aside')).toBeNull();

    // Turned off, the page can be clicked again.
    await ui.clickLabel(page, 'Print view');
    await inFrame(frame, 'title');
    await page.waitForSelector('aside[aria-label="Document"]');
  });

  it('is remembered as the account’s choice', async () => {
    await page.reload();
    await documentFrame();
    await ui.click(page, 'Form');
    await ui.card('Fields');
    await page.reload();
    await ui.card('Fields');
    expect(await page.$('iframe[title="Document editor"]')).toBeNull();
    expect(consoleErrors).toEqual([]);
  });
});

// The steps stay on the left in the document view too: a step scrolls the page to where it
// starts, and the step being read is marked as the page scrolls.
describe('the steps in the document view', () => {
  const step = (title: string) => page.waitForSelector(`::-p-xpath(//nav[@aria-label="Form steps"]//button[normalize-space()="${title}"])`) as Promise<ElementHandle>;
  const marked = (title: string) => page.waitForSelector(`::-p-xpath(//nav[@aria-label="Form steps"]//button[@aria-current="step"][normalize-space()="${title}"])`, { timeout: 5_000 });
  // How far below the frame's top a heading (or a sheet) is, in the frame's pixels.
  const topOf = (selector: string, text?: string) => page.evaluate((sel, t) => {
    const doc = document.querySelector<HTMLIFrameElement>('iframe[title="Document editor"]')!.contentDocument!;
    const el = Array.from(doc.querySelectorAll(sel)).find(e => t === undefined || e.textContent === t);
    return el ? el.getBoundingClientRect().top : null;
  }, selector, text);
  const scrollFrame = (y: number) => page.evaluate(top => {
    document.querySelector<HTMLIFrameElement>('iframe[title="Document editor"]')!.contentWindow!.scrollTo({ top, behavior: 'instant' });
  }, y);

  it('jumps to a step, and follows the page as it scrolls', async () => {
    await ui.api(`/projects/${projectId}/content-types`, 'POST', {
      title: 'Stepped brief',
      schema: [
        { uid: 'title', displayName: 'Title', type: 'text', required: true },
        { uid: 'summary', displayName: 'Summary', type: 'multiline' },
        { uid: 'details', displayName: 'Details', type: 'multiline' },
        { uid: 'contacts', displayName: 'Contacts', type: 'group', multiple: true, fields: [{ uid: 'name', displayName: 'Name', type: 'text' }] },
        { uid: 'internal', displayName: 'Internal notes', type: 'multiline' },
      ],
      formLayout: { steps: [
        { title: 'Overview', fields: ['title', 'summary'] },
        { title: 'Background', fields: ['details'] },
        { title: 'People', fields: ['contacts'] },
        { title: 'Internal', fields: ['internal'] },
      ] },
    });
    const template = await ui.api<{ id: string; version: number; theme: unknown; page: unknown }>(`/projects/${projectId}/templates`, 'POST', { contentType: 'stepped_brief', name: 'Stepped' });
    await ui.api(`/projects/${projectId}/templates/${template.id}`, 'PUT', {
      name: 'Stepped', version: template.version, theme: template.theme, page: template.page,
      layout: [
        { type: 'heading', level: 1, text: '{{title|Untitled}}' },
        { type: 'text', text: '{{summary}}', emptyText: '—' },
        // A heading naming the field: the step starts there, not at its value.
        { type: 'heading', level: 2, text: 'About the details' },
        { type: 'text', text: '{{details}}', emptyText: '—' },
        { type: 'pageBreak' },
        { type: 'heading', level: 2, text: 'Who to ask' },
        { type: 'repeat', path: 'contacts', alias: 'c', children: [{ type: 'text', text: '{{c.name}}' }] },
        // `internal` isn't printed.
      ],
    });
    const id = (await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', {
      contentType: 'stepped_brief', fields: { title: 'Stepped', summary: 'Short', details: 'Long', contacts: [{ name: 'Ann' }] },
    })).id;

    await ui.goto(`/projects/${projectId}/entries/${id}`);
    await ui.click(page, 'Document');
    const frame = await documentFrame();
    await inFrame(frame, 'contacts.0.name');
    await marked('Overview');

    // To the heading above the step's first part, near the top of the frame.
    await (await step('Background')).click();
    await marked('Background');
    await page.waitForFunction(() => {
      const doc = document.querySelector<HTMLIFrameElement>('iframe[title="Document editor"]')!.contentDocument!;
      const h = Array.from(doc.querySelectorAll('h2')).find(e => e.textContent === 'About the details');
      return h && Math.abs(h.getBoundingClientRect().top - 12) < 3;
    }, { timeout: 5_000 });

    // A step starting a page shows the page from its top.
    await (await step('People')).click();
    await marked('People');
    expect(Math.abs((await topOf('section.sheet:nth-of-type(2)'))! - 12)).toBeLessThan(3);

    // Scrolling marks the step being read.
    await scrollFrame(0);
    await marked('Overview');
    const details = (await topOf('h2', 'About the details'))!;
    await scrollFrame(details - 5);
    await marked('Background');

    // A step the template doesn't print opens its first field in the panel.
    await (await step('Internal')).click();
    await (await panel()).waitForSelector('::-p-aria(Internal notes)');
    await ui.fill(await panel(), 'Internal notes', 'Not for print');
    await ui.expectText('All changes saved', 10_000);

    // The form opens at the step marked.
    await ui.click(page, 'Form');
    await ui.card('Internal');
    expect(consoleErrors).toEqual([]);
  });

  it('are in a drawer beside the page, open at first, that can be hidden', async () => {
    // Where the open step's card starts, from the left of the window.
    const cardLeft = () => page.evaluate(() =>
      Array.from(document.querySelectorAll('section header h2')).find(h => h.textContent === 'Internal')!.getBoundingClientRect().left);
    const toggle = (label: string) => page.waitForSelector(`button[aria-label="${label}"]`) as Promise<ElementHandle>;
    const open = await cardLeft();
    expect(await (await toggle('Hide steps')).evaluate(b => b.getAttribute('aria-expanded'))).toBe('true');

    // Hidden: the content moves over into its room. Beside the page, so nothing dims.
    await (await toggle('Hide steps')).click();
    await page.waitForSelector('nav[aria-label="Form steps"]', { hidden: true });
    expect(await page.$('.MuiBackdrop-root')).toBeNull();
    await page.waitForFunction(left => Array.from(document.querySelectorAll('section header h2'))
      .find(h => h.textContent === 'Internal')!.getBoundingClientRect().left < left - 200, { timeout: 5_000 }, open);
    expect(await (await toggle('Show steps')).evaluate(b => b.getAttribute('aria-expanded'))).toBe('false');

    // Shown again, as it was.
    await (await toggle('Show steps')).click();
    await marked('Internal');
    await page.waitForFunction(left => Math.abs(Array.from(document.querySelectorAll('section header h2'))
      .find(h => h.textContent === 'Internal')!.getBoundingClientRect().left - left) < 0.5, { timeout: 5_000 }, open);
    await page.keyboard.press('Escape'); await page.setViewport({ width: 1400, height: 1000 });
  });
});
