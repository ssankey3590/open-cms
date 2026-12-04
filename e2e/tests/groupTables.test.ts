// Groups shown as tables in documents, in a real browser: the field setting in the content
// type builder, then the entry's document preview. The entry form stays a form.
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

async function tickPrintAsTable(field: string) {
  const fields = await ui.card('Fields');
  await (await fields.waitForSelector(`::-p-xpath(.//button[span[1][normalize-space()="${field}"]])`))!.click();
  await ui.clickLabel(await ui.card('Field:'), 'Show as a table in Word and PDF documents');
}

describe('groups shown as tables', () => {
  it('are set in the content type builder', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    await ui.api(`/projects/${projectId}/content-types`, 'POST', {
      title: 'Development plan',
      schema: [
        { uid: 'title', displayName: 'Title', type: 'text', required: true },
        { uid: 'revision_history', displayName: 'Revision history', type: 'group', multiple: true, fields: [
          { uid: 'revision', displayName: 'Revision', type: 'text' },
          { uid: 'summary', displayName: 'Summary', type: 'multiline' },
          { uid: 'flow', displayName: 'Flow', type: 'diagram' },
        ] },
        { uid: 'details', displayName: 'Document details', type: 'group', fields: [
          { uid: 'number', displayName: 'Document number', type: 'text' },
          { uid: 'owner', displayName: 'Owner', type: 'text' },
        ] },
      ],
    });

    await ui.goto(`/projects/${projectId}/content-types/development_plan`);
    await tickPrintAsTable('Revision history');
    await ui.expectText('a row for each item and a column for each field');
    await ui.expectText('Not in the table, since they don’t fit in a cell: Flow.');
    await tickPrintAsTable('Document details');
    await ui.expectText('fields’ names and values side by side');
    await ui.click(page, 'Save');
    await ui.expectText('v2');
  });

  it('print as tables in the document, while the entry stays a form', async () => {
    const entry = await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', { contentType: 'development_plan', fields: {
      title: 'Harbor SDP',
      revision_history: [{ revision: '1.0', summary: 'First issue' }, { revision: '1.1', summary: 'Added risks' }],
      details: { number: 'SDP-12', owner: 'Ada' },
    } });
    await ui.goto(`/projects/${projectId}/entries/${entry.id}`);
    // Still a form: an input per value.
    expect(await (await ui.byLabel(page, 'Document number')).evaluate(i => (i as HTMLInputElement).value)).toBe('SDP-12');

    await ui.click(page, 'Preview');
    await page.waitForFunction(() => {
      const html = (document.querySelector('iframe[title="Document preview"]') as HTMLIFrameElement | null)?.srcdoc ?? '';
      return html.includes('<thead><tr><th>Revision</th><th>Summary</th></tr></thead><tbody><tr><td>1.0</td><td>First issue</td></tr>')
        && html.includes('<table class="labels"><tbody><tr><th scope="row">Document number</th><td>SDP-12</td></tr>');
    }, { timeout: 5_000 });
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});
