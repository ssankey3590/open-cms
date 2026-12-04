// Word templates in a real browser: uploading the starter file as a template, and
// exporting an entry with it.
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Browser, ElementHandle, Page } from 'puppeteer';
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
let templatePath: string;

describe('Word templates', () => {
  it('uploads a Word template from the content model', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;

    // The starter file the app offers is a ready template.
    const starter = await page.evaluate(async url => {
      const res = await fetch(url);
      const bytes = new Uint8Array(await res.arrayBuffer());
      let s = '';
      bytes.forEach(b => { s += String.fromCharCode(b); });
      return btoa(s);
    }, `/api/projects/${projectId}/templates/starter?contentType=meeting_notes`);
    templatePath = path.join(await mkdtemp(path.join(os.tmpdir(), 'opencms-e2e-docx-')), 'Word minutes.docx');
    await writeFile(templatePath, Buffer.from(starter, 'base64'));

    await ui.clickTab('Content model');
    const card = await ui.card('Document templates');
    await ui.select(card, 'Template for', 'meeting_notes');
    const input = (await card.waitForSelector('input[type=file][accept=".docx"]')) as ElementHandle<HTMLInputElement>;
    await input.uploadFile(templatePath);
    await page.waitForFunction(() => /\/templates\/[0-9a-f]{24}$/.test(location.pathname));
    await ui.expectText('Word template');
    await ui.expectText('Word minutes.docx');
    await ui.expectText('Title: {{title}}');
  });

  it('exports an entry with it, as a Word file', async () => {
    const entry = await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', { contentType: 'meeting_notes', fields: { title: 'Kick-off' } });
    await ui.goto(`/projects/${projectId}/entries/${entry.id}`);
    await ui.click(page, 'Preview');
    await ui.select(page, 'Template', (await ui.api<{ id: string; name: string }[]>(`/projects/${projectId}/templates?contentType=meeting_notes`)).find(t => t.name === 'Word minutes')!.id);
    await ui.expectText('is a Word template');
    // The Export menu makes files from the template chosen: Word files only, from this one.
    const menu = await ui.openExportMenu();
    expect(await menu.$eval('::-p-xpath(.//*[@role="menuitem"][starts-with(normalize-space(), "Export PDF")])', el => el.getAttribute('aria-disabled'))).toBe('true');
    expect(await menu.evaluate(el => el.textContent)).toContain('From “Word minutes”');
    await page.keyboard.press('Escape');
    await ui.exportAs('Export Word');
    await page.waitForSelector('::-p-xpath(//a[normalize-space()="Download Word"])', { timeout: 30_000 });
    const href = await page.$eval('::-p-xpath(//a[normalize-space()="Download Word"])', a => (a as HTMLAnchorElement).href);
    const file = await ui.fetchFile(href);
    expect(file).toMatchObject({ status: 200, type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    expect(file.head.startsWith('PK\x03\x04')).toBe(true);   // a zip, as .docx files are
    expect(consoleErrors).toEqual([]);
  });
});
