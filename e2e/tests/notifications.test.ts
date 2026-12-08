// Notifications in a real browser: an editor submits an entry for review, and the owner's bell
// shows the unread count, lists it, marks everything read and opens the entry; then the
// Settings page's Notifications card turns that kind off. user@opencms.dev (Demo User) edits
// and admin@opencms.dev (Demo Admin) owns the Demo Project. The tests run in order and build
// on each other.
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

const REVIEW_REQUESTS = 'An entry I may approve is submitted for review';
let projectId: string;
const entryIds: string[] = [];

// Demo User writes an entry and submits it for review, then Demo Admin signs in again.
async function submittedByTheEditor(title: string) {
  await ui.logout();
  await ui.login('user@opencms.dev');
  const entry = await ui.api<{ id: string; version: number }>(`/projects/${projectId}/entries`, 'POST', {
    contentType: 'meeting_notes', fields: { title, date: '2026-12-03', summary: 'Ready for a look.' },
  });
  entryIds.push(entry.id);
  await ui.api(`/projects/${projectId}/entries/${entry.id}/workflow`, 'POST', { to: 'in_review', version: entry.version });
  await ui.logout();
  await ui.login('admin@opencms.dev');
  return entry.id;
}

// Waits until the account's saved setting for review requests is `on` (each change saves at once).
const reviewRequestsOn = (on: boolean) => page.waitForFunction(async want => {
  const { user } = await (await fetch('/api/auth/me')).json();
  return user.preferences.notifications.review_requested === want;
}, { polling: 200 }, on);

const bell = (label: string) => page.waitForSelector(`header button[aria-label="${label}"]`);

describe('notifications', () => {
  it('shows the unread count on the bell', async () => {
    await ui.login('admin@opencms.dev');
    await ui.api('/notifications/read', 'POST', { all: true });   // what other test files left
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;

    await submittedByTheEditor('Budget review');
    const button = await bell('Notifications, 1 unread');
    expect(await button!.$eval('.MuiBadge-badge', b => b.textContent)).toBe('1');
  });

  it('lists notifications in the bell’s popover and marks them all as read', async () => {
    await page.locator('header button[aria-label="Notifications, 1 unread"]').click();
    const popover = await page.waitForSelector('[role="dialog"][aria-label="Notifications"]');
    await ui.expectText('Demo User submitted “Budget review” for review');
    await ui.click(popover!, 'Mark all as read');
    await bell('Notifications');
    expect(await ui.api('/notifications/count')).toEqual({ unread: 0 });
    expect(await ui.isDisabled('Mark all as read')).toBe(true);
  });

  it('opens what a notification is about', async () => {
    const popover = await page.waitForSelector('[role="dialog"][aria-label="Notifications"]');
    await (await popover!.waitForSelector('::-p-xpath(.//a[contains(., "Budget review")])'))!.click();
    await page.waitForFunction(id => location.pathname.endsWith(`/entries/${id}`), {}, entryIds[0]);
    await ui.expectText('Created by Demo User');
    await page.waitForSelector('[role="dialog"][aria-label="Notifications"]', { hidden: true });
  });

  it('turns a kind of notification off on the Settings page', async () => {
    await ui.accountMenu('Settings');
    await page.waitForFunction(() => location.pathname === '/account/settings');
    await ui.clickLabel(await ui.card('Notifications'), REVIEW_REQUESTS);
    await reviewRequestsOn(false);

    await submittedByTheEditor('Quiet update');
    await bell('Notifications');
    expect(await ui.api('/notifications/count')).toEqual({ unread: 0 });
  });

  it('turns it back on', async () => {
    await ui.accountMenu('Settings');
    const box = await ui.byLabel(await ui.card('Notifications'), REVIEW_REQUESTS);
    expect(await box.evaluate(i => (i as HTMLInputElement).checked)).toBe(false);
    await box.click();
    await reviewRequestsOn(true);
  });

  it('cleans up for the other test files', async () => {
    for (const id of entryIds) {
      await ui.api(`/projects/${projectId}/entries/${id}`, 'DELETE');
      await ui.api(`/projects/${projectId}/trash/${id}`, 'DELETE');
    }
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});
