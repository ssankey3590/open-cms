// Images in documents and rich text, in a real browser: inserting an image in the rich
// text editor, the live document preview loading images, and a PDF export embedding them.
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Browser, Page } from 'puppeteer';
import { browserHelpers, launchBrowser } from '../browser';

let browser: Browser;
let page: Page;
let ui: ReturnType<typeof browserHelpers>;
const consoleErrors: string[] = [];
const assetResponses: { url: string; status: number }[] = [];

// Two small, different PNGs (identical images are stored once in a PDF), uploaded from the page.
const PNGS = {
  'cover-photo.png': 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWOQCiqTCipjgFAAF1YDiQ6c+s0AAAAASUVORK5CYII=',
  'inline-chart.png': 'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEElEQVQImWM4YKkNQQxwFgBIAgbZrD9gnwAAAABJRU5ErkJggg==',
};

beforeAll(async () => {
  browser = await launchBrowser();
  page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 1000 });
  page.on('pageerror', e => consoleErrors.push(String(e)));
  page.on('console', m => {
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) consoleErrors.push(m.text());
  });
  page.on('response', r => { if (r.url().includes('/v1/assets/')) assetResponses.push({ url: r.url(), status: r.status() }); });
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
let photoId: string;
let inlineId: string;

const upload = (name: keyof typeof PNGS) => page.evaluate(async (pid, data, filename) => {
  const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
  const token = /(?:^|; )csrf_token=([^;]+)/.exec(document.cookie)?.[1] ?? '';
  const res = await fetch(`/api/projects/${pid}/assets`, { method: 'POST', headers: { 'Content-Type': 'image/png', 'X-Filename': filename, 'X-CSRF-Token': token }, body: bytes });
  return (await res.json()).id as string;
}, projectId, PNGS[name], name);

describe('images in documents', () => {
  it('are inserted in rich text from the project\'s assets', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    photoId = await upload('cover-photo.png');
    inlineId = await upload('inline-chart.png');
    await ui.api(`/projects/${projectId}/content-types`, 'POST', {
      title: 'Report',
      schema: [
        { uid: 'title', displayName: 'Title', type: 'text', required: true },
        { uid: 'cover', displayName: 'Cover', type: 'asset', options: { kind: 'image' } },
        { uid: 'body', displayName: 'Body', type: 'rich_text' },
      ],
    });
    entryId = (await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', { contentType: 'report', fields: { title: 'Q3', cover: photoId } })).id;
    await ui.goto(`/projects/${projectId}/entries/${entryId}`);

    await (await page.waitForSelector('::-p-aria(Body)[role="textbox"]'))!.click();
    await page.keyboard.type('The chart:');
    await (await page.waitForSelector('::-p-aria(Image)'))!.click();
    await (await page.waitForSelector('[role="dialog"] ::-p-aria(inline-chart, inline-chart.png)'))!.click();
    await page.waitForSelector('.rich-editor img.rich-image');

    type Body = { content: { type: string; attrs?: object }[] } | null;
    let image: object | undefined;
    for (let i = 0; i < 50 && !image; i++) {
      const body = (await ui.api<{ fields: { body: Body } }>(`/projects/${projectId}/entries/${entryId}`)).fields.body;
      image = body?.content.find(n => n.type === 'image');
      if (!image) await new Promise(r => setTimeout(r, 200));
    }
    expect(image).toEqual({ type: 'image', attrs: { assetId: inlineId, alt: 'inline-chart' } });
  });

  it('show in the live preview, loaded through the signed links', async () => {
    await ui.click(page, 'Preview');
    await page.waitForFunction(() => {
      const html = (document.querySelector('iframe[title="Document preview"]') as HTMLIFrameElement | null)?.srcdoc ?? '';
      return (html.match(/<img src="[^"]+\/v1\/assets\//g) ?? []).length === 2;
    }, { timeout: 10_000 });
    for (let i = 0; i < 50 && assetResponses.length < 2; i++) await new Promise(r => setTimeout(r, 200));
    expect(assetResponses.map(r => r.status)).toEqual([200, 200]);
  });

  it('are embedded in the exported PDF', async () => {
    await ui.exportAs('Export PDF');
    await page.waitForSelector('::-p-xpath(//a[normalize-space()="Download PDF"])', { timeout: 30_000 });
    const href = await page.$eval('::-p-xpath(//a[normalize-space()="Download PDF"])', a => (a as HTMLAnchorElement).href);
    const imageObjects = await page.evaluate(async h => {
      const text = new TextDecoder('latin1').decode(await (await fetch(h)).arrayBuffer());
      return (text.match(/\/Subtype\s*\/Image/g) ?? []).length;
    }, href);
    expect(imageObjects).toBeGreaterThanOrEqual(2);
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});
