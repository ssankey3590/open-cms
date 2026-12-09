// Captions in a real browser: the caption boxes under an image field's picture and a diagram
// field's drawing (as wide as the picture, never narrower than an image's card), saved with the
// entry and printed under each picture in the document view. The diagram is drawn by the
// server's draw.io. admin@opencms.dev owns the Demo Project. The tests run in order and build on
// each other.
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

// A 1×1 PNG.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const FLOW = `<mxfile><diagram id="p1" name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
<mxCell id="s" value="Board" style="rounded=0;whiteSpace=wrap;html=1;" vertex="1" parent="1"><mxGeometry x="40" y="40" width="120" height="60" as="geometry"/></mxCell>
</root></mxGraphModel></diagram></mxfile>`;
// CAPTIONED_PICTURE_WIDTH in client/src/components/form/CaptionField.tsx: an image's card.
const CARD_WIDTH = 224;

type Entry = { version: number; fields: { photo?: unknown; flow?: { caption?: string } } };
let projectId: string;
let entryId: string;
let assetId: string;
const entry = () => ui.api<Entry>(`/projects/${projectId}/entries/${entryId}`);
const value = async (label: string) => (await ui.byLabel(page, label)).evaluate(el => (el as HTMLInputElement).value);
const width = async (label: string) => (await ui.byLabel(page, label)).evaluate(el => el.closest('.MuiTextField-root')!.getBoundingClientRect().width);

// Uploads a file as the Assets tab does: the raw bytes, with the app's security token.
const upload = (filename: string, base64: string) => page.evaluate(async (p, name, data) => {
  const token = /(?:^|; )csrf_token=([^;]+)/.exec(document.cookie)?.[1] ?? '';
  const body = Uint8Array.from(atob(data), c => c.charCodeAt(0));
  const res = await fetch(`/api/projects/${p}/assets`, { method: 'POST', headers: { 'Content-Type': 'image/png', 'X-Filename': name, 'X-CSRF-Token': token }, body });
  if (!res.ok) throw new Error(`upload: ${res.status} ${await res.text()}`);
  return (await res.json()).id as string;
}, projectId, filename, base64);

describe.skipIf(!inject('drawio'))('captions', () => {
  it('are typed under an image’s picture and a diagram’s drawing, and saved', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    await ui.api(`/projects/${projectId}/content-types`, 'POST', { title: 'Captioned page', schema: [
      { uid: 'title', displayName: 'Title', type: 'text', required: true },
      { uid: 'photo', displayName: 'Photo', type: 'asset', options: { kind: 'image' } },
      { uid: 'flow', displayName: 'Flow', type: 'diagram' },
    ] });
    assetId = await upload('caption-quay.png', PNG);
    entryId = (await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', {
      contentType: 'captioned_page', fields: { title: 'Pictures with words', photo: assetId, flow: { xml: FLOW } },
    })).id;

    await ui.goto(`/projects/${projectId}/entries/${entryId}`);
    await page.waitForSelector('img[alt="Flow (diagram)"]', { timeout: 20_000 });
    await ui.fill(page, 'Photo: caption', 'The quay at dawn');
    await ui.fill(page, 'Flow: caption', 'How boarding works');
    await ui.expectText('All changes saved', 10_000);

    expect((await entry()).fields).toMatchObject({ photo: { assetId, caption: 'The quay at dawn' }, flow: { caption: 'How boarding works' } });
    // The diagram's caption box is as wide as its picture, and never narrower than an image's card.
    const picture = await page.$eval('img[alt="Flow (diagram)"]', img => img.closest('.MuiPaper-root')!.getBoundingClientRect().width);
    expect(Math.abs(await width('Flow: caption') - Math.max(picture, CARD_WIDTH))).toBeLessThan(1);
    await ui.screenshot('captions-in-the-form');
  });

  it('are still there when the entry is opened again', async () => {
    await page.reload();
    await ui.expectText('Created by Demo Admin');
    expect(await value('Photo: caption')).toBe('The quay at dawn');
    expect(await value('Flow: caption')).toBe('How boarding works');
  });

  it('are printed under each picture in the document view', async () => {
    await ui.click(page, 'Document');
    await page.waitForFunction(() => {
      const frame = document.querySelector<HTMLIFrameElement>('iframe[title="Document editor"]');
      return frame?.contentDocument?.body?.innerHTML.includes('How boarding works');
    }, { timeout: 20_000 });
    const html = await ui.frameHtml('Document editor');
    expect(html).toMatch(/<figcaption[^>]*>The quay at dawn<\/figcaption>/);
    expect(html).toMatch(/<figcaption[^>]*>How boarding works<\/figcaption>/);
    await ui.click(page, 'Form');   // the view is the account's choice: put it back
    await page.waitForSelector('iframe[title="Document editor"]', { hidden: true });
  });

  it('cleans up for the other test files', async () => {
    await ui.api('/account/preferences', 'PATCH', { entryView: 'form' });   // even if the test above failed
    await ui.api(`/projects/${projectId}/entries/${entryId}`, 'DELETE');
    await ui.api(`/projects/${projectId}/trash/${entryId}`, 'DELETE');
    await ui.api(`/projects/${projectId}/content-types/captioned_page`, 'DELETE');
    await ui.api(`/projects/${projectId}/assets/${assetId}`, 'DELETE');
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});
