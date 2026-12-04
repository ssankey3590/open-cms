// The team library in a real browser: a team admin saves a content type from one
// project and adds it to another project of the same team.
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
let teamId: string;
let otherId: string;

describe('the team library', () => {
  it('saves a content type from one project', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    teamId = (await ui.api<{ teamId: string }>(`/projects/${projectId}`)).teamId;
    await ui.api(`/projects/${projectId}/content-types`, 'POST', {
      title: 'Checklist',
      schema: [{ uid: 'title', displayName: 'Title', type: 'text', required: true }, { uid: 'done', displayName: 'Done', type: 'boolean' }],
    });
    await ui.goto(`/projects/${projectId}/content-types/checklist`);
    await ui.click(page, 'Save to team library');
    await ui.expectText('Saved to the team library (version 1).');
  });

  it('lists it on the team page', async () => {
    otherId = (await ui.api<{ id: string }>(`/teams/${teamId}/projects`, 'POST', { name: 'Second Project' })).id;
    await ui.goto(`/teams/${teamId}`);
    await ui.clickTab('Library');
    await ui.expectText('2 fields · 0 templates · 0 global fields · v1 from Demo Project');
  });

  it('adds it to another project of the team', async () => {
    await ui.goto(`/projects/${otherId}?tab=model`);
    const blueprints = await ui.card('Blueprints');
    await (await ui.byLabel(blueprints, 'Add Checklist to project')).click();
    await page.waitForFunction(() => location.pathname.endsWith('/content-types/checklist'));
    const ct = await ui.api<{ schema: { uid: string }[] }>(`/projects/${otherId}/content-types/checklist`);
    expect(ct.schema.map(f => f.uid)).toEqual(['title', 'done']);
    expect(consoleErrors).toEqual([]);
  });
});
