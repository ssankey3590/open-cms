// Content releases in a real browser: making a release in the entries tab's Releases view,
// adding entries from the entry editor and from the entries list's Actions menu, the
// per-entry check when it goes out (an incomplete entry stops it, and nothing goes), sending
// it out and reading the entries through the Delivery API, then scheduling another. Uses the
// seeded "Meeting notes" content type; admin@opencms.dev owns the Demo Project. The tests run
// in order and build on each other. They publish to the Demo Project's production, so they
// delete their entries for good at the end (delivery.test.ts expects to be the only one there).
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Browser, Page } from 'puppeteer';
import { browserHelpers, launchBrowser } from '../browser';

let browser: Browser;
let page: Page;
let ui: ReturnType<typeof browserHelpers>;
const consoleErrors: string[] = [];

let projectId: string;
const ids: Record<string, string> = {};
const releases: string[] = [];
let token: { id: string; token: string } | null = null;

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

// Leaves the Demo Project as it was for the other test files, even after a failure.
afterAll(async () => {
  const quietly = (p: Promise<unknown>) => p.catch(() => undefined);
  if (projectId) {
    for (const id of releases) await quietly(ui.api(`/projects/${projectId}/releases/${id}`, 'DELETE'));
    if (token) await quietly(ui.api(`/projects/${projectId}/tokens/${token.id}`, 'DELETE'));
    for (const id of Object.values(ids)) {
      await quietly(ui.api(`/projects/${projectId}/entries/${id}`, 'DELETE'));
      await quietly(ui.api(`/projects/${projectId}/trash/${id}`, 'DELETE'));
    }
  }
  await browser?.close();
});

type Entry = { id: string; version: number; published: { environment: string }[] };
const entry = (title: string) => ui.api<Entry>(`/projects/${projectId}/entries/${ids[title]}`);
const openRelease = (id: string) => ui.goto(`/projects/${projectId}?tab=entries&view=releases&release=${id}`);

// Reads the Delivery API from the page, with the token instead of the session cookie.
const deliver = (path: string) =>
  page.evaluate(async (p, t) => {
    const res = await fetch(`/v1/delivery${p}`, { headers: { Authorization: `Bearer ${t}` }, credentials: 'omit' });
    return { status: res.status, body: await res.json() };
  }, path, token!.token);

// Picks the release in the open "Add to release" dialog and adds the entry to it.
async function addToRelease(release: string) {
  const dialog = await ui.dialog();
  await ui.select(dialog, 'Release', release);
  await ui.click(dialog, 'Add');
  await ui.expectText('Added 1 entry to “Spring launch”.');
  await ui.click(dialog, 'Done');
  await ui.dialogClosed();
}

