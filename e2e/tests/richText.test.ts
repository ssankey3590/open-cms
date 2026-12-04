// Rich text in a real browser: the TipTap editor's toolbar, what gets stored, Markdown
// pasted into it, and the formatting in the document preview. Then text fields that hold
// Markdown: their preview in the form, and the formatting in the document.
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
let entryId: string;
type Node = { type: string; text?: string; content?: Node[]; marks?: { type: string; attrs?: { href: string } }[]; attrs?: { level?: number } };

describe('rich text', () => {
  it('is written with the editor toolbar', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    await ui.api(`/projects/${projectId}/content-types`, 'POST', {
      title: 'Article',
      schema: [{ uid: 'title', displayName: 'Title', type: 'text', required: true }, { uid: 'body', displayName: 'Body', type: 'rich_text' }],
    });
    entryId = (await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', { contentType: 'article', fields: { title: 'News' } })).id;
    await ui.goto(`/projects/${projectId}/entries/${entryId}`);

    const body = await page.waitForSelector('::-p-aria(Body)[role="textbox"]');
    await body!.click();
    await ui.click(page, 'H2');
    await page.keyboard.type('Intro');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Plain then ');
    await (await page.waitForSelector('::-p-aria(Bold)'))!.click();
    await page.keyboard.type('bold');
    await (await page.waitForSelector('::-p-aria(Bold)'))!.click();
    await page.keyboard.type(' and a link');
    // Select the word "link" and make it a link.
    await page.keyboard.down('Shift');
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft');
    await page.keyboard.up('Shift');
    await (await page.waitForSelector('::-p-aria(Link)'))!.click();
    await ui.fill(page, 'Link address', 'javascript:alert(1)');
    await ui.click(page, 'Apply');
    await ui.expectText('Start the address with https://, http:// or mailto:');
    await ui.fill(page, 'Link address', 'https://opencms.dev/');
    await ui.click(page, 'Apply');
    // The editor takes focus back, and then restores its selection, a moment later; keys
    // pressed before that would be undone by it.
    await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'textbox' && String(getSelection()) === 'link');
    await page.keyboard.press('End');
    // The browser moves the caret for End itself; ProseMirror picks that up from a
    // selectionchange event a moment later. An Enter before then would still see "link"
    // selected (and replace it). People never type that fast.
    await new Promise(r => setTimeout(r, 100));
    await page.keyboard.press('Enter');
    await (await page.waitForSelector('::-p-aria(Bulleted list)'))!.click();
    await page.keyboard.type('first point');

    // "All changes saved" is already showing from earlier saves, so wait for the last edit itself.
    for (let i = 0; i < 50; i++) {
      const saved = await ui.api<{ fields: { body: unknown } }>(`/projects/${projectId}/entries/${entryId}`);
      if (JSON.stringify(saved.fields.body).includes('first point')) break;
      await new Promise(r => setTimeout(r, 200));
    }
    await ui.expectText('All changes saved');
  });

  it('is stored as ProseMirror JSON', async () => {
    const entry = await ui.api<{ fields: { body: { content: Node[] } } }>(`/projects/${projectId}/entries/${entryId}`);
    const [heading, paragraph, list] = entry.fields.body.content;
    expect(heading).toMatchObject({ type: 'heading', attrs: { level: 2 }, content: [{ text: 'Intro' }] });
    expect(paragraph!.content).toEqual([
      { type: 'text', text: 'Plain then ' },
      { type: 'text', text: 'bold', marks: [{ type: 'bold' }] },
      { type: 'text', text: ' and a ' },
      { type: 'text', text: 'link', marks: [{ type: 'link', attrs: { href: 'https://opencms.dev/' } }] },
    ]);
    expect(list).toMatchObject({ type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ text: 'first point' }] }] }] });
  });

  it('keeps its formatting in the document', async () => {
    await page.reload();
    await ui.click(page, 'Preview');
    await page.waitForFunction(() => {
      const html = (document.querySelector('iframe[title="Document preview"]') as HTMLIFrameElement | null)?.srcdoc ?? '';
      return html.includes('<strong>bold</strong>') && html.includes('href="https://opencms.dev/"') && html.includes('<li><p>first point</p></li>');
    }, { timeout: 10_000 });
  });

  // Once the editor's code is loaded (React.lazy), it mounts in the same commit as the
  // entry editor. Making it editable then mustn't count as a change: the entry editor's
  // saver doesn't exist yet at that point, and a change then took the whole page down.
  it('opens another entry once the editor is loaded', async () => {
    await ui.api(`/projects/${projectId}/entries`, 'POST', {
      contentType: 'article',
      fields: { title: 'Second', body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Second body' }] }] } },
    });
    await page.waitForSelector('::-p-aria(Body)[role="textbox"]');
    // Without a page load, so the editor's code stays loaded.
    await ui.clickLink('Entries');
    await ui.clickLink('Second');
    const body = await page.waitForSelector('::-p-aria(Body)[role="textbox"]');
    expect(await body!.evaluate(el => el.textContent)).toBe('Second body');
    await ui.expectText('All changes saved');
  });

  it('turns Markdown pasted as plain text into formatting', async () => {
    const body = await page.waitForSelector('::-p-aria(Body)[role="textbox"]');
    await body!.click();
    await page.keyboard.press('End');
    await body!.evaluate(el => {
      const data = new DataTransfer();
      data.setData('text/plain', '## Pasted\n\nWith **bold** and [a link](https://opencms.dev/)');
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await page.waitForFunction(() => document.querySelector('.rich-editor h3')?.textContent === 'Pasted');
    const second = new URL(page.url()).pathname.split('/').pop()!;   // the entry the last test opened
    let saved: Node[] = [];
    for (let i = 0; i < 50 && !JSON.stringify(saved).includes('Pasted'); i++) {
      await new Promise(r => setTimeout(r, 200));
      saved = (await ui.api<{ fields: { body: { content: Node[] } } }>(`/projects/${projectId}/entries/${second}`)).fields.body.content;
    }
    expect(saved).toContainEqual({ type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: 'Pasted' }] });
    expect(saved).toContainEqual({ type: 'paragraph', content: [
      { type: 'text', text: 'With ' }, { type: 'text', text: 'bold', marks: [{ type: 'bold' }] }, { type: 'text', text: ' and ' },
      { type: 'text', text: 'a link', marks: [{ type: 'link', attrs: { href: 'https://opencms.dev/' } }] },
    ] });
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});

describe('Markdown text', () => {
  it('is previewed in the form as it is typed', async () => {
    await ui.api(`/projects/${projectId}/content-types`, 'POST', {
      title: 'Markdown brief',
      schema: [
        { uid: 'title', displayName: 'Title', type: 'text', required: true },
        { uid: 'summary', displayName: 'Summary', type: 'multiline', options: { markdown: true } },
      ],
    });
    const id = (await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', { contentType: 'markdown_brief', fields: { title: 'Kickoff' } })).id;
    await ui.goto(`/projects/${projectId}/entries/${id}`);
    await ui.fill(page, 'Summary', 'We **must** ship.');
    await ui.clickLabel(page, 'Preview Markdown for Summary');
    const preview = await page.waitForSelector('::-p-aria(Summary preview)');
    await page.waitForFunction(el => el?.innerHTML === '<p>We <strong>must</strong> ship.</p>', {}, preview);
    // It follows the typing (back in the field: the box has the focus).
    await (await ui.byLabel(page, 'Summary')).click();
    await page.keyboard.down('Control');
    await page.keyboard.press('End');
    await page.keyboard.up('Control');
    await page.keyboard.type('\n\n- Tea');
    await page.waitForFunction(el => el?.querySelector('ul li')?.textContent === 'Tea', {}, preview);
    await ui.expectText('All changes saved', 10_000);
    expect((await ui.api<{ fields: { summary: string } }>(`/projects/${projectId}/entries/${id}`)).fields.summary).toBe('We **must** ship.\n\n- Tea');
  });

  it('is printed formatted in the document', async () => {
    await ui.click(page, 'Preview');
    await page.waitForFunction(() => {
      const html = (document.querySelector('iframe[title="Document preview"]') as HTMLIFrameElement | null)?.srcdoc ?? '';
      return html.includes('<p>We <strong>must</strong> ship.</p>') && html.includes('<li><p>Tea</p></li>');
    }, { timeout: 10_000 });
    expect(consoleErrors).toEqual([]);
  });
});
