// Diagram fields with the real draw.io: drawing in the bundled editor (in its sandboxed
// frame, with nothing fetched from anywhere else), importing and exporting a .drawio file, the
// document preview, and PDF and Word exports rendered by the server's draw.io.
// Diagrams in rich text: the toolbar's draw.io button, and each diagram's own buttons.
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Browser, ElementHandle, Frame, Page } from 'puppeteer';
import { browserHelpers, launchBrowser } from '../browser';

let browser: Browser;
let page: Page;
let ui: ReturnType<typeof browserHelpers>;
const consoleErrors: string[] = [];
const elsewhere: string[] = [];   // requests to anywhere but the app

beforeAll(async () => {
  browser = await launchBrowser();
  page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 1000 });
  page.on('pageerror', e => consoleErrors.push(String(e)));
  page.on('console', m => {
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) consoleErrors.push(m.text());
  });
  page.on('request', r => {
    if (!r.url().startsWith(inject('baseUrl')) && !/^(data|blob|about):/.test(r.url())) elsewhere.push(r.url());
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

const flowXml = (start: string) => `<mxfile><diagram id="p1" name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
<mxCell id="s" value="${start}" style="ellipse;whiteSpace=wrap;html=1;" vertex="1" parent="1"><mxGeometry x="40" y="40" width="120" height="60" as="geometry"/></mxCell>
<mxCell id="d" value="Approved?" style="rhombus;whiteSpace=wrap;html=1;" vertex="1" parent="1"><mxGeometry x="40" y="150" width="120" height="80" as="geometry"/></mxCell>
<mxCell id="e" style="edgeStyle=orthogonalEdgeStyle;html=1;" edge="1" parent="1" source="s" target="d"><mxGeometry relative="1" as="geometry"/></mxCell>
</root></mxGraphModel></diagram></mxfile>`;

let projectId = '';
let entryId = '';

// draw.io 33 renamed the Extras menu to Settings and switched labels to sentence case;
// matching both keeps the suite green across both 32.x and 33.x releases.
const SAVE_AND_EXIT = '//*[normalize-space()="Save & exit" or normalize-space()="Save & Exit"]';
const SETTINGS_MENU = '//*[contains(@class,"geMenubar")]//*[normalize-space()="Settings" or normalize-space()="Extras"]';
const EDIT_DIAGRAM_ITEM = '//*[contains(@class,"mxPopupMenu")]//*[starts-with(normalize-space(),"Edit diagram") or starts-with(normalize-space(),"Edit Diagram")]';

// The editor's frame, once draw.io has loaded in it.
async function editorFrame(): Promise<Frame> {
  const handle = await page.waitForSelector('iframe[title="draw.io editor"]', { timeout: 10_000 });
  const frame = (await handle!.contentFrame())!;
  await frame.waitForSelector(`::-p-xpath(${SAVE_AND_EXIT})`, { timeout: 30_000 });
  return frame;
}

const inFrame = (frame: Frame, xpathQuery: string) => frame.waitForSelector(`::-p-xpath(${xpathQuery})`, { timeout: 10_000 }) as Promise<ElementHandle>;

// Pastes the diagram's XML in draw.io's Settings (formerly Extras) → Edit diagram dialog, then saves and exits.
async function pasteAndSaveDiagram(frame: Frame, xml: string) {
  await (await inFrame(frame, SETTINGS_MENU)).click();
  await (await inFrame(frame, EDIT_DIAGRAM_ITEM)).click();
  const box = await inFrame(frame, '//textarea');
  await box.evaluate((t, x) => { (t as HTMLTextAreaElement).value = x; }, xml);
  await (await inFrame(frame, '//button[normalize-space()="Apply"]')).click();
  await (await inFrame(frame, SAVE_AND_EXIT)).click();
}

// The picture the form shows, once it has loaded.
const pictureSrc = () => page.waitForFunction(() => {
  const img = document.querySelector<HTMLImageElement>('img[alt="Process flow (diagram)"]');
  return img?.complete && img.naturalWidth > 0 ? img.src : false;
}, { timeout: 15_000 }).then(h => h.jsonValue() as Promise<string>);

describe.skipIf(!inject('drawio'))('diagram fields', () => {
  it('are drawn in the draw.io editor, which loads only from this app', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForSelector('[role=tab]');
    projectId = page.url().split('/projects/')[1]!.split(/[/?]/)[0]!;
    await ui.api(`/projects/${projectId}/content-types`, 'POST', {
      title: 'Process', schema: [
        { uid: 'title', displayName: 'Title', type: 'text', required: true },
        { uid: 'flow', displayName: 'Process flow', type: 'diagram' },
      ],
    });
    entryId = (await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', { contentType: 'process', fields: { title: 'Onboarding' } })).id;
    await ui.goto(`/projects/${projectId}/entries/${entryId}`);

    await ui.click(page, 'Draw diagram');
    const frame = await editorFrame();
    await pasteAndSaveDiagram(frame, flowXml('Start'));

    await page.waitForSelector('iframe[title="draw.io editor"]', { hidden: true, timeout: 15_000 });
    expect(await pictureSrc()).toMatch(new RegExp(`/v1/diagrams/${projectId}/[a-f0-9]{64}/`));
    await ui.expectText('All changes saved', 10_000);
    expect(elsewhere).toEqual([]);
  });

  it('open again with the saved diagram', async () => {
    await page.reload();
    await pictureSrc();
    await ui.click(page, 'Edit diagram');
    const frame = await editorFrame();
    await frame.waitForFunction(() => document.body.innerText.includes('Approved?'), { timeout: 15_000 });
    await (await inFrame(frame, '//*[normalize-space()="Exit"]')).click();
    await page.waitForSelector('iframe[title="draw.io editor"]', { hidden: true });
  });

  it('import from a .drawio file, and refuse other files', async () => {
    const before = await pictureSrc();
    const dir = await mkdtemp(path.join(os.tmpdir(), 'opencms-diagram-'));
    const good = path.join(dir, 'flow.drawio');
    const bad = path.join(dir, 'notes.xml');
    await writeFile(good, flowXml('Begin'));
    await writeFile(bad, '<notes>not a diagram</notes>');
    const input = (await page.waitForSelector('input[type=file][aria-label="Process flow: draw.io file"]')) as ElementHandle<HTMLInputElement>;

    await input.uploadFile(bad);
    await ui.expectText('notes.xml: This isn’t a draw.io diagram');
    await input.uploadFile(good);
    await page.waitForFunction(b => {
      const img = document.querySelector<HTMLImageElement>('img[alt="Process flow (diagram)"]');
      return img && img.src !== b && img.complete && img.naturalWidth > 0;
    }, { timeout: 15_000 }, before);
    await ui.expectText('All changes saved', 10_000);
  });

  it('export as a .drawio file, the diagram as saved', async () => {
    const file = await ui.download(() => ui.click(page, 'Export .drawio file'));
    expect(file.name).toBe('Process flow.drawio');
    expect(file.data.toString('utf8')).toBe(flowXml('Begin'));
  });

  it('show in the document preview, and print in PDF and Word', async () => {
    await ui.click(page, 'Preview');
    await page.waitForFunction(() => (document.querySelector('iframe[title="Document preview"]') as HTMLIFrameElement | null)?.srcdoc.includes('/v1/diagrams/'), { timeout: 10_000 });

    for (const format of ['pdf', 'docx'] as const) {
      const exp = await ui.api<{ id: string }>(`/projects/${projectId}/entries/${entryId}/exports`, 'POST', { format });
      let status = '';
      for (let i = 0; i < 60 && status !== 'done' && status !== 'failed'; i++) {
        status = (await ui.api<{ status: string }>(`/projects/${projectId}/exports/${exp.id}`)).status;
        if (status !== 'done') await new Promise(r => setTimeout(r, 500));
      }
      expect(status).toBe('done');
      // The PDF holds an image; the Word file a picture in word/media.
      const bytes = await page.evaluate(async (p, id) => {
        const res = await fetch(`/api/projects/${p}/exports/${id}/download`);
        return new TextDecoder('latin1').decode(new Uint8Array(await res.arrayBuffer()));
      }, projectId, exp.id);
      if (format === 'pdf') expect(bytes).toMatch(/\/Subtype\s*\/Image/);
      else expect(bytes).toContain('word/media/');
    }
    expect(elsewhere).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});

describe.skipIf(!inject('drawio'))('diagrams in rich text', () => {
  let articleId = '';
  type Doc = { content: { type: string; attrs?: { xml: string; id?: string } }[] };
  const savedBody = async () => (await ui.api<{ fields: { body: Doc | null } }>(`/projects/${projectId}/entries/${articleId}`)).fields.body;
  const pictures = () => page.$$eval('[aria-label="Notes"][role="textbox"] img[alt="Notes (diagram)"]', imgs =>
    imgs.map(i => ((i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0 ? (i as HTMLImageElement).src : '')));

  it('are drawn from the toolbar’s draw.io button, where the cursor is', async () => {
    await ui.api(`/projects/${projectId}/content-types`, 'POST', {
      title: 'Briefing', schema: [
        { uid: 'title', displayName: 'Title', type: 'text', required: true },
        { uid: 'body', displayName: 'Notes', type: 'rich_text' },
      ],
    });
    articleId = (await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', { contentType: 'briefing', fields: { title: 'Plan' } })).id;
    await ui.goto(`/projects/${projectId}/entries/${articleId}`);

    const body = await page.waitForSelector('::-p-aria(Notes)[role="textbox"]');
    await body!.click();
    await page.keyboard.type('Before the diagram');
    await (await page.waitForSelector('::-p-aria(Diagram \\(draw.io\\))'))!.click();
    await (await page.waitForSelector('::-p-xpath(//*[@role="menuitem"][normalize-space()="Draw a new diagram"])'))!.click();
    const frame = await editorFrame();
    await pasteAndSaveDiagram(frame, flowXml('Start'));
    await page.waitForSelector('iframe[title="draw.io editor"]', { hidden: true, timeout: 15_000 });

    await page.waitForFunction(() => document.querySelector<HTMLImageElement>('img[alt="Notes (diagram)"]')?.naturalWidth, { timeout: 15_000 });
    await ui.expectText('All changes saved', 10_000);
    const saved = await savedBody();
    // After the text, with a paragraph after it for the cursor. draw.io saves the XML its own way.
    expect(saved!.content.map(n => n.type)).toEqual(['paragraph', 'diagram', 'paragraph']);
    expect(saved!.content[1]!.attrs).toMatchObject({ xml: expect.stringContaining('value="Start"'), id: expect.stringMatching(/^[a-f0-9]{64}$/) });
  });

  it('are imported from a .drawio file, and edited, replaced, exported and removed with their own buttons', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'opencms-rich-diagram-'));
    const file = path.join(dir, 'begin.drawio');
    await writeFile(file, flowXml('Begin'));
    await writeFile(path.join(dir, 'notes.xml'), '<notes/>');
    const input = (await page.waitForSelector('input[type=file][aria-label="Notes: draw.io file"]')) as ElementHandle<HTMLInputElement>;
    await input.uploadFile(path.join(dir, 'notes.xml'));
    await ui.expectText('notes.xml: This isn’t a draw.io diagram');
    await input.uploadFile(file);
    await page.waitForFunction(() => document.querySelectorAll('img[alt="Notes (diagram)"]').length === 2, { timeout: 15_000 });
    await ui.expectText('All changes saved', 10_000);
    expect((await savedBody())!.content.filter(n => n.type === 'diagram').map(n => n.attrs!.xml)).toEqual([expect.stringContaining('value="Start"'), flowXml('Begin')]);

    // The first diagram opens in draw.io as saved.
    const [edit] = await page.$$('::-p-xpath(//button[normalize-space()="Edit diagram"])');
    await edit!.click();
    const frame = await editorFrame();
    await frame.waitForFunction(() => document.body.innerText.includes('Approved?'), { timeout: 15_000 });
    await (await inFrame(frame, '//*[normalize-space()="Exit"]')).click();
    await page.waitForSelector('iframe[title="draw.io editor"]', { hidden: true });

    // Replacing the second keeps its place; exporting gives its XML.
    const replace = (await page.$$('input[type=file][aria-label="Notes diagram: replacement draw.io file"]')) as ElementHandle<HTMLInputElement>[];
    await writeFile(file, flowXml('Again'));
    await replace[1]!.uploadFile(file);
    await page.waitForFunction(async () => {
      const res = await fetch(location.pathname.replace('/projects/', '/api/projects/'));
      return res.ok && (await res.text()).includes('Again');
    }, { timeout: 15_000 });
    const [, exportSecond] = await page.$$('::-p-xpath(//button[normalize-space()="Export .drawio file"])');
    const exported = await ui.download(() => exportSecond!.click());
    expect(exported.name).toBe('Notes diagram.drawio');
    expect(exported.data.toString('utf8')).toBe(flowXml('Again'));
    expect((await pictures()).every(Boolean)).toBe(true);

    const [remove] = await page.$$('::-p-xpath(//button[normalize-space()="Remove diagram"])');
    await remove!.click();
    await page.waitForFunction(() => document.querySelectorAll('img[alt="Notes (diagram)"]').length === 1);
    await ui.expectText('All changes saved', 10_000);
    expect((await savedBody())!.content.filter(n => n.type === 'diagram').map(n => n.attrs!.xml)).toEqual([flowXml('Again')]);
  });

  it('show in the document preview, and print in PDF', async () => {
    await ui.click(page, 'Preview');
    await page.waitForFunction(() => (document.querySelector('iframe[title="Document preview"]') as HTMLIFrameElement | null)?.srcdoc.includes('/v1/diagrams/'), { timeout: 10_000 });
    const exp = await ui.api<{ id: string }>(`/projects/${projectId}/entries/${articleId}/exports`, 'POST', { format: 'pdf' });
    let status = '';
    for (let i = 0; i < 60 && status !== 'done' && status !== 'failed'; i++) {
      status = (await ui.api<{ status: string }>(`/projects/${projectId}/exports/${exp.id}`)).status;
      if (status !== 'done') await new Promise(r => setTimeout(r, 500));
    }
    expect(status).toBe('done');
    const bytes = await page.evaluate(async (p, id) => {
      const res = await fetch(`/api/projects/${p}/exports/${id}/download`);
      return new TextDecoder('latin1').decode(new Uint8Array(await res.arrayBuffer()));
    }, projectId, exp.id);
    expect(bytes).toMatch(/\/Subtype\s*\/Image/);
    expect(elsewhere).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
