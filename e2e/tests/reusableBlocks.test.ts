// Reusable blocks in a real browser: made under Content model, offered in a content type's
// modular blocks field (its fields locked there), changed in a new version, and the content
// type updated to it, from the block's page ("Update selected", taking a removed field out of
// a template) and from the builder ("Use version …"). Deleting one in use is refused.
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
  page.on('dialog', d => d.accept());   // Delete's "Delete …? This can't be undone."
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

type BlockType = { uid: string; source?: { uid: string; version: number }; fields: { uid: string }[] };
type ContentType = { version: number; schema: { uid: string; blocks?: BlockType[] }[] };
type Template = { layout: { type: string; children?: { text?: string }[] }[] };

let projectId: string;
let entryId: string;
let templateId: string;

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

const contentType = () => ui.api<ContentType>(`/projects/${projectId}/content-types/reusable_page`);
const quoteBlock = (ct: ContentType) => ct.schema.find(f => f.uid === 'body')!.blocks!.find(b => b.uid === 'pull_quote')!;

describe('reusable blocks', () => {
  it('are made under Content model, with fields of their own', async () => {
    await ui.login('admin@opencms.dev');
    await ui.clickLink('Demo Project');
    await page.waitForFunction(() => location.pathname.startsWith('/projects/'));
    projectId = new URL(page.url()).pathname.split('/')[2]!;
    await ui.clickTab('Content model');

    const blocks = await ui.card('Reusable blocks');
    await ui.fill(blocks, 'New reusable block', 'Pull quote');
    await ui.click(blocks, 'Create');
    await ui.expectText('uid pull_quote');

    // It starts with one text field; add an Author.
    const fields = await ui.card('Fields');
    await ui.select(fields, 'Field type to add', 'text');
    await ui.click(fields, '+ Add field');
    await ui.fill(await ui.card('Field: Text'), 'Display name', 'Author');
    await ui.click(page, 'Save');
    await until(async () => (await ui.api<{ version: number }>(`/projects/${projectId}/reusable-blocks/pull_quote`)).version === 2, 'version 2 of the block');
    await ui.expectText('No content type uses this block yet.');
  });

  it('are offered in a content type’s blocks field, their fields locked there', async () => {
    await ui.api(`/projects/${projectId}/content-types`, 'POST', {
      title: 'Reusable page',
      schema: [
        { uid: 'title', displayName: 'Title', type: 'text', required: true },
        { uid: 'body', displayName: 'Body', type: 'blocks', blocks: [
          { uid: 'note', displayName: 'Note', type: 'group', fields: [{ uid: 'note_text', displayName: 'Note text', type: 'text' }] },
        ] },
      ],
    });
    await ui.goto(`/projects/${projectId}/content-types/reusable_page`);
    await ui.click(await ui.card('Fields'), '+ Add reusable block');
    await ui.expectText('Reusable block · v2');
    await ui.expectText('From the reusable block “Pull quote”, version 2.');

    // Its fields are shown, but change in the reusable block, not here.
    await selectField('Author');
    const settings = await ui.card('Field: Author');
    await ui.expectText('This field belongs to a reusable block: change it there');
    expect(await (await ui.byLabel(settings, 'Display name')).evaluate(i => (i as HTMLInputElement).disabled)).toBe(true);
    expect(await page.$('::-p-aria(Delete Author)')).toBeNull();
    expect(await page.$('::-p-aria(Delete Note text)')).not.toBeNull();   // the content type's own block type can change

    await ui.click(page, 'Save');
    await until(async () => (await contentType()).version === 2, 'the content type to save');
    expect(quoteBlock(await contentType())).toMatchObject({ source: { uid: 'pull_quote', version: 2 }, fields: [{ uid: 'text' }, { uid: 'author' }] });
  });

  it('save a new version, which shows what it would change in the content types on the older one', async () => {
    entryId = (await ui.api<{ id: string }>(`/projects/${projectId}/entries`, 'POST', { contentType: 'reusable_page', fields: {
      title: 'Quote page', body: [{ _block: 'pull_quote', text: 'Ship it', author: 'Ann' }],
    } })).id;
    const template = await ui.api<{ id: string; version: number; theme: unknown; page: unknown }>(`/projects/${projectId}/templates`, 'POST', { contentType: 'reusable_page', name: 'Quote kit' });
    templateId = template.id;
    await ui.api(`/projects/${projectId}/templates/${templateId}`, 'PUT', {
      name: 'Quote kit', version: template.version, theme: template.theme, page: template.page,
      layout: [
        { type: 'heading', level: 1, text: '{{title}}' },
        { type: 'repeat', path: 'body', alias: 'b', children: [{ type: 'text', text: '{{b.text}}' }, { type: 'text', text: '{{b.author}}' }] },
      ],
    });

    // Version 3: without the Author, with a Credit.
    await ui.goto(`/projects/${projectId}/reusable-blocks/pull_quote`);
    await (await page.waitForSelector('::-p-aria(Delete Author)'))!.click();
    const fields = await ui.card('Fields');
    await ui.select(fields, 'Field type to add', 'text');
    await ui.click(fields, '+ Add field');
    await ui.fill(await ui.card('Field: Text'), 'Display name', 'Credit');
    await ui.click(page, 'Save');
    await until(async () => (await ui.api<{ version: number }>(`/projects/${projectId}/reusable-blocks/pull_quote`)).version === 3, 'version 3 of the block');

    // The content type keeps version 2 until it's updated.
    expect(quoteBlock(await contentType()).source).toEqual({ uid: 'pull_quote', version: 2 });
    await ui.card('Content types using it');
    await ui.expectText('Body › Pull quote · version 2');
    await ui.expectText('Update to version 3');
    await ui.expectText('Reusable page (1 entry)');
    const changes = await page.$$eval('::-p-xpath(//section[header//h2[normalize-space()="Content types using it"]]//ul/li[strong])', lis => lis.map(li => (li as HTMLElement).innerText));
    expect(changes).toEqual(expect.arrayContaining([
      expect.stringMatching(/^Body › Pull quote › Author: .*May affect entries$/s),
      expect.stringMatching(/^Body › Pull quote › Credit: Added$/),
    ]));
  });

  it('update the content types picked, confirming changes and taking removed fields out of templates', async () => {
    await ui.click(await ui.card('Content types using it'), 'Update selected');
    const dialog = await ui.dialog();
    await ui.expectText('Confirm changes');
    await ui.expectText('Also remove these fields from the document templates');
    await ui.expectText('in "Quote kit" (1 entry has a value)');
    await ui.clickLabel(dialog, 'Also remove these fields from the document templates');
    await ui.click(dialog, 'Update anyway');
    await ui.dialogClosed();
    await ui.expectText('Updated Reusable page (now v3) to version 3.');
    await ui.expectText('Every content type using it has the latest version.');

    expect(quoteBlock(await contentType())).toMatchObject({ source: { uid: 'pull_quote', version: 3 }, fields: [{ uid: 'text' }, { uid: 'credit' }] });
    const kit = await ui.api<Template>(`/projects/${projectId}/templates/${templateId}`);
    expect(kit.layout[1]!.children).toEqual([expect.objectContaining({ text: '{{b.text}}' })]);
  });

  it('give a content type the latest version from its builder with "Use version …"', async () => {
    const block = await ui.api<{ title: string; version: number; fields: unknown[] }>(`/projects/${projectId}/reusable-blocks/pull_quote`);
    await ui.api(`/projects/${projectId}/reusable-blocks/pull_quote`, 'PUT', {
      title: block.title, version: block.version, fields: [...block.fields, { uid: 'source_url', displayName: 'Source link', type: 'text' }],
    });

    await ui.goto(`/projects/${projectId}/content-types/reusable_page`);
    await selectField('Pull quote');
    await ui.click(await ui.card('Block type:'), 'Use version 4');
    await ui.expectText('Source link');
    await ui.click(page, 'Save');
    await until(async () => (await contentType()).version === 4, 'the content type to save');
    expect(quoteBlock(await contentType())).toMatchObject({ source: { uid: 'pull_quote', version: 4 }, fields: [{ uid: 'text' }, { uid: 'credit' }, { uid: 'source_url' }] });
  });

  it('can’t be deleted while a content type uses it', async () => {
    await ui.goto(`/projects/${projectId}/reusable-blocks/pull_quote`);
    await ui.click(page, 'Delete');
    await ui.expectText('Used by Reusable page. Remove it from those content types first.');
    expect(new URL(page.url()).pathname).toBe(`/projects/${projectId}/reusable-blocks/pull_quote`);

    // The test files share the database: leave Demo Project as it was (its templates go with the content type).
    await ui.api(`/projects/${projectId}/entries/${entryId}`, 'DELETE');
    await ui.api(`/projects/${projectId}/trash/${entryId}`, 'DELETE');
    await ui.api(`/projects/${projectId}/content-types/reusable_page`, 'DELETE');
    expect(await ui.api(`/projects/${projectId}/reusable-blocks/pull_quote`, 'DELETE')).toBeNull();
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});
