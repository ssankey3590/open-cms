// The Claude skills (skills/) in a real setup: a personal access token made in the UI,
// then the Python scripts and the MCP server driving the API. Parts that read Word and PDF
// files need python-docx and pypdf (installed in CI) and are skipped without them.
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Browser, Page } from 'puppeteer';
import { browserHelpers, launchBrowser } from '../browser';
import { MAX_RATE_LIMIT_WAIT, fetchWaitingOutLimit } from '../rateLimit';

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

// The skills' Python scripts, run for real against this test server with a token.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PYTHON = process.env.OPENCMS_PYTHON ?? 'python3';
const hasPython = spawnSync(PYTHON, ['--version']).status === 0;
const hasModule = (m: string) => hasPython && spawnSync(PYTHON, ['-c', `import ${m}`]).status === 0;
const docLibs = hasModule('docx') && hasModule('pypdf');

let token = '';
let work = '';
const env = () => ({ ...process.env, OPENCMS_URL: inject('baseUrl'), OPENCMS_TOKEN: token, OPENCMS_CONFIG: path.join(work, 'none.json'), OPENCMS_EXPORT_DIR: work });

function py(script: string, args: string[], input?: string) {
  const r = spawnSync(PYTHON, [path.join(ROOT, 'skills', script), ...args], { env: env(), input, encoding: 'utf8', cwd: work, timeout: 120_000 });
  const parse = (s: string) => { try { return JSON.parse(s); } catch { return null; } };
  return { code: r.status, out: parse(r.stdout), err: parse(r.stderr), stdout: r.stdout, stderr: r.stderr };
}
const opencms = (...args: string[]) => py('opencms/scripts/opencms.py', args);

const SCHEMA = [
  { uid: 'headline', displayName: 'Headline', type: 'text', required: true },
  { uid: 'release_date', displayName: 'Release date', type: 'date' },
  { uid: 'summary', displayName: 'Summary', type: 'multiline' },
  { uid: 'body', displayName: 'Body', type: 'rich_text' },
  { uid: 'contacts', displayName: 'Contacts', type: 'group', multiple: true, fields: [
    { uid: 'name', displayName: 'Name', type: 'text', required: true },
    { uid: 'email', displayName: 'Email', type: 'text', options: { format: 'email' } },
  ] },
  { uid: 'hero', displayName: 'Hero', type: 'asset', options: { kind: 'image' } },
];
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
let entryId = '';
let planId = '';
let tableCsv = '';

