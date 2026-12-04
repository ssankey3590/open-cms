// TypeScript types in a real browser: the Delivery tab offers them as a download.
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

describe('TypeScript types', () => {
  it('download from the Delivery tab', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    await ui.clickTab('Delivery');
    const card = await ui.card('TypeScript types');
    await ui.expectText('/v1/delivery/types -o src/opencms.ts');
    const link = await card.waitForSelector('::-p-xpath(.//a[normalize-space()="Download types"])');
    const href = await link!.evaluate(a => (a as HTMLAnchorElement).href);
    const text = await page.evaluate(async h => {
      const res = await fetch(h);
      return { status: res.status, disposition: res.headers.get('content-disposition'), body: await res.text() };
    }, href);
    expect(text.status).toBe(200);
    expect(text.disposition).toMatch(/^attachment; filename="[a-z0-9-]+-types\.ts"$/);
    expect(text.body).toContain("export type BossEntry = Entry<'boss', BossFields>;");
    expect(text.body).toContain("export type MeetingNotesEntry = Entry<'meeting_notes', MeetingNotesFields>;");
    expect(consoleErrors).toEqual([]);
  });
});
