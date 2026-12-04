// Assets in a real browser: uploading in the Assets tab, editing alt text, choosing an
// image in an entry, and loading it from the Delivery API's public URL.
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
  ui = browserHelpers(page, inject('baseUrl'));
  pngPath = path.join(await mkdtemp(path.join(os.tmpdir(), 'opencms-e2e-upload-')), 'company-logo.png');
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

let projectId: string;
let entryId: string;

describe('assets', () => {
  it('are uploaded and described in the Assets tab', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;

    await ui.clickTab('Assets');
    const input = (await page.waitForSelector('input[type=file][aria-label="Files to upload"]')) as ElementHandle<HTMLInputElement>;
    await input.uploadFile(pngPath);
    const card = await page.waitForSelector('::-p-aria(company-logo, company-logo.png)');
    await card!.click();

    const dialog = await ui.dialog();
    await ui.fill(dialog, 'Alt text (describes the image for people who can\'t see it)', 'The OpenCMS logo');
    await ui.click(dialog, 'Save');
    // Saved: Save turns off again once the form matches what's stored.
    await page.waitForFunction(() => [...document.querySelectorAll('[role="dialog"] button')].some(b => b.textContent === 'Save' && (b as HTMLButtonElement).disabled));
    await ui.click(dialog, 'Close');
  });

  it('are chosen for an entry\'s image field', async () => {
    await ui.api(`/projects/${projectId}/content-types`, 'POST', {
      title: 'Partner',
      schema: [{ uid: 'title', displayName: 'Title', type: 'text', required: true }, { uid: 'logo', displayName: 'Logo', type: 'asset', options: { kind: 'image' } }],
    });
    entryId = (await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', { contentType: 'partner', fields: { title: 'OpenCMS' } })).id;
    await ui.goto(`/projects/${projectId}/entries/${entryId}`);

    await ui.click(page, 'Choose image');
    await (await page.waitForSelector('[role="dialog"] ::-p-aria(company-logo, company-logo.png)'))!.click();
    await page.waitForSelector('::-p-aria(Remove company-logo)');
    for (let i = 0; i < 50; i++) {
      const saved = await ui.api<{ fields: { logo?: string } }>(`/projects/${projectId}/entries/${entryId}`);
      if (saved.fields.logo) break;
      await new Promise(r => setTimeout(r, 200));
    }
    await page.reload();
    await page.waitForSelector('::-p-aria(Remove company-logo)');
  });

  it('come with a public URL in the Delivery API', async () => {
    await ui.api(`/projects/${projectId}/entries/${entryId}/publish`, 'POST', { environments: ['production'], version: (await ui.api<{ version: number }>(`/projects/${projectId}/entries/${entryId}`)).version });
    const { token } = await ui.api<{ token: string }>(`/projects/${projectId}/tokens`, 'POST', { name: 'Partner site', environment: 'production' });
    const logo = await page.evaluate(async (pid, t) => {
      const res = await fetch('/v1/delivery/content-types/partner/entries', { headers: { Authorization: `Bearer ${t}` }, credentials: 'omit' });
      return (await res.json()).entries[0].fields.logo;
    }, projectId, token);
    expect(logo).toMatchObject({ alt: 'The OpenCMS logo', contentType: 'image/png', width: 1, height: 1 });

    const file = await page.evaluate(async url => {
      const res = await fetch(url, { credentials: 'omit' });
      return { status: res.status, type: res.headers.get('content-type') };
    }, logo.url);
    expect(file).toEqual({ status: 200, type: 'image/png' });
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});
