// Phase 1 content model in a real browser, as the seeded users (see server/src/seed.ts):
// admin@opencms.dev owns Demo Project; user@opencms.dev is an editor there.
// The tests run in order and build on each other.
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
    // Expected failed requests (session check before login, refused saves) are logged
    // as resource errors; anything else (e.g. React warnings) is a real problem.
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) consoleErrors.push(m.text());
  });
  page.on('dialog', d => d.accept());   // window.confirm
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

async function openContentModel() {
  await ui.clickLink('Demo Project');
  await ui.clickTab('Content model');
  await ui.expectText('Global fields');
}

async function selectField(name: string) {
  const fields = await ui.card('Fields');
  const button = await fields.waitForSelector(`::-p-xpath(.//button[span[1][normalize-space()="${name}"]])`);
  await button!.click();
}

async function addField(type: string, inGroup = false) {
  const fields = await ui.card('Fields');
  if (!inGroup) await ui.select(fields, 'Field type to add', type);
  await ui.click(fields, inGroup ? '+ Add field to group' : '+ Add field');
}

describe('content model builder', () => {
  it('creates a global field', async () => {
    await ui.login('admin@opencms.dev');
    await openContentModel();

    const globalFields = await ui.card('Global fields');
    await ui.fill(globalFields, 'New global field', 'Address');
    await ui.click(globalFields, 'Create');
    await ui.expectText('uid address');

    await ui.fill(await ui.card('Field:'), 'Display name', 'Street');
    await addField('text');
    await ui.fill(await ui.card('Field: Text'), 'Display name', 'City');
    await ui.click(page, 'Save');
    await ui.expectText('v2');
  });

  it('builds a content type with constraints, groups and a global field', async () => {
    await ui.clickLink('Content model');
    const contentTypes = await ui.card('Content types');
    await ui.fill(contentTypes, 'New content type', 'Project Brief');
    await ui.click(contentTypes, 'Create');
    await ui.expectText('uid project_brief');

    await addField('number');
    let settings = await ui.card('Field: Number');
    await ui.fill(settings, 'Display name', 'Budget');
    // Clearing then retyping the name keeps the uid in step with it.
    expect(await (await ui.byLabel(settings, 'UID')).evaluate(i => (i as HTMLInputElement).value)).toBe('budget');
    await ui.fill(settings, 'Minimum', '0');
    await (await ui.byLabel(settings, 'Whole numbers only')).click();

    await addField('select');
    settings = await ui.card('Field: Choice');
    await ui.fill(settings, 'Display name', 'Phase');
    await ui.fill(settings, 'Choice 1 label', 'Planning');
    await ui.click(settings, '+ Add choice');
    await ui.fill(settings, 'Choice 2 label', 'Build');

    await addField('group');
    settings = await ui.card('Field: Group');
    await ui.fill(settings, 'Display name', 'Contacts');
    await (await ui.byLabel(settings, 'Multiple items')).click();
    await selectField('Text');
    settings = await ui.card('Field: Text');
    await ui.fill(settings, 'Display name', 'Name');
    await (await ui.byLabel(settings, 'Required')).click();
    await addField('text', true);
    settings = await ui.card('Field: Text');
    await ui.fill(settings, 'Display name', 'Email');
    await ui.select(settings, 'Format', 'email');

    await addField('global_field');
    await ui.expectText('Global field');

    await ui.click(page, 'Save');
    await ui.expectText('v2');
  });

  it('blocks saving while a new uid collides, and lets the user fix it', async () => {
    // Quoted: the label has parentheses and an apostrophe.
    const titleFieldSetting = () => ui.selectValue(page, `"Title field (the entry's display name)"`);

    await addField('text');
    const settings = await ui.card('Field: Text');
    await ui.fill(settings, 'UID', 'title');
    await ui.expectText('Another field here already uses "title"');
    expect(await ui.isDisabled('Save')).toBe(true);

    // The colliding uid stays editable (it isn't the saved Title field), and fixing
    // it doesn't move the content type's title field.
    await ui.fill(settings, 'UID', 'notes');
    expect(await ui.isDisabled('Save')).toBe(false);
    expect(await titleFieldSetting()).toBe('title');

    // A Regex format needs a pattern RE2 can run.
    await ui.select(settings, 'Format', 'regex');
    await ui.expectText('Enter a pattern');
    expect(await ui.isDisabled('Save')).toBe(true);
    await ui.fill(settings, 'Pattern', '(a)\\1');
    await ui.expectText('Backreferences (\\1, \\2 …) aren’t supported');
    await ui.fill(settings, 'Pattern', '[A-Z]{3}-\\d{4}');
    await ui.fill(settings, "Message when it doesn't match", 'Use the form ABC-1234');
    expect(await ui.isDisabled('Save')).toBe(false);
    await ui.click(page, 'Discard');
  });

  it('reorders fields with "Place after" and by dragging', async () => {
    // The top-level rows of the field list, and their field names.
    const rows = async () => (await ui.card('Fields')).$$('::-p-xpath((.//ul)[1]/li/div[1])');
    const order = async () => Promise.all((await rows()).map(r => r.evaluate(el => el.querySelector('button > span')!.textContent!)));

    const before = await order();
    await selectField('Budget');
    // Its choices are "<list>|<after>": `|2` is after the third top-level field.
    await ui.select(await ui.card('Field: Budget'), 'Place after', `|${before.indexOf('Phase')}`);
    const expected = before.filter(n => n !== 'Budget');
    expected.splice(expected.indexOf('Phase') + 1, 0, 'Budget');
    expect(await order()).toEqual(expected);

    const current = await rows();
    await ui.drag(current[expected.indexOf('Contacts')]!, current[0]!, 'before');
    expect(await order()).toEqual(['Contacts', ...expected.filter(n => n !== 'Contacts')]);
    await ui.card('Field: Contacts');   // the moved field is selected
    await ui.click(page, 'Discard');
  });

  it('moves fields into a group with "Place after" or by dragging, and out by dragging', async () => {
    const fields = await ui.card('Fields');
    const topRows = () => fields.$$('::-p-xpath((.//ul)[1]/li/div[1])');
    const contactsRows = () => fields.$$('::-p-xpath((.//ul)[1]/li[div[1]//button/span[1][normalize-space()="Contacts"]]//ul/li/div[1])');
    const names = async (rows: Promise<import('puppeteer').ElementHandle[]>) =>
      Promise.all((await rows).map(r => r.evaluate(el => el.querySelector('button > span')!.textContent!)));
    const top = await names(topRows());
    expect(await names(contactsRows())).toEqual(['Name', 'Email']);

    // "Place after" lists the group's fields: Phase goes in after Name.
    await selectField('Phase');
    // `<group's index>|0`: in the group, after its first field.
    await ui.select(await ui.card('Field: Phase'), 'Place after', `${top.indexOf('Contacts')}|0`);
    expect(await names(contactsRows())).toEqual(['Name', 'Phase', 'Email']);
    expect(await names(topRows())).toEqual(top.filter(n => n !== 'Phase'));
    await ui.card('Field: Phase');   // still selected, in its new place

    // Dragged onto a field of the group: in it goes.
    await ui.drag((await topRows())[(await names(topRows())).indexOf('Budget')]!, (await contactsRows())[2]!, 'after');
    expect(await names(contactsRows())).toEqual(['Name', 'Phase', 'Email', 'Budget']);

    // And out again, before the first top-level field.
    await ui.drag((await contactsRows())[1]!, (await topRows())[0]!, 'before');
    expect((await names(topRows()))[0]).toBe('Phase');
    expect(await names(contactsRows())).toEqual(['Name', 'Email', 'Budget']);

    // The arrows only move a field among its siblings: past the group, not into it.
    const now = await names(topRows());
    const above = now[now.indexOf('Contacts') - 1]!;
    await (await page.waitForSelector(`::-p-aria(Move ${above} down)`))!.click();
    const after = await names(topRows());
    expect(after.indexOf(above)).toBe(after.indexOf('Contacts') + 1);
    expect(await names(contactsRows())).toEqual(['Name', 'Email', 'Budget']);
    await ui.click(page, 'Discard');
  });

  it('copies and pastes fields, within a content type and into a global field', async () => {
    const builder = page.url();
    const projectId = new URL(builder).pathname.split('/')[2]!;
    const names = async (xpath: string) =>
      Promise.all((await (await ui.card('Fields')).$$(`::-p-xpath(${xpath})`)).map(r => r.evaluate(el => el.querySelector('button > span')!.textContent!)));
    const top = () => names('(.//ul)[1]/li/div[1]');
    const inGroup = (name: string) => names(`(.//ul)[1]/li[div[1]//button/span[1][normalize-space()="${name}"]]//ul/li/div[1]`);
    const before = await top();

    // The copy button, then Paste at the end of the top level: the group comes with its fields.
    await ui.clickLabel(await ui.card('Fields'), 'Copy Contacts');
    await ui.expectText('Copied “Contacts”');
    await ui.clickLabel(await ui.card('Fields'), 'Paste “Contacts”');
    expect(await top()).toEqual([...before, 'Contacts (copy)']);
    expect(await inGroup('Contacts (copy)')).toEqual(['Name', 'Email']);
    const settings = await ui.card('Field: Contacts (copy)');   // selected, with a uid of its own
    expect(await (await ui.byLabel(settings, 'UID')).evaluate(i => (i as HTMLInputElement).value)).toBe('contacts_copy');

    // Into a group too (the rows under it include the copy's own).
    await ui.clickLabel(await ui.card('Fields'), 'Paste “Contacts” into Contacts');
    expect(await inGroup('Contacts')).toEqual(['Name', 'Email', 'Contacts', 'Name', 'Email']);

    // Ctrl+C and Ctrl+V on the selected field: the copy goes right after it.
    await selectField('Phase');
    for (const key of ['c', 'v'] as const) {
      await page.keyboard.down('Control');
      await page.keyboard.press(key);
      await page.keyboard.up('Control');
    }
    const now = await top();
    expect(now[now.indexOf('Phase') + 1]).toBe('Phase (copy)');
    await ui.card('Field: Phase (copy)');
    await ui.click(page, 'Discard');

    // The copy outlives the page: pasted into a global field…
    await ui.clickLabel(await ui.card('Fields'), 'Copy Contacts');
    await ui.goto(`/projects/${projectId}/global-fields/address`);
    await ui.clickLabel(await ui.card('Fields'), 'Paste “Contacts”');
    expect(await top()).toEqual(['Street', 'City', 'Contacts']);
    expect(await inGroup('Contacts')).toEqual(['Name', 'Email']);
    await ui.click(page, 'Discard');

    // …but not where the schema can't have it: a global field in a global field.
    await ui.goto(new URL(builder).pathname);
    await ui.clickLabel(await ui.card('Fields'), 'Copy Address');
    await ui.goto(`/projects/${projectId}/global-fields/address`);
    await ui.clickLabel(await ui.card('Fields'), 'Paste “Address”');
    await ui.expectText('A global field can’t contain a global field');
    expect(await top()).toEqual(['Street', 'City']);
    await ui.goto(new URL(builder).pathname);
    await ui.card('Fields');
  });

  it('validates entries in the live preview', async () => {
    const preview = await ui.card('Preview');
    await ui.click(preview, 'Check validation');
    await ui.expectText('Required');

    await ui.fill(preview, 'Budget', '1.5');
    await ui.expectText('Enter a whole number');

    await ui.click(preview, '+ Add contacts');
    await ui.fill(preview, 'Email', 'not-an-email');
    await ui.expectText('Enter a valid email address');
  });

  it('asks for confirmation before a breaking change', async () => {
    await (await page.waitForSelector('::-p-aria(Delete Budget)'))!.click();
    await ui.click(page, 'Save');
    await ui.expectText('Confirm changes');
    await ui.expectText('Removed (uid "budget"). Existing values will be hidden.');

    await ui.click(page, 'Save anyway');
    await ui.expectText('v3');
    await ui.expectText('v1 Created');
  });

  it('splits the entry form into steps', async () => {
    const steps = await ui.card('Form steps');
    await ui.click(steps, '+ Add step');
    await ui.click(steps, '+ Add step');
    // The first step takes every field; an empty step blocks saving.
    await ui.expectText('Step 2 has no fields');
    expect(await ui.isDisabled('Save')).toBe(true);

    await ui.fill(steps, 'Step 2 title', 'Details');
    await ui.select(steps, 'Step for Phase', '1');
    expect(await ui.isDisabled('Save')).toBe(false);
    await ui.click(page, 'Save');
    await ui.expectText('v4');
  });

  it('previews a form in steps one step at a time', async () => {
    const preview = await ui.card('Preview');
    const text = () => preview.evaluate(el => el.textContent ?? '');
    const showsPhase = () => preview.evaluate(el => [...el.querySelectorAll('label, legend')].some(l => l.textContent?.trim().startsWith('Phase')));
    await ui.expectText('step 1 of 2');
    expect(await showsPhase()).toBe(false);

    // The steps list on the left.
    const nav = await preview.waitForSelector('nav[aria-label="Preview steps"]');
    await ui.click(nav!, 'Details');
    await ui.expectText('step 2 of 2');
    expect(await showsPhase()).toBe(true);
    await ui.click(preview, 'Previous');
    await ui.expectText('step 1 of 2');

    // Selecting a field shows its step.
    await selectField('Phase');
    await ui.expectText('step 2 of 2');
    expect(await text()).toContain('Details');

    // The list hides, giving the form its room, and shows again.
    await ui.clickLabel(preview, 'Hide steps');
    await preview.waitForSelector('::-p-aria(Show steps)');
    await ui.clickLabel(preview, 'Show steps');
  });

  it('shows the schema read-only to an editor', async () => {
    await ui.logout();
    await ui.login('user@opencms.dev');
    await openContentModel();
    await ui.clickLink('Project Brief');

    await ui.expectText('You can view this schema but not change it');
    expect(await ui.hasButton('Save')).toBe(false);
  });

  it('logs no unexpected browser errors', () => {
    expect(consoleErrors).toEqual([]);
  });
});
