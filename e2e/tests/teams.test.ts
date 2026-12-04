// Team members and roles on the team page, and deleting a team from its Settings tab: team
// owners only, after two confirmations (what will be deleted, then the team's slug typed in).
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Browser, Page } from 'puppeteer';
import { browserHelpers, launchBrowser } from '../browser';

let browser: Browser;
let page: Page;
let ui: ReturnType<typeof browserHelpers>;
let teamId = '';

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

// The option of an open MUI Autocomplete whose text contains `text`.
const option = (text: string) => page.waitForSelector(`::-p-xpath(//li[@role="option"][contains(normalize-space(), "${text}")])`);
const hasSettingsTab = async () => (await page.$('::-p-xpath(//button[@role="tab"][normalize-space()="Settings"])')) !== null;

// Picks a member's team role on the Members tab, then waits for the server to save it and
// the list to show it (not for the whole page to go quiet: any other request would hold that up).
async function setTeamRole(person: string, role: string) {
  const saved = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().includes(`/api/teams/${teamId}/members/`));
  const label = `Team role for ${person}`;
  await ui.select(await ui.card('Members'), label, role);
  expect((await saved).status()).toBe(200);
  const box = await ui.byLabel(await ui.card('Members'), label);
  await page.waitForFunction((el, value) => el.parentElement!.querySelector('input')!.value === value, { timeout: 5_000 }, box, role);
}

describe('team members and roles', () => {
  it('lists the team’s creator as its owner', async () => {
    await ui.login('admin@opencms.dev');
    const team = await ui.api<{ id: string }>('/teams', 'POST', { name: 'Doomed Team' });
    teamId = team.id;
    await ui.api(`/teams/${teamId}/projects`, 'POST', { name: 'Doomed Project' });
    await ui.goto(`/teams/${teamId}`);
    await ui.clickTab('Members');
    const members = await ui.card('Members');
    await ui.expectText('Demo Admin');
    expect(await ui.selectValue(members, 'Team role for Demo Admin')).toBe('team_owner');
  });

  it('adds people picked from the organization’s users', async () => {
    const members = await ui.card('Members');
    await ui.fill(members, 'Add a member', 'Demo U');
    await (await option('user@opencms.dev'))!.click();
    await ui.click(members, 'Add member');
    await page.waitForFunction(() => document.body.innerText.includes('user@opencms.dev'));
    expect(await ui.selectValue(members, 'Team role for Demo User')).toBe('member');

    // People already on the team aren't offered again.
    await ui.fill(members, 'Add a member', 'Demo');
    await ui.expectText('Everyone in the organization is on this team');
    await page.keyboard.press('Escape');

    await setTeamRole('Demo User', 'team_admin');
    await ui.logout();
  });

  it('leaves owners and deleting the team to team owners', async () => {
    await ui.login('user@opencms.dev');
    await ui.goto(`/teams/${teamId}`);
    await ui.expectText('Doomed Project');
    expect(await hasSettingsTab()).toBe(false);
    // Not even through the tab's address.
    await ui.goto(`/teams/${teamId}?tab=settings`);
    await ui.expectText('Doomed Project');
    expect(await ui.hasButton('Delete team')).toBe(false);

    // The owner's row is read only for a team admin, and the owner role can't be picked.
    await ui.clickTab('Members');
    const members = await ui.card('Members');
    await ui.expectText('Demo Admin');
    expect(await page.$('::-p-aria(Team role for Demo Admin)')).toBeNull();
    await (await ui.byLabel(members, 'Team role for Demo User')).click();
    const owner = await page.waitForSelector('li[role="option"][data-value="team_owner"]');
    expect(await owner!.evaluate(li => li.getAttribute('aria-disabled'))).toBe('true');
    await page.keyboard.press('Escape');
    await page.waitForSelector('[role="listbox"]', { hidden: true });
    await ui.logout();
  });
});

describe('deleting a team', () => {
  it('can be done by a team owner, after seeing what will be deleted and typing the slug', async () => {
    await ui.login('admin@opencms.dev');
    await ui.goto(`/teams/${teamId}`);
    await ui.clickTab('Members');
    await setTeamRole('Demo User', 'team_owner');
    await ui.logout();

    await ui.login('user@opencms.dev');
    await ui.goto(`/teams/${teamId}`);
    await ui.clickTab('Settings');
    await ui.click(page, 'Delete team');
    const first = await ui.dialog();
    await ui.expectText('Delete Doomed Team?');
    await ui.expectText('1 project: Doomed Project');
    await ui.click(first, 'Continue');

    await ui.expectText('Confirm team deletion');
    expect(await ui.isDisabled('Delete team permanently')).toBe(true);
    const second = await ui.dialog();
    await ui.fill(second, 'Team slug', 'doomed');
    expect(await ui.isDisabled('Delete team permanently')).toBe(true);
    await ui.fill(second, 'Team slug', 'doomed-team');
    await ui.click(second, 'Delete team permanently');

    await page.waitForFunction(() => location.pathname === '/');
    await ui.expectText('Your teams');
    expect(await page.evaluate(() => document.body.innerText.includes('Doomed Team'))).toBe(false);
    expect((await ui.api<{ id: string }[]>('/teams')).some(t => t.id === teamId)).toBe(false);
    await ui.logout();
  });
});
