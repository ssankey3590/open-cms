// Phase 4 in a real browser: publish an entry, create a delivery token, read the
// published content through the Delivery API, receive a webhook, and unpublish.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Browser, Page } from 'puppeteer';
import { browserHelpers, launchBrowser } from '../browser';

let browser: Browser;
let page: Page;
let ui: ReturnType<typeof browserHelpers>;
const consoleErrors: string[] = [];

let receiver: Server;
let hookUrl: string;
const received: { event: string; body: string }[] = [];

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

  receiver = createServer((req, res) => {
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', () => { received.push({ event: String(req.headers['x-opencms-event']), body }); res.statusCode = 204; res.end(); });
  });
  await new Promise<void>(r => receiver.listen(0, '127.0.0.1', r));
  hookUrl = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/opencms`;
});

afterEach(async ({ task }) => {
  if (task.result?.state === 'fail') {
    const file = await ui.screenshot(task.name);
    console.error(`Screenshot of the failure: ${file}`);
  }
});

afterAll(async () => {
  await browser?.close();
  await new Promise<void>(r => receiver.close(() => r()));
});

let projectId: string;
let entryId: string;
let token: string;

// Reads the Delivery API from the page, with the token instead of the session cookie.
const deliver = (path: string) =>
  page.evaluate(async (p, t) => {
    const res = await fetch(`/v1/delivery${p}`, { headers: { Authorization: `Bearer ${t}` }, credentials: 'omit' });
    return { status: res.status, body: await res.json() };
  }, path, token);

describe('headless delivery', () => {
  it('publishes an entry to production', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    const entry = await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', {
      contentType: 'meeting_notes', fields: { title: 'Launch review', date: '2026-11-03', summary: 'Ready to ship.' },
    });
    entryId = entry.id;

    await ui.goto(`/projects/${projectId}/entries/${entryId}`);
    await ui.click(page, 'Publish');
    const dialog = await ui.dialog();
    await (await ui.byLabel(dialog, 'Production')).click();
    await ui.click(dialog, 'Publish version 1');
    await ui.expectText('Live in production (v1)');
  });

  it('creates a delivery token and reads the published entry with it', async () => {
    await ui.goto(`/projects/${projectId}?tab=delivery`);
    const tokens = await ui.card('Delivery & preview tokens');
    await ui.fill(tokens, 'Token name', 'Website');
    await ui.select(tokens, 'Environment', 'production');
    await ui.click(tokens, 'Create token');
    token = await (await page.waitForSelector('::-p-aria(New delivery token)'))!.evaluate(el => el.textContent!);
    expect(token).toMatch(/^gdt_/);

    const res = await deliver('/content-types/meeting_notes/entries');
    expect(res.status).toBe(200);
    expect(res.body.entries).toEqual([expect.objectContaining({ id: entryId, title: 'Launch review', fields: expect.objectContaining({ summary: 'Ready to ship.' }) })]);
    expect((await deliver('/content-types/meeting_notes/entries?where=' + encodeURIComponent('{"title":{"$contains":"nothing like it"}}'))).body.entries).toEqual([]);
  });

  it('sends webhooks to the URL given', async () => {
    const hooks = await ui.card('Webhooks');
    await ui.fill(hooks, 'Webhook name', 'Rebuild site');
    await ui.fill(hooks, 'URL', hookUrl);
    await ui.click(hooks, 'Add webhook');
    await ui.expectText('The signing secret for “Rebuild site”');

    await ui.click(await ui.card('Webhooks'), 'Send test');
    for (let i = 0; i < 50 && !received.some(r => r.event === 'ping'); i++) await new Promise(r => setTimeout(r, 200));
    expect(received.map(r => r.event)).toContain('ping');

    await ui.click(await ui.card('Webhooks'), 'Deliveries');
    await ui.expectText('succeeded');
  });

  it('unpublishes, and the Delivery API stops returning it', async () => {
    await ui.goto(`/projects/${projectId}/entries/${entryId}`);
    await ui.click(page, 'Publish');
    const dialog = await ui.dialog();
    await (await ui.byLabel(dialog, 'Production')).click();
    await ui.click(dialog, 'Unpublish');
    await page.waitForFunction(() => !document.body.innerText.includes('Live in production'));

    expect((await deliver('/content-types/meeting_notes/entries')).body.entries).toEqual([]);
    for (let i = 0; i < 50 && !received.some(r => r.event === 'entry.unpublished'); i++) await new Promise(r => setTimeout(r, 200));
    expect(JSON.parse(received.find(r => r.event === 'entry.unpublished')!.body).data).toMatchObject({ environment: 'production', entry: { id: entryId } });
  });

  it('records publishing in the audit log', async () => {
    await ui.goto(`/projects/${projectId}?tab=audit`);
    await ui.expectText('published entry "Launch review" (version 1) to production');
    await ui.expectText('created delivery token "Website" for production');
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});
