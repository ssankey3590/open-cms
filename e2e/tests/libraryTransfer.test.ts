// Moving a team library between installations in a real browser: exporting it to a
// file and importing that file through the preview.
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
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

let teamId: string;
let filePath: string;

describe('moving a team library between installations', () => {
  it('exports the library to a file', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    const projectId = new URL(page.url()).pathname.split('/')[2]!;
    teamId = (await ui.api<{ teamId: string }>(`/projects/${projectId}`)).teamId;
    await ui.api(`/projects/${projectId}/library`, 'POST', { kind: 'content_type', uid: 'meeting_notes' });
    // A section of the team's, and a flexible content type using the sections.
    await ui.api(`/teams/${teamId}/sections`, 'POST', { title: 'Checklist' });
    await ui.api(`/projects/${projectId}/content-types`, 'POST', { title: 'Inspection', schema: [
      { uid: 'title', displayName: 'Title', type: 'text', required: true },
      { uid: 'pages', displayName: 'Pages', type: 'blocks', library: true, blocks: [] },
    ] });

    await ui.goto(`/teams/${teamId}`);
    await ui.clickTab('Library');
    const href = await page.$eval('::-p-xpath(//a[normalize-space()="Export"])', a => (a as HTMLAnchorElement).href);
    const text = await page.evaluate(async h => (await fetch(h)).text(), href);
    expect(JSON.parse(text)).toMatchObject({ format: 'opencms-team-library', team: 'Demo Team' });
    filePath = path.join(await mkdtemp(path.join(os.tmpdir(), 'opencms-e2e-library-')), 'demo-library.json');
    await writeFile(filePath, text);
  });

  it('imports it after a preview', async () => {
    // As if on another installation: the item isn't in this library any more.
    const item = (await ui.api<{ id: string; uid: string }[]>(`/teams/${teamId}/library`)).find(i => i.uid === 'meeting_notes')!;
    expect(await page.evaluate(async u => (await fetch(u, { method: 'DELETE' })).status, `/api/teams/${teamId}/library/${item.id}`)).toBe(204);
    await ui.goto(`/teams/${teamId}`);
    await ui.clickTab('Library');

    const input = (await page.waitForSelector('input[type=file][aria-label="Library file to import"]')) as ElementHandle<HTMLInputElement>;
    await input.uploadFile(filePath);
    const dialog = await ui.dialog();
    await ui.expectText('Import from Demo Team');
    await ui.expectText('Meeting notes (content type meeting_notes): New');
    await ui.click(dialog, 'Import 1');
    await ui.expectText('Imported 1 item: 1 added, 0 replaced.');
    await ui.expectText('(imported from Demo Team');
  });

  it('imports the team’s sections too, confirming changes to existing pages first', async () => {
    // As if another installation had changed the "Checklist" section.
    const file = JSON.parse(await readFile(filePath, 'utf8'));
    expect(file.formatVersion).toBe(2);
    const checklist = file.items.find((i: { kind: string; uid: string }) => i.kind === 'section' && i.uid === 'checklist');
    checklist.fields.push({ uid: 'owner', displayName: 'Owner', type: 'text', required: true });
    await writeFile(filePath, JSON.stringify(file));

    const input = (await page.waitForSelector('input[type=file][aria-label="Library file to import"]')) as ElementHandle<HTMLInputElement>;
    await input.uploadFile(filePath);
    const dialog = await ui.dialog();
    await ui.expectText('Checklist (section checklist): Replaces the team’s copy, v1');
    await ui.expectText('Text (section text): Already the same');
    await ui.click(dialog, 'Import 1');
    await ui.expectText('These section changes could hide values on existing pages or make them invalid');
    await ui.expectText('Demo Project › Inspection › Pages › Checklist › Owner: Added as required');
    await ui.click(dialog, 'Import anyway');
    await ui.expectText('Imported 1 item: 0 added, 1 replaced.');
    expect((await ui.api<{ version: number; fields: { uid: string }[] }>(`/teams/${teamId}/sections/checklist`)).fields.map(f => f.uid)).toEqual(['title', 'body', 'owner']);
    expect(consoleErrors).toEqual([]);
  });
});
