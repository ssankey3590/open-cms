// Phase 3 in a real browser, with the real export pipeline: job worker, Chromium PDF
// rendering, Word rendering and the file store. Uses the BOSS blueprint the seed
// installs in Demo Project. The tests run in order and build on each other.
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

const BOSS_FIELDS = {
  project_title: 'WidgetTracker',
  customer_name: 'Acme Corporation',
  doc_version: '2.0',
  measures_of_success: ['On-time delivery above 98%'],
  mission_profile: { scope: 'highest', schedule: 'mid', cost: 'lowest', limitations: 'mid' },
  risks: ['Carrier APIs change'],
  stakeholders: { payers: ['Operations'], users: ['Customers'] },
  context_description: 'Between the warehouse and the carriers.',
  events: [
    { from_stakeholder: 'Customer', to_stakeholder: 'System', event_items: [{ name: 'Track an order', scenarios: [{ name: 'Look up', steps: '1. Enter number' }] }] },
    { from_stakeholder: 'System', to_stakeholder: 'Carrier' },
  ],
};

let projectId: string;
let entryId: string;

describe('documents', () => {
  it('previews a BOSS entry as its document', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    const entry = await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', { contentType: 'boss', fields: BOSS_FIELDS });
    entryId = entry.id;

    await ui.goto(`/projects/${projectId}/entries/${entryId}`);
    await ui.click(page, 'Preview');
    await page.waitForSelector('iframe[title="Document preview"]');
    const html = await ui.frameHtml('Document preview');
    expect(html).toContain('Business Objectives Software Supplement (BOSS)');
    expect(html).toContain('1.8.1');
    expect(html).toContain('<svg');   // the context diagram
  });

  it('updates the preview as the entry changes', async () => {
    await ui.fill(page, 'Customer', 'Globex');
    await page.waitForFunction(
      () => (document.querySelector('iframe[title="Document preview"]') as HTMLIFrameElement | null)?.srcdoc.includes('Globex'),
      { timeout: 5_000 },
    );
    await ui.expectText('All changes saved');
  });

  it('exports a PDF', async () => {
    await ui.exportAs('Export PDF');
    await page.waitForSelector('::-p-xpath(//a[normalize-space()="Download PDF"])', { timeout: 30_000 });   // the first export starts Chromium
    const href = await page.$eval('::-p-xpath(//a[normalize-space()="Download PDF"])', a => (a as HTMLAnchorElement).href);
    const file = await ui.fetchFile(href);
    expect(file).toMatchObject({ status: 200, type: 'application/pdf', head: '%PDF-' });
    expect(file.size).toBeGreaterThan(20_000);
  });

  it('exports a Word document', async () => {
    await ui.exportAs('Export Word');
    await page.waitForSelector('::-p-xpath(//a[normalize-space()="Download Word"])', { timeout: 30_000 });
    const href = await page.$eval('::-p-xpath(//a[normalize-space()="Download Word"])', a => (a as HTMLAnchorElement).href);
    const file = await ui.fetchFile(href);
    expect(file).toMatchObject({ status: 200, type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    expect(file.head.startsWith('PK')).toBe(true);   // a zip archive
  });

  it('exports Markdown, as a zip with its pictures', async () => {
    await ui.exportAs('Export Markdown');
    await page.waitForSelector('::-p-xpath(//a[normalize-space()="Download Markdown"])', { timeout: 30_000 });
    const link = await page.$eval('::-p-xpath(//a[normalize-space()="Download Markdown"])', a => ({ href: (a as HTMLAnchorElement).href, name: a.getAttribute('download') }));
    expect(link.name).toBe('WidgetTracker - BOSS.zip');   // the context diagram is a picture
    const file = await ui.fetchFile(link.href);
    expect(file).toMatchObject({ status: 200, type: 'application/zip' });
    expect(file.head.startsWith('PK')).toBe(true);
  });

  it('lists the exports in the history', async () => {
    await ui.openHistory();
    const list = (await page.waitForSelector('ul[aria-label="Exports"]'))!;
    await page.waitForFunction(l => l.querySelectorAll('a[download]').length === 3, { timeout: 10_000 }, list);
    expect(await list.evaluate(l => Array.from(l.querySelectorAll('a'), a => a.textContent))).toEqual(['Download Markdown', 'Download Word', 'Download PDF']);
    await ui.closeHistory();
  });

  it('exports Markdown without pictures as the .md file alone', async () => {
    const notes = await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', { contentType: 'meeting_notes', fields: {
      title: 'Harbor kickoff', summary: 'We agreed on the opening date.',
    } });
    await ui.goto(`/projects/${projectId}/entries/${notes.id}`);
    await ui.exportAs('Export Markdown');
    const download = '::-p-xpath(//a[normalize-space()="Download Markdown"])';
    await page.waitForSelector(download, { timeout: 30_000 });
    const file = await ui.download(async () => (await page.$(download))!.click());
    expect(file.name).toBe('Harbor kickoff - Default.md');
    const text = file.data.toString('utf8');
    expect(text).toMatch(/^# Harbor kickoff\n/);
    expect(text).toContain('We agreed on the opening date.');

    // The test files share the database: leave Demo Project as it was.
    await ui.api(`/projects/${projectId}/entries/${notes.id}`, 'DELETE');
    await ui.api(`/projects/${projectId}/trash/${notes.id}`, 'DELETE');
  });

  it('designs a template, with a live preview', async () => {
    await ui.goto(`/projects/${projectId}?tab=model`);
    const templates = await ui.card('Document templates');
    await ui.expectText('BOSS');   // installed with the blueprint
    await ui.select(templates, 'Template for', 'meeting_notes');
    await ui.fill(templates, 'New template', 'Minutes');
    await ui.click(templates, 'Create');
    await ui.expectText('For Meeting notes');

    // The default layout: the title, then a muted line with the content type's name.
    await ui.click(await ui.card('Blocks'), 'Note (grey italic) · Meeting notes');
    await ui.fill(await ui.card('Block settings'), 'Text', 'Minutes of the meeting');
    await page.waitForFunction(
      () => (document.querySelector('iframe[title="Template preview"]') as HTMLIFrameElement | null)?.srcdoc.includes('Minutes of the meeting'),
      { timeout: 5_000 },
    );

    // A placeholder for a field that doesn't exist is flagged, but doesn't block saving.
    await ui.select(await ui.card('Blocks'), 'Block type to add', 'text');
    await ui.click(await ui.card('Blocks'), '+ Add block');
    await ui.fill(await ui.card('Block settings'), 'Text', '{{no_such_field}}');
    await ui.expectText('There\'s no field "no_such_field"');
    await ui.click(page, 'Save');
    await ui.expectText('v2');
  });

  it('reorders blocks with "Place after" and by dragging', async () => {
    const added = 'Text · {{no_such_field}}';   // the block added last, at the end
    // The top-level rows of the block list, and their summaries.
    const rows = async () => (await ui.card('Blocks')).$$('::-p-xpath((.//ul)[1]/li/div[1])');
    const order = async () => Promise.all((await rows()).map(r => r.evaluate(el => el.querySelector('button > span')!.textContent)));

    // Its button also shows its "1 issue" chip, so it's found by its summary alone.
    await (await ui.card('Blocks')).$('::-p-xpath(.//button[span[1][normalize-space()="' + added + '"]])').then(b => b!.click());
    await ui.select(await ui.card('Block settings'), 'Place after', '-1');
    expect((await order())[0]).toBe(added);

    const [first, ...rest] = await rows();
    await ui.drag(first!, rest[rest.length - 1]!, 'after');
    expect((await order()).at(-1)).toBe(added);
    expect(await ui.selectValue(await ui.card('Block settings'), 'Place after')).toBe(String(rest.length - 1));
    expect(await ui.isDisabled('Save')).toBe(true);   // back where it was saved
  });

  it('numbers a heading in letters with words around the number', async () => {
    const blocks = await ui.card('Blocks');
    await ui.select(blocks, 'Block type to add', 'heading');
    await ui.click(blocks, '+ Add block');
    const settings = await ui.card('Block settings');
    await ui.select(settings, 'Level', '1');
    await ui.fill(settings, 'Text', 'Actions');
    await ui.clickLabel(settings, 'Numbered (1, 1.1, 1.1.1 …)');
    await ui.select(settings, 'Count in', 'upper-alpha');
    await ui.fill(settings, 'Number format', 'Part #:');
    await page.waitForFunction(
      () => (document.querySelector('iframe[title="Template preview"]') as HTMLIFrameElement | null)?.srcdoc.includes('Part A:\u00a0Actions'),
      { timeout: 5_000 },
    );
    await ui.click(page, 'Save');
    await ui.expectText('v3');
  });

  it('records exports in the audit log', async () => {
    await ui.goto(`/projects/${projectId}?tab=audit`);
    await ui.expectText('exported entry "WidgetTracker" as PDF with "BOSS"');
    await ui.expectText('created document template "Minutes"');
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});