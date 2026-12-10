// Block groups in a real browser: made under Content model with options of their own, used by
// two modular blocks fields of one content type (the group's options first, each field keeping
// its own), changed in a new version, reviewed and given to one field from the group's page
// ("Update selected fields"), and to the other from the builder ("Use version …").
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

type BlockType = { uid: string; displayName: string; fromGroup?: boolean };
type BlocksField = { uid: string; group?: { uid: string; version: number }; blocks: BlockType[] };
type ContentType = { version: number; schema: BlocksField[] };
type Group = { title: string; version: number; blocks: BlockType[] };

let projectId: string;

async function selectField(name: string) {
  const fields = await ui.card('Fields');
  await (await fields.waitForSelector(`::-p-xpath(.//button[span[1][normalize-space()="${name}"]])`))!.click();
}

// Polls until `check` holds: saves land a moment after the click.
async function until(check: () => Promise<boolean>, what: string) {
  for (let i = 0; i < 50; i++) {
    if (await check()) return;
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

const group = () => ui.api<Group>(`/projects/${projectId}/block-groups/page_blocks`);
const contentType = () => ui.api<ContentType>(`/projects/${projectId}/content-types/group_page`);
const field = (ct: ContentType, uid: string) => ct.schema.find(f => f.uid === uid)!;
const options = (f: BlocksField) => f.blocks.map(b => [b.displayName, !!b.fromGroup]);

describe('block groups', () => {
  it('are made under Content model, with block options of their own', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    await ui.clickTab('Content model');

    const groups = await ui.card('Block groups');
    await ui.fill(groups, 'New block group', 'Page blocks');
    await ui.click(groups, 'Create');
    await page.waitForFunction(() => location.pathname.endsWith('/block-groups/page_blocks'));

    // It starts with a Text option; add a Quote.
    await ui.click(await ui.card('Fields'), '+ Add block type');
    await ui.fill(await ui.card('Block type:'), 'Display name', 'Quote');
    await ui.click(page, 'Save');
    await until(async () => (await group()).version === 2, 'version 2 of the group');
    expect((await group()).blocks.map(b => b.displayName)).toEqual(['Text', 'Quote']);
    await ui.expectText('No field uses this group yet.');
  });

  it('are used by a content type’s blocks fields, which keep options of their own', async () => {
    const own = (uid: string, name: string) => ({ uid, displayName: name, type: 'group', fields: [{ uid: `${uid}_text`, displayName: `${name} text`, type: 'text' }] });
    await ui.api(`/projects/${projectId}/content-types`, 'POST', {
      title: 'Group page',
      schema: [
        { uid: 'title', displayName: 'Title', type: 'text', required: true },
        { uid: 'intro', displayName: 'Intro', type: 'blocks', blocks: [own('note', 'Note')] },
        { uid: 'details', displayName: 'Details', type: 'blocks', blocks: [own('aside', 'Aside')] },
      ],
    });
    await ui.goto(`/projects/${projectId}/content-types/group_page`);
    for (const name of ['Intro', 'Details']) {
      await selectField(name);
      await ui.select(page, 'Block group to use', 'page_blocks');
      await ui.click(page, 'Use a block group');
      await ui.expectText('Uses Page blocks, version 2');
    }
    await ui.click(page, 'Save');
    await until(async () => (await contentType()).version === 2, 'the content type to save');

    const ct = await contentType();
    expect(field(ct, 'intro').group).toEqual({ uid: 'page_blocks', version: 2 });
    expect(options(field(ct, 'intro'))).toEqual([['Text', true], ['Quote', true], ['Note', false]]);
    expect(options(field(ct, 'details'))).toEqual([['Text', true], ['Quote', true], ['Aside', false]]);

    await ui.goto(`/projects/${projectId}/block-groups/page_blocks`);
    const using = await ui.card('Fields using it');
    await ui.expectText('Every field using it has the latest version.');
    const rows = await using.$$eval('ul[aria-label="Fields using this group"] li', lis => lis.map(li => (li as HTMLElement).innerText.replace(/\s+/g, ' ')));
    expect(rows).toEqual(expect.arrayContaining([
      expect.stringMatching(/Group page › Intro version 2 · own options: Note/),
      expect.stringMatching(/Group page › Details version 2 · own options: Aside/),
    ]));
  });

  it('save a new version, reviewed and given to the fields picked from the group’s page', async () => {
    const current = await group();
    await ui.api(`/projects/${projectId}/block-groups/page_blocks`, 'PUT', {
      title: current.title, version: current.version,
      blocks: [...current.blocks, { uid: 'image', displayName: 'Image', type: 'group', fields: [{ uid: 'caption', displayName: 'Caption', type: 'text' }] }],
    });

    // The fields keep version 2 until they're updated.
    expect(field(await contentType(), 'intro').group).toEqual({ uid: 'page_blocks', version: 2 });
    await page.reload();
    await ui.expectText('Review and update to version 3');
    const review = await page.waitForSelector('section[aria-label="Group page"]');
    const changes = await review!.$$eval('ul li', lis => lis.map(li => (li as HTMLElement).innerText));
    expect(changes).toEqual(['Intro: Block type "Image" added', 'Details: Block type "Image" added']);

    // Only the Intro: untick the Details.
    await ui.clickLabel(page, 'Details (version 2)');
    await ui.click(await ui.card('Fields using it'), 'Update selected fields');
    await ui.expectText('(content type now v3) to version 3.');

    const ct = await contentType();
    expect(field(ct, 'intro').group).toEqual({ uid: 'page_blocks', version: 3 });
    expect(options(field(ct, 'intro'))).toEqual([['Text', true], ['Quote', true], ['Image', true], ['Note', false]]);
    expect(field(ct, 'details').group).toEqual({ uid: 'page_blocks', version: 2 });
    await ui.expectText('Details (version 2)');   // still offered for update
  });

  it('give a field the latest version from the builder with "Use version …"', async () => {
    await ui.goto(`/projects/${projectId}/content-types/group_page`);
    await selectField('Details');
    await ui.expectText('Version 3 is out');
    await ui.click(page, 'Use version 3');
    await ui.expectText('Uses Page blocks, version 3');
    await ui.click(page, 'Save');
    await until(async () => (await contentType()).version === 4, 'the content type to save');
    const details = field(await contentType(), 'details');
    expect(details.group).toEqual({ uid: 'page_blocks', version: 3 });
    expect(options(details)).toEqual([['Text', true], ['Quote', true], ['Image', true], ['Aside', false]]);

    // The test files share the database: leave Demo Project as it was.
    await ui.api(`/projects/${projectId}/content-types/group_page`, 'DELETE');
    expect(await ui.api(`/projects/${projectId}/block-groups/page_blocks`, 'DELETE')).toBeNull();
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});