describe('content releases', () => {
  it('creates a release in the entries tab’s Releases view', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    // The offer has no summary, a required field: it can be saved, but not published.
    for (const [title, fields] of [['Spring page', { summary: 'All about spring.' }], ['Spring offer', {}]] as const) {
      ids[title] = (await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', {
        contentType: 'meeting_notes', fields: { title, date: '2026-12-01', ...fields },
      })).id;
    }

    await ui.goto(`/projects/${projectId}?tab=entries`);
    await ui.click(page, 'Releases');
    await ui.expectText('There are no releases yet.');
    await ui.click(page, 'New release');
    const dialog = await ui.dialog();
    await ui.fill(dialog, 'Name', 'Spring launch');
    await ui.select(dialog, 'Environment', 'production');
    await ui.click(dialog, 'Create');
    await ui.dialogClosed();
    await ui.expectText('No entries yet.');
    await page.waitForFunction(() => new URL(location.href).searchParams.has('release'));
    releases.push(new URL(page.url()).searchParams.get('release')!);
  });

  it('adds an entry from the entry editor', async () => {
    await ui.goto(`/projects/${projectId}/entries/${ids['Spring page']}`);
    await ui.expectText('Created by Demo Admin');
    await ui.click(page, 'Add to release…');
    await addToRelease(releases[0]!);
  });

  it('adds ticked entries from the entries list’s Actions menu', async () => {
    await ui.goto(`/projects/${projectId}?tab=entries`);
    await ui.fill(page, 'Search', 'Spring offer');
    await (await page.waitForSelector('input[aria-label="Select Spring offer"]'))!.click();
    await ui.click(page, 'Actions');
    await ui.menuItem('Add to release…');
    await addToRelease(releases[0]!);
  });

  it('checks every entry first: an incomplete one stops the release, and nothing goes', async () => {
    await openRelease(releases[0]!);
    const table = await page.waitForSelector('table[aria-label="Release entries"]');
    await page.waitForFunction(t => ['Spring page', 'Spring offer'].every(x => t.textContent!.includes(x)), {}, table!);
    await ui.expectText('2 to publish');

    await ui.click(page, 'Release now');
    const dialog = await ui.dialog();
    await ui.click(dialog, 'Release');
    const problems = await dialog.waitForSelector('table[aria-label="Release problems"]');
    const text = await problems!.evaluate(el => el.textContent!);
    expect(text).toContain('Spring offer');
    expect(text).toContain('Fill in the required fields');
    expect(text).not.toContain('Spring page');
    await ui.expectText('Nothing was released: 1 entry needs attention');
    await ui.click(dialog, 'Cancel');
    await ui.dialogClosed();
    expect((await entry('Spring page')).published).toEqual([]);
  });

  it('sends it out once the entry is complete, and the website reads both entries', async () => {
    const offer = await entry('Spring offer');
    await ui.api(`/projects/${projectId}/entries/${offer.id}`, 'PUT', {
      fields: { title: 'Spring offer', date: '2026-12-01', summary: 'Two for one.' }, version: offer.version,
    });
    await openRelease(releases[0]!);
    await ui.click(page, 'Release now');
    const dialog = await ui.dialog();
    await ui.click(dialog, 'Release');
    await ui.dialogClosed();
    await ui.expectText('Released ');
    expect(await ui.hasButton('Release now')).toBe(false);

    token = await ui.api<{ id: string; token: string }>(`/projects/${projectId}/tokens`, 'POST', { name: 'Release site', environment: 'production' });
    const res = await deliver('/content-types/meeting_notes/entries?where=' + encodeURIComponent('{"title":{"$contains":"Spring"}}'));
    expect(res.status).toBe(200);
    const delivered = res.body.entries as { title: string; fields: { summary?: string } }[];
    expect(delivered.map(e => e.title).sort()).toEqual(['Spring offer', 'Spring page']);
    expect(delivered.find(e => e.title === 'Spring offer')!.fields).toMatchObject({ summary: 'Two for one.' });
  });

  it('schedules another release, which the list shows as scheduled', async () => {
    const release = await ui.api<{ id: string }>(`/projects/${projectId}/releases`, 'POST', { name: 'Spring ends', environment: 'production' });
    releases.push(release.id);
    await ui.api(`/projects/${projectId}/releases/${release.id}/items`, 'POST', { entryIds: [ids['Spring offer']], action: 'unpublish' });

    await openRelease(release.id);
    await ui.expectText('1 to unpublish');
    await ui.click(page, 'Schedule…');
    const dialog = await ui.dialog();
    await ui.click(dialog, 'Schedule');   // the picker starts at the next hour
    await ui.dialogClosed();
    await ui.expectText('Scheduled for ');

    await ui.click(page, 'Back to releases');
    const list = await page.waitForSelector('table[aria-label="Releases"]');
    const row = (name: string) => list!.waitForSelector(`xpath/.//tr[.//button[normalize-space()="${name}"]]`);
    expect(await (await row('Spring ends'))!.evaluate(el => el.textContent)).toContain('Scheduled');
    expect(await (await row('Spring launch'))!.evaluate(el => el.textContent)).toContain('Released');
    // Not yet: it goes at the time it's scheduled for.
    expect((await entry('Spring offer')).published.map(p => p.environment)).toEqual(['production']);
    expect(consoleErrors).toEqual([]);
  });
});
