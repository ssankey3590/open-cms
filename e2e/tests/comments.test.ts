// Comments and @mentions in a real browser: the entry editor's Comments drawer starts a thread
// about a field and mentions someone with "Mention…", that person gets a notification whose link
// opens the drawer, and the thread is answered and resolved. Demo Admin owns the Demo Project and
// Demo User edits it. The tests run in order and build on each other.
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Browser, ElementHandle, Page } from 'puppeteer';
import { browserHelpers, launchBrowser, secondPerson } from '../browser';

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

const DRAWER = '[role="dialog"][aria-labelledby="comments-title"]';
const QUESTION = 'Is the summary final?';
let projectId: string;
let entryId: string;
type Comments = { open: number; total: number; threads: { resolved: boolean; fieldName: string | null; comments: { body: string }[] }[] };
const comments = () => ui.api<Comments>(`/projects/${projectId}/entries/${entryId}/comments`);
const thread = (scope: Page | ElementHandle) => scope.waitForSelector(`article[aria-label^="Thread: ${QUESTION}"]`, { timeout: 10_000 }) as Promise<ElementHandle>;

describe('comments', () => {
  it('starts a thread about a field, mentioning someone', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    entryId = (await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', {
      contentType: 'meeting_notes', fields: { title: 'Talk it over', date: '2026-12-08', summary: 'Nearly there.' },
    })).id;
    await ui.goto(`/projects/${projectId}/entries/${entryId}`);

    await ui.click(page, 'Comments');
    const drawer = await page.waitForSelector(DRAWER);
    await ui.fill(drawer!, 'New comment', `${QUESTION} `);
    await ui.click(drawer!, 'Mention…');
    await ui.menuItem('Demo User');
    expect(await (await ui.byLabel(drawer!, 'New comment')).evaluate(el => (el as HTMLTextAreaElement).value)).toBe(`${QUESTION} @Demo User `);
    await ui.select(drawer!, 'About', 'summary');
    await ui.click(drawer!, 'Comment');

    const t = await thread(drawer!);
    expect(await t.evaluate(el => (el as HTMLElement).innerText)).toContain('Summary');
    await page.waitForSelector('::-p-xpath(//button[normalize-space()="Comments (1)"])');   // open threads
    expect((await comments()).threads).toMatchObject([{ fieldName: 'Summary', resolved: false, comments: [{ body: `${QUESTION} @Demo User` }] }]);
  });

  it('tells the person mentioned, whose notification opens the comments', async () => {
    const editor = await secondPerson(browser, inject('baseUrl'), 'user@opencms.dev');
    const notes = await editor.ui.api<{ text: string; read: boolean }[]>('/notifications');
    expect(notes[0]).toMatchObject({ text: 'Demo Admin mentioned you in a comment on “Talk it over”', read: false });

    await editor.page.locator('header button[aria-label^="Notifications,"]').click();
    const popover = await editor.page.waitForSelector('[role="dialog"][aria-label="Notifications"]');
    await (await popover!.waitForSelector('::-p-xpath(.//a[contains(., "Talk it over")])'))!.click();
    await editor.page.waitForFunction(id => location.pathname.endsWith(`/entries/${id}`) && location.search.includes('comments=open'), {}, entryId);
    const drawer = await editor.page.waitForSelector(DRAWER);
    await thread(drawer!);

    // Demo User answers in the thread.
    const t = await thread(drawer!);
    await editor.ui.click(t, 'Reply');
    await editor.ui.fill(t, 'Reply', 'Yes, it is final.');
    await editor.ui.click(t, 'Reply');
    await editor.page.waitForFunction(() => document.body.innerText.includes('Yes, it is final.'));
    await editor.ui.api('/notifications/read', 'POST', { all: true });
    await editor.close();
  });

  it('resolves the thread, which then hides until resolved threads are shown', async () => {
    await page.reload();
    await ui.click(page, 'Comments');
    const drawer = await page.waitForSelector(DRAWER);
    const t = await thread(drawer!);
    expect(await t.evaluate(el => (el as HTMLElement).innerText)).toContain('Yes, it is final.');
    await ui.click(t, 'Resolve');
    await ui.expectText('Every thread is resolved.');
    expect(await comments()).toMatchObject({ open: 0, total: 1 });

    await ui.clickLabel(drawer!, 'Show resolved (1)');
    const resolved = await thread(drawer!);
    expect(await resolved.evaluate(el => (el as HTMLElement).innerText)).toContain('Resolved by Demo Admin');
    await ui.screenshot('entry-comments');
    await (await ui.byLabel(page, 'Close comments')).click();
    await page.waitForSelector(DRAWER, { hidden: true });
    expect(await ui.hasButton('Comments')).toBe(true);   // no open threads: no count
  });

  it('cleans up for the other test files', async () => {
    await ui.api(`/projects/${projectId}/entries/${entryId}`, 'DELETE');
    await ui.api(`/projects/${projectId}/trash/${entryId}`, 'DELETE');
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});
