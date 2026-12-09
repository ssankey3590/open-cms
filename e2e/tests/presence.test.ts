// Edit presence in a real browser, with two people in their own browser sessions on one entry:
// the one who opens it second sees the other's face and that they're editing, and the form
// waits for "Edit anyway" before it takes changes; the first, at their next heartbeat, sees the
// second viewing it. Demo User edits the Demo Project and Demo Admin owns it. The tests run in
// order and build on each other.
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Browser, Page } from 'puppeteer';
import { browserHelpers, launchBrowser, secondPerson } from '../browser';

let browser: Browser;
let page: Page;
let ui: ReturnType<typeof browserHelpers>;
const consoleErrors: string[] = [];
let editor: Awaited<ReturnType<typeof secondPerson>> | undefined;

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
  await editor?.close();
  await browser?.close();
});

// PRESENCE_LIMITS.heartbeatMs in shared/presence.ts: how often an open editor says it's there.
const HEARTBEAT_MS = 15_000;
const STATUS = '[role="status"][aria-label="Who else has this entry open"]';
type Presence = { people: { name: string; state: string; you: boolean }[] };
let projectId: string;
let entryId: string;
const statusText = (p: Page) => p.$eval(STATUS, el => (el as HTMLElement).innerText.replace(/\s+/g, ' ').trim());
const titleDisabled = async () => (await ui.byLabel(page, 'Title')).evaluate(el => (el as HTMLInputElement).disabled);

describe('edit presence', () => {
  it('shows who else is editing the entry, and waits before taking changes', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;

    // Demo User opens their entry and starts typing.
    editor = await secondPerson(browser, inject('baseUrl'), 'user@opencms.dev');
    entryId = (await editor.ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', {
      contentType: 'meeting_notes', fields: { title: 'Shared notes', date: '2026-12-08', summary: 'Two people at once.' },
    })).id;
    await editor.ui.goto(`/projects/${projectId}/entries/${entryId}`);
    await editor.ui.expectText('Created by Demo User');
    await editor.ui.fill(editor.page, 'Title', 'Shared notes, edited');
    await page.waitForFunction(async (p, e) => {
      const { people } = await (await fetch(`/api/projects/${p}/entries/${e}/presence`)).json();
      return people.some((x: Presence['people'][number]) => x.name === 'Demo User' && x.state === 'editing');
    }, { polling: 250, timeout: 10_000 }, projectId, entryId);

    // Demo Admin opens it too.
    await ui.goto(`/projects/${projectId}/entries/${entryId}`);
    await page.waitForFunction(s => document.querySelector(s)?.textContent?.includes('Demo User is editing'), { timeout: 10_000 }, STATUS);
    expect(await statusText(page)).toBe('DU Demo User is editing');
    await ui.expectText('Demo User is editing this entry right now. If you change it too, whoever saves second gets a conflict');
    expect(await titleDisabled()).toBe(true);
    await ui.screenshot('edit-presence-warning');
  });

  it('takes changes once “Edit anyway” is chosen, still warning', async () => {
    await ui.click(page, 'Edit anyway');
    await page.waitForFunction(el => !(el as HTMLInputElement).disabled, { timeout: 5_000 }, await ui.byLabel(page, 'Title'));
    expect(await ui.hasButton('Edit anyway')).toBe(false);
    await ui.expectText('Demo User is editing this entry right now.');
  });

  it('shows the other person viewing it, at their next heartbeat', async () => {
    await editor!.page.waitForFunction(
      s => document.querySelector(s)?.textContent?.includes('Demo Admin is viewing'),
      { timeout: HEARTBEAT_MS + 10_000 }, STATUS,
    );
    expect(await statusText(editor!.page)).toBe('DA Demo Admin is viewing');
    // Their own page never warns them about themselves, and someone only viewing blocks nothing.
    expect(await editor!.ui.hasButton('Edit anyway')).toBe(false);
  });

  it('forgets someone once they leave the entry', async () => {
    await editor!.ui.expectText('All changes saved', 10_000);
    await editor!.ui.goto('/');
    await page.waitForFunction(async (p, e) => {
      const { people } = await (await fetch(`/api/projects/${p}/entries/${e}/presence`)).json();
      return !people.some((x: Presence['people'][number]) => x.name === 'Demo User');
    }, { polling: 250, timeout: 10_000 }, projectId, entryId);
    await editor!.close();
    editor = undefined;
  });

  it('cleans up for the other test files', async () => {
    await ui.goto('/');   // leave the entry before it goes
    await ui.api(`/projects/${projectId}/entries/${entryId}`, 'DELETE');
    await ui.api(`/projects/${projectId}/trash/${entryId}`, 'DELETE');
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});
