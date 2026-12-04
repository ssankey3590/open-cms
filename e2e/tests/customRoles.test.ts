// Custom roles in a real browser: an owner adds a named role, sets its permissions,
// gives it to a member, and deletes it once nobody holds it.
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

let projectId: string;
let userName: string;
let userId: string;

// The Roles tab is a large page (some 300 checkboxes), so on a busy machine its steps get
// more time than the helpers' usual 5 s.
const ROLES_PAGE_TIMEOUT = 15_000;

const roles = () => ui.api<{ permissionsVersion: number; roles: { role: string; name: string; effective: string[]; members: number }[] }>(`/projects/${projectId}/roles`);
const until = async (check: () => Promise<boolean>) => {
  for (let i = 0; i < ROLES_PAGE_TIMEOUT / 100; i++) {
    if (await check()) return;
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('Timed out');
};

describe('custom roles', () => {
  it('lets an owner create a role and set its permissions', async () => {
    await ui.login('admin@genovatech.com');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    await ui.clickTab('Roles & permissions');

    const card = await ui.card('Custom roles');
    await ui.fill(card, 'New role', 'Legal Reviewer');
    await ui.select(card, 'Start from', 'editor');
    await ui.click(card, 'Create role');
    await ui.expectText('0 members', ROLES_PAGE_TIMEOUT);
    // Off while the new role saves: a click then would be lost.
    await ui.clickLabel(page, 'Legal Reviewer: Approve entries', ROLES_PAGE_TIMEOUT);
    await until(async () => !(await roles()).roles.find(r => r.name === 'Legal Reviewer')!.effective.includes('entries.approve'));

    // Quick clicks queue up: both save, neither is lost to the other's change.
    const version = (await roles()).permissionsVersion;
    for (const label of ['Legal Reviewer: Upload assets', 'Legal Reviewer: Delete any asset']) {
      await page.$eval(`[aria-label="${label}"]`, el => (el as HTMLInputElement).click());
    }
    await until(async () => (await roles()).permissionsVersion === version + 2);
    const effective = (await roles()).roles.find(r => r.name === 'Legal Reviewer')!.effective;
    expect(effective).not.toContain('assets.upload');
    expect(effective).not.toContain('assets.delete.any');
    expect(await page.evaluate(() => document.querySelector('[role="alert"]')?.textContent ?? '')).toBe('');
  });

  it('gives the role to a member, who then works with it', async () => {
    const member = (await ui.api<{ user: { id: string; name: string; email: string } }[]>(`/projects/${projectId}/members`)).find(m => m.user.email === 'user@genovatech.com')!;
    userName = member.user.name;
    userId = member.user.id;
    await ui.clickTab('Members');
    await ui.select(page, `Role for ${userName}`, 'custom:legal_reviewer');
    await until(async () => (await roles()).roles.find(r => r.name === 'Legal Reviewer')!.members === 1);
    await ui.logout();

    await ui.login('user@genovatech.com');
    await ui.goto(`/projects/${projectId}`);
    await ui.expectText('Legal Reviewer');
    const me = await ui.api<{ roleName: string; permissions: string[] }>(`/projects/${projectId}/me`);
    expect(me.roleName).toBe('Legal Reviewer');
    expect(me.permissions).not.toContain('entries.approve');
    await ui.logout();
  });

  it('can be deleted once nobody holds it', async () => {
    await ui.login('admin@genovatech.com');
    await ui.goto(`/projects/${projectId}?tab=roles`);
    expect(await (await ui.byLabel(page, 'Delete Legal Reviewer', ROLES_PAGE_TIMEOUT)).evaluate(b => (b as HTMLButtonElement).disabled)).toBe(true);

    // Back to the seed's role, so other tests see the usual editor.
    await ui.api(`/projects/${projectId}/members/${userId}`, 'PATCH', { role: 'editor' });
    await ui.goto(`/projects/${projectId}?tab=roles`);
    await ui.clickLabel(page, 'Delete Legal Reviewer', ROLES_PAGE_TIMEOUT);
    await until(async () => !(await roles()).roles.some(r => r.name === 'Legal Reviewer'));
    await ui.expectText('No custom roles yet.', ROLES_PAGE_TIMEOUT);
    expect(consoleErrors).toEqual([]);
  });
});
