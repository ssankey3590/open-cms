// The color scheme setting in a real browser: chosen on the Settings page, saved with the
// account, applied on reload and in a browser that has never seen it.
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Browser, BrowserContext, Page } from 'puppeteer';
import { browserHelpers, launchBrowser } from '../browser';

let browser: Browser;
let page: Page;
let ui: ReturnType<typeof browserHelpers>;
const consoleErrors: string[] = [];

beforeAll(async () => {
  browser = await launchBrowser();
  page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 1000 });
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  page.on('pageerror', e => consoleErrors.push(String(e)));
  page.on('console', m => {
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) consoleErrors.push(m.text());
  });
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

// The scheme the page shows: the theme puts it on <html> as a class.
const scheme = (p: Page) => p.evaluate(() => (document.documentElement.classList.contains('dark') ? 'dark' : 'light'));
const waitForScheme = (p: Page, s: 'light' | 'dark') =>
  p.waitForFunction(want => document.documentElement.classList.contains(want), { timeout: 5_000 }, s);

describe('color scheme setting', () => {
  it('switches to dark on the Settings page and saves it with the account', async () => {
    await ui.login('user@opencms.dev');
    expect(await scheme(page)).toBe('light');

    await ui.accountMenu('Settings');
    await page.waitForFunction(() => location.pathname === '/account/settings');
    await (await ui.byLabel(page, 'Dark')).click();
    await waitForScheme(page, 'dark');
    await page.waitForFunction(async () => {
      const res = await fetch('/api/auth/me');
      return (await res.json()).user.preferences.colorScheme === 'dark';
    });
  });

  it('stays dark after a reload, from the first paint', async () => {
    await page.reload({ waitUntil: 'domcontentloaded' });
    // Set by index.html's script before the app has loaded.
    expect(await scheme(page)).toBe('dark');
    await ui.expectText('Color scheme');
    expect(await scheme(page)).toBe('dark');
  });

  it('follows the account to a browser that has never seen it', async () => {
    const context: BrowserContext = await browser.createBrowserContext();
    try {
      const other = await context.newPage();
      await other.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
      const otherUi = browserHelpers(other, inject('baseUrl'));
      await otherUi.goto('/login');
      expect(await scheme(other)).toBe('light');
      await otherUi.login('user@opencms.dev');
      await waitForScheme(other, 'dark');
    } finally {
      await context.close();
    }
  });

  it('can follow the device again', async () => {
    await (await ui.byLabel(page, 'Match my device')).click();
    await waitForScheme(page, 'light');
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
    await waitForScheme(page, 'dark');
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
    await waitForScheme(page, 'light');
    await page.waitForFunction(async () => {
      const res = await fetch('/api/auth/me');
      return (await res.json()).user.preferences.colorScheme === 'system';
    });
    expect(consoleErrors).toEqual([]);
  });
});

describe('requests from other websites', () => {
  it('the app sends its security token with changes; a request without it changes nothing', async () => {
    // Pages can read the token's cookie, never the sign-in cookie (HttpOnly).
    const cookies = await page.evaluate(() => document.cookie);
    expect(cookies).toMatch(/(^|; )csrf_token=[\w-]+/);
    expect(cookies).not.toMatch(/(^|; )token=/);

    // What a page on another website can make the browser send: the cookies, but no token.
    const refused = await page.evaluate(async () => {
      const res = await fetch('/api/account/preferences', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ colorScheme: 'dark' }),
      });
      return { status: res.status, body: await res.json() };
    });
    expect(refused).toMatchObject({ status: 403, body: { details: { code: 'csrf_failed' } } });
    const me = await ui.api<{ user: { preferences: { colorScheme: string } } }>('/auth/me');
    expect(me.user.preferences.colorScheme).toBe('system');
  });
});

describe("where you're signed in", () => {
  it('lists this browser and the others, and signs out of the others, then this one', async () => {
    // The browser of the test above is still signed in as the same person.
    await ui.goto('/account/settings');
    const card = await ui.card("Where you're signed in");
    await ui.expectText('This device');
    await ui.expectText('Chrome on Linux');
    const sessions = () => page.$$eval('[aria-label="Sessions"] li', items => items.length);
    expect(await sessions()).toBeGreaterThanOrEqual(2);

    page.once('dialog', d => void d.accept());
    await ui.click(card, 'Sign out of all other sessions');
    await page.waitForFunction(() => document.querySelectorAll('[aria-label="Sessions"] li').length === 1);
    expect((await ui.api<{ current: boolean }[]>('/account/sessions')).map(s => s.current)).toEqual([true]);

    await (await ui.byLabel(card, 'Sign out this device')).click();
    await page.waitForFunction(() => location.pathname === '/login');
    expect((await page.evaluate(() => fetch('/api/auth/me').then(r => r.status)))).toBe(401);
    expect(consoleErrors).toEqual([]);
  });
});

describe('passwords', () => {
  it('an org admin gives someone a temporary password under Users', async () => {
    await ui.login('admin@opencms.dev');
    await ui.api('/users', 'POST', { name: 'Pat Reset', email: 'pat.reset@example.com', password: 'F1rst-Password!' });
    await ui.goto('/admin/users');
    await (await ui.byLabel(page, 'Reset the password of Pat Reset')).click();
    const dialog = await ui.dialog();
    await ui.fill(dialog, 'Temporary password', 'short');
    await ui.expectText('Password must be at least 10 characters');
    expect(await ui.isDisabled('Reset password')).toBe(true);
    await ui.fill(dialog, 'Temporary password', 'Temp0rary-Pass!');
    await ui.click(dialog, 'Reset password');
    await ui.dialogClosed();
    const pat = (await ui.api<{ email: string; mustChangePassword: boolean }[]>('/users')).find(u => u.email === 'pat.reset@example.com');
    expect(pat?.mustChangePassword).toBe(true);
    await ui.logout();
  });

  it('asks for a new password after signing in with the temporary one, then lets the person in', async () => {
    await ui.goto('/login');
    await ui.fill(page, 'Email', 'pat.reset@example.com');
    await ui.fill(page, 'Password', 'Temp0rary-Pass!');
    await ui.click(page, 'Sign in');
    await ui.expectText('Choose a new password');
    expect(await page.evaluate(() => fetch('/api/teams').then(r => r.status))).toBe(403);

    await ui.fill(page, 'Temporary password', 'Temp0rary-Pass!');
    await ui.fill(page, 'New password', 'Ch0sen-Password!');
    await ui.fill(page, 'Confirm new password', 'Ch0sen-Passwrd!');
    await ui.expectText("The new passwords don't match.");
    await ui.fill(page, 'Confirm new password', 'Ch0sen-Password!');
    await ui.click(page, 'Save and continue');
    await ui.expectText('Your teams');
    expect((await ui.api<{ user: { mustChangePassword: boolean } }>('/auth/me')).user.mustChangePassword).toBe(false);
  });

  it('changes your own password on Settings', async () => {
    await ui.accountMenu('Settings');
    const card = await ui.card('Change password');
    await ui.fill(card, 'Current password', 'Ch0sen-Password!');
    await ui.fill(card, 'New password', 'Ch0sen-Again-2!');
    await ui.fill(card, 'Confirm new password', 'Ch0sen-Again-2!');
    await ui.click(card, 'Change password');
    await ui.expectText('Password changed.');
    await ui.logout();
    await ui.login('pat.reset@example.com', 'Ch0sen-Again-2!');
    expect(consoleErrors).toEqual([]);
  });
});
