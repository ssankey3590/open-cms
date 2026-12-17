// Puppeteer helpers shared by the browser tests. Elements are found the way a user
// finds them: by accessible name (labels, aria-label) or visible text.
import { mkdir, mkdtemp, readFile, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer, { type Browser, type ElementHandle, type Page } from 'puppeteer';
import { rateLimitWait, waitSeconds } from './rateLimit';

export const ARTIFACTS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'artifacts');

type Scope = Page | ElementHandle;

const DIALOG = '[role="dialog"]';
// An MUI Select's open menu (other listboxes, like the reference picker's, aren't menus).
const MENU = '.MuiMenu-list[role="listbox"]';

// Chrome won't start its sandbox as root, which is how CI containers run; the
// tests only load this app, so they run without it there. A small /dev/shm (as in
// Docker) makes Chrome crash on big pages unless it writes elsewhere.
const LAUNCH_ARGS = ['--disable-dev-shm-usage', ...(process.getuid?.() === 0 ? ['--no-sandbox'] : [])];

export async function launchBrowser(): Promise<Browser> {
  try {
    return await puppeteer.launch({ headless: 'shell', args: LAUNCH_ARGS });
  } catch (err) {
    throw new Error(
      `Could not start headless Chrome. Install it once with:\n  npx puppeteer browsers install chrome-headless-shell\n\n${err}`,
      { cause: err },
    );
  }
}

// Content Security Policy violations in the app's own pages (not in frames, such as draw.io or
// a document preview, which have policies of their own). setup.ts fails the test that caused
// one: a violation means the app's CSP (server/src/http/securityHeaders.ts) blocks something
// the app needs.
export const cspViolations: string[] = [];

function watchCsp(page: Page) {
  // Registered before the tests' first navigation: CDP runs commands in order.
  void page.evaluateOnNewDocument(() => {
    if (window.top !== window) return;
    document.addEventListener('securitypolicyviolation', e => {
      console.error(`CSP violation: ${e.violatedDirective} blocked ${e.blockedURI || 'an inline script or style'} in ${e.sourceFile || location.pathname}`);
    });
  });
  page.on('console', m => {
    if (m.frame() === page.mainFrame() && (m.text().startsWith('CSP violation:') || m.text().includes('Content Security Policy'))) {
      cspViolations.push(m.text());
    }
  });
}

// Someone else at the same time: their own browser session (cookies apart from the first
// page's), signed in. Close it once the test is done with them.
export async function secondPerson(browser: Browser, baseUrl: string, email: string) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport({ width: 1400, height: 1000 });
  const ui = browserHelpers(page, baseUrl);
  await ui.login(email);
  return { page, ui, close: () => context.close() };
}

