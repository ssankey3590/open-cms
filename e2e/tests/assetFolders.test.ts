// Asset folders in a real browser: the Assets tab's New folder, moving a file into it from the
// file's details, showing one folder (or the files in none), renaming it, and deleting it once
// it's empty. admin@opencms.dev owns the Demo Project. The tests run in order and build on
// each other.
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
let pngPath: string;

// A 1×1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

beforeAll(async () => {
  browser = await launchBrowser();
  page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 1000 });
  page.on('pageerror', e => consoleErrors.push(String(e)));
  page.on('console', m => {
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) consoleErrors.push(m.text());
  });
  page.on('dialog', d => d.accept());   // "Delete the folder …?"
  ui = browserHelpers(page, inject('baseUrl'));
  pngPath = path.join(await mkdtemp(path.join(os.tmpdir(), 'opencms-e2e-folders-')), 'quay-photo.png');
  await writeFile(pngPath, PNG);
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

type Folders = { unfiled: number; items: { id: string; name: string; assets: number }[] };
let projectId: string;
let assetId: string;
let folderId: string;
const CARD = '::-p-aria(quay-photo, quay-photo.png)';
const folders = () => ui.api<Folders>(`/projects/${projectId}/asset-folders`);
const shown = (selector: string, on: boolean) => page.waitForSelector(selector, on ? { timeout: 10_000 } : { hidden: true, timeout: 10_000 });

// The file's details: picks its folder ('' for none) and closes them again.
async function moveTo(folder: string) {
  await (await page.waitForSelector(CARD))!.click();
  const dialog = await ui.dialog();
  await ui.select(dialog, 'Folder', folder);
  await page.waitForFunction(async (p, a, f) => {
    const asset = await (await fetch(`/api/projects/${p}/assets/${a}`)).json();
    return (asset.folderId ?? '') === f;
  }, { polling: 200, timeout: 10_000 }, projectId, assetId, folder);
  await ui.click(dialog, 'Close');
  await ui.dialogClosed();
}

describe('asset folders', () => {
  it('makes a folder from the Assets tab, which it then shows', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    await ui.clickTab('Assets');
    const input = (await page.waitForSelector('input[type=file][aria-label="Files to upload"]')) as ElementHandle<HTMLInputElement>;
    await input.uploadFile(pngPath);
    await shown(CARD, true);
    assetId = (await ui.api<{ items: { id: string; filename: string }[] }>(`/projects/${projectId}/assets?q=quay-photo`)).items[0]!.id;

    await ui.click(page, 'New folder');
    const dialog = await ui.dialog();
    await ui.fill(dialog, 'Folder name', 'Harbor shots');
    await ui.click(dialog, 'Save');
    await ui.dialogClosed();
    await ui.expectText('No files in this folder.');
    folderId = (await folders()).items.find(f => f.name === 'Harbor shots')!.id;
    expect(await ui.selectValue(page, 'Folder')).toBe(folderId);
  });

  it('moves a file into the folder from its details', async () => {
    await ui.select(page, 'Folder', '');   // all folders
    await moveTo(folderId);
    expect((await folders()).items.find(f => f.id === folderId)).toMatchObject({ assets: 1 });
  });

  it('shows the files of one folder, or those in none', async () => {
    await ui.select(page, 'Folder', folderId);
    await shown(CARD, true);
    await ui.select(page, 'Folder', 'none');
    await shown(CARD, false);
    await ui.select(page, 'Folder', folderId);
    await shown(CARD, true);
  });

  it('renames the folder shown', async () => {
    await ui.click(page, 'Rename folder');
    const dialog = await ui.dialog();
    await ui.fill(dialog, 'Folder name', 'Harbor photos');
    await ui.click(dialog, 'Save');
    await ui.dialogClosed();
    await ui.expectText('Harbor photos (1)');
    expect((await folders()).items.find(f => f.id === folderId)).toMatchObject({ name: 'Harbor photos' });
    await ui.screenshot('asset-folders');
  });

  it('deletes the folder only once it’s empty', async () => {
    await ui.click(page, 'Delete folder');
    await ui.expectText('Move or delete its 1 file first.');
    expect((await folders()).items.map(f => f.id)).toContain(folderId);

    await moveTo('');
    await ui.expectText('No files in this folder.');
    await ui.click(page, 'Delete folder');
    await page.waitForFunction(() => !document.body.innerText.includes('Harbor photos'), { timeout: 10_000 });
    expect((await folders()).items.map(f => f.id)).not.toContain(folderId);
    expect(await ui.selectValue(page, 'Folder')).toBe('');
  });

  it('cleans up for the other test files', async () => {
    await ui.api(`/projects/${projectId}/assets/${assetId}`, 'DELETE');
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});
