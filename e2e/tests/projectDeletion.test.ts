// Deleting a project from its Settings tab: owners only, after two confirmations (what will
// be deleted, then the project's slug typed in).
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Browser, Page } from 'puppeteer';
import { browserHelpers, launchBrowser } from '../browser';

let browser: Browser;
let page: Page;
let ui: ReturnType<typeof browserHelpers>;
let teamId = '';
let projectId = '';

beforeAll(async () => {
  browser = await launchBrowser();
  page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 1000 });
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

describe('deleting a project', () => {
  it('isn’t offered to project admins', async () => {
    await ui.login('admin@opencms.dev');
    teamId = (await ui.api<{ id: string }>('/teams', 'POST', { name: 'Project Deletion Team' })).id;
    projectId = (await ui.api<{ id: string }>(`/teams/${teamId}/projects`, 'POST', { name: 'Doomed Project' })).id;
    await ui.api(`/teams/${teamId}/projects`, 'POST', { name: 'Surviving Project' });
    const user = await ui.api<{ id: string }>('/users/lookup?email=user%40opencms.dev');
    await ui.api(`/teams/${teamId}/members`, 'POST', { userId: user.id });
    await ui.api(`/projects/${projectId}/members`, 'POST', { userId: user.id, role: 'admin' });
    await ui.logout();

    await ui.login('user@opencms.dev');
    await ui.goto(`/projects/${projectId}?tab=settings`);
    await ui.card('Project settings');
    expect(await ui.hasButton('Delete project')).toBe(false);
    await ui.logout();
  });

  it('is done by an owner, after seeing what will be deleted and typing the slug', async () => {
    await ui.login('admin@opencms.dev');
    await ui.goto(`/projects/${projectId}?tab=settings`);
    await ui.click(await ui.card('Delete project'), 'Delete project');
    const first = await ui.dialog();
    await ui.expectText('Delete Doomed Project?');
    await ui.expectText('3 environments');
    await ui.click(first, 'Continue');

    await ui.expectText('Confirm project deletion');
    expect(await ui.isDisabled('Delete project permanently')).toBe(true);
    const second = await ui.dialog();
    await ui.fill(second, 'Project slug', 'doomed');
    expect(await ui.isDisabled('Delete project permanently')).toBe(true);
    await ui.fill(second, 'Project slug', 'doomed-project');
    await ui.click(second, 'Delete project permanently');

    // Back on the team's page, without the project.
    await page.waitForFunction(id => location.pathname === `/teams/${id}`, {}, teamId);
    await ui.expectText('Surviving Project');
    expect(await page.evaluate(() => document.body.innerText.includes('Doomed Project'))).toBe(false);
    const projects = await ui.api<{ id: string }[]>(`/teams/${teamId}/projects`);
    expect(projects.some(p => p.id === projectId)).toBe(false);
    // Tidy up (the API answers 204, which ui.api can't read).
    expect(await page.evaluate(async id => (await fetch(`/api/teams/${id}`, {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: 'project-deletion-team' }),
    })).status, teamId)).toBe(204);
  });
});