export function browserHelpers(page: Page, baseUrl: string) {
  const xpath = (q: string) => `::-p-xpath(${q})`;
  watchCsp(page);

  // Puppeteer selectors don't throw on a miss within the timeout; wrap them so a
  // failure says what the test was looking for.
  async function find(scope: Scope, selector: string, what: string, timeout = 5_000): Promise<ElementHandle> {
    const el = await scope.waitForSelector(selector, { timeout }).catch(() => null);
    if (!el) throw new Error(`Not found: ${what}`);
    return el as ElementHandle;
  }

  // Waits for a menu's popup to finish growing in: a click during that lands where an item
  // was a moment ago. A re-render can cancel the transition and start another, and a
  // canceled animation's `finished` rejects (AbortError), so wait on whatever is running
  // until nothing is.
  const settled = (el: ElementHandle) => el.evaluate(async node => {
    const paper = node.closest('.MuiPaper-root')!;
    for (let i = 0; i < 20; i++) {
      const running = paper.getAnimations();
      if (!running.length) return;
      await Promise.allSettled(running.map(a => a.finished));
    }
  });

  const helpers = {
    goto: (pathname: string) => page.goto(`${baseUrl}${pathname}`),

    // A Card (section) by the start of its heading, e.g. card('Field:').
    card: (title: string) =>
      find(page, xpath(`//section[header//h2[starts-with(normalize-space(), "${title}")]]`), `card "${title}"`),

    // The open dialog (MUI renders it in a portal at the end of the body): the topmost one,
    // the last in the page, when one opens over another (a version over the history drawer).
    dialog: async () => {
      await find(page, DIALOG, 'an open dialog');
      return (await page.$$(DIALOG)).at(-1)!;
    },

    // The entry editor's history drawer: opened by History at the top, closed by its ×.
    openHistory: async () => {
      await helpers.click(page, 'History');
      const drawer = await find(page, '[role="dialog"][aria-labelledby="history-title"]', 'the history drawer');
      await settled(drawer);   // slid in: a click before that can miss
      return drawer;
    },
    closeHistory: async () => {
      await (await find(page, 'button[aria-label="Close history"]', 'the Close history button')).click();
      await page.waitForSelector('[aria-labelledby="history-title"]', { hidden: true, timeout: 10_000 });
    },

    // Waits until no dialog is open (MUI removes it once its closing transition ends).
    dialogClosed: (timeout = 10_000) => page.waitForSelector(DIALOG, { hidden: true, timeout }),

    byLabel: (scope: Scope, label: string, timeout?: number) => find(scope, `::-p-aria(${label})`, `control labelled "${label}"`, timeout),

    // Clicks a control (a checkbox, an icon button) by its label once it's enabled: pages
    // turn controls off while a change saves, and a click then would silently do nothing.
    clickLabel: async (scope: Scope, label: string, timeout = 5_000) => {
      const el = await helpers.byLabel(scope, label, timeout);
      await page.waitForFunction(e => !(e as HTMLInputElement).disabled, { timeout }, el);
      await el.click();
    },

    // Waits for the button to be enabled: on a slow machine, a button that depends on data
    // still loading (e.g. "Restore this version") can be there but disabled, and clicking it
    // would silently do nothing.
    click: async (scope: Scope, buttonText: string) =>
      (await find(scope, xpath(`.//button[normalize-space()="${buttonText}"][not(@disabled)]`), `enabled button "${buttonText}"`)).click(),

    clickLink: async (text: string) => (await find(page, xpath(`//a[normalize-space()="${text}"]`), `link "${text}"`)).click(),

    clickTab: async (text: string) =>
      (await find(page, xpath(`//button[@role="tab"][normalize-space()="${text}"]`), `tab "${text}"`)).click(),

    // Replaces a field's value by typing, as a user would (React sees real input events).
    fill: async (scope: Scope, label: string, value: string) => {
      const el = await helpers.byLabel(scope, label);
      await el.click();
      await page.keyboard.down('Control');
      await page.keyboard.press('KeyA');
      await page.keyboard.up('Control');
      await page.keyboard.press('Backspace');
      if (value) await el.type(value);
    },

    // Sets an input's value the way a picker would (typing into a date input depends
    // on the browser's locale). React only sees changes made through the native setter.
    setValue: async (scope: Scope, label: string, value: string) => {
      await (await helpers.byLabel(scope, label)).evaluate((el, v) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
        setter.call(el, v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }, value);
    },

    // Drags one element onto the top ('before') or bottom ('after') half of another with
    // the browser's drag events: Puppeteer's mouse doesn't start an HTML drag. Each step
    // is its own round trip, so the page renders in between as it does for a person.
    drag: async (from: ElementHandle, to: ElementHandle, side: 'before' | 'after') => {
      const transfer = await page.evaluateHandle(() => new DataTransfer());
      const fire = (el: ElementHandle, type: string) => el.evaluate((target, dataTransfer, type, side) => {
        const box = target.getBoundingClientRect();
        const clientY = side === 'before' ? box.top + 2 : box.bottom - 2;
        target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer, clientX: box.left + 10, clientY }));
      }, transfer, type, side);
      await fire(from, 'dragstart');
      await fire(to, 'dragenter');
      await fire(to, 'dragover');
      await fire(to, 'drop');
      await fire(from, 'dragend');
    },

    // Picks an option of an MUI Select (a combobox that opens a listbox in a portal) by its value.
    select: async (scope: Scope, label: string, value: string) => {
      const box = await helpers.byLabel(scope, label);
      await box.click();
      const listbox = await find(page, MENU, `options of "${label}"`);
      await settled(listbox);
      const option = await find(listbox, `li[role="option"][data-value="${value}"]`, `option "${value}" of "${label}"`);
      await option.click();
      await page.waitForSelector(MENU, { hidden: true });
    },

    // The value of an MUI Select: the hidden input next to the combobox holds it.
    selectValue: async (scope: Scope, label: string) =>
      (await helpers.byLabel(scope, label)).evaluate(el => el.parentElement!.querySelector<HTMLInputElement>('input')!.value),

    // Waits until the page text contains `text`.
    expectText: async (text: string, timeout = 5_000) => {
      await page
        .waitForFunction(t => document.body.innerText.includes(t), { timeout }, text)
        .catch(() => { throw new Error(`Expected page to show "${text}"`); });
    },

    hasButton: async (text: string) => (await page.$(xpath(`//button[normalize-space()="${text}"]`))) !== null,

    isDisabled: async (text: string) =>
      (await find(page, xpath(`//button[normalize-space()="${text}"]`), `button "${text}"`)).evaluate(b => (b as HTMLButtonElement).disabled),

    // Signing in counts for the address, which the tests share with the skills' scripts: past
    // the API's requests a minute, it waits that out and signs in once more (rateLimit.ts).
    login: async (email: string, password = 'password123') => {
      await helpers.goto('/login');
      await helpers.fill(page, 'Email', email);
      await helpers.fill(page, 'Password', password);
      const [res] = await Promise.all([page.waitForResponse(r => r.url().endsWith('/api/auth/login')), helpers.click(page, 'Sign in')]);
      const wait = await rateLimitWait(res.status(), res.headers()['retry-after'], () => res.json());
      if (wait !== null) {
        await waitSeconds(wait);
        await helpers.click(page, 'Sign in');
      }
      await helpers.expectText('Your teams');
    },

    // Opens the menu under your name in the top bar and picks an item (Settings,
    // Access tokens, Sign out).
    accountMenu: async (item: string) => {
      await page.waitForSelector('#account-menu', { hidden: true });   // one still closing
      // A locator retries until the button is attached and still: each page has its own top
      // bar, so right after a navigation the button found a moment ago can be gone.
      await page.locator('header #account-button').setTimeout(5_000).click();
      const menu = await find(page, '#account-menu [role="menu"]', 'the account menu');
      await settled(menu);
      await (await find(menu, xpath(`.//*[@role="menuitem"][normalize-space()="${item}"]`), `menu item "${item}"`)).click();
    },

    // Picks an item of the menu a button just opened (the entries list's Actions), once it has
    // grown in, and waits for the menu to finish closing: until then it takes every click.
    menuItem: async (item: string) => {
      const menu = await find(page, '.MuiMenu-list[role="menu"]', 'an open menu');
      await settled(menu);
      await (await find(menu, xpath(`.//*[@role="menuitem"][normalize-space()="${item}"]`), `menu item "${item}"`)).click();
      await page.waitForSelector('.MuiMenu-list[role="menu"]', { hidden: true });
    },

    // Opens the entry editor's Export menu (in its top bar) and returns it.
    openExportMenu: async () => {
      await page.waitForSelector('#export-menu', { hidden: true });   // one still closing
      await (await find(page, '#export-button', 'the Export button')).click();
      const menu = await find(page, '#export-menu [role="menu"]', 'the Export menu');
      await settled(menu);
      return menu;
    },

    // Picks Export PDF, Export Word or Export Markdown in the entry's Export menu, then waits
    // for the menu to finish fading out: until it's gone its backdrop takes every click, so
    // a click right after a quick export (History) would do nothing.
    exportAs: async (item: 'Export PDF' | 'Export Word' | 'Export Markdown') => {
      const menu = await helpers.openExportMenu();
      await (await find(menu, xpath(`.//*[@role="menuitem"][starts-with(normalize-space(), "${item}")]`), `menu item "${item}"`)).click();
      await page.waitForSelector('#export-menu', { hidden: true });
    },

    // Signing out is a request; the app shows the login page once it's done. Without
    // waiting for that, a sign-in right after can race it and end up signed out.
    logout: async () => {
      await helpers.accountMenu('Sign out');
      await page.waitForFunction(() => location.pathname === '/login');
    },

    // Calls the API from the page, with the signed-in user's cookie and, as the app does, its
    // security token for a change (null for a 204).
    api: <T = unknown>(path: string, method = 'GET', body?: unknown) =>
      page.evaluate(async (p, m, b) => {
        const token = m === 'GET' ? undefined : /(?:^|; )csrf_token=([^;]+)/.exec(document.cookie)?.[1];
        const headers = { ...(b ? { 'Content-Type': 'application/json' } : {}), ...(token ? { 'X-CSRF-Token': token } : {}) };
        const res = await fetch(`/api${p}`, { method: m, headers, body: b ? JSON.stringify(b) : undefined });
        if (!res.ok) throw new Error(`${m} ${p}: ${res.status} ${await res.text()}`);
        return res.status === 204 ? null : res.json();
      }, path, method, body) as Promise<T>,

    // Runs `start` (a click that makes the browser save a file) and returns the file
    // the browser saved: its name and bytes.
    download: async (start: () => Promise<unknown>) => {
      const dir = await mkdtemp(path.join(os.tmpdir(), 'opencms-download-'));
      const session = await page.createCDPSession();
      // The setting lasts as long as the session that made it.
      await session.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
      try {
        await start();
        for (let i = 0; i < 100; i++) {
          const files = (await readdir(dir)).filter(f => !f.endsWith('.crdownload'));
          if (files.length) return { name: files[0]!, data: await readFile(path.join(dir, files[0]!)) };
          await new Promise(r => setTimeout(r, 100));
        }
        throw new Error('The browser saved no file');
      } finally {
        await session.detach();
      }
    },

    // Fetches a URL from the page (e.g. a download link): content type, size, first bytes.
    fetchFile: (href: string) =>
      page.evaluate(async h => {
        const res = await fetch(h);
        const bytes = new Uint8Array(await res.arrayBuffer());
        return { status: res.status, type: res.headers.get('content-type'), size: bytes.length, head: String.fromCharCode(...bytes.slice(0, 5)) };
      }, href),

    // The HTML inside an iframe (works for sandboxed frames, which run no scripts).
    frameHtml: async (title: string) => {
      const el = await find(page, `iframe[title="${title}"]`, `frame "${title}"`);
      return (await el.contentFrame())!.content();
    },

    screenshot: async (name: string) => {
      await mkdir(ARTIFACTS_DIR, { recursive: true });
      const file = path.join(ARTIFACTS_DIR, `${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`);
      await page.screenshot({ path: file, fullPage: true });
      return file;
    },
  };
  return helpers;
}
