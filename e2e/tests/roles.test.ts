// Restricting a role to content types in a real browser: the owner limits the Editor
// role on the Roles tab, and the editor finds other content types read only.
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

// The Roles tab is a large page (customRoles.test.ts), so its steps get longer.
const ROLES_PAGE_TIMEOUT = 15_000;

let projectId: string;
let bossEntry: string;

describe('restricting a role to content types', () => {
  it('limits the Editor role to Meeting notes on the Roles tab', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    bossEntry = (await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', { contentType: 'boss', fields: { project_title: 'Bridge works' } })).id;

    await ui.clickTab('Roles & permissions');
    const card = await ui.card('Content type restrictions');
    await ui.clickLabel(card, 'Editor: all content types', ROLES_PAGE_TIMEOUT);
    await page.waitForFunction(() => !document.querySelector<HTMLInputElement>('[aria-label="Editor: all content types"]')?.checked, { timeout: ROLES_PAGE_TIMEOUT });
    // Restricted to every content type there is; now untick BOSS.
    await ui.clickLabel(card, 'Editor: BOSS document', ROLES_PAGE_TIMEOUT);
    let scope: string[] | null = null;
    for (let i = 0; i < ROLES_PAGE_TIMEOUT / 100 && !(scope && !scope.includes('boss')); i++) {
      if (i) await new Promise(r => setTimeout(r, 100));
      const roles = await ui.api<{ roles: { role: string; contentTypes: string[] | null }[] }>(`/projects/${projectId}/roles`);
      scope = roles.roles.find(r => r.role === 'editor')!.contentTypes;
    }
    // Fails here, not in the next test, if the restriction didn't save.
    expect(scope).not.toBeNull();
    expect(scope).not.toContain('boss');
    expect(scope).toContain('meeting_notes');
    await ui.logout();
  });

  it('leaves the Editor read only on BOSS entries', async () => {
    await ui.login('user@opencms.dev');
    await ui.goto(`/projects/${projectId}?tab=overview`);
    await ui.expectText('Your role works with entries of these content types only');
    await ui.goto(`/projects/${projectId}/entries/${bossEntry}`);
    await ui.expectText('You can view this entry but not change it.');
    expect(await ui.hasButton('Submit for review')).toBe(false);
    expect(consoleErrors).toEqual([]);
    await ui.logout();
  });

  it('lifts the restriction again', async () => {
    await ui.login('admin@opencms.dev');
    await ui.goto(`/projects/${projectId}?tab=roles`);
    const card = await ui.card('Content type restrictions');
    await ui.clickLabel(card, 'Editor: all content types', ROLES_PAGE_TIMEOUT);
    for (let i = 0; i < ROLES_PAGE_TIMEOUT / 100; i++) {
      const roles = await ui.api<{ roles: { role: string; contentTypes: string[] | null }[] }>(`/projects/${projectId}/roles`);
      if (roles.roles.find(r => r.role === 'editor')!.contentTypes === null) return;
      await new Promise(r => setTimeout(r, 100));
    }
    throw new Error('The Editor role is still restricted');
  });
});