// The scripts and the tests' own sign-ins and requests wait out the API's request limit
// (rateLimit.ts), at most a minute, so each test gets that on top of the usual minute.
describe.skipIf(!hasPython)('Claude skills', { timeout: 60_000 + MAX_RATE_LIMIT_WAIT * 1000 }, () => {
  it('get a personal access token from the Access tokens page', async () => {
    work = await mkdtemp(path.join(os.tmpdir(), 'opencms-skills-'));
    await ui.login('admin@opencms.dev');
    await ui.accountMenu('Access tokens');
    await page.waitForFunction(() => location.pathname === '/account/tokens');
    await ui.fill(page, 'Token name', 'Skills test');
    await ui.click(page, 'Create token');
    const shown = await page.waitForSelector('code[aria-label="New personal access token"]');
    token = (await shown!.evaluate(el => el.textContent))!.trim();
    expect(token).toMatch(/^gpat_/);
    await ui.click(page, 'Done');
    await ui.expectText('Skills test');
  });

  it('save the address and token with configure, as the docs show', async () => {
    // Flags after the command name, and nothing in the environment: only the saved file.
    const config = path.join(work, 'config.json');
    const bare = { ...process.env, OPENCMS_CONFIG: config, OPENCMS_URL: '', OPENCMS_TOKEN: '' };
    const run = (args: string[]) => spawnSync(PYTHON, [path.join(ROOT, 'skills/opencms/scripts/opencms.py'), ...args], { env: bare, encoding: 'utf8' });
    const saved = run(['configure', '--url', inject('baseUrl'), '--token', token]);
    expect(saved.status, saved.stderr).toBe(0);
    expect(JSON.parse(saved.stdout)).toMatchObject({ saved: config, signedInAs: { email: 'admin@opencms.dev' } });
    expect((await stat(config)).mode & 0o777).toBe(0o600);
    expect(JSON.parse(run(['whoami']).stdout)).toMatchObject({ email: 'admin@opencms.dev' });
  });

  it('use the API through opencms.py', async () => {
    expect(opencms('whoami').out).toMatchObject({ email: 'admin@opencms.dev' });
    expect(opencms('projects').out.map((p: { name: string }) => p.name)).toContain('Demo Project');

    // A schema mistake comes back with the path to fix.
    const bad = opencms('create-content-type', 'Demo Project', JSON.stringify({ title: 'Bad', schema: [{ uid: 'status', displayName: 'S', type: 'text', required: true }], titleField: 'status' }));
    expect(bad.code).toBe(1);
    expect(bad.err).toMatchObject({ status: 400, details: { code: 'invalid_schema' } });

    // Regex text formats: RE2 syntax, matched against the whole value, with the field's own message.
    const code = (pattern: string) => JSON.stringify({ title: 'Ticket code', titleField: 'code', schema: [
      { uid: 'code', displayName: 'Code', type: 'text', required: true, options: { format: 'regex', pattern, patternMessage: 'Use the form ABC-1234' } }] });
    const lookahead = opencms('create-content-type', 'Demo Project', code('(?=A)[A-Z]{3}-\\d{4}'));
    expect(lookahead.err).toMatchObject({ status: 400, details: { code: 'invalid_schema', issues: [{ path: [0, 'options', 'pattern'], message: 'Lookahead and lookbehind aren’t supported' }] } });
    expect(opencms('create-content-type', 'Demo Project', code('[A-Z]{3}-\\d{4}')).out).toMatchObject({ uid: 'ticket_code' });
    const mismatch = opencms('create-entry', 'Demo Project', 'ticket_code', '{"code": "abc-1234"}');
    expect(mismatch.err).toMatchObject({ status: 400, details: { code: 'invalid_entry', errors: { code: 'Use the form ABC-1234' } } });
    expect(opencms('create-entry', 'Demo Project', 'ticket_code', '{"code": "ABC-1234"}').out).toMatchObject({ title: 'ABC-1234' });

    await writeFile(path.join(work, 'type.json'), JSON.stringify({ title: 'Press release', titleField: 'headline', schema: SCHEMA,
      formLayout: { steps: [{ title: 'Basics', fields: ['headline', 'release_date', 'summary'] }, { title: 'Details', fields: ['body', 'contacts', 'hero'] }] } }));
    expect(opencms('create-content-type', 'Demo Project', '@type.json').out).toMatchObject({ uid: 'press_release', version: 1 });

    await writeFile(path.join(work, 'hero.png'), PNG);
    const asset = opencms('upload', 'Demo Project', 'hero.png').out;
    expect(asset).toMatchObject({ kind: 'image', filename: 'hero.png' });

    const values = {
      headline: 'OpenCMS launches skills', release_date: '2026-11-02', summary: 'Claude can now work in the CMS.',
      body: { type: 'doc', content: [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'What it does' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Imports documents and exports Word files.' }] }] },
      contacts: [{ name: 'Ada Lovelace', email: 'ada@example.com' }], hero: asset.id,
    };
    const created = py('opencms/scripts/opencms.py', ['create-entry', 'Demo Project', 'press_release', '-'], JSON.stringify(values));
    expect(created.code, created.stderr).toBe(0);
    entryId = created.out.id;
    expect(opencms('update-entry', 'Demo Project', entryId, '{"summary": "Claude works in the CMS."}').out).toMatchObject({ version: 2, fields: { summary: 'Claude works in the CMS.', headline: 'OpenCMS launches skills' } });
    expect(opencms('workflow', 'Demo Project', entryId, 'in_review').out).toMatchObject({ workflowStage: 'in_review' });
    expect(opencms('api', 'GET', `/projects/${(opencms('projects').out as { id: string; name: string }[]).find(p => p.name === 'Demo Project')!.id}/me`).out).toMatchObject({ role: 'owner' });
  });

  it('export Word and PDF files, one or many', async () => {
    const word = opencms('export', 'Demo Project', entryId, '--format', 'docx', '--out', work).out;
    expect(word.filename).toMatch(/^OpenCMS launches skills - Default\.docx$/);
    expect((await readFile(word.path)).subarray(0, 2).toString()).toBe('PK');
    const pdf = opencms('export', 'Demo Project', entryId, '--format', 'pdf', '--out', path.join(work, 'doc.pdf')).out;
    expect((await readFile(pdf.path)).subarray(0, 5).toString()).toBe('%PDF-');

    const batch = py('opencms-word-export/scripts/export_word.py', ['Demo Project', '--content-type', 'press_release', '--out', path.join(work, 'batch')]);
    expect(batch.code, batch.stderr).toBe(0);
    expect(batch.out).toMatchObject({ exported: [expect.objectContaining({ filename: expect.stringMatching(/\.docx$/) })], failed: [] });
  });

  it('export Markdown, and make a Markdown template from the starter file', async () => {
    const md = opencms('export', 'Demo Project', entryId, '--format', 'md', '--out', work).out;
    expect(md.filename).toBe('OpenCMS launches skills - Default.zip');
    expect((await readFile(md.path)).subarray(0, 2).toString()).toBe('PK');   // a zip: the .md and its pictures

    const starter = path.join(work, 'press-release.md');
    expect(opencms('starter-markdown-file', 'Demo Project', 'press_release', starter).code).toBe(0);
    expect(await readFile(starter, 'utf8')).toContain('# {{$title}}');
    const uploaded = opencms('upload-markdown-template', 'Demo Project', 'press_release', 'Press notes', starter);
    expect(uploaded.code, uploaded.stderr).toBe(0);
    expect(uploaded.out).toMatchObject({ name: 'Press notes', kind: 'markdown', warnings: [] });
    expect(opencms('export', 'Demo Project', entryId, '--format', 'pdf', '--template', 'Press notes')).toMatchObject({ code: 1, err: { status: 400, details: { code: 'format_unavailable' } } });

    const messages = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'opencms_export_entry', arguments: { project: 'Demo Project', entry_id: entryId, format: 'md', template: 'Press notes', out_dir: work } } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'opencms_template', arguments: { project: 'Demo Project', template: 'Press notes', action: 'download_file', out_dir: work } } },
    ];
    const r = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], { env: env(), input: messages.map(m => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', timeout: 120_000 });
    const replies = r.stdout.trim().split('\n').map(l => JSON.parse(l));
    expect(JSON.parse(replies[1].result.content[0].text)).toMatchObject({ filename: 'OpenCMS launches skills - Press notes.zip' });
    expect(JSON.parse(replies[2].result.content[0].text)).toMatchObject({ filename: 'press-release.md' });
    expect(opencms('delete-template', 'Demo Project', 'Press notes').code).toBe(0);
  });

  it('read Markdown documents into sections and rich text', async () => {
    await writeFile(path.join(work, 'notes.md'), '# Launch notes\n\nIntro text.\n\n## Contacts\n\n| Name | Email |\n|---|---|\n| Ada | ada@example.com |\n\n- one\n- two\n');
    const r = py('opencms-document-import/scripts/extract_document.py', ['notes.md']);
    expect(r.code, r.stderr).toBe(0);
    expect(r.out).toMatchObject({ format: 'markdown', title: 'Launch notes' });
    expect(r.out.sections[0].sections[0]).toMatchObject({ title: 'Contacts', blocks: [{ type: 'table', rows: [['Name', 'Email'], ['Ada', 'ada@example.com']] }, { type: 'list', items: ['one', 'two'] }] });
    expect(r.out.sections[0].richText.content[0]).toEqual({ type: 'paragraph', content: [{ type: 'text', text: 'Intro text.' }] });
  });

  it('import spreadsheets and Markdown tables into table fields, through CSV files', async () => {
    const plan = { title: 'Budget plan', schema: [
      { uid: 'title', displayName: 'Title', type: 'text', required: true },
      { uid: 'budget', displayName: 'Budget', type: 'table' },
      { uid: 'prices', displayName: 'Prices', type: 'table', options: { columns: ['Item', 'Price'] } },
    ] };
    expect(opencms('create-content-type', 'Demo Project', JSON.stringify(plan)).out).toMatchObject({ uid: 'budget_plan' });
    planId = opencms('create-entry', 'Demo Project', 'budget_plan', '{"title": "Q4"}').out.id;

    // A Markdown table with commas, quotes and an escaped pipe: saved as CSV, then imported.
    await writeFile(path.join(work, 'plan.md'), '# Q4\n\n| Item | Cost, EUR | Note |\n|---|--:|---|\n| Rent | 1,200 | "fixed" |\n| Food | 50 | a \\| b |\n');
    const md = py('opencms-document-import/scripts/extract_document.py', ['plan.md', '--tables', path.join(work, 'tables')]);
    expect(md.code, md.stderr).toBe(0);
    tableCsv = md.out.blocks[1].csv;
    expect(tableCsv).toBe(path.join(work, 'tables', 'table-1.csv'));
    expect(md.out.sections[0].richText).toBeNull();   // the table goes into a table field, not rich text
    const imported = opencms('import-table', 'Demo Project', planId, 'budget', tableCsv);
    expect(imported.code, imported.stderr).toBe(0);
    expect(imported.out).toMatchObject({ columns: ['Item', 'Cost, EUR', 'Note'], rows: 2, truncated: { rows: 0, columns: 0 } });
    expect(opencms('entry', 'Demo Project', planId).out.fields.budget).toEqual({
      header: ['Item', 'Cost, EUR', 'Note'], rows: [['Rent', '1,200', '"fixed"'], ['Food', '50', 'a | b']],
    });

    // Fixed columns are matched by name; --append adds rows.
    await writeFile(path.join(work, 'prices.csv'), 'price;item;extra\n2.50;Tea;x\n');
    expect(opencms('read-spreadsheet', 'Demo Project', 'prices.csv').out).toEqual([{ name: 'prices', rows: [['price', 'item', 'extra'], ['2.50', 'Tea', 'x']], rowCount: 2 }]);
    opencms('import-table', 'Demo Project', planId, 'prices', 'prices.csv');
    await writeFile(path.join(work, 'more.csv'), 'Cake,3\n');
    expect(opencms('import-table', 'Demo Project', planId, 'prices', 'more.csv', '--no-header', '--append').out).toMatchObject({ rows: 2 });
    expect(opencms('entry', 'Demo Project', planId).out.fields.prices).toEqual({ header: ['Item', 'Price'], rows: [['Tea', '2.50'], ['Cake', '3']] });
    expect(opencms('read-table', 'Demo Project', 'prices.csv', '--range', 'A1:B2').out.table).toEqual({ header: ['price', 'item'], rows: [['2.50', 'Tea']] });
    expect(opencms('import-table', 'Demo Project', planId, 'title', 'prices.csv')).toMatchObject({ code: 1, err: { status: 400 } });

    // Exported as the app's "Export spreadsheet…" makes it, and read back the same.
    const xlsx = opencms('export-table', 'Demo Project', planId, 'prices', '--out', work);
    expect(xlsx.code, xlsx.stderr).toBe(0);
    expect(xlsx.out).toMatchObject({ filename: 'Q4 - Prices.xlsx', columns: ['Item', 'Price'], rows: 2 });
    expect(opencms('read-spreadsheet', 'Demo Project', xlsx.out.path).out).toEqual([{ name: 'Prices', rows: [['Item', 'Price'], ['Tea', '2.50'], ['Cake', '3']], rowCount: 3 }]);
    const csv = opencms('export-table', 'Demo Project', planId, 'budget', '--format', 'csv', '--out', path.join(work, 'budget-out.csv'));
    expect(csv.code, csv.stderr).toBe(0);
    expect(await readFile(path.join(work, 'budget-out.csv'), 'utf8')).toBe('﻿Item,"Cost, EUR",Note\r\nRent,"1,200","""fixed"""\r\nFood,50,a | b\r\n');
    expect(opencms('export-table', 'Demo Project', planId, 'title')).toMatchObject({ code: 1, err: { status: 400 } });

    // Entries of one content type as a spreadsheet, a row each, as the entries list's
    // "Export…" makes it: table fields have no column.
    expect(opencms('entry-columns', 'Demo Project', 'budget_plan').out.columns.map((c: { key: string }) => c.key))
      .toEqual(['title', '$id', '$stage', '$publishedIn', '$updatedAt']);
    const entries = opencms('export-entries', 'Demo Project', 'budget_plan', '--columns', 'Title,$id', '--out', work);
    expect(entries.code, entries.stderr).toBe(0);
    expect(entries.out).toMatchObject({ filename: 'Budget plan.xlsx', entries: 1, columns: ['Title', 'Entry ID'] });
    expect(opencms('read-spreadsheet', 'Demo Project', entries.out.path).out).toEqual([{ name: 'Budget plan', rows: [['Title', 'Entry ID'], ['Q4', planId]], rowCount: 2 }]);
    expect(opencms('export-entries', 'Demo Project', 'budget_plan', '--columns', 'budget')).toMatchObject({ code: 1, err: { status: 400, details: { code: 'unknown_columns' } } });
    // Or only the entries matching the entries list's filters.
    const none = opencms('export-entries', 'Demo Project', 'budget_plan', '--search', 'no such plan', '--format', 'csv', '--out', path.join(work, 'none.csv'));
    expect(none.out).toMatchObject({ entries: 0 });
    expect(await readFile(path.join(work, 'none.csv'), 'utf8')).toBe('\uFEFFTitle\r\n');
  });

  it.skipIf(!docLibs)('read Word and PDF documents, and turn a filled document into a Word template', async () => {
    const word = path.join(work, 'OpenCMS launches skills - Default.docx');
    const docx = py('opencms-document-import/scripts/extract_document.py', [word, '--images', path.join(work, 'img')]);
    expect(docx.code, docx.stderr).toBe(0);
    expect(docx.out.format).toBe('docx');
    expect(JSON.stringify(docx.out.blocks)).toContain('OpenCMS launches skills');
    const pdf = py('opencms-document-import/scripts/extract_document.py', [path.join(work, 'doc.pdf')]);
    expect(pdf.code, pdf.stderr).toBe(0);
    expect(JSON.stringify(pdf.out.blocks)).toContain('Claude works in the CMS');

    await writeFile(path.join(work, 'map.json'), JSON.stringify({ 'OpenCMS launches skills': '{{headline}}', 'Claude works in the CMS.': '{{summary}}' }));
    const conv = py('opencms-document-import/scripts/docx_to_word_template.py', [word, path.join(work, 'tpl.docx'), path.join(work, 'map.json')]);
    expect(conv.code, conv.stderr).toBe(0);
    expect(conv.out.notFound).toEqual([]);
    const tpl = opencms('upload-word-template', 'Demo Project', 'press_release', 'From document', path.join(work, 'tpl.docx')).out;
    expect(tpl).toMatchObject({ kind: 'docx', warnings: [] });

    // A new entry filled into that template.
    const second = opencms('create-entry', 'Demo Project', 'press_release', '{"headline": "Second release", "summary": "Filled in from the template."}').out;
    const out = opencms('export', 'Demo Project', second.id, '--template', 'From document', '--out', path.join(work, 'filled.docx')).out;
    const text = py('opencms-document-import/scripts/extract_document.py', [out.path]).out;
    expect(JSON.stringify(text.blocks)).toContain('Second release');
    expect(JSON.stringify(text.blocks)).toContain('Filled in from the template.');
  });

  // The skill's own example (reference/drawio-xml.md), so it stays one draw.io can draw.
  it.skipIf(!inject('drawio'))('draw diagrams into diagram and rich text fields, through opencms.py and the MCP server', async () => {
    const doc = await readFile(path.join(ROOT, 'skills/opencms-diagrams/reference/drawio-xml.md'), 'utf8');
    const example = /## A complete example[\s\S]*?```xml\n([\s\S]*?)```/.exec(doc)![1]!;
    await writeFile(path.join(work, 'flow.drawio'), example);
    await writeFile(path.join(work, 'notes.drawio'), '<notes/>');
    opencms('create-content-type', 'Demo Project', JSON.stringify({ title: 'Procedure', schema: [
      { uid: 'title', displayName: 'Title', type: 'text', required: true },
      { uid: 'flow', displayName: 'Flow', type: 'diagram' },
      { uid: 'notes', displayName: 'Notes', type: 'rich_text' },
    ] }));

    const rendered = opencms('render-diagram', 'Demo Project', 'flow.drawio', '--out', 'flow.png');
    expect(rendered.code, rendered.stderr).toBe(0);
    expect(rendered.out).toMatchObject({ id: expect.stringMatching(/^[a-f0-9]{64}$/), width: expect.any(Number), url: expect.stringContaining('/v1/diagrams/') });
    expect((await readFile(path.join(work, 'flow.png'))).subarray(1, 4).toString()).toBe('PNG');
    expect(opencms('render-diagram', 'Demo Project', 'notes.drawio')).toMatchObject({ code: 1, err: { error: expect.stringContaining('draw.io') } });

    const entry = opencms('create-entry', 'Demo Project', 'procedure', '{"title": "Expenses"}').out;
    const imported = opencms('import-diagram', 'Demo Project', entry.id, 'flow', 'flow.drawio').out;
    expect(imported).toMatchObject({ entry: entry.id, field: 'flow', diagram: { id: rendered.out.id } });
    const exported = opencms('export-diagram', 'Demo Project', entry.id, 'flow', '--out', work).out;
    expect(exported).toMatchObject({ filename: 'Expenses - Flow.drawio', diagram: rendered.out.id });
    expect(await readFile(exported.path, 'utf8')).toBe(example);

    // Rich text: diagrams are added at the end of the text, replaced and exported by number.
    expect(opencms('import-diagram', 'Demo Project', entry.id, 'notes', 'flow.drawio').out).toMatchObject({ number: 1, diagram: { id: rendered.out.id } });
    expect(opencms('import-diagram', 'Demo Project', entry.id, 'notes', 'flow.drawio').out).toMatchObject({ number: 2 });
    expect(opencms('import-diagram', 'Demo Project', entry.id, 'notes', 'flow.drawio', '--replace', '3')).toMatchObject({ code: 1, err: { error: expect.stringContaining('no diagram 3') } });
    const notes = opencms('entry', 'Demo Project', entry.id).out.fields.notes;
    expect(notes.content.map((n: { type: string }) => n.type)).toEqual(['diagram', 'diagram']);
    const second = opencms('export-diagram', 'Demo Project', entry.id, 'notes', '--number', '2', '--out', work).out;
    expect(second).toMatchObject({ filename: 'Expenses - Notes diagram 2.drawio', number: 2, count: 2, diagram: rendered.out.id });
    expect(await readFile(second.path, 'utf8')).toBe(example);

    const messages = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'opencms_render_diagram', arguments: { project: 'Demo Project', xml: example } } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'opencms_import_diagram', arguments: { project: 'Demo Project', entry_id: entry.id, field: 'flow', path: path.join(work, 'notes.drawio') } } },
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'opencms_export_diagram', arguments: { project: 'Demo Project', entry_id: entry.id, field: 'flow', out_dir: path.join(work, 'mcp-diagrams') } } },
      { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'opencms_import_diagram', arguments: { project: 'Demo Project', entry_id: entry.id, field: 'notes', xml: example, replace: 1 } } },
      { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'opencms_export_diagram', arguments: { project: 'Demo Project', entry_id: entry.id, field: 'notes', number: 1, out_dir: path.join(work, 'mcp-diagrams') } } },
    ];
    const r = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], { env: env(), input: messages.map(m => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', timeout: 120_000 });
    const replies = r.stdout.trim().split('\n').map(l => JSON.parse(l));
    expect(JSON.parse(replies[1].result.content[0].text)).toMatchObject({ id: rendered.out.id, png: expect.stringContaining('-diagram.png') });
    expect(replies[2].result.isError).toBe(true);
    const mcpExport = JSON.parse(replies[3].result.content[0].text);
    expect(await readFile(path.join(work, 'mcp-diagrams', 'Expenses - Flow.drawio'), 'utf8')).toBe(example);
    expect(mcpExport).toMatchObject({ filename: 'Expenses - Flow.drawio', size: Buffer.byteLength(example) });
    expect(JSON.parse(replies[4].result.content[0].text)).toMatchObject({ field: 'notes', number: 1, diagram: { id: rendered.out.id } });
    expect(JSON.parse(replies[5].result.content[0].text)).toMatchObject({ filename: 'Expenses - Notes diagram 1.drawio', count: 2 });
  });

  it('write flexible documents page by page, and manage the team’s sections', async () => {
    expect(opencms('sections', 'Demo Team').out.map((x: { uid: string }) => x.uid)).toEqual(expect.arrayContaining(['text', 'key_facts']));
    const lessons = { title: 'Lessons', description: 'What we learned', titleField: 'title', fields: [
      { uid: 'title', displayName: 'Page title', type: 'text', required: true },
      { uid: 'lessons', displayName: 'Lessons', type: 'multiline', multiple: true },
    ] };
    expect(opencms('create-section', 'Demo Team', JSON.stringify(lessons)).out).toMatchObject({ uid: 'lessons', version: 1 });
    expect(opencms('create-section', 'Demo Team', JSON.stringify({ title: 'Links', fields: [{ uid: 'to', displayName: 'To', type: 'reference', refTo: ['brief'] }] })))
      .toMatchObject({ code: 1, err: { status: 400, details: { code: 'invalid_schema' } } });

    opencms('create-content-type', 'Demo Project', JSON.stringify({ title: 'Brief', schema: [
      { uid: 'title', displayName: 'Title', type: 'text', required: true },
      { uid: 'pages', displayName: 'Pages', type: 'blocks', library: true, blocks: [] },
    ] }));
    const brief = opencms('create-entry', 'Demo Project', 'brief', '{"title": "Retro"}').out;
    expect(opencms('add-page', 'Demo Project', brief.id, 'lessons', '--values', '{"title": "Wins", "lessons": ["Ship small"]}').out.fields.pages)
      .toEqual([{ _block: 'lessons', title: 'Wins', lessons: ['Ship small'] }]);
    expect(opencms('add-page', 'Demo Project', brief.id, 'text', '--values', '{"title": "Intro"}', '--position', '0').out.fields.pages.map((x: { title: string }) => x.title))
      .toEqual(['Intro', 'Wins']);
    expect(opencms('add-page', 'Demo Project', brief.id, 'nope')).toMatchObject({ code: 1, err: { status: 400, error: expect.stringContaining('lessons') } });

    // A change that affects existing pages needs --acknowledge.
    const required = JSON.stringify({ fields: [...lessons.fields, { uid: 'owner', displayName: 'Owner', type: 'text', required: true }] });
    expect(opencms('update-section', 'Demo Team', 'lessons', required)).toMatchObject({ code: 1, err: { status: 409, details: { code: 'breaking_changes' } } });
    expect(opencms('update-section', 'Demo Team', 'lessons', required, '--acknowledge').out).toMatchObject({ version: 2 });
    expect(opencms('content-type', 'Demo Project', 'brief').out.schema[1].blocks.find((b: { uid: string }) => b.uid === 'lessons').fields).toHaveLength(3);

    const messages = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'opencms_sections', arguments: { team: 'Demo Team', uid: 'lessons' } } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'opencms_save_section', arguments: { team: 'Demo Team', uid: 'lessons', section: { description: 'Lessons learned' } } } },
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'opencms_add_page', arguments: { project: 'Demo Project', entry_id: brief.id, section: 'key_facts', values: { title: 'Numbers', facts: [{ item: 'Sprints', detail: '6' }] } } } },
      { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'opencms_delete_section', arguments: { team: 'Demo Team', uid: 'lessons' } } },
      { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'opencms_delete_section', arguments: { team: 'Demo Team', uid: 'lessons', acknowledge_breaking_changes: true } } },
    ];
    const r = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], { env: env(), input: messages.map(m => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', timeout: 120_000 });
    const replies = r.stdout.trim().split('\n').map(l => JSON.parse(l));
    expect(JSON.parse(replies[1].result.content[0].text)).toMatchObject({ uid: 'lessons', usedBy: expect.arrayContaining([expect.objectContaining({ uid: 'brief' })]) });
    expect(JSON.parse(replies[2].result.content[0].text)).toMatchObject({ description: 'Lessons learned', version: 3 });
    expect(JSON.parse(replies[3].result.content[0].text).fields.pages.map((x: { _block: string }) => x._block)).toEqual(['text', 'lessons', 'key_facts']);
    expect(replies[4].result.isError).toBe(true);
    expect(JSON.parse(replies[5].result.content[0].text)).toEqual({ deleted: 'lessons' });
    expect(opencms('sections', 'Demo Team').out.map((x: { uid: string }) => x.uid)).not.toContain('lessons');

    // Settled: a fixed content type with its shape. The "lessons" page's section is gone, so it's left out.
    const fixed = opencms('content-type-from-entry', 'Demo Project', brief.id, 'Retro report');
    expect(fixed.code, fixed.stderr).toBe(0);
    expect(fixed.out.contentType.formLayout.steps.map((x: { title: string }) => x.title)).toEqual(['Details', 'Intro', 'Numbers']);
    expect(fixed.out.skippedPages).toEqual(['Wins (removed section "lessons")']);
    expect(opencms('entry', 'Demo Project', fixed.out.entry.id).out.fields).toMatchObject({ title: 'Retro', numbers: { facts: [{ item: 'Sprints', detail: '6' }] } });
    const mcp = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'opencms_content_type_from_entry', arguments: { project: 'Demo Project', entry_id: brief.id, title: 'Retro shape', copy_entry: false } } },
    ];
    const out = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], { env: env(), input: mcp.map(m => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', timeout: 120_000 });
    expect(JSON.parse(out.stdout.trim().split('\n').map(l => JSON.parse(l))[1].result.content[0].text)).toMatchObject({ contentType: { uid: 'retro_shape' }, entry: null });
  });

  it('move the team library and sections between installations as files', async () => {
    const exported = opencms('export-library', 'Demo Team', '--sections', 'key_facts', '--out', path.join(work, 'library.json'));
    expect(exported.code, exported.stderr).toBe(0);
    expect(exported.out.items).toEqual(['section:key_facts']);

    // As if changed elsewhere: a required field affects the pages of "Brief" entries here.
    const file = JSON.parse(await readFile(exported.out.path, 'utf8'));
    file.items[0].fields.push({ uid: 'source', displayName: 'Source', type: 'text', required: true });
    await writeFile(path.join(work, 'changed.json'), JSON.stringify(file));
    expect(opencms('import-library', 'Demo Team', 'changed.json', '--preview').out.items).toEqual([expect.objectContaining({ key: 'section:key_facts', status: 'changed' })]);
    expect(opencms('import-library', 'Demo Team', 'changed.json')).toMatchObject({ code: 1, err: { status: 409, details: { code: 'breaking_changes' } } });
    expect(opencms('import-library', 'Demo Team', 'changed.json', '--only', 'section:nope')).toMatchObject({ code: 1, err: { error: 'Not in the file: section:nope' } });
    expect(opencms('import-library', 'Demo Team', 'changed.json', '--acknowledge').out.items).toEqual([expect.objectContaining({ status: 'changed' })]);
    expect(opencms('section', 'Demo Team', 'key_facts').out.fields.map((f: { uid: string }) => f.uid)).toEqual(['title', 'facts', 'source']);

    const messages = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'opencms_export_library', arguments: { team: 'Demo Team', sections: ['text'], ids: [], out_dir: path.join(work, 'mcp-library') } } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'opencms_import_library', arguments: { team: 'Demo Team', path: path.join(work, 'changed.json'), preview: true } } },
    ];
    const r = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], { env: env(), input: messages.map(m => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', timeout: 120_000 });
    const replies = r.stdout.trim().split('\n').map(l => JSON.parse(l));
    expect(JSON.parse(replies[1].result.content[0].text)).toMatchObject({ items: ['section:text'], path: expect.stringContaining('mcp-library') });
    expect(JSON.parse(replies[2].result.content[0].text).items).toEqual([expect.objectContaining({ key: 'section:key_facts', status: 'same' })]);
  });

  it('print a group as a table in Word, while it stays a form', async () => {
    const wordXml = (file: string) => spawnSync(PYTHON, ['-c', 'import sys, zipfile; print(zipfile.ZipFile(sys.argv[1]).read("word/document.xml").decode())', file], { encoding: 'utf8' }).stdout;
    const tableOf = (xml: string) => [...xml.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>/g)].map(t => [...t[0].matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map(m => m[1]).join('|'));

    expect(opencms('print-as-table', 'Demo Project', 'press_release', 'contacts').out.schema.find((f: { uid: string }) => f.uid === 'contacts')).toMatchObject({ printAs: 'table' });
    expect(opencms('print-as-table', 'Demo Project', 'press_release', 'headline')).toMatchObject({ code: 1, err: { status: 400 } });
    const word = opencms('export', 'Demo Project', entryId, '--format', 'docx', '--out', path.join(work, 'contacts-table.docx')).out;
    expect(tableOf(wordXml(word.path))).toEqual(['Name|Email|Ada Lovelace|ada@example.com']);

    const messages = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'opencms_print_as_table', arguments: { project: 'Demo Project', content_type: 'press_release', field: 'contacts', table: false } } },
    ];
    const r = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], { env: env(), input: messages.map(m => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', timeout: 120_000 });
    const replies = r.stdout.trim().split('\n').map(l => JSON.parse(l));
    expect(JSON.parse(replies[1].result.content[0].text).schema.find((f: { uid: string }) => f.uid === 'contacts').printAs).toBeUndefined();
  });

  it('let a text field hold Markdown, which documents print formatted', async () => {
    const summaryOf = (schema: { uid: string; options?: { markdown?: boolean } }[]) => schema.find(f => f.uid === 'summary')!;
    expect(summaryOf(opencms('markdown-field', 'Demo Project', 'press_release', 'summary').out.schema).options).toMatchObject({ markdown: true });
    expect(opencms('markdown-field', 'Demo Project', 'press_release', 'headline')).toMatchObject({ code: 1, err: { status: 400 } });
    opencms('update-entry', 'Demo Project', entryId, '{"summary": "Claude **works** in the CMS."}');
    const zip = opencms('export', 'Demo Project', entryId, '--format', 'md', '--out', path.join(work, 'markdown-field.zip')).out;
    const md = spawnSync(PYTHON, ['-c', 'import sys, zipfile; z = zipfile.ZipFile(sys.argv[1]); print(next(z.read(n).decode() for n in z.namelist() if n.endswith(".md")))', zip.path], { encoding: 'utf8' }).stdout;
    expect(md).toContain('Claude **works** in the CMS.');

    const messages = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'opencms_markdown_field', arguments: { project: 'Demo Project', schema: 'press_release', field: 'summary', markdown: false } } },
    ];
    const r = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], { env: env(), input: messages.map(m => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', timeout: 120_000 });
    const replies = r.stdout.trim().split('\n').map(l => JSON.parse(l));
    expect(summaryOf(JSON.parse(replies[1].result.content[0].text).schema).options?.markdown).toBeUndefined();
  });

  it('move fields into groups and out, with their values', async () => {
    opencms('create-content-type', 'Demo Project', JSON.stringify({ title: 'Ticket', schema: [
      { uid: 'title', displayName: 'Title', type: 'text', required: true },
      { uid: 'owner', displayName: 'Owner', type: 'text' },
      { uid: 'details', displayName: 'Details', type: 'group', fields: [{ uid: 'priority', displayName: 'Priority', type: 'text' }] },
    ] }));
    const ticket = opencms('create-entry', 'Demo Project', 'ticket', '{"title": "Leak", "owner": "Ada", "details": {"priority": "high"}}').out;

    const moved = opencms('move-field', 'Demo Project', 'ticket', 'owner', '--into', 'details', '--after', 'priority');
    expect(moved.code, moved.stderr).toBe(0);
    expect(moved.out.schema.map((f: { uid: string }) => f.uid)).toEqual(['title', 'details']);
    expect(opencms('entry', 'Demo Project', ticket.id).out.fields).toEqual({ title: 'Leak', details: { priority: 'high', owner: 'Ada' } });
    expect(opencms('move-field', 'Demo Project', 'ticket', 'title', '--into', 'nope')).toMatchObject({ code: 1, err: { status: 400 } });

    const messages = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'opencms_move_field', arguments: { project: 'Demo Project', content_type: 'ticket', field: 'details.owner', into: '' } } },
    ];
    const r = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], { env: env(), input: messages.map(m => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', timeout: 120_000 });
    const replies = r.stdout.trim().split('\n').map(l => JSON.parse(l));
    expect(JSON.parse(replies[1].result.content[0].text).schema.map((f: { uid: string }) => f.uid)).toEqual(['title', 'details', 'owner']);
    expect(opencms('entry', 'Demo Project', ticket.id).out.fields).toEqual({ title: 'Leak', details: { priority: 'high' }, owner: 'Ada' });

    // Inside a global field: the values move in every content type using it.
    opencms('create-global-field', 'Demo Project', JSON.stringify({ title: 'Site', schema: [
      { uid: 'city', displayName: 'City', type: 'text' }, { uid: 'map', displayName: 'Map', type: 'group', fields: [{ uid: 'pin', displayName: 'Pin', type: 'text' }] },
    ] }));
    opencms('update-content-type', 'Demo Project', 'ticket', JSON.stringify({ schema: [
      ...opencms('content-type', 'Demo Project', 'ticket').out.schema, { uid: 'site', displayName: 'Site', type: 'global_field', globalFieldUid: 'site' },
    ] }));
    opencms('update-entry', 'Demo Project', ticket.id, '{"site": {"city": "Oslo", "map": {"pin": "59.9,10.7"}}}');
    const inside = opencms('move-field', 'Demo Project', 'site', 'city', '--into', 'map', '--global');
    expect(inside.code, inside.stderr).toBe(0);
    expect(opencms('entry', 'Demo Project', ticket.id).out.fields.site).toEqual({ map: { pin: '59.9,10.7', city: 'Oslo' } });
  });

  it('move fields inside a team section, with its pages’ values', async () => {
    opencms('create-section', 'Demo Team', JSON.stringify({ title: 'Checks', titleField: 'title', fields: [
      { uid: 'title', displayName: 'Page title', type: 'text', required: true },
      { uid: 'owner', displayName: 'Owner', type: 'text' },
      { uid: 'details', displayName: 'Details', type: 'group', fields: [{ uid: 'note', displayName: 'Note', type: 'text' }] },
    ] }));
    opencms('create-content-type', 'Demo Project', JSON.stringify({ title: 'Audit', schema: [
      { uid: 'title', displayName: 'Title', type: 'text', required: true },
      { uid: 'pages', displayName: 'Pages', type: 'blocks', library: true, blocks: [] },
    ] }));
    const audit = opencms('create-entry', 'Demo Project', 'audit', '{"title": "Q4"}').out;
    opencms('add-page', 'Demo Project', audit.id, 'checks', '--values', '{"title": "Doors", "owner": "Ada"}');

    const moved = opencms('move-section-field', 'Demo Team', 'checks', 'owner', '--into', 'details');
    expect(moved.code, moved.stderr).toBe(0);
    expect(opencms('entry', 'Demo Project', audit.id).out.fields.pages).toEqual([{ _block: 'checks', title: 'Doors', details: { owner: 'Ada' } }]);

    const messages = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'opencms_move_section_field', arguments: { team: 'Demo Team', section: 'checks', field: 'details.owner', into: '' } } },
    ];
    const r = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], { env: env(), input: messages.map(m => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', timeout: 120_000 });
    expect(JSON.parse(r.stdout.trim().split('\n').map(l => JSON.parse(l))[1].result.content[0].text)).toMatchObject({ uid: 'checks', version: 3 });
    expect(opencms('entry', 'Demo Project', audit.id).out.fields.pages).toEqual([{ _block: 'checks', title: 'Doors', details: {}, owner: 'Ada' }]);
  });

  it('copy fields, with everything in them, within a schema and into others', async () => {
    opencms('create-content-type', 'Demo Project', JSON.stringify({ title: 'Visit', schema: [
      { uid: 'title', displayName: 'Title', type: 'text', required: true },
      { uid: 'contacts', displayName: 'Contacts', type: 'group', multiple: true, fields: [{ uid: 'name', displayName: 'Name', type: 'text' }] },
      { uid: 'parts', displayName: 'Parts', type: 'blocks', blocks: [
        { uid: 'note', displayName: 'Note', type: 'group', titleField: 'text', fields: [{ uid: 'text', displayName: 'Text', type: 'text' }] },
      ] },
    ] }));
    const uids = (schema: { uid: string }[]) => schema.map(f => f.uid);

    // In place: a name and uid of its own, after the title.
    const dup = opencms('copy-field', 'Demo Project', 'visit', 'contacts', '--after', 'title');
    expect(dup.code, dup.stderr).toBe(0);
    expect(dup.out).toMatchObject({ field: 'contacts_copy', displayName: 'Contacts (copy)', type: 'group' });
    // A group pasted as a block type (no longer a list), and a block type as a group.
    expect(opencms('copy-field', 'Demo Project', 'visit', 'contacts', '--into', 'parts').out).toMatchObject({ field: 'parts.contacts' });
    expect(opencms('copy-field', 'Demo Project', 'visit', 'parts.note', '--into', 'contacts').out).toMatchObject({ field: 'contacts.note' });
    const visit = opencms('content-type', 'Demo Project', 'visit').out;
    expect(uids(visit.schema)).toEqual(['title', 'contacts_copy', 'contacts', 'parts']);
    expect(visit.schema[1].fields).toEqual(visit.schema[2].fields.slice(0, 1));
    expect(visit.schema[3].blocks[1]).toEqual({ uid: 'contacts', displayName: 'Contacts', type: 'group', fields: [{ uid: 'name', displayName: 'Name', type: 'text' }] });
    expect(visit.schema[2].fields[1]).toEqual({ uid: 'note', displayName: 'Note', type: 'group', fields: [{ uid: 'text', displayName: 'Text', type: 'text' }] });
    // Where the schema can't have it: a blocks field in a team section.
    expect(opencms('copy-field', 'Demo Project', 'visit', 'parts', '--to', 'section:checks')).toMatchObject({ code: 1, err: { status: 400 } });

    // Through MCP, into another content type and into a team section.
    const messages = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'opencms_copy_field', arguments: { project: 'Demo Project', source: 'visit', field: 'contacts', to: 'ticket', after: 'title' } } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'opencms_copy_field', arguments: { project: 'Demo Project', source: 'visit', field: 'contacts', to: 'section:checks' } } },
    ];
    const r = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], { env: env(), input: messages.map(m => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', timeout: 120_000 });
    const replies = r.stdout.trim().split('\n').map(l => JSON.parse(l));
    expect(JSON.parse(replies[1].result.content[0].text)).toMatchObject({ field: 'contacts', into: 'content type "ticket"' });
    expect(uids(opencms('content-type', 'Demo Project', 'ticket').out.schema).slice(0, 2)).toEqual(['title', 'contacts']);
    expect(JSON.parse(replies[2].result.content[0].text)).toMatchObject({ field: 'contacts', into: 'section "checks"' });
    expect(opencms('section', 'Demo Team', 'checks').out.fields.at(-1)).toMatchObject({ uid: 'contacts', multiple: true });
  });

  it('manage a team’s members and roles, picking people from the organization', async () => {
    for (const name of ['Short Lived', 'Shorter Lived']) {
      const team = opencms('api', 'POST', '/teams', '--data', JSON.stringify({ name }));
      expect(team.code, team.stderr).toBe(0);
      expect(opencms('create-project', team.out.id, `${name} Project`).code).toBe(0);
    }
    const roles = (r: { out: { user: { email: string }; teamRole: string }[] }) => Object.fromEntries(r.out.map(m => [m.user.email, m.teamRole]));

    expect(opencms('people').out.map((u: { email: string }) => u.email)).toEqual(expect.arrayContaining(['admin@opencms.dev', 'user@opencms.dev']));
    expect(roles(opencms('team-members', 'Short Lived'))).toEqual({ 'admin@opencms.dev': 'team_owner' });
    expect(roles(opencms('add-team-member', 'Short Lived', 'user@opencms.dev'))).toEqual({ 'admin@opencms.dev': 'team_owner', 'user@opencms.dev': 'member' });
    expect(roles(opencms('set-team-role', 'Short Lived', 'Demo User', 'team_admin'))['user@opencms.dev']).toBe('team_admin');
    expect(opencms('add-team-member', 'Short Lived', 'nobody@example.com')).toMatchObject({ code: 1, err: { status: 404 } });

    const messages = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'opencms_team_members', arguments: { team: 'Short Lived', action: 'set_role', person: 'user@opencms.dev', role: 'team_owner' } } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'opencms_team_members', arguments: { team: 'Short Lived', action: 'remove', person: 'user@opencms.dev' } } },
    ];
    const r = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], { env: env(), input: messages.map(m => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', timeout: 120_000 });
    const replies = r.stdout.trim().split('\n').map(l => JSON.parse(l));
    expect(roles({ out: JSON.parse(replies[1].result.content[0].text) })['user@opencms.dev']).toBe('team_owner');
    expect(roles({ out: JSON.parse(replies[2].result.content[0].text) })).toEqual({ 'admin@opencms.dev': 'team_owner' });
  });

  it('manage a project’s roles and members', async () => {
    // In a team and project made by the step above.
    expect(opencms('add-team-member', 'Shorter Lived', 'user@opencms.dev').code).toBe(0);
    const P = 'Shorter Lived Project';
    const editor = opencms('set-role', P, 'editor', '--revoke', 'entries.delete.any', '--grant', 'templates.manage');
    expect(editor.code, editor.stderr).toBe(0);
    expect(editor.out.effective).toContain('templates.manage');
    expect(editor.out.effective).not.toContain('entries.delete.any');
    expect(opencms('limit-role', P, 'Editor', '--none').out).toMatchObject({ role: 'editor', contentTypes: [] });
    expect(opencms('set-role', P, 'editor', '--reset').out.effective).toContain('entries.delete.any');
    expect(opencms('set-role', P, 'admin', '--grant', 'project.delete')).toMatchObject({ code: 1, err: { status: 400 } });

    expect(opencms('create-role', P, 'Legal reviewer', '--from', 'editor').out).toMatchObject({ name: 'Legal reviewer', custom: true });
    const added = opencms('add-project-member', P, 'user@opencms.dev', '--role', 'Legal reviewer');
    expect(added.code, added.stderr).toBe(0);
    expect(added.out.find((m: { user: { email: string } }) => m.user.email === 'user@opencms.dev')).toMatchObject({ roleName: 'Legal reviewer' });
    expect(opencms('delete-role', P, 'Legal reviewer')).toMatchObject({ code: 1, err: { status: 409, details: { code: 'role_in_use' } } });

    const messages = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'opencms_project_members', arguments: { project: P, action: 'set_role', person: 'Demo User', role: 'author' } } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'opencms_roles', arguments: { project: P, action: 'delete', role: 'Legal reviewer' } } },
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'opencms_project_members', arguments: { project: P, action: 'remove', person: 'Demo User' } } },
    ];
    const r = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], { env: env(), input: messages.map(m => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', timeout: 120_000 });
    const replies = r.stdout.trim().split('\n').map(l => JSON.parse(l));
    expect(JSON.parse(replies[1].result.content[0].text).find((m: { user: { name: string } }) => m.user.name === 'Demo User')).toMatchObject({ role: 'author' });
    expect(JSON.parse(replies[2].result.content[0].text)).toEqual({ deleted: expect.stringMatching(/^custom:/), name: 'Legal reviewer' });
    expect(JSON.parse(replies[3].result.content[0].text).map((m: { user: { name: string } }) => m.user.name)).toEqual(['Demo Admin']);
  });

  it('manage a project’s languages, removing one only once confirmed', async () => {
    // In the project made by the steps above.
    const P = 'Shorter Lived Project';
    expect(opencms('add-language', P, 'fr-fr', 'French').out.locales.map((l: { code: string }) => l.code)).toEqual(['en-us', 'fr-fr']);
    const ca = opencms('add-language', P, 'fr-ca', 'Canadian French', '--fallback', 'fr-fr');
    expect(ca.code, ca.stderr).toBe(0);
    expect(ca.out.locales.at(-1)).toEqual({ code: 'fr-ca', name: 'Canadian French', fallback: 'fr-fr' });
    expect(opencms('set-language', P, 'fr-ca', '--no-fallback').out.locales.at(-1)).toEqual({ code: 'fr-ca', name: 'Canadian French' });
    expect(opencms('remove-language', P, 'fr-ca').out).toMatchObject({ removed: false, language: { code: 'fr-ca' } });
    expect(opencms('languages', P).out.locales).toHaveLength(3);

    const messages = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'opencms_languages', arguments: { project: P, action: 'remove', code: 'fr-ca', confirm: 'fr-ca' } } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'opencms_languages', arguments: { project: P } } },
    ];
    const r = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], { env: env(), input: messages.map(m => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', timeout: 120_000 });
    const replies = r.stdout.trim().split('\n').map(l => JSON.parse(l));
    expect(JSON.parse(replies[1].result.content[0].text)).toMatchObject({ removed: true });
    expect(JSON.parse(replies[2].result.content[0].text).locales.map((l: { code: string }) => l.code)).toEqual(['en-us', 'fr-fr']);
  });

  it('create projects and global fields, add blueprints and move entries along through the MCP server', async () => {
    const call = (id: number, name: string, args: object) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
    const messages = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
      call(2, 'opencms_create_project', { team: 'Demo Team', name: 'Tool Project' }),
      call(3, 'opencms_global_fields', { project: 'Tool Project', action: 'create', definition: { title: 'Address', schema: [{ uid: 'street', displayName: 'Street', type: 'text' }] } }),
      call(4, 'opencms_blueprints', { project: 'Tool Project' }),
      call(5, 'opencms_create_content_type', { project: 'Tool Project', definition: { title: 'Note', schema: [{ uid: 'title', displayName: 'Title', type: 'text', required: true }] } }),
      call(6, 'opencms_create_entry', { project: 'Tool Project', content_type: 'note', fields: { title: 'Hello' } }),
    ];
    const run = (msgs: object[]) => {
      const r = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], { env: env(), input: msgs.map(m => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', timeout: 120_000 });
      return r.stdout.trim().split('\n').map(l => JSON.parse(l)).map(reply => reply.result?.content ? JSON.parse(reply.result.content[0].text) : reply.result);
    };
    const out = run(messages);
    expect(out[1]).toMatchObject({ name: 'Tool Project', slug: 'tool-project' });
    expect(out[2]).toMatchObject({ uid: 'address', version: 1 });
    expect(out[3].map((b: { title: string }) => b.title).length).toBeGreaterThan(0);
    const entry = out[5].id as string;

    const more = run([messages[0]!,
      call(2, 'opencms_move_entry', { project: 'Tool Project', entry_id: entry, to: 'in_review' }),
      call(3, 'opencms_move_entry', { project: 'Tool Project', entry_id: entry, to: 'approved' }),
      call(4, 'opencms_publish_entry', { project: 'Tool Project', entry_id: entry }),
      call(5, 'opencms_templates', { project: 'Tool Project', content_type: 'note' }),
    ]);
    expect(more[2]).toMatchObject({ workflowStage: 'approved' });
    expect(opencms('entry', 'Tool Project', entry).out.published.map((p: { environment: string }) => p.environment)).toEqual(['production']);
    expect(more[4]).toEqual([]);
  });

  it('look through an entry’s history, restore a version, and delete what’s no longer needed', async () => {
    // In the project made by the step above.
    const P = 'Tool Project';
    const made = opencms('create-entry', P, 'note', JSON.stringify({ title: 'Draft one' }));
    expect(made.code, made.stderr).toBe(0);
    const id = made.out.id as string;
    expect(opencms('workflow', P, id, 'in_review').code).toBe(0);   // a version of its own
    const history = opencms('history', P, id);
    expect(history.out.map((v: { version: number }) => v.version)).toEqual([2, 1]);
    expect(opencms('restore', P, id, '1').out).toMatchObject({ version: 3, title: 'Draft one' });
    expect(opencms('delete-content-type', P, 'note')).toMatchObject({ code: 1, err: { status: 409, details: { code: 'has_entries' } } });

    const messages = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'opencms_delete', arguments: { project: P, what: 'entry', id } } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'opencms_delete', arguments: { project: P, what: 'global_field', id: 'address' } } },
    ];
    const r = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], { env: env(), input: messages.map(m => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', timeout: 120_000 });
    const replies = r.stdout.trim().split('\n').map(l => JSON.parse(l));
    expect(JSON.parse(replies[1].result.content[0].text)).toEqual({ trashed: id, title: 'Draft one' });
    expect(JSON.parse(replies[2].result.content[0].text)).toEqual({ deleted: 'address' });
    // The step above's note is still there, so make one with no entries to delete.
    expect(opencms('create-content-type', P, JSON.stringify({ title: 'Scratch', schema: [{ uid: 'title', displayName: 'Title', type: 'text', required: true }] })).code).toBe(0);
    expect(opencms('delete-content-type', P, 'scratch').out).toEqual({ deleted: 'scratch' });
  });

  it('restore entries from the Trash, empty it, and publish or unpublish later', async () => {
    // "Draft one", deleted by the step above, is in the Trash.
    const P = 'Tool Project';
    const trash = opencms('trash', P);
    expect(trash.code, trash.stderr).toBe(0);
    expect(trash.out).toMatchObject({ total: 1, retentionDays: 30, items: [{ title: 'Draft one', deletedBy: { name: 'Demo Admin' } }] });
    const id = trash.out.items[0].id as string;
    expect(opencms('restore-entry', P, id).out).toMatchObject({ id, workflowStage: 'draft' });
    expect(opencms('trash', P).out.total).toBe(0);

    const days = (n: number) => new Date(Date.now() + n * 24 * 60 * 60 * 1000).toISOString();
    const publish = opencms('schedule-publish', P, id, '--at', days(2), '--env', 'production,staging');
    expect(publish.code, publish.stderr).toBe(0);
    expect(publish.out).toMatchObject([
      { action: 'publish', environment: 'production', status: 'scheduled', entry: { title: 'Draft one' } },
      { action: 'publish', environment: 'staging', status: 'scheduled' },
    ]);
    const unpublish = opencms('schedule-unpublish', P, id, '--at', days(3));
    expect(unpublish.code, unpublish.stderr).toBe(0);
    expect(opencms('cancel-scheduled', P, unpublish.out[0].id).out).toMatchObject({ status: 'cancelled', action: 'unpublish' });
    expect(opencms('scheduled', P, '--entry', id).out).toMatchObject({
      upcoming: [{ environment: 'production' }, { environment: 'staging' }],
      recent: [{ action: 'unpublish', status: 'cancelled', cancelledBy: { name: 'Demo Admin' } }],
    });
    expect(opencms('schedule-publish', P, id, '--at', '2020-01-01T09:00')).toMatchObject({ code: 1, err: { status: 400 } });

    const call = (n: number, name: string, args: object) => ({ jsonrpc: '2.0', id: n, method: 'tools/call', params: { name, arguments: args } });
    const messages = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
      call(2, 'opencms_scheduled', { project: P, action: 'cancel', scheduled_id: publish.out[0].id }),
      call(3, 'opencms_scheduled', { project: P, action: 'unpublish', entry_id: id, at: days(4), environments: ['staging'] }),
      call(4, 'opencms_delete', { project: P, what: 'entry', id }),
      call(5, 'opencms_scheduled', { project: P }),
      call(6, 'opencms_trash', { project: P }),
      call(7, 'opencms_trash', { project: P, action: 'restore', entry_id: id }),
      call(8, 'opencms_delete', { project: P, what: 'entry', id }),
      call(9, 'opencms_trash', { project: P, action: 'empty' }),
    ];
    const r = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], { env: env(), input: messages.map(m => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', timeout: 120_000 });
    const out = r.stdout.trim().split('\n').map(l => JSON.parse(l)).map(reply => reply.result?.content ? JSON.parse(reply.result.content[0].text) : reply.result);
    expect(out[1]).toMatchObject({ environment: 'production', status: 'cancelled' });
    expect(out[2]).toMatchObject([{ action: 'unpublish', environment: 'staging', status: 'scheduled' }]);
    expect(out[3]).toEqual({ trashed: id, title: 'Draft one' });
    // Moving it to the Trash cancelled what was still scheduled for it.
    expect(out[4].upcoming).toEqual([]);
    expect(out[4].recent).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: 'publish', environment: 'staging', status: 'cancelled', error: 'The entry was moved to the Trash' }),
      expect.objectContaining({ action: 'unpublish', environment: 'staging', status: 'cancelled', error: 'The entry was moved to the Trash' }),
    ]));
    expect(out[5]).toMatchObject({ total: 1, canEmpty: true, items: [{ id, title: 'Draft one' }] });
    expect(out[6]).toMatchObject({ id, workflowStage: 'draft' });
    expect(out[7]).toEqual({ trashed: id, title: 'Draft one' });
    expect(out[8]).toEqual({ deleted: 1 });
    expect(opencms('trash', P).out.total).toBe(0);
    expect(opencms('entry', P, id)).toMatchObject({ code: 1, err: { status: 404 } });
  });

  it('make a field unique, act on many entries at once, set how long records are kept and read notifications', async () => {
    const P = 'Tool Project';
    const projects = opencms('projects').out as { id: string; name: string }[];
    const toolId = projects.find(p => p.name === P)!.id;
    const demoId = projects.find(p => p.name === 'Demo Project')!.id;
    const mcp = (...calls: [string, object][]) => {
      const messages = [
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
        ...calls.map(([name, args], n) => ({ jsonrpc: '2.0', id: n + 2, method: 'tools/call', params: { name, arguments: args } })),
      ];
      const r = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], { env: env(), input: messages.map(m => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', timeout: 120_000 });
      return r.stdout.trim().split('\n').map(l => JSON.parse(l)).slice(1).map(reply => JSON.parse(reply.result.content[0].text));
    };

    // Unique fields: opencms.py unique-field and opencms_unique_field.
    expect(opencms('create-content-type', P, JSON.stringify({ title: 'Product', titleField: 'title', schema: [
      { uid: 'title', displayName: 'Title', type: 'text', required: true }, { uid: 'code', displayName: 'Code', type: 'text' }] })).out).toMatchObject({ uid: 'product' });
    const unique = opencms('unique-field', P, 'product', 'code');
    expect(unique.code, unique.stderr).toBe(0);
    const blue = opencms('create-entry', P, 'product', JSON.stringify({ title: 'Blue mug', code: 'MUG-1' })).out.id as string;
    expect(opencms('create-entry', P, 'product', JSON.stringify({ title: 'Red mug', code: ' mug-1' })).err)
      .toMatchObject({ status: 400, details: { code: 'invalid_entry', errors: { code: 'Already used by "Blue mug"' } } });
    expect(opencms('unique-field', P, 'product', 'code', '--off').code).toBe(0);
    const red = opencms('create-entry', P, 'product', JSON.stringify({ title: 'Red mug', code: 'mug-1' })).out.id as string;
    expect(opencms('unique-field', P, 'product', 'code')).toMatchObject({ code: 1, err: { status: 409, details: { code: 'duplicate_values' } } });
    mcp(['opencms_unique_field', { project: P, content_type: 'product', field: 'title' }]);
    const schema = opencms('api', 'GET', `/projects/${toolId}/content-types/product`).out.schema as { uid: string; unique?: boolean }[];
    expect(schema).toMatchObject([{ uid: 'title', unique: true }, { uid: 'code' }]);
    expect(schema[1]!.unique).toBeUndefined();

    // Bulk actions: opencms.py bulk and opencms_bulk.
    expect(opencms('bulk', P, 'submit', '--content-type', 'product').out).toMatchObject({ summary: '2 submitted for review' });
    expect(opencms('bulk', P, 'return-to-draft', '--ids', `${blue},${red}`).out).toMatchObject({ summary: '2 returned to draft' });
    const bulk = mcp(
      ['opencms_bulk', { project: P, action: 'trash', content_type: 'product' }],
      ['opencms_bulk', { project: P, action: 'delete_forever', entry_ids: [blue, red] }],
    );
    expect(bulk[0]).toMatchObject({ summary: '2 moved to the Trash' });
    expect(bulk[1]).toMatchObject({ summary: '2 deleted forever', results: [{ title: 'Blue mug', ok: true }, { title: 'Red mug', ok: true }] });
    expect(opencms('delete-content-type', P, 'product').out).toEqual({ deleted: 'product' });

    // Data retention: opencms.py retention / set-retention and opencms_retention.
    const before = opencms('retention').out.settings as Record<string, number | null>;
    expect(before).toHaveProperty('jobs');
    expect(opencms('set-retention', '--jobs', '14', '--exports', '30').out).toMatchObject({ settings: { jobs: 14, exports: 30 } });
    expect(opencms('set-retention', '--jobs', '0')).toMatchObject({ code: 1, err: { status: 400 } });
    expect(mcp(['opencms_retention', { action: 'set', settings: { jobs: before.jobs, exports: before.exports } }])[0])
      .toMatchObject({ settings: { jobs: before.jobs, exports: before.exports } });
    expect(mcp(['opencms_retention', {}])[0].settings).toEqual(before);

    // Notifications: Demo User submits an entry of the Demo Project, which its owner may approve.
    opencms('read-notifications', '--all');
    await ui.logout();
    await ui.login('user@opencms.dev');
    const entry = await ui.api<{ id: string; version: number }>(`/projects/${demoId}/entries`, 'POST', {
      contentType: 'meeting_notes', fields: { title: 'Skills check', date: '2026-12-04', summary: 'For Claude to see.' },
    });
    await ui.api(`/projects/${demoId}/entries/${entry.id}/workflow`, 'POST', { to: 'in_review', version: entry.version });
    await ui.logout();
    await ui.login('admin@opencms.dev');

    const unread = opencms('notifications', '--unread');
    expect(unread.code, unread.stderr).toBe(0);
    expect(unread.out).toMatchObject([{ type: 'review_requested', text: 'Demo User submitted “Skills check” for review', read: false, entryId: entry.id }]);
    expect(opencms('read-notifications', unread.out[0].id).out).toEqual({ marked: 1 });
    expect(opencms('read-notifications')).toMatchObject({ code: 1, err: { status: 400 } });
    const notes = mcp(['opencms_notifications', {}], ['opencms_notifications', { action: 'read', all: true }]);
    expect(notes[0][0]).toMatchObject({ text: 'Demo User submitted “Skills check” for review', read: true });
    expect(notes[1]).toEqual({ marked: 0 });
    expect(opencms('notifications', '--unread').out).toEqual([]);

    // Leave the Demo Project as it was for the other test files.
    opencms('api', 'DELETE', `/projects/${demoId}/entries/${entry.id}`);
    opencms('api', 'DELETE', `/projects/${demoId}/trash/${entry.id}`);
  });

  it('manage the project’s files and templates', async () => {
    // In the project made by the steps above.
    const P = 'Tool Project';
    const photo = path.join(work, 'quay.png');   // a 1×1 PNG
    await writeFile(photo, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64'));
    expect(opencms('upload', P, photo).code).toBe(0);
    expect(opencms('update-asset', P, 'quay.png', '--title', 'Quay', '--alt', 'The quay').out).toMatchObject({ title: 'Quay', alt: 'The quay' });
    const saved = opencms('download-asset', P, 'Quay', '--format', 'webp', '--out', work);
    expect(saved.code, saved.stderr).toBe(0);
    expect(saved.out.filename).toBe('quay.webp');
    expect((await readFile(saved.out.path)).subarray(8, 12).toString()).toBe('WEBP');
    expect(opencms('delete-asset', P, 'Quay').out).toMatchObject({ title: 'Quay' });

    expect(opencms('create-template', P, 'note', 'Handout').code).toBe(0);
    expect(opencms('update-template', P, 'Handout', JSON.stringify({ name: 'Leaflet' })).out).toMatchObject({ name: 'Leaflet', version: 2 });
    const messages = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'opencms_template', arguments: { project: P, template: 'Leaflet' } } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'opencms_template', arguments: { project: P, template: 'Leaflet', action: 'delete' } } },
    ];
    const r = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], { env: env(), input: messages.map(m => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', timeout: 120_000 });
    const replies = r.stdout.trim().split('\n').map(l => JSON.parse(l));
    expect(JSON.parse(replies[1].result.content[0].text)).toMatchObject({ name: 'Leaflet', kind: 'blocks' });
    expect(JSON.parse(replies[2].result.content[0].text)).toMatchObject({ deleted: expect.any(String) });
  });

  it('compare versions, search, sort files into folders, import entries, comment, see who’s editing, add stages and caption pictures', async () => {
    // A project of its own, so the Demo Project's workflow stays as other test files expect it.
    const team = (opencms('teams').out as { id: string; name: string }[]).find(t => t.name === 'Demo Team')!.id;
    expect(opencms('create-project', team, 'Release Three').code).toBe(0);
    const P = 'Release Three';
    expect(opencms('add-project-member', P, 'user@opencms.dev', '--role', 'editor').code).toBe(0);
    expect(opencms('create-content-type', P, JSON.stringify({ title: 'Story', titleField: 'title', schema: [
      { uid: 'title', displayName: 'Title', type: 'text', required: true },
      { uid: 'summary', displayName: 'Summary', type: 'multiline' },
      { uid: 'photo', displayName: 'Photo', type: 'asset', options: { kind: 'image' } },
    ] })).out).toMatchObject({ uid: 'story' });
    const id = opencms('create-entry', P, 'story', JSON.stringify({ title: 'Harbor opens', summary: 'First draft' })).out.id as string;
    expect(opencms('workflow', P, id, 'in_review').code).toBe(0);   // a version of its own
    expect(opencms('update-entry', P, id, JSON.stringify({ summary: 'Second draft' })).code).toBe(0);

    // Version compare and full-text search.
    const compared = opencms('compare-versions', P, id, '1');
    expect(compared.code, compared.stderr).toBe(0);
    expect(compared.out).toMatchObject({ from: { version: 1 }, to: { current: true }, changes: [{ label: 'Summary', kind: 'changed', before: 'First draft', after: 'Second draft' }] });
    expect(opencms('entries', P, '--search', 'second draft').out).toMatchObject({ total: 1, items: [{ title: 'Harbor opens', match: { field: 'Summary', text: 'Second draft' } }] });

    // Asset folders, and a caption for the picture.
    await writeFile(path.join(work, 'r3-quay.png'), PNG);
    const photo = opencms('upload', P, 'r3-quay.png').out.id as string;
    expect(opencms('create-folder', P, 'Photos').out).toMatchObject({ name: 'Photos', assets: 0 });
    expect(opencms('move-assets', P, 'r3-quay.png', '--folder', 'Photos').out).toEqual({ moved: 1 });
    expect(opencms('folders', P).out).toMatchObject({ unfiled: 0, items: [{ name: 'Photos', assets: 1 }] });
    expect(opencms('update-entry', P, id, JSON.stringify({ photo })).code).toBe(0);
    expect(opencms('set-caption', P, id, 'photo', 'The quay').out).toMatchObject({ field: 'photo', caption: 'The quay' });
    expect(opencms('entry', P, id).out.fields.photo).toEqual({ assetId: photo, caption: 'The quay' });

    // Importing entries from a CSV file.
    await writeFile(path.join(work, 'stories.csv'), 'Title,Summary\r\nNight market,Stalls by the water\r\n');
    expect(opencms('import-entries', P, 'story', 'stories.csv', '--preview').out).toMatchObject({ counts: { rows: 1, create: 1, problems: 0 } });
    expect(opencms('import-entries', P, 'story', 'stories.csv').out).toMatchObject({ created: 1, updated: 0, skipped: 0 });

    // Comments with a mention, resolved; who else has the entry open.
    const comment = opencms('comment', P, id, '@Demo User is the summary right?', '--field', 'summary');
    expect(comment.code, comment.stderr).toBe(0);
    expect(comment.out).toMatchObject({ fieldName: 'Summary', comments: [{ mentions: [{ name: 'Demo User' }] }] });
    expect(opencms('resolve-comment', P, id, comment.out.comments[0].id).out).toMatchObject({ resolved: true, resolvedBy: { name: 'Demo Admin' } });
    expect(opencms('comments', P, id, '--open').out).toMatchObject({ open: 0, threads: [] });
    expect(opencms('presence', P, id).out).toMatchObject({ editing: 0, people: [] });

    // Workflow stages.
    expect(opencms('add-stage', P, 'Legal review', '--moved-in-by', 'editor', '--moved-out-by', 'admin').out)
      .toMatchObject({ stages: [{ name: 'Legal review', enter: ['editor'], leave: ['admin'], entries: 0 }] });
    expect(opencms('workflow', P, id, 'Legal review').out).toMatchObject({ stageName: 'Legal review' });

    // The same through the MCP server.
    const mcp = (...calls: [string, object][]) => {
      const messages = [
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
        ...calls.map(([name, args], n) => ({ jsonrpc: '2.0', id: n + 2, method: 'tools/call', params: { name, arguments: args } })),
      ];
      const r = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], { env: env(), input: messages.map(m => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', timeout: 120_000 });
      return r.stdout.trim().split('\n').map(l => JSON.parse(l)).slice(1).map(reply => JSON.parse(reply.result.content[0].text));
    };
    const out = mcp(
      ['opencms_entry_history', { project: P, entry_id: id, compare: 1 }],
      ['opencms_list_entries', { project: P, query: 'stalls' }],
      ['opencms_asset_folders', { project: P }],
      ['opencms_import_entries', { project: P, content_type: 'story', path: path.join(work, 'stories.csv'), preview: true }],
      ['opencms_comments', { project: P, entry_id: id }],
      ['opencms_presence', { project: P, entry_id: id }],
      ['opencms_set_caption', { project: P, entry_id: id, field: 'photo', caption: 'The new quay' }],
      ['opencms_move_entry', { project: P, entry_id: id, to: 'draft' }],
      ['opencms_workflow_stages', { project: P, action: 'remove', stage: 'Legal review' }],
    );
    expect(out[0].changes).toEqual(expect.arrayContaining([expect.objectContaining({ label: 'Summary', before: 'First draft', after: 'Second draft' })]));
    expect(out[1]).toMatchObject({ total: 1, items: [{ title: 'Night market', match: { field: 'Summary' } }] });
    expect(out[2]).toMatchObject({ items: [{ name: 'Photos', assets: 1 }] });
    expect(out[3]).toMatchObject({ counts: { rows: 1, create: 1 } });
    expect(out[4]).toMatchObject({ open: 0, total: 1 });
    expect(out[5]).toMatchObject({ editing: 0 });
    expect(out[6]).toMatchObject({ field: 'photo', caption: 'The new quay' });
    expect(out[7]).toMatchObject({ workflowStage: 'draft' });
    expect(out[8]).toMatchObject({ workflow: [{ name: 'Draft' }, { name: 'In review' }, { name: 'Approved' }], stages: [] });

    expect(opencms('delete-project', P, '--confirm', 'release-three').code).toBe(0);
  });

  it('make reusable blocks, update content types to their versions, take removed fields out of templates and export Markdown without a zip', async () => {
    // A project of its own, deleted at the end with everything in it.
    const team = (opencms('teams').out as { id: string; name: string }[]).find(t => t.name === 'Demo Team')!.id;
    expect(opencms('create-project', team, 'Release Four').code).toBe(0);
    const P = 'Release Four';
    const json = (v: unknown) => JSON.stringify(v);
    const text = (uid: string, displayName: string) => ({ uid, displayName, type: 'text' });
    const title = { uid: 'title', displayName: 'Title', type: 'text', required: true };
    // A block template with this layout, made as the skill's docs show.
    const template = (contentType: string, name: string, layout: unknown[]) => {
      expect(opencms('create-template', P, contentType, name).code).toBe(0);
      const saved = opencms('update-template', P, name, json({ layout }));
      expect(saved.code, saved.stderr).toBe(0);
    };

    // A reusable block, offered in a content type's blocks field; deleting it is refused while it's used.
    expect(opencms('create-content-type', P, json({ title: 'Story', titleField: 'title', schema: [title,
      { uid: 'body', displayName: 'Body', type: 'blocks', blocks: [{ uid: 'note', displayName: 'Note', type: 'group', fields: [text('note_text', 'Note text')] }] },
    ] })).out).toMatchObject({ uid: 'story' });
    const created = opencms('create-reusable-block', P, json({ title: 'Quote', fields: [text('text', 'Text'), text('author', 'Author')] }));
    expect(created.code, created.stderr).toBe(0);
    expect(created.out).toMatchObject({ uid: 'quote', version: 1 });
    expect(opencms('add-reusable-block', P, 'story', 'body', 'quote').out)
      .toMatchObject({ version: 2, schema: [{ uid: 'title' }, { uid: 'body', blocks: [{ uid: 'note' }, { uid: 'quote', source: { uid: 'quote', version: 1 } }] }] });
    expect(opencms('reusable-blocks', P).out).toMatchObject([{ uid: 'quote', version: 1 }]);
    expect(opencms('delete-reusable-block', P, 'quote')).toMatchObject({ code: 1, err: { status: 409 } });

    // Version 2 drops the Author, which a template prints and an entry holds.
    template('story', 'Story kit', [
      { type: 'heading', level: 1, text: '{{title}}' },
      { type: 'repeat', path: 'body', alias: 'b', children: [{ type: 'text', text: '{{b.text}}' }, { type: 'text', text: '{{b.author}}' }] },
    ]);
    expect(opencms('create-entry', P, 'story', json({ title: 'Launch', body: [{ _block: 'quote', text: 'We did it', author: 'Ann' }] })).code).toBe(0);
    expect(opencms('update-reusable-block', P, 'quote', json({ fields: [text('text', 'Text')] })).out).toMatchObject({ version: 2 });
    expect(opencms('reusable-block-updates', P, 'quote').out)
      .toMatchObject({ version: 2, contentTypes: [{ uid: 'story', changes: [{ path: 'Body › Quote › Author', breaking: true }] }] });
    expect(opencms('apply-reusable-block', P, 'quote').err).toMatchObject({ status: 409, details: { code: 'breaking_changes',
      templateFields: [{ contentType: { uid: 'story' }, path: 'Story › Body › Quote › Author', entriesWithValue: 1, templates: [{ name: 'Story kit' }] }] } });
    expect(opencms('apply-reusable-block', P, 'quote', '--acknowledge', '--remove-from-templates').out).toMatchObject({ updated: [{ uid: 'story', version: 3 }] });
    expect(opencms('template', P, 'Story kit').out.layout[1].children).toEqual([expect.objectContaining({ text: '{{b.text}}' })]);
    expect(opencms('reusable-block', P, 'quote').out).toMatchObject({ version: 2, usedBy: [{ uid: 'story', uses: [{ label: 'Body › Quote', version: 2 }] }] });

    // A content type's removed field, out of its template too; then a Markdown export with no pictures is the .md alone.
    expect(opencms('create-content-type', P, json({ title: 'Fact sheet', titleField: 'title', schema: [title,
      { uid: 'summary', displayName: 'Summary', type: 'multiline' }, text('notes', 'Notes')] })).code).toBe(0);
    template('fact_sheet', 'Fact kit', [
      { type: 'heading', level: 1, text: '{{title}}' }, { type: 'text', text: '{{summary}}' }, { type: 'text', text: '{{notes}}' },
    ]);
    const fact = opencms('create-entry', P, 'fact_sheet', json({ title: 'Harbor facts', summary: 'Opens in May.', notes: 'Bring boots.' })).out.id as string;
    const withoutSummary = json({ schema: [title, text('notes', 'Notes')] });
    expect(opencms('update-content-type', P, 'fact_sheet', withoutSummary).err).toMatchObject({ status: 409, details: { code: 'breaking_changes',
      templateFields: [{ field: ['summary'], path: 'Summary', entriesWithValue: 1, templates: [{ name: 'Fact kit' }] }] } });
    expect(opencms('update-content-type', P, 'fact_sheet', withoutSummary, '--acknowledge', '--remove-from-templates').code).toBe(0);
    expect(opencms('template', P, 'Fact kit').out.layout.map((b: { text: string }) => b.text)).toEqual(['{{title}}', '{{notes}}']);
    const md = opencms('export', P, fact, '--format', 'md', '--out', work).out;
    expect(md.filename).toBe('Harbor facts - Default.md');
    expect(await readFile(md.path, 'utf8')).toContain('Bring boots.');

    // A global field's removed field, out of the templates of the content types using it.
    expect(opencms('create-global-field', P, json({ title: 'Contact', schema: [text('name', 'Name'), text('phone', 'Phone'), text('email', 'Email')] })).code).toBe(0);
    expect(opencms('create-content-type', P, json({ title: 'Person', titleField: 'title', schema: [title,
      { uid: 'contact', displayName: 'Contact', type: 'global_field', globalFieldUid: 'contact' }] })).code).toBe(0);
    template('person', 'Card', [
      { type: 'heading', level: 1, text: '{{title}}' }, { type: 'text', text: '{{contact.name}}' },
      { type: 'text', text: '{{contact.phone}}' }, { type: 'text', text: '{{contact.email}}' },
    ]);
    expect(opencms('create-entry', P, 'person', json({ title: 'Ann', contact: { name: 'Ann Lee', phone: '555 0100', email: 'ann@example.com' } })).code).toBe(0);
    const withoutPhone = json({ schema: [text('name', 'Name'), text('email', 'Email')] });
    expect(opencms('update-global-field', P, 'contact', withoutPhone).err).toMatchObject({ status: 409, details: { code: 'breaking_changes',
      templateFields: [{ contentType: { uid: 'person' }, path: 'Person › Contact › Phone', entriesWithValue: 1, templates: [{ name: 'Card' }] }] } });
    expect(opencms('update-global-field', P, 'contact', withoutPhone, '--acknowledge', '--remove-from-templates').code).toBe(0);
    expect(opencms('template', P, 'Card').out.layout.map((b: { text: string }) => b.text)).toEqual(['{{title}}', '{{contact.name}}', '{{contact.email}}']);

    // The same through the MCP server.
    const mcp = (...calls: [string, object][]) => {
      const messages = [
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
        ...calls.map(([name, args], n) => ({ jsonrpc: '2.0', id: n + 2, method: 'tools/call', params: { name, arguments: args } })),
      ];
      const r = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], { env: env(), input: messages.map(m => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', timeout: 120_000 });
      return r.stdout.trim().split('\n').map(l => JSON.parse(l)).slice(1).map(reply => ({ failed: !!reply.result.isError, out: JSON.parse(reply.result.content[0].text) }));
    };
    const out = mcp(
      ['opencms_reusable_blocks', { project: P, action: 'create', definition: { title: 'Media panel', fields: [text('caption', 'Caption')] } }],
      ['opencms_reusable_blocks', { project: P, action: 'add_to_content_type', uid: 'media_panel', content_type: 'story', blocks_field: 'body' }],
      ['opencms_reusable_blocks', { project: P, action: 'delete', uid: 'media_panel' }],
      ['opencms_reusable_blocks', { project: P, action: 'update', uid: 'media_panel', changes: { fields: [text('caption', 'Caption'), text('credit', 'Credit')] } }],
      ['opencms_reusable_blocks', { project: P, action: 'updates', uid: 'media_panel' }],
      ['opencms_reusable_blocks', { project: P, action: 'apply', uid: 'media_panel', content_types: ['story'], acknowledge: true }],
      ['opencms_reusable_blocks', { project: P, action: 'get', uid: 'media_panel' }],
      ['opencms_update_content_type', { project: P, uid: 'fact_sheet', changes: { schema: [title] } }],
      ['opencms_update_content_type', { project: P, uid: 'fact_sheet', changes: { schema: [title] }, acknowledge_breaking_changes: true, remove_from_templates: true }],
      ['opencms_global_fields', { project: P, action: 'update', uid: 'contact', changes: { schema: [text('name', 'Name')] }, acknowledge: true, remove_from_templates: true }],
      ['opencms_template', { project: P, template: 'Fact kit' }],
      ['opencms_template', { project: P, template: 'Card' }],
      ['opencms_export_entry', { project: P, entry_id: fact, format: 'md', out_dir: work }],
    );
    expect(out[0]).toMatchObject({ failed: false, out: { uid: 'media_panel', version: 1 } });
    expect(out[1]).toMatchObject({ failed: false, out: { version: 4 } });
    expect(out[2]).toMatchObject({ failed: true, out: { status: 409 } });
    expect(out[3]).toMatchObject({ failed: false, out: { version: 2 } });
    expect(out[4]).toMatchObject({ out: { version: 2, contentTypes: [{ uid: 'story', changes: [{ path: 'Body › Media panel › Credit', message: 'Added', breaking: false }] }] } });
    expect(out[5]).toMatchObject({ failed: false, out: { updated: [{ uid: 'story', version: 5 }] } });
    expect(out[6]).toMatchObject({ out: { usedBy: [{ uid: 'story', uses: [{ label: 'Body › Media panel', version: 2 }] }] } });
    expect(out[7]).toMatchObject({ failed: true, out: { status: 409, details: { code: 'breaking_changes', templateFields: [{ path: 'Notes', entriesWithValue: 1 }] } } });
    expect(out[8]).toMatchObject({ failed: false });
    expect(out[9]).toMatchObject({ failed: false });
    expect(out[10]!.out.layout.map((b: { text: string }) => b.text)).toEqual(['{{title}}']);
    expect(out[11]!.out.layout.map((b: { text: string }) => b.text)).toEqual(['{{title}}', '{{contact.name}}']);
    expect(out[12]).toMatchObject({ failed: false, out: { filename: 'Harbor facts - Default.md' } });

    expect(opencms('delete-project', P, '--confirm', 'release-four').code).toBe(0);
  });

  it('put content releases together and send them out, now or at a time set in advance', async () => {
    // A project of its own, deleted at the end with everything in it.
    const team = (opencms('teams').out as { id: string; name: string }[]).find(t => t.name === 'Demo Team')!.id;
    expect(opencms('create-project', team, 'Release Five').code).toBe(0);
    const P = 'Release Five';
    const days = (n: number) => new Date(Date.now() + n * 24 * 60 * 60 * 1000).toISOString();
    expect(opencms('create-content-type', P, JSON.stringify({ title: 'Notice', titleField: 'title', schema: [
      { uid: 'title', displayName: 'Title', type: 'text', required: true },
      { uid: 'body', displayName: 'Body', type: 'multiline', required: true },
    ] })).out).toMatchObject({ uid: 'notice' });
    const ready = opencms('create-entry', P, 'notice', JSON.stringify({ title: 'Harbor opens', body: 'On Monday.' })).out.id as string;
    const half = opencms('create-entry', P, 'notice', JSON.stringify({ title: 'Half done' })).out.id as string;   // no body yet

    // Put together: an entry that can't go stops it, and nothing goes.
    const created = opencms('create-release', P, 'Spring launch', '--env', 'production', '--description', 'Opening day');
    expect(created.code, created.stderr).toBe(0);
    expect(created.out).toMatchObject({ name: 'Spring launch', environment: 'production', description: 'Opening day', status: 'open', items: [] });
    const spring = created.out.id as string;
    expect(opencms('add-to-release', P, spring, ready, half).out).toMatchObject({ summary: '2 to publish' });
    expect(opencms('run-release', P, spring)).toMatchObject({ code: 1, err: { status: 409, details: { code: 'release_problems',
      problems: [{ title: 'Half done', message: expect.stringContaining('Fill in the required fields') }] } } });
    expect(opencms('entry', P, ready).out.published).toEqual([]);
    expect(opencms('remove-from-release', P, spring, half).out).toMatchObject({ summary: '1 to publish' });
    expect(opencms('run-release', P, spring).out).toMatchObject({ status: 'released', releasedBy: { name: 'Demo Admin' } });
    expect(opencms('entry', P, ready).out.published.map((p: { environment: string }) => p.environment)).toEqual(['production']);

    // Another one, to take it down later: scheduled, then cancelled.
    const ends = opencms('create-release', P, 'Spring ends').out.id as string;
    expect(opencms('add-to-release', P, ends, ready, '--unpublish').out).toMatchObject({ summary: '1 to unpublish', items: [{ action: 'unpublish', state: 'ok' }] });
    expect(opencms('schedule-release', P, ends, '--at', days(2)).out).toMatchObject({ status: 'scheduled', scheduledBy: { name: 'Demo Admin' } });
    expect(opencms('unschedule-release', P, ends).out).toMatchObject({ status: 'open', at: null });
    expect(opencms('releases', P, '--entry', ready).out.releases.map((r: { name: string; status: string }) => [r.name, r.status]))
      .toEqual([['Spring ends', 'open'], ['Spring launch', 'released']]);
    expect(opencms('delete-release', P, ends).code).toBe(0);

    // The same through the MCP server.
    const mcp = (...calls: [string, object][]) => {
      const messages = [
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
        ...calls.map(([name, args], n) => ({ jsonrpc: '2.0', id: n + 2, method: 'tools/call', params: { name, arguments: args } })),
      ];
      const r = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], { env: env(), input: messages.map(m => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', timeout: 120_000 });
      const parse = (s: string) => { try { return JSON.parse(s); } catch { return s; } };
      return r.stdout.trim().split('\n').map(l => JSON.parse(l)).slice(1).map(reply => ({ failed: !!reply.result.isError, out: parse(reply.result.content[0].text) }));
    };
    const [made] = mcp(['opencms_releases', { project: P, action: 'create', name: 'Night landing', description: 'After dark' }]);
    expect(made).toMatchObject({ failed: false, out: { name: 'Night landing', environment: 'production', status: 'open' } });
    const night = made!.out.id as string;
    const out = mcp(
      ['opencms_releases', { project: P, action: 'add', release_id: night, entry_ids: [half, ready], release_action: 'publish' }],
      ['opencms_releases', { project: P, action: 'run', release_id: night }],
      ['opencms_releases', { project: P, action: 'remove', release_id: night, entry_id: half }],
      ['opencms_releases', { project: P, action: 'schedule', release_id: night, at: days(1) }],
      ['opencms_releases', { project: P, action: 'get', release_id: night }],
      ['opencms_releases', { project: P, action: 'unschedule', release_id: night }],
      ['opencms_releases', { project: P, action: 'delete', release_id: night }],
      ['opencms_releases', { project: P }],
    );
    expect(out[0]).toMatchObject({ failed: false, out: { summary: '2 to publish' } });
    expect(out[1]).toMatchObject({ failed: true, out: { status: 409, details: { code: 'release_problems', problems: [{ title: 'Half done' }] } } });
    expect(out[2]).toMatchObject({ failed: false, out: { summary: '1 to publish' } });
    expect(out[3]).toMatchObject({ failed: false, out: { status: 'scheduled', at: expect.any(String) } });
    expect(out[4]).toMatchObject({ out: { name: 'Night landing', status: 'scheduled', items: [{ entry: { title: 'Harbor opens' }, action: 'publish' }] } });
    expect(out[5]).toMatchObject({ failed: false, out: { status: 'open' } });
    expect(out[6]).toMatchObject({ failed: false });
    expect(out[7]!.out.releases.map((r: { name: string }) => r.name)).toEqual(['Spring launch']);

    expect(opencms('delete-project', P, '--confirm', 'release-five').code).toBe(0);
  });

  it('save block options as a group, use it in many blocks fields and update the fields chosen to its versions', async () => {
    // A project of its own, deleted at the end with everything in it.
    const team = (opencms('teams').out as { id: string; name: string }[]).find(t => t.name === 'Demo Team')!.id;
    expect(opencms('create-project', team, 'Release Six').code).toBe(0);
    const P = 'Release Six';
    const json = (v: unknown) => JSON.stringify(v);
    const option = (uid: string, displayName: string, fieldUid: string) =>
      ({ uid, displayName, type: 'group', fields: [{ uid: fieldUid, displayName, type: 'text' }] });
    const text = option('text', 'Text', 'body');
    const image = option('image', 'Image', 'caption');

    // A content type with a blocks field per step, each with an option of its own.
    expect(opencms('create-content-type', P, json({ title: 'Report', titleField: 'title', schema: [
      { uid: 'title', displayName: 'Title', type: 'text', required: true },
      { uid: 'intro', displayName: 'Introduction', type: 'blocks', blocks: [option('quote', 'Quote', 'quote')] },
      { uid: 'findings', displayName: 'Findings', type: 'blocks', blocks: [option('note', 'Note', 'note')] },
    ] })).out).toMatchObject({ uid: 'report' });

    // A group for this content type only, used by both fields; deleting it is refused while it's used.
    const created = opencms('create-block-group', P, json({ title: 'Content blocks', contentType: 'report', blocks: [text, image] }));
    expect(created.code, created.stderr).toBe(0);
    expect(created.out).toMatchObject({ uid: 'content_blocks', version: 1, contentType: 'report' });
    expect(opencms('use-block-group', P, 'report', 'intro', 'content_blocks').out).toMatchObject({ version: 2, schema: [{ uid: 'title' },
      { uid: 'intro', group: { uid: 'content_blocks', version: 1 }, blocks: [{ uid: 'text', fromGroup: true }, { uid: 'image', fromGroup: true }, { uid: 'quote' }] }, { uid: 'findings' }] });
    expect(opencms('use-block-group', P, 'report', 'findings', 'content_blocks').out).toMatchObject({ version: 3 });
    expect(opencms('block-groups', P).out).toMatchObject([{ uid: 'content_blocks', title: 'Content blocks', contentType: 'report', blockCount: 2 }]);
    expect(opencms('delete-block-group', P, 'content_blocks')).toMatchObject({ code: 1, err: { status: 409 } });

    // Version 2 drops the Image, which an entry holds: reviewed, then given to the Introduction only, once confirmed.
    expect(opencms('create-entry', P, 'report', json({ title: 'Q1', intro: [{ _block: 'image', caption: 'The harbor' }] })).code).toBe(0);
    expect(opencms('update-block-group', P, 'content_blocks', json({ blocks: [text] })).out).toMatchObject({ version: 2 });
    const updates = opencms('block-group-updates', P, 'content_blocks').out;
    expect(updates).toMatchObject({ version: 2, contentTypes: [{ uid: 'report', fields: [{ label: 'Introduction', version: 1 }, { label: 'Findings', version: 1 }] }] });
    expect(updates.contentTypes[0].changes).toEqual(expect.arrayContaining([expect.objectContaining({ path: 'Introduction', breaking: true })]));
    expect(opencms('apply-block-group', P, 'content_blocks', '--fields', 'report.intro').err).toMatchObject({ status: 409, details: { code: 'breaking_changes' } });
    expect(opencms('apply-block-group', P, 'content_blocks', '--fields', 'report.intro', '--acknowledge').out)
      .toMatchObject({ updated: [{ uid: 'report', version: 4, fields: ['Introduction'] }] });
    expect(opencms('block-group', P, 'content_blocks').out).toMatchObject({ version: 2, usedBy: [{ uid: 'report', uses: [
      { label: 'Introduction', version: 2, localBlocks: ['Quote'] }, { label: 'Findings', version: 1, localBlocks: ['Note'] }] }] });

    // Detached, the Findings keep every option as their own.
    expect(opencms('detach-block-group', P, 'report', 'findings').out).toMatchObject({ version: 5, schema: [{ uid: 'title' }, { uid: 'intro' },
      { uid: 'findings', blocks: [{ uid: 'text' }, { uid: 'image' }, { uid: 'note' }] }] });
    expect(opencms('content-type', P, 'report').out.schema[2].group).toBeUndefined();

    // The same through the MCP server, with a group for every content type.
    const mcp = (...calls: [string, object][]) => {
      const messages = [
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
        ...calls.map(([name, args], n) => ({ jsonrpc: '2.0', id: n + 2, method: 'tools/call', params: { name, arguments: args } })),
      ];
      const r = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], { env: env(), input: messages.map(m => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', timeout: 120_000 });
      const parse = (s: string) => { try { return JSON.parse(s); } catch { return s; } };
      return r.stdout.trim().split('\n').map(l => JSON.parse(l)).slice(1).map(reply => ({ failed: !!reply.result.isError, out: parse(reply.result.content[0].text) }));
    };
    const out = mcp(
      ['opencms_block_groups', { project: P, action: 'create', definition: { title: 'Media', blocks: [image] } }],
      ['opencms_block_groups', { project: P, action: 'use', uid: 'media', content_type: 'report', blocks_field: 'findings' }],
      ['opencms_block_groups', { project: P, action: 'update', uid: 'media', changes: { blocks: [image, option('video', 'Video', 'link')] } }],
      ['opencms_block_groups', { project: P, action: 'updates', uid: 'media' }],
      ['opencms_block_groups', { project: P, action: 'apply', uid: 'media', fields: ['report.findings'] }],
      ['opencms_block_groups', { project: P, action: 'get', uid: 'media' }],
      ['opencms_block_groups', { project: P, action: 'detach', content_type: 'report', blocks_field: 'findings' }],
      ['opencms_block_groups', { project: P, action: 'delete', uid: 'media' }],
      ['opencms_block_groups', { project: P, action: 'list' }],
    );
    expect(out[0]).toMatchObject({ failed: false, out: { uid: 'media', version: 1, contentType: null } });
    expect(out[1]).toMatchObject({ failed: false, out: { version: 6 } });
    expect(out[2]).toMatchObject({ failed: false, out: { version: 2 } });
    expect(out[3]).toMatchObject({ failed: false, out: { version: 2, contentTypes: [{ uid: 'report', fields: [{ label: 'Findings', chain: ['findings'], version: 1 }] }] } });
    expect(out[4]).toMatchObject({ failed: false, out: { updated: [{ uid: 'report', version: 7, fields: ['Findings'] }] } });
    expect(out[5]).toMatchObject({ out: { version: 2, usedBy: [{ uid: 'report', uses: [{ label: 'Findings', version: 2 }] }] } });
    expect(out[6]).toMatchObject({ failed: false, out: { version: 8 } });
    expect(out[7]).toMatchObject({ failed: false, out: { deleted: 'media' } });
    expect(out[8]!.out.map((g: { uid: string }) => g.uid)).toEqual(['content_blocks']);

    expect(opencms('delete-project', P, '--confirm', 'release-six').code).toBe(0);
  });

  it('number a list’s items with Auto IDs, link them to a parent and number them again', async () => {
    // A project of its own, deleted at the end with everything in it.
    const team = (opencms('teams').out as { id: string; name: string }[]).find(t => t.name === 'Demo Team')!.id;
    expect(opencms('create-project', team, 'Release Seven').code).toBe(0);
    const P = 'Release Seven';
    const json = (v: unknown) => JSON.stringify(v);
    expect(opencms('create-content-type', P, json({ title: 'Plan', titleField: 'title', schema: [
      { uid: 'title', displayName: 'Title', type: 'text', required: true },
      { uid: 'tasks', displayName: 'Tasks', type: 'group', multiple: true, fields: [{ uid: 'name', displayName: 'Name', type: 'text' }] },
    ] })).out).toMatchObject({ uid: 'plan' });

    // An ID and a Parent ID field: the items are numbered CAD-001, CAD-002… when they're saved.
    const field = opencms('auto-id-field', P, 'plan', 'tasks', '--prefix', 'CAD-', '--digits', '3', '--parent');
    expect(field.code, field.stderr).toBe(0);
    expect(field.out.schema[1].fields).toMatchObject([
      { uid: 'id', type: 'auto_id', options: { prefix: 'CAD-', digits: 3, start: 1, recount: 'manual' } }, { uid: 'parent', type: 'parent_id' }, { uid: 'name' }]);
    const created = opencms('create-entry', P, 'plan', json({ title: 'Launch', tasks: [{ name: 'Design' }, { name: 'Build' }, { name: 'Test' }] }));
    expect(created.code, created.stderr).toBe(0);
    const id = created.out.id as string;
    const tasks = created.out.fields.tasks as Record<string, unknown>[];
    expect(tasks.map(t => t.id)).toEqual(['CAD-001', 'CAD-002', 'CAD-003']);

    // Design removed and Test put under Build: CAD-001 isn't given out again until the list is recounted.
    expect(opencms('update-entry', P, id, json({ tasks: [tasks[1], { ...tasks[2], parent: 'CAD-002' }] })).out.fields.tasks)
      .toMatchObject([{ id: 'CAD-002', name: 'Build' }, { id: 'CAD-003', name: 'Test', parent: 'CAD-002' }]);
    const recounted = opencms('recount-ids', P, id, 'tasks');
    expect(recounted.code, recounted.stderr).toBe(0);
    expect(recounted.out).toMatchObject({ entry: id, field: 'tasks', mode: 'gaps', ids: ['CAD-001', 'CAD-002'] });
    expect(opencms('entry', P, id).out.fields.tasks).toMatchObject([{ id: 'CAD-001', name: 'Build' }, { id: 'CAD-002', name: 'Test', parent: 'CAD-001' }]);

    // A new prefix rewrites the IDs the entry holds: refused until confirmed.
    expect(opencms('auto-id-field', P, 'plan', 'tasks', '--prefix', 'T-', '--digits', '3'))
      .toMatchObject({ code: 1, err: { status: 409, details: { code: 'breaking_changes' } } });

    // The same through the MCP server, adding a Child IDs field.
    const mcp = (...calls: [string, object][]) => {
      const messages = [
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
        ...calls.map(([name, args], n) => ({ jsonrpc: '2.0', id: n + 2, method: 'tools/call', params: { name, arguments: args } })),
      ];
      const r = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], { env: env(), input: messages.map(m => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', timeout: 120_000 });
      const parse = (s: string) => { try { return JSON.parse(s); } catch { return s; } };
      return r.stdout.trim().split('\n').map(l => JSON.parse(l)).slice(1).map(reply => ({ failed: !!reply.result.isError, out: parse(reply.result.content[0].text) }));
    };
    const out = mcp(
      ['opencms_auto_id_field', { project: P, content_type: 'plan', field: 'tasks', prefix: 'T-', digits: 2, parent: true, children: true, acknowledge_breaking_changes: true }],
      ['opencms_recount_ids', { project: P, entry_id: id, field: 'tasks', mode: 'order' }],
      ['opencms_get_entry', { project: P, entry_id: id }],
    );
    expect(out[0]).toMatchObject({ failed: false, out: { uid: 'plan' } });
    expect(out[0]!.out.schema[1].fields).toMatchObject([
      { uid: 'id', options: { prefix: 'T-', digits: 2 } }, { uid: 'parent', type: 'parent_id' }, { uid: 'children', type: 'child_ids' }, { uid: 'name' }]);
    expect(out[1]).toMatchObject({ failed: false, out: { entry: id, mode: 'order', ids: ['T-01', 'T-02'] } });
    expect(out[2]!.out.fields.tasks).toMatchObject([{ id: 'T-01', name: 'Build', children: ['T-02'] }, { id: 'T-02', name: 'Test', parent: 'T-01' }]);

    expect(opencms('delete-project', P, '--confirm', 'release-seven').code).toBe(0);
  });

  it('set up delivery and look after the project, team and organization', async () => {
    // In the project made by the steps above; the token is the seeded org admin's.
    const P = 'Tool Project';
    expect(opencms('add-environment', P, 'preview', 'Preview').out).toMatchObject({ uid: 'preview', name: 'Preview' });
    expect(opencms('delete-environment', P, 'preview').out).toMatchObject({ deleted: false, publishedEntries: 0 });
    expect(opencms('delete-environment', P, 'preview', '--confirm', 'preview').out).toMatchObject({ deleted: true });
    const token = opencms('create-delivery-token', P, 'Site');
    expect(token.out.token).toMatch(/^gdt_/);
    expect(opencms('revoke-delivery-token', P, 'Site').out).toMatchObject({ name: 'Site' });
    expect(opencms('create-webhook', P, 'Hook', 'https://example.com/hook', '--events', 'entry.published').out).toMatchObject({ name: 'Hook', secret: expect.any(String) });
    expect(opencms('delete-webhook', P, 'Hook').out).toMatchObject({ name: 'Hook' });
    const types = opencms('types', P, '--out', work);
    expect(types.code, types.stderr).toBe(0);
    expect(await readFile(types.out.path, 'utf8')).toContain('export interface Note');
    expect(opencms('update-project', P, '--description', 'Made by Claude').out).toMatchObject({ description: 'Made by Claude' });
    expect(opencms('audit-log', P, '--limit', '1').out[0]).toMatchObject({ action: 'project.updated' });
    expect(opencms('save-to-library', P, 'content_type', 'note').out).toMatchObject({ uid: 'note' });
    expect(opencms('remove-from-library', 'Demo Team', 'note').out).toMatchObject({ title: 'Note' });

    // Too many wrong passwords pause someone's sign-in; Claude lets them in again.
    expect(opencms('create-user', 'Locked Out', 'locked.out@example.com', 'Str0ng-Password!').code).toBe(0);
    const signIn = (password: string) => fetchWaitingOutLimit(`${inject('baseUrl')}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'locked.out@example.com', password }),
    });
    for (let i = 0; i < 5; i++) expect((await signIn('wrong')).status).toBe(401);
    expect((await signIn('Str0ng-Password!')).status).toBe(429);
    const locked = (opencms('users').out as { email: string; signInLockedUntil: string | null }[]).find(u => u.email === 'locked.out@example.com');
    expect(locked?.signInLockedUntil).toEqual(expect.any(String));
    expect(opencms('unlock-user', 'locked.out@example.com').out).toMatchObject({ email: 'locked.out@example.com', signInLockedUntil: null });
    for (let i = 0; i < 5; i++) expect((await signIn('wrong')).status).toBe(401);
    const unlock = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], {
      env: env(), encoding: 'utf8', timeout: 120_000,
      input: [
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
        { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'opencms_users', arguments: { action: 'unlock', person: 'Locked Out' } } },
      ].map(m => JSON.stringify(m)).join('\n') + '\n',
    });
    expect(JSON.parse(JSON.parse(unlock.stdout.trim().split('\n')[1]!).result.content[0].text)).toMatchObject({ email: 'locked.out@example.com', signInLockedUntil: null });
    expect((await signIn('Str0ng-Password!')).status).toBe(200);

    // Where people are signed in: Claude lists the token owner's sessions, ends one, and signs
    // someone else out everywhere (the browser these tests drive stays signed in).
    const cookieOf = (res: Response) => res.headers.getSetCookie().find(c => c.startsWith('token='))!.split(';')[0]!;
    const me = (cookie: string) => fetchWaitingOutLimit(`${inject('baseUrl')}/api/auth/me`, { headers: { Cookie: cookie } });
    const script = cookieOf(await fetchWaitingOutLimit(`${inject('baseUrl')}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'curl/8.5.0' }, body: JSON.stringify({ email: 'admin@opencms.dev', password: 'password123' }),
    }));
    const mine = opencms('sessions').out as { id: string; device: string; current: boolean }[];
    const curl = mine.find(s => s.device === 'curl');
    expect(curl).toMatchObject({ current: false });
    expect(opencms('end-session', curl!.id).out).toMatchObject({ ended: 1, device: 'curl' });
    expect((await me(script)).status).toBe(401);
    const lockedOut = [cookieOf(await signIn('Str0ng-Password!')), cookieOf(await signIn('Str0ng-Password!'))];
    expect(opencms('sign-out-user', 'locked.out@example.com').out).toMatchObject({ email: 'locked.out@example.com', ended: 3 });
    for (const c of lockedOut) expect((await me(c)).status).toBe(401);
    const again = cookieOf(await signIn('Str0ng-Password!'));
    const sessionTools = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], {
      env: env(), encoding: 'utf8', timeout: 120_000,
      input: [
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
        { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'opencms_sessions', arguments: {} } },
        { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'opencms_users', arguments: { action: 'sign_out', person: 'Locked Out' } } },
      ].map(m => JSON.stringify(m)).join('\n') + '\n',
    });
    const sessionReplies = sessionTools.stdout.trim().split('\n').map(l => JSON.parse(l));
    expect(JSON.parse(sessionReplies[1].result.content[0].text)).toEqual(expect.arrayContaining([expect.objectContaining({ current: false })]));
    expect(JSON.parse(sessionReplies[2].result.content[0].text)).toMatchObject({ email: 'locked.out@example.com', ended: 1 });
    expect((await me(again)).status).toBe(401);

    // Resetting a password: Claude gives a temporary one (command line, then the MCP tool),
    // which signs the person out and only lets them choose a new one.
    const beforeReset = cookieOf(await signIn('Str0ng-Password!'));
    expect(opencms('reset-password', 'locked.out@example.com', 'Temp0rary-Pass!').out)
      .toMatchObject({ email: 'locked.out@example.com', mustChangePassword: true, endedSessions: 1 });
    expect((await me(beforeReset)).status).toBe(401);
    expect((await signIn('Str0ng-Password!')).status).toBe(401);
    const temporary = await signIn('Temp0rary-Pass!');
    expect((await temporary.json()).user).toMatchObject({ mustChangePassword: true });
    const teams = await fetchWaitingOutLimit(`${inject('baseUrl')}/api/teams`, { headers: { Cookie: cookieOf(temporary) } });
    expect(teams.status).toBe(403);
    expect((await teams.json()).details).toEqual({ code: 'password_change_required' });
    const resetTool = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], {
      env: env(), encoding: 'utf8', timeout: 120_000,
      input: [
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
        { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'opencms_users', arguments: { action: 'reset_password', person: 'Locked Out', password: 'An0ther-Temp!' } } },
      ].map(m => JSON.stringify(m)).join('\n') + '\n',
    });
    expect(JSON.parse(JSON.parse(resetTool.stdout.trim().split('\n')[1]!).result.content[0].text))
      .toMatchObject({ email: 'locked.out@example.com', mustChangePassword: true, endedSessions: 1 });
    expect((await signIn('An0ther-Temp!')).status).toBe(200);

    const messages = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'opencms_users', arguments: {} } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'opencms_environments', arguments: { project: P } } },
    ];
    const r = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], { env: env(), input: messages.map(m => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', timeout: 120_000 });
    const replies = r.stdout.trim().split('\n').map(l => JSON.parse(l));
    expect(JSON.parse(replies[1].result.content[0].text).map((u: { email: string }) => u.email)).toContain('user@opencms.dev');
    expect(JSON.parse(replies[2].result.content[0].text).map((e: { uid: string }) => e.uid)).toContain('production');
  });

  it('delete a project and everything in it, only once confirmed with its slug', async () => {
    // In a team made by the step above.
    const teamId = (opencms('teams').out as { id: string; slug: string }[]).find(t => t.slug === 'short-lived')!.id;
    for (const name of ['Brief Project', 'Briefer Project']) expect(opencms('create-project', teamId, name).code).toBe(0);

    const summary = opencms('delete-project', 'Brief Project');
    expect(summary.code, summary.stderr).toBe(0);
    expect(summary.out).toMatchObject({ deleted: false, project: { slug: 'brief-project' }, environments: 3 });
    expect(opencms('delete-project', 'Brief Project', '--confirm', 'briefer-project')).toMatchObject({ code: 1, err: { status: 400, details: { code: 'confirmation_required' } } });
    expect(opencms('delete-project', 'Brief Project', '--confirm', 'brief-project').out).toMatchObject({ deleted: true });
    expect(opencms('projects').out.map((p: { name: string }) => p.name)).not.toContain('Brief Project');

    const messages = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'opencms_delete_project', arguments: { project: 'Briefer Project' } } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'opencms_delete_project', arguments: { project: 'Briefer Project', confirm: 'briefer-project' } } },
    ];
    const r = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], { env: env(), input: messages.map(m => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', timeout: 120_000 });
    const replies = r.stdout.trim().split('\n').map(l => JSON.parse(l));
    expect(JSON.parse(replies[1].result.content[0].text)).toMatchObject({ deleted: false, project: { slug: 'briefer-project' } });
    expect(JSON.parse(replies[2].result.content[0].text)).toMatchObject({ deleted: true });
    expect(opencms('projects').out.map((p: { name: string }) => p.name)).not.toContain('Briefer Project');
  });

  it('delete a team and everything in it, only once confirmed with its slug', async () => {

    // Without --confirm it only says what would go.
    const summary = opencms('delete-team', 'Short Lived');
    expect(summary.code, summary.stderr).toBe(0);
    expect(summary.out).toMatchObject({ deleted: false, team: { slug: 'short-lived' }, projects: [{ name: 'Short Lived Project' }] });
    expect(opencms('delete-team', 'Short Lived', '--confirm', 'shorter-lived')).toMatchObject({ code: 1, err: { status: 400, details: { code: 'confirmation_required' } } });
    expect(opencms('delete-team', 'Short Lived', '--confirm', 'short-lived').out).toMatchObject({ deleted: true, team: { slug: 'short-lived' } });
    expect(opencms('teams').out.map((t: { slug: string }) => t.slug)).not.toContain('short-lived');
    expect(opencms('projects').out.map((p: { name: string }) => p.name)).not.toContain('Short Lived Project');

    const messages = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'opencms_delete_team', arguments: { team: 'Shorter Lived' } } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'opencms_delete_team', arguments: { team: 'Shorter Lived', confirm: 'shorter-lived' } } },
    ];
    const r = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], { env: env(), input: messages.map(m => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', timeout: 120_000 });
    const replies = r.stdout.trim().split('\n').map(l => JSON.parse(l));
    expect(JSON.parse(replies[1].result.content[0].text)).toMatchObject({ deleted: false, projects: [{ name: 'Shorter Lived Project' }] });
    expect(JSON.parse(replies[2].result.content[0].text)).toMatchObject({ deleted: true });
    expect(opencms('teams').out.map((t: { slug: string }) => t.slug)).not.toContain('shorter-lived');
  });

  it('work as an MCP server for Claude Desktop', async () => {
    const messages = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'opencms_list_entries', arguments: { project: 'Demo Project', content_type: 'press_release' } } },
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'opencms_export_entry', arguments: { project: 'Demo Project', entry_id: entryId, format: 'docx' } } },
      { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'opencms_create_entry', arguments: { project: 'Demo Project', content_type: 'press_release', fields: { contacts: [{ name: 'x', email: 'not an email' }] } } } },
      { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'opencms_import_table', arguments: { project: 'Demo Project', entry_id: planId, field: 'budget', path: tableCsv, append: true } } },
      { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'opencms_export_table', arguments: { project: 'Demo Project', entry_id: planId, field: 'budget', out_dir: path.join(work, 'mcp-tables') } } },
      { jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'opencms_export_entries', arguments: { project: 'Demo Project', content_type: 'budget_plan', search: 'q4', stage: 'draft', format: 'csv', out_dir: path.join(work, 'mcp-tables') } } },
    ];
    const r = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], { env: env(), input: messages.map(m => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', timeout: 120_000 });
    const replies = r.stdout.trim().split('\n').map(l => JSON.parse(l));
    expect(replies.map(m => m.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);   // nothing for the notification
    expect(replies[0].result).toMatchObject({ protocolVersion: '2025-06-18', serverInfo: { name: 'opencms' } });
    expect(replies[1].result.tools.map((t: { name: string }) => t.name)).toEqual(expect.arrayContaining(['opencms_create_entry', 'opencms_export_entry', 'opencms_extract_document', 'opencms_import_table', 'opencms_export_table', 'opencms_entry_columns', 'opencms_export_entries', 'opencms_api']));
    expect(JSON.parse(replies[2].result.content[0].text).total).toBe(docLibs ? 2 : 1);
    expect(JSON.parse(replies[3].result.content[0].text).filename).toMatch(/\.docx$/);
    expect(replies[4].result.isError).toBe(true);
    expect(JSON.parse(replies[4].result.content[0].text)).toMatchObject({ status: 400, details: { errors: { 'contacts.0.email': expect.any(String) } } });
    expect(JSON.parse(replies[5].result.content[0].text)).toMatchObject({ field: 'budget', rows: 4 });
    expect(JSON.parse(replies[6].result.content[0].text)).toMatchObject({ filename: 'Q4 - Budget.xlsx', rows: 4 });
    expect((await readFile(path.join(work, 'mcp-tables', 'Q4 - Budget.xlsx'))).subarray(0, 2).toString()).toBe('PK');
    expect(JSON.parse(replies[7].result.content[0].text)).toMatchObject({ filename: 'Budget plan.csv', entries: 1, columns: ['Title'] });
    expect(await readFile(path.join(work, 'mcp-tables', 'Budget plan.csv'), 'utf8')).toBe('\uFEFFTitle\r\nQ4\r\n');
  });

  it('cover Release 11 abilities (preview, references, modeling, taxonomies, governance) via CLI and MCP', async () => {
    // Pillar 1: Environment Site URL and preview token (CLI + MCP)
    const setUrl = opencms('set-environment-url', 'Demo Project', 'staging', 'https://staging.example.com/');
    expect(setUrl.code, setUrl.stderr).toBe(0);
    expect(setUrl.out).toMatchObject({ uid: 'staging', baseUrl: 'https://staging.example.com' });
    const prevTok = opencms('create-delivery-token', 'Demo Project', 'R11 Preview', '--env', 'staging', '--preview');
    expect(prevTok.code, prevTok.stderr).toBe(0);
    expect(prevTok.out).toMatchObject({ name: 'R11 Preview', environment: 'staging', preview: true });
    expect(prevTok.out.token).toMatch(/^gpt_/);

    // Pillar 4: Taxonomies (CLI)
    const tax = opencms('create-taxonomy', 'Demo Project', JSON.stringify({
      name: 'R11 Topics',
      terms: [{ uid: 'harbor', name: 'Harbor' }, { uid: 'ferries', name: 'Ferries', parentUid: 'harbor' }],
    }));
    expect(tax.code, tax.stderr).toBe(0);
    expect(tax.out).toMatchObject({ uid: 'r11_topics', termCount: 2 });

    // Pillar 3: Singleton, defaults, auto-slug, date-time + Pillar 2: references & duplication
    const authorCt = opencms('create-content-type', 'Demo Project', JSON.stringify({
      title: 'R11 Author',
      titleField: 'name',
      schema: [{ uid: 'name', displayName: 'Name', type: 'text', required: true }],
    }));
    expect(authorCt.code, authorCt.stderr).toBe(0);

    const storyCt = opencms('create-content-type', 'Demo Project', JSON.stringify({
      title: 'R11 Story',
      titleField: 'title',
      urlPattern: '/stories/{{slug}}',
      schema: [
        { uid: 'title', displayName: 'Title', type: 'text', required: true },
        { uid: 'slug', displayName: 'Slug', type: 'text', unique: true, options: { format: 'slug', slugSource: 'title' } },
        { uid: 'event_at', displayName: 'Event at', type: 'date', options: { includeTime: true } },
        { uid: 'topic', displayName: 'Topic', type: 'taxonomy', taxonomy: 'r11_topics' },
        { uid: 'author', displayName: 'Author', type: 'reference', refTo: ['r11_author'] },
      ],
    }));
    expect(storyCt.code, storyCt.stderr).toBe(0);

    const settingsCt = opencms('create-content-type', 'Demo Project', JSON.stringify({
      title: 'R11 Settings',
      titleField: 'site_name',
      singleton: true,
      schema: [
        { uid: 'site_name', displayName: 'Site name', type: 'text', required: true, defaultValue: 'OpenCMS' },
      ],
    }));
    expect(settingsCt.code, settingsCt.stderr).toBe(0);

    const s1 = opencms('create-entry', 'Demo Project', 'r11_settings', JSON.stringify({}));
    expect(s1.code, s1.stderr).toBe(0);
    expect(s1.out.fields.site_name).toBe('OpenCMS');
    const s2 = opencms('create-entry', 'Demo Project', 'r11_settings', JSON.stringify({ site_name: 'Second' }));
    expect(s2.code).toBe(1);
    expect(s2.err).toMatchObject({ status: 409, details: { code: 'singleton_exists' } });

    const author = opencms('create-entry', 'Demo Project', 'r11_author', JSON.stringify({ name: 'Ada' }));
    expect(author.code, author.stderr).toBe(0);
    const story = opencms('create-entry', 'Demo Project', 'r11_story', JSON.stringify({
      title: 'Hello Harbor!',
      event_at: '2026-10-30T16:30:00+02:00',
      topic: 'ferries',
      author: author.out.id,
    }));
    expect(story.code, story.stderr).toBe(0);
    expect(story.out.fields).toMatchObject({ slug: 'hello-harbor', event_at: '2026-10-30T14:30:00Z' });

    // Pillar 2: Duplicate, Where used, Publish check, Publish with references (to staging)
    const dup = opencms('duplicate-entry', 'Demo Project', story.out.id);
    expect(dup.code, dup.stderr).toBe(0);
    expect(dup.out).toMatchObject({ title: 'Hello Harbor! (copy)', clearedUniqueFields: ['slug'] });

    const where = opencms('where-used', 'Demo Project', author.out.id);
    expect(where.code, where.stderr).toBe(0);
    expect(where.out.total).toBe(2);

    const pcheck = opencms('publish-check', 'Demo Project', story.out.id, '--env', 'staging');
    expect(pcheck.code, pcheck.stderr).toBe(0);
    expect(pcheck.out.summary).toMatchObject({ unpublished: 1, publishable: 1 });

    const pub = opencms('publish', 'Demo Project', story.out.id, '--env', 'staging', '--with-references');
    expect(pub.code, pub.stderr).toBe(0);
    expect(pub.out.publishedReferences).toEqual([expect.objectContaining({ title: 'Ada' })]);

    // Pillar 5: Overview, Audit log, Org audit log, sorted/filtered entries (CLI)
    const ov = opencms('overview', 'Demo Project');
    expect(ov.code, ov.stderr).toBe(0);
    expect(ov.out.entries.total).toBeGreaterThan(0);

    const audit = opencms('audit', 'Demo Project', '--action', 'entry');
    expect(audit.code, audit.stderr).toBe(0);
    expect(audit.out.length).toBeGreaterThan(0);

    const orgAudit = opencms('org-audit', '--scope', 'project');
    expect(orgAudit.code, orgAudit.stderr).toBe(0);
    expect(orgAudit.out.items.length).toBeGreaterThan(0);

    // MCP parity for all 5 Release 11 pillars
    const messages = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'opencms_taxonomies', arguments: { project: 'Demo Project', action: 'list' } } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'opencms_where_used', arguments: { project: 'Demo Project', entry_id: author.out.id } } },
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'opencms_publish_check', arguments: { project: 'Demo Project', entry_id: story.out.id, environment: 'staging' } } },
      { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'opencms_overview', arguments: { project: 'Demo Project' } } },
      { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'opencms_audit', arguments: { project: 'Demo Project', action: 'entry' } } },
      { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'opencms_org_audit', arguments: { scope: 'project' } } },
      { jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'opencms_list_entries', arguments: { project: 'Demo Project', content_type: 'r11_story', sort: 'title_asc', publish_status: 'published' } } },
    ];
    const r = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], { env: env(), input: messages.map(m => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', timeout: 120_000 });
    const replies = r.stdout.trim().split('\n').map(l => JSON.parse(l));
    expect(JSON.parse(replies[1].result.content[0].text)).toEqual(expect.arrayContaining([expect.objectContaining({ uid: 'r11_topics' })]));
    expect(JSON.parse(replies[2].result.content[0].text).total).toBe(2);
    expect(JSON.parse(replies[3].result.content[0].text).summary.unpublished).toBe(0);
    expect(JSON.parse(replies[4].result.content[0].text).entries.total).toBeGreaterThan(0);
    expect(JSON.parse(replies[5].result.content[0].text).length).toBeGreaterThan(0);
    expect(JSON.parse(replies[6].result.content[0].text).items.length).toBeGreaterThan(0);
    expect(JSON.parse(replies[7].result.content[0].text).total).toBe(1);

    // Clean up preview token
    expect(opencms('revoke-delivery-token', 'Demo Project', 'R11 Preview').code).toBe(0);
  });

  it('cover Release 12 Tier 2 features via CLI and MCP', async () => {
    // Pillar 1: Enterprise Identity (SSO & MFA)
    const mfa = opencms('mfa-status');
    expect(mfa.code, mfa.stderr).toBe(0);
    expect(mfa.out).toMatchObject({ enabled: false });

    const sso = opencms('create-sso-provider', JSON.stringify({
      name: 'R12 Okta',
      slug: 'r12-okta',
      preset: 'okta',
      issuer: 'https://r12.okta.com/oauth2/default',
      clientId: 'r12-client',
    }));
    expect(sso.code, sso.stderr).toBe(0);
    expect(sso.out).toMatchObject({ slug: 'r12-okta', enabled: true });
    expect(opencms('delete-sso-provider', sso.out.id).code).toBe(0);

    // Pillar 2: Webhook enhancements (contentTypes + custom headers)
    const wh = opencms('create-webhook', 'Demo Project', 'R12 Hook', 'https://example.com/r12-hook',
      '--events', 'entry.published,asset.uploaded,release.released',
      '--content-types', 'r11_story',
      '--headers', JSON.stringify({ 'X-R12': 'yes' }));
    expect(wh.code, wh.stderr).toBe(0);
    expect(wh.out).toMatchObject({ contentTypes: ['r11_story'], headers: { 'X-R12': 'yes' } });
    expect(opencms('delete-webhook', 'Demo Project', wh.out.id).code).toBe(0);

    // Pillar 4: DAM nested folders & Asset Trash
    const rootFolder = opencms('create-folder', 'Demo Project', 'R12 Brand');
    expect(rootFolder.code, rootFolder.stderr).toBe(0);
    const childFolder = opencms('create-folder', 'Demo Project', 'R12 Logos', '--parent', 'R12 Brand');
    expect(childFolder.code, childFolder.stderr).toBe(0);
    expect(childFolder.out).toMatchObject({ name: 'R12 Logos', parentId: rootFolder.out.id });
    expect(opencms('delete-folder', 'Demo Project', childFolder.out.id).code).toBe(0);
    expect(opencms('delete-folder', 'Demo Project', rootFolder.out.id).code).toBe(0);

    // Pillar 5: Outbound Slack/Teams notification channels
    const ch = opencms('create-notification-channel', 'Demo Project', 'R12 Slack', '--type', 'slack',
      'https://hooks.slack.com/services/T00/B00/XXX', '--events', 'review_requested,entry.published');
    expect(ch.code, ch.stderr).toBe(0);
    expect(ch.out).toMatchObject({ name: 'R12 Slack', type: 'slack' });

    // Pillar 6: Delivery DX (Sync API + search + field projection)
    const dt = opencms('create-delivery-token', 'Demo Project', 'R12 Sync', '--env', 'staging');
    expect(dt.code, dt.stderr).toBe(0);
    const synced = opencms('delivery-sync', '--delivery-token', dt.out.token, '--initial');
    expect(synced.code, synced.stderr).toBe(0);
    expect(typeof synced.out.syncToken).toBe('string');

    // MCP parity for Release 12 tools
    const messages = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'opencms_mfa', arguments: {} } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'opencms_notification_channels', arguments: { project: 'Demo Project', action: 'list' } } },
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'opencms_delivery_sync', arguments: { delivery_token: dt.out.token, initial: true } } },
    ];
    const r = spawnSync(PYTHON, [path.join(ROOT, 'skills/mcp/opencms_mcp.py')], { env: env(), input: messages.map(m => JSON.stringify(m)).join('\n') + '\n', encoding: 'utf8', timeout: 120_000 });
    const replies = r.stdout.trim().split('\n').map(l => JSON.parse(l));
    expect(JSON.parse(replies[1].result.content[0].text)).toMatchObject({ enabled: false });
    expect(JSON.parse(replies[2].result.content[0].text)).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'R12 Slack' })]));
    expect(typeof JSON.parse(replies[3].result.content[0].text).syncToken).toBe('string');

    // Clean up
    expect(opencms('delete-notification-channel', 'Demo Project', ch.out.id).code).toBe(0);
    expect(opencms('revoke-delivery-token', 'Demo Project', 'R12 Sync').code).toBe(0);
  });

  it('stop working once the token is revoked', async () => {
    await ui.goto('/account/tokens');
    await (await ui.byLabel(page, 'Revoke Skills test')).click();
    await ui.expectText('You have no tokens.');
    expect(opencms('whoami')).toMatchObject({ code: 1, err: { status: 401 } });
    expect(consoleErrors).toEqual([]);
  });
});
