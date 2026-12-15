// Documents: templates, exports (PDF, Word and Markdown), uploaded Word and Markdown
// templates, images in documents and groups printed as tables.
//
// What a "PDF" says is the HTML Chromium would print (support/env.ts); a Word file is
// read by unzipping it, and so is a Markdown export (a zip). All are downloaded through
// the API, as people get them.
import { Given, Then, When, type DataTable } from '@cucumber/cucumber';
import { Document, Footer, Packer, Paragraph, TextRun } from 'docx';
import JSZip from 'jszip';
import PizZip from 'pizzip';
import sharp from 'sharp';
import request, { type Response } from 'supertest';
import { toUid } from '@opencms/shared';
import { collections } from '../../server/src/db/mongo';
import { runDueJobs } from '../../server/src/services/jobs';
import { blockOnlyLabel, blockSummary } from '../../client/src/utils/blockTree';
import { renderers } from '../support/env';
import { assert } from '../support/expect';
import { app, withCsrfToken, type OpenCMSWorld } from '../support/world';

const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

// ── Helpers ─────────────────────────────────────────────────────────────────────────

type Json = Record<string, unknown>;

// A GET that doesn't replace the response the Then steps read.
async function peek(world: OpenCMSWorld, actor: string, path: string): Promise<Response> {
  const res = await request(app).get(world.interpolate(path)).set('Cookie', await world.cookie(actor));
  if (res.status >= 300) throw new Error(`GET ${path} → ${res.status}: ${JSON.stringify(res.body)}`);
  return res;
}

// A file download, its body as a Buffer whatever its type.
async function downloadFile(world: OpenCMSWorld, actor: string, path: string): Promise<Response> {
  const res = await request(app).get(world.interpolate(path)).set('Cookie', await world.cookie(actor)).buffer(true)
    .parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
  world.response = res;
  return res;
}

const decodeEntities = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, '\'').replace(/&amp;/g, '&');

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

// The text a reader sees in an HTML page (the "PDF").
function htmlText(html: string): string {
  const body = html.replace(/^[\s\S]*<body>/, '').replace(/<\/body>[\s\S]*$/, '');
  return decodeEntities(body.replace(/<br>/g, '\n').replace(/<\/(p|h\d|li|tr|div|figure|figcaption)>/g, '\n').replace(/<\/t[hd]>/g, ' ').replace(/<[^>]+>/g, ''));
}

// The text of a Word part: a line per paragraph, without field codes (page numbers).
function wordText(xml: string): string {
  return decodeEntities(xml
    .replace(/<w:instrText[^>]*>[^<]*<\/w:instrText>/g, '')
    .replace(/<w:br\/>/g, '\n').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '')).trim();
}

const zipPart = (file: Buffer, part: string) => new PizZip(file).file(part)?.asText();

function zipParts(file: Buffer, pattern: RegExp): string[] {
  const zip = new PizZip(file);
  return Object.keys(zip.files).filter(n => pattern.test(n)).map(n => zip.file(n)!.asText());
}

type Format = 'pdf' | 'docx' | 'md';

const FORMATS: Record<string, Format> = { pdf: 'pdf', word: 'docx', markdown: 'md' };

function format(name: string): Format {
  const f = FORMATS[name.toLowerCase()];
  if (!f) throw new Error(`Unknown export format "${name}" (PDF, Word or Markdown)`);
  return f;
}

// ── Templates ───────────────────────────────────────────────────────────────────────

const templateKey = (name: string) => `template:${name}`;

function templateId(world: OpenCMSWorld, name: string): string {
  const id = world.vars.get(templateKey(name));
  if (!id) throw new Error(`No template called "${name}" in this scenario`);
  return String(id);
}

async function templateNow(world: OpenCMSWorld, name: string): Promise<Json> {
  return (await peek(world, await world.ownerOf(), world.projectPath(`/templates/${templateId(world, name)}`))).body as Json;
}

function remember(world: OpenCMSWorld, res: Response) {
  if (res.status < 300 && res.body?.id) world.vars.set(templateKey(res.body.name as string), res.body.id);
}

async function createTemplate(world: OpenCMSWorld, actor: string, name: string, contentType: string, copyOf?: string) {
  const body = { contentType: toUid(contentType), name, ...(copyOf && { copyFrom: templateId(world, copyOf) }) };
  const res = await world.send(actor, 'POST', world.projectPath('/templates'), body);
  remember(world, res);
  return res;
}

// Layout, theme and page settings: what `changes` gives replaces the template's (theme
// and page are merged, so a scenario names only the settings it's about).
function merged(current: Json, changes: Json): Json {
  return {
    layout: changes.layout ?? current.layout,
    theme: { ...(current.theme as Json), ...(changes.theme as Json | undefined) },
    page: { ...(current.page as Json), ...(changes.page as Json | undefined) },
  };
}

// Saved at the version the person opened (when they did), else the current one.
async function saveTemplate(world: OpenCMSWorld, actor: string, name: string, changes: Json) {
  const current = await templateNow(world, name);
  const version = (world.vars.get(`opened:${actor}:${name}`) as number | undefined) ?? current.version;
  const body = current.kind === 'docx' ? { name, version, ...changes } : { name, version, ...merged(current, changes) };
  return world.send(actor, 'PUT', world.projectPath(`/templates/${templateId(world, name)}`), body);
}

async function givenTemplate(world: OpenCMSWorld, name: string, contentType: string, changes?: Json) {
  const owner = await world.ownerOf();
  const res = await world.must(owner, 'POST', world.projectPath('/templates'), { contentType: toUid(contentType), name });
  remember(world, res);
  if (changes) {
    const body = { name, version: res.body.version, ...merged(res.body as Json, changes) };
    await world.must(owner, 'PUT', world.projectPath(`/templates/${res.body.id}`), body);
  }
}

Given('the project has a document template {string} for {string}', async function (this: OpenCMSWorld, name: string, contentType: string) {
  await givenTemplate(this, name, contentType);
});

// A JSON array of blocks (the template format in skills/opencms/reference/).
Given('the project has a document template {string} for {string} with layout:', async function (this: OpenCMSWorld, name: string, contentType: string, layout: string) {
  await givenTemplate(this, name, contentType, { layout: this.json(layout) });
});

// JSON with any of layout, theme and page (theme and page settings are merged).
Given('the project has a document template {string} for {string} with:', async function (this: OpenCMSWorld, name: string, contentType: string, changes: string) {
  await givenTemplate(this, name, contentType, this.json(changes));
});

// Browser-side: the template builder's block list (client/src/utils/blockTree.ts).
When('{string} opens the template {string} in the builder', async function (this: OpenCMSWorld, actor: string, name: string) {
  const res = await this.must(actor, 'GET', this.projectPath(`/templates/${templateId(this, name)}`));
  this.vars.set('builder layout', res.body.layout);
});

Then("the builder's block list shows:", function (this: OpenCMSWorld, table: DataTable) {
  const layout = this.vars.get('builder layout') as Parameters<typeof blockSummary>[0][];
  const shown = layout.map(b => ({ block: blockSummary(b), tag: blockOnlyLabel(b) ?? '' }));
  assert.deepEqual(shown, table.hashes());
});

When('{string} creates a document template {string} for {string}', async function (this: OpenCMSWorld, actor: string, name: string, contentType: string) {
  await createTemplate(this, actor, name, contentType);
});

When('{string} creates a document template {string} for {string} as a copy of {string}', async function (this: OpenCMSWorld, actor: string, name: string, contentType: string, copyOf: string) {
  await createTemplate(this, actor, name, contentType, copyOf);
});

Given('{string} has opened the template {string}', async function (this: OpenCMSWorld, actor: string, name: string) {
  this.vars.set(`opened:${actor}:${name}`, (await templateNow(this, name)).version);
});

When('{string} saves the template {string} with layout:', async function (this: OpenCMSWorld, actor: string, name: string, layout: string) {
  await saveTemplate(this, actor, name, { layout: this.json(layout) });
});

When('{string} saves the template {string} with:', async function (this: OpenCMSWorld, actor: string, name: string, changes: string) {
  await saveTemplate(this, actor, name, this.json(changes));
});

When('{string} renames the template {string} to {string}', async function (this: OpenCMSWorld, actor: string, name: string, newName: string) {
  const current = await templateNow(this, name);
  const body = current.kind === 'docx'
    ? { name: newName, version: current.version }
    : { name: newName, version: current.version, layout: current.layout, theme: current.theme, page: current.page };
  const res = await this.send(actor, 'PUT', this.projectPath(`/templates/${templateId(this, name)}`), body);
  remember(this, res);
});

When('{string} deletes the template {string}', async function (this: OpenCMSWorld, actor: string, name: string) {
  await this.send(actor, 'DELETE', this.projectPath(`/templates/${templateId(this, name)}`));
});

When('{string} opens the template {string}', async function (this: OpenCMSWorld, actor: string, name: string) {
  await this.send(actor, 'GET', this.projectPath(`/templates/${templateId(this, name)}`));
});

When('{string} opens the default template for {string}', async function (this: OpenCMSWorld, actor: string, contentType: string) {
  await this.send(actor, 'GET', this.projectPath(`/templates/default?contentType=${toUid(contentType)}`));
});

When('{string} lists the document templates for {string}', async function (this: OpenCMSWorld, actor: string, contentType: string) {
  await this.send(actor, 'GET', this.projectPath(`/templates?contentType=${toUid(contentType)}`));
});

function warnings(world: OpenCMSWorld): string[] {
  const body = world.lastResponse().body as { warnings?: { message: string }[] };
  assert.ok(Array.isArray(body.warnings), `No warnings in ${JSON.stringify(body)}`);
  return body.warnings.map(w => w.message);
}

Then('the template has the warning {string}', function (this: OpenCMSWorld, message: string) {
  assert.ok(warnings(this).includes(message), `Warnings: ${JSON.stringify(warnings(this))}`);
});

Then('the template has no warnings', function (this: OpenCMSWorld) {
  assert.deepEqual(warnings(this), []);
});

// The layout as a list of "type: text or path", one per top-level block.
Then('the template\'s first blocks are:', function (this: OpenCMSWorld, table: DataTable) {
  const layout = (this.lastResponse().body as { layout: Json[] }).layout;
  const expected = table.hashes();
  const actual = layout.slice(0, expected.length).map(b => ({ type: String(b.type), content: String(b.text ?? b.path ?? '') }));
  assert.deepEqual(actual, expected.map(r => ({ type: r.type!, content: r.content ?? '' })));
});

// ── Exports ─────────────────────────────────────────────────────────────────────────

async function requestExport(world: OpenCMSWorld, actor: string, title: string, fmt: string, opts: { template?: string; locale?: string } = {}) {
  const body = {
    format: format(fmt),
    ...(opts.template && { templateId: templateId(world, opts.template) }),
    ...(opts.locale && { locale: opts.locale }),
  };
  const res = await world.send(actor, 'POST', world.projectPath(`/entries/${world.entryId(title)}/exports`), body);
  if (res.status === 202) {
    world.vars.set('export', res.body.id);
    world.vars.set('export by', actor);
    world.vars.delete('export file');
  }
  return res;
}

// Formats: "PDF", "Word" or "Markdown".
When('{string} exports the entry {string} as {word}', async function (this: OpenCMSWorld, actor: string, title: string, fmt: string) {
  await requestExport(this, actor, title, fmt);
});

When('{string} exports the entry {string} as {word} with the template {string}', async function (this: OpenCMSWorld, actor: string, title: string, fmt: string, template: string) {
  await requestExport(this, actor, title, fmt, { template });
});

// A language by its code, e.g. "fr-fr".
When('{string} exports the entry {string} as {word} in {string}', async function (this: OpenCMSWorld, actor: string, title: string, fmt: string, locale: string) {
  await requestExport(this, actor, title, fmt, { locale });
});

When('{string} exports the entry {string} as {word} with the template {string} in {string}', async function (this: OpenCMSWorld, actor: string, title: string, fmt: string, template: string, locale: string) {
  await requestExport(this, actor, title, fmt, { template, locale });
});

// Requested and rendered.
Given('{string} has exported the entry {string} as {word}', async function (this: OpenCMSWorld, actor: string, title: string, fmt: string) {
  const res = await requestExport(this, actor, title, fmt);
  assert.equal(res.status, 202, JSON.stringify(res.body));
  await runDueJobs();
});

// Requested, not rendered yet.
Given('{string} has requested {int} exports of the entry {string}', async function (this: OpenCMSWorld, actor: string, count: number, title: string) {
  for (let i = 0; i < count; i++) {
    const res = await requestExport(this, actor, title, 'PDF');
    assert.equal(res.status, 202, JSON.stringify(res.body));
  }
});

// As when Chromium crashes.
Given('the PDF renderer fails the next {int} time(s)', function (this: OpenCMSWorld, times: number) {
  renderers.failPdf = times;
});

// A failed export is retried later (5 s, then 10 s…); this skips the wait.
When('the job worker runs again after the retry delay', async function () {
  await collections().jobs.updateMany({ status: 'queued' }, { $set: { runAt: new Date(0) } });
  for (let i = 0; i < 20 && (await runDueJobs()) > 0; i++) { /* until nothing is due */ }
});

// As in the app: due jobs run every moment, so a script waiting for an export gets it.
Given('the job worker is running', function (this: OpenCMSWorld) {
  let stopped = false;
  let running: Promise<unknown> = Promise.resolve();
  const timer = setInterval(() => {
    if (!stopped) running = running.then(() => runDueJobs()).catch(() => {});
  }, 100);
  this.onCleanup(async () => {
    stopped = true;
    clearInterval(timer);
    await running;
  });
});

async function currentExport(world: OpenCMSWorld): Promise<Json> {
  const id = world.vars.get('export');
  if (!id) throw new Error('No export has been requested in this scenario');
  return (await peek(world, String(world.vars.get('export by')), world.projectPath(`/exports/${String(id)}`))).body as Json;
}

// Statuses: queued, running, done, failed.
Then('the export is {word}', async function (this: OpenCMSWorld, status: string) {
  const exp = await currentExport(this);
  assert.equal(exp.status, status, JSON.stringify(exp));
});

Then('the export is named {string}', async function (this: OpenCMSWorld, filename: string) {
  const exp = await currentExport(this);
  assert.equal(exp.filename, filename, JSON.stringify(exp));
});

Then('the export was made from version {int} of the entry', async function (this: OpenCMSWorld, version: number) {
  const exp = await currentExport(this);
  assert.equal(exp.entryVersion, version, JSON.stringify(exp));
});

Then('the export failed with the message {string}', async function (this: OpenCMSWorld, message: string) {
  const exp = await currentExport(this);
  assert.equal(exp.status, 'failed', JSON.stringify(exp));
  assert.equal(exp.error, message, JSON.stringify(exp));
});

Then('the export\'s message doesn\'t mention {string}', async function (this: OpenCMSWorld, text: string) {
  const exp = await currentExport(this);
  assert.ok(!String(exp.error ?? '').includes(text), JSON.stringify(exp));
});

When('{string} downloads the export', async function (this: OpenCMSWorld, actor: string) {
  await downloadFile(this, actor, this.projectPath(`/exports/${String(this.vars.get('export'))}/download`));
});

When('{string} opens the export history of {string}', async function (this: OpenCMSWorld, actor: string, title: string) {
  await this.send(actor, 'GET', this.projectPath(`/entries/${this.entryId(title)}/exports`));
});

// The file of the latest export, downloaded by the person who asked for it.
async function exportFile(world: OpenCMSWorld, fmt: Format): Promise<Buffer> {
  const exp = await currentExport(world);
  assert.equal(exp.status, 'done', `The export isn't done: ${JSON.stringify(exp)}`);
  assert.equal(exp.format, fmt, `The export is a ${String(exp.format)} file`);
  let file = world.vars.get('export file') as Buffer | undefined;
  if (!file) {
    const res = await request(app).get(world.projectPath(`/exports/${String(exp.id)}/download`))
      .set('Cookie', await world.cookie(String(world.vars.get('export by')))).buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    assert.equal(res.status, 200);
    file = res.body as Buffer;
    world.vars.set('export file', file);
  }
  return file;
}

// The HTML Chromium printed (the stand-in "PDF" is "%PDF-stub\n" and that HTML).
async function pdfHtml(world: OpenCMSWorld): Promise<string> {
  const file = (await exportFile(world, 'pdf')).toString('utf8');
  assert.ok(file.startsWith('%PDF-stub\n'), 'Not a (stand-in) PDF');
  return file.slice('%PDF-stub\n'.length);
}

async function wordDocument(world: OpenCMSWorld): Promise<Buffer> {
  return exportFile(world, 'docx');
}

Then('the exported PDF shows {string}', async function (this: OpenCMSWorld, text: string) {
  const shown = squash(htmlText(await pdfHtml(this)));
  assert.ok(shown.includes(squash(text)), `The PDF says:\n${shown}`);
});

Then('the exported PDF doesn\'t show {string}', async function (this: OpenCMSWorld, text: string) {
  const shown = squash(htmlText(await pdfHtml(this)));
  assert.ok(!shown.includes(squash(text)), `The PDF says:\n${shown}`);
});

// Line by line, as printed (a line per paragraph, heading, list item or table row).
Then('the exported PDF reads:', async function (this: OpenCMSWorld, expected: string) {
  const lines = htmlText(await pdfHtml(this)).split('\n').map(squash).filter(Boolean);
  assert.deepEqual(lines, expected.split('\n').map(squash).filter(Boolean));
});

// Markup in a value is printed as text, never run as HTML.
Then('the exported PDF shows {string} as text', async function (this: OpenCMSWorld, text: string) {
  const html = await pdfHtml(this);
  const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  assert.ok(html.includes(escaped), 'The text isn\'t in the PDF');
  assert.ok(!html.includes(text) || text === escaped, 'The text is in the PDF as markup');
});

Then('the exported PDF has the heading {string} at level {int}', async function (this: OpenCMSWorld, text: string, level: number) {
  const html = await pdfHtml(this);
  const headings = [...html.matchAll(new RegExp(`<h${level}[^>]*>([\\s\\S]*?)</h${level}>`, 'g'))].map(m => squash(decodeEntities(m[1]!.replace(/<[^>]+>/g, ''))));
  assert.ok(headings.includes(squash(text)), `Level ${level} headings: ${JSON.stringify(headings)}`);
});

// Every heading, in order, spaced as printed (a non-breaking space reads as a space).
Then('the exported PDF\'s headings read:', async function (this: OpenCMSWorld, expected: string) {
  const html = (await pdfHtml(this)).replace(/^[\s\S]*<body>/, '');
  const headings = [...html.matchAll(/<h(\d)[^>]*>([\s\S]*?)<\/h\1>/g)].map(m => decodeEntities(m[2]!.replace(/<[^>]+>/g, '')).replace(/\u00a0/g, ' ').trim());
  assert.deepEqual(headings, expected.split('\n').map(l => l.trim()).filter(Boolean));
});

Then('the exported PDF starts a new page before the heading {string}', async function (this: OpenCMSWorld, text: string) {
  const html = await pdfHtml(this);
  const breaking = [...html.matchAll(/<h\d class="page-break-before">([\s\S]*?)<\/h\d>/g)].map(m => squash(decodeEntities(m[1]!.replace(/<[^>]+>/g, ''))));
  assert.ok(breaking.includes(squash(text)), `Headings that start a new page: ${JSON.stringify(breaking)}`);
});

// Paper size: A4 or Letter.
Then('the exported PDF is printed on {word} paper', async function (this: OpenCMSWorld, size: string) {
  assert.match(await pdfHtml(this), new RegExp(`@page \\{ size: ${size};`));
});

Then('the exported PDF\'s headings are colored {string}', async function (this: OpenCMSWorld, color: string) {
  assert.match(await pdfHtml(this), new RegExp(`h1, h2, h3, h4 \\{ font-family: [^;]+; color: ${color}; \\}`));
});

// Formatting: bold (<strong>) or italics (<em>), around exactly that text.
Then(/^the exported PDF shows "([^"]*)" in (bold|italics)$/, async function (this: OpenCMSWorld, text: string, how: string) {
  const tag = how === 'bold' ? 'strong' : 'em';
  const html = await pdfHtml(this);
  const found = [...html.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))].map(m => decodeEntities(m[1]!.replace(/<[^>]+>/g, '')));
  assert.ok(found.includes(text), `Text in ${how}: ${JSON.stringify(found)}`);
});

// A run of exactly that text, in bold.
Then('the exported Word document shows {string} in bold', async function (this: OpenCMSWorld, text: string) {
  const xml = zipPart(await wordDocument(this), 'word/document.xml')!;
  const bold = [...xml.matchAll(/<w:r>([\s\S]*?)<\/w:r>/g)].filter(m => /<w:b\/>/.test(m[1]!)).map(m => wordText(m[1]!));
  assert.ok(bold.includes(text), `Bold runs: ${JSON.stringify(bold)}`);
});

Then('the exported Word document shows {string}', async function (this: OpenCMSWorld, text: string) {
  const shown = squash(wordText(zipPart(await wordDocument(this), 'word/document.xml')!));
  assert.ok(shown.includes(squash(text)), `The document says:\n${shown}`);
});

Then('the exported Word document doesn\'t show {string}', async function (this: OpenCMSWorld, text: string) {
  const shown = squash(wordText(zipPart(await wordDocument(this), 'word/document.xml')!));
  assert.ok(!shown.includes(squash(text)), `The document says:\n${shown}`);
});

// Exactly, a line per paragraph (and per line break).
Then('the exported Word document reads:', async function (this: OpenCMSWorld, expected: string) {
  assert.equal(wordText(zipPart(await wordDocument(this), 'word/document.xml')!), expected.trim());
});

// Each line is a whole paragraph of the document, spaced as printed (a non-breaking space reads as a space).
Then('the exported Word document has the paragraphs:', async function (this: OpenCMSWorld, expected: string) {
  const paragraphs = wordText(zipPart(await wordDocument(this), 'word/document.xml')!).split('\n').map(p => p.replace(/\u00a0/g, ' ').trim());
  for (const line of expected.split('\n').map(l => l.trim()).filter(Boolean)) {
    assert.ok(paragraphs.includes(line), `No paragraph reads "${line}":\n${paragraphs.join('\n')}`);
  }
});

Then('the exported Word document\'s {word} shows {string}', async function (this: OpenCMSWorld, part: string, text: string) {
  if (part !== 'header' && part !== 'footer') throw new Error('header or footer');
  const shown = zipParts(await wordDocument(this), new RegExp(`^word/${part}\\d*\\.xml$`)).map(x => squash(wordText(x)));
  assert.ok(shown.some(s => s.includes(squash(text))), `The ${part}s say: ${JSON.stringify(shown)}`);
});

Then('the exported Word document\'s footer has the page number', async function (this: OpenCMSWorld) {
  const footers = zipParts(await wordDocument(this), /^word\/footer\d*\.xml$/);
  assert.ok(footers.some(x => /<w:instrText[^>]*>\s*PAGE\s*<\/w:instrText>/.test(x)), 'No page number field in the footer');
});

const PAPER: Record<string, string> = { A4: 'w:w="11907" w:h="16840"', Letter: 'w:w="12240" w:h="15840"' };

Then('the exported Word document is printed on {word} paper', async function (this: OpenCMSWorld, size: string) {
  const xml = zipPart(await wordDocument(this), 'word/document.xml')!;
  const sz = xml.match(/<w:pgSz [^>]*\/>/)?.[0] ?? '';
  assert.ok(PAPER[size] && sz.includes(PAPER[size]), `Page size: ${sz}`);
});

// ── Languages ───────────────────────────────────────────────────────────────────────

// | code | name |   the first stays the default language (en-us)
Given('the project has the languages:', async function (this: OpenCMSWorld, table: DataTable) {
  await this.must(await this.ownerOf(), 'PUT', this.projectPath('/locales'), { locales: table.hashes().map(r => ({ code: r.code, name: r.name })) });
});

Given('the entry {string} is translated into {string} with:', async function (this: OpenCMSWorld, title: string, locale: string, fields: string) {
  const owner = await this.ownerOf();
  const path = this.projectPath(`/entries/${this.entryId(title)}`);
  const { version } = (await peek(this, owner, path)).body as { version: number };
  await this.must(owner, 'PUT', `${path}/translations/${locale}`, { fields: this.json(fields), version });
});

// ── Word templates ──────────────────────────────────────────────────────────────────

const fileKey = (name: string) => `file:${name}`;

function namedFile(world: OpenCMSWorld, name: string): Buffer {
  const file = world.vars.get(fileKey(name));
  if (!Buffer.isBuffer(file)) throw new Error(`No file called "${name}" in this scenario`);
  return file;
}

// Each paragraph a list of runs (Word splits text into runs where its formatting changes).
async function wordFile(paragraphs: string[][], footer?: string): Promise<Buffer> {
  return Packer.toBuffer(new Document({
    sections: [{
      ...(footer && { footers: { default: new Footer({ children: [new Paragraph(footer)] }) } }),
      children: paragraphs.map(runs => new Paragraph({ children: runs.map(t => new TextRun(t)) })),
    }],
  }));
}

const lines = (text: string) => text.split('\n').map(l => [l]);

Given('a Word file {string} with the paragraphs:', async function (this: OpenCMSWorld, name: string, text: string) {
  this.vars.set(fileKey(name), await wordFile(lines(text)));
});

Given('a Word file {string} with the footer {string} and the paragraphs:', async function (this: OpenCMSWorld, name: string, footer: string, text: string) {
  this.vars.set(fileKey(name), await wordFile(lines(text), footer));
});

// One paragraph, typed in pieces with different formatting: a row per piece.
Given('a Word file {string} with one paragraph typed in the pieces:', async function (this: OpenCMSWorld, name: string, table: DataTable) {
  this.vars.set(fileKey(name), await wordFile([table.raw().map(r => r[0]!)]));
});

function changeFile(world: OpenCMSWorld, name: string, change: (zip: PizZip) => void) {
  const zip = new PizZip(namedFile(world, name));
  change(zip);
  world.vars.set(fileKey(name), zip.generate({ type: 'nodebuffer' }));
}

function addRelationship(zip: PizZip, rel: string) {
  const part = 'word/_rels/document.xml.rels';
  zip.file(part, zip.file(part)!.asText().replace('</Relationships>', `${rel}</Relationships>`));
}

Given('the Word file {string} contains macros', function (this: OpenCMSWorld, name: string) {
  changeFile(this, name, zip => zip.file('word/vbaProject.bin', 'macro'));
});

Given('the Word file {string} contains an embedded object', function (this: OpenCMSWorld, name: string) {
  changeFile(this, name, zip => zip.file('word/embeddings/oleObject1.bin', 'object'));
});

Given('the Word file {string} shows a picture linked from another server', function (this: OpenCMSWorld, name: string) {
  changeFile(this, name, zip => addRelationship(zip,
    '<Relationship Id="rX" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="http://elsewhere.example/x.png" TargetMode="External"/>'));
});

Given('the Word file {string} has a link to a website', function (this: OpenCMSWorld, name: string) {
  changeFile(this, name, zip => addRelationship(zip,
    '<Relationship Id="rY" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/" TargetMode="External"/>'));
});

Given('a file {string} that isn\'t a Word document', function (this: OpenCMSWorld, name: string) {
  this.vars.set(fileKey(name), Buffer.from('Just some text, not a zip file'));
});

Given('a file {string} of {int} MB', function (this: OpenCMSWorld, name: string, mb: number) {
  this.vars.set(fileKey(name), Buffer.alloc(mb * 1024 * 1024));
});

async function uploadWordTemplate(world: OpenCMSWorld, actor: string, name: string, contentType: string, file: string) {
  const res = await request(app).post(world.projectPath(`/templates/docx?contentType=${toUid(contentType)}&name=${encodeURIComponent(name)}`))
    .set('Cookie', await world.cookie(actor)).use(withCsrfToken).set('Content-Type', DOCX_TYPE).set('X-Filename', encodeURIComponent(file))
    .send(namedFile(world, file));
  world.response = res;
  remember(world, res);
  return res;
}

When('{string} adds the Word template {string} for {string} from {string}', async function (this: OpenCMSWorld, actor: string, name: string, contentType: string, file: string) {
  await uploadWordTemplate(this, actor, name, contentType, file);
});

Given('the project has the Word template {string} for {string} from {string}', async function (this: OpenCMSWorld, name: string, contentType: string, file: string) {
  const res = await uploadWordTemplate(this, await this.ownerOf(), name, contentType, file);
  assert.equal(res.status, 201, JSON.stringify(res.body));
});

When('{string} replaces the file of the template {string} with {string}', async function (this: OpenCMSWorld, actor: string, name: string, file: string) {
  const { version } = await templateNow(this, name);
  this.response = await request(app).put(this.projectPath(`/templates/${templateId(this, name)}/file?version=${String(version)}`))
    .set('Cookie', await this.cookie(actor)).use(withCsrfToken).set('Content-Type', DOCX_TYPE).set('X-Filename', encodeURIComponent(file))
    .send(namedFile(this, file));
});

// The downloaded file is then known by the name it was served with.
function keepDownload(world: OpenCMSWorld, res: Response) {
  const name = /filename\*=UTF-8''([^;]+)/.exec(String(res.headers['content-disposition'] ?? ''))?.[1];
  if (res.status === 200 && name) {
    world.vars.set(fileKey(decodeURIComponent(name)), res.body);
    world.vars.set('downloaded file', res.body);
  }
}

When('{string} downloads the file of the template {string}', async function (this: OpenCMSWorld, actor: string, name: string) {
  keepDownload(this, await downloadFile(this, actor, this.projectPath(`/templates/${templateId(this, name)}/file`)));
});

When('{string} downloads the starter Word file for {string}', async function (this: OpenCMSWorld, actor: string, contentType: string) {
  keepDownload(this, await downloadFile(this, actor, this.projectPath(`/templates/starter?contentType=${toUid(contentType)}`)));
});

Then('the downloaded Word file reads:', function (this: OpenCMSWorld, expected: string) {
  const file = this.vars.get('downloaded file') as Buffer | undefined;
  assert.ok(file, 'Nothing was downloaded');
  assert.equal(wordText(zipPart(file, 'word/document.xml')!), expected.trim());
});

Then('the project keeps {int} Word template file(s)', function (this: OpenCMSWorld, count: number) {
  const files = [...this.store.files.keys()].filter(k => /\/templates\/[^/]+\/v\d+\.docx$/.test(k));
  assert.equal(files.length, count, JSON.stringify(files));
});

// ── Markdown ────────────────────────────────────────────────────────────────────────

Given('a Markdown file {string} with:', function (this: OpenCMSWorld, name: string, text: string) {
  this.vars.set(fileKey(name), Buffer.from(text, 'utf8'));
});

// Bytes that aren't UTF-8 text (a picture, say).
Given('a file {string} that isn\'t text', function (this: OpenCMSWorld, name: string) {
  this.vars.set(fileKey(name), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0xff, 0xfe]));
});

async function uploadMarkdownTemplate(world: OpenCMSWorld, actor: string, name: string, contentType: string, file: string) {
  const res = await request(app).post(world.projectPath(`/templates/markdown?contentType=${toUid(contentType)}&name=${encodeURIComponent(name)}`))
    .set('Cookie', await world.cookie(actor)).use(withCsrfToken).set('Content-Type', 'text/markdown').set('X-Filename', encodeURIComponent(file))
    .send(namedFile(world, file));
  world.response = res;
  remember(world, res);
  return res;
}

When('{string} adds the Markdown template {string} for {string} from {string}', async function (this: OpenCMSWorld, actor: string, name: string, contentType: string, file: string) {
  await uploadMarkdownTemplate(this, actor, name, contentType, file);
});

Given('the project has the Markdown template {string} for {string} from {string}', async function (this: OpenCMSWorld, name: string, contentType: string, file: string) {
  const res = await uploadMarkdownTemplate(this, await this.ownerOf(), name, contentType, file);
  assert.equal(res.status, 201, JSON.stringify(res.body));
});

When('{string} downloads the starter Markdown file for {string}', async function (this: OpenCMSWorld, actor: string, contentType: string) {
  keepDownload(this, await downloadFile(this, actor, this.projectPath(`/templates/starter?contentType=${toUid(contentType)}&format=md`)));
});

Then('the downloaded Markdown file reads:', function (this: OpenCMSWorld, expected: string) {
  const file = this.vars.get('downloaded file') as Buffer | undefined;
  assert.ok(file, 'Nothing was downloaded');
  assert.equal(file.toString('utf8').trim(), expected.trim());
});

// A Markdown export: the zip's files, by their paths in it.
async function markdownZip(world: OpenCMSWorld): Promise<Map<string, Buffer>> {
  const zip = new PizZip(await exportFile(world, 'md'));
  return new Map(Object.values(zip.files).filter(f => !f.dir).map(f => [f.name, Buffer.from(f.asUint8Array())]));
}

// A Markdown export without pictures is the .md file itself.
async function isSingleMarkdownFile(world: OpenCMSWorld): Promise<boolean> {
  return String((await currentExport(world)).filename).endsWith('.md');
}

// The export's Markdown: the file itself, or the zip's only .md file.
async function markdownText(world: OpenCMSWorld): Promise<string> {
  if (await isSingleMarkdownFile(world)) return (await exportFile(world, 'md')).toString('utf8');
  const files = [...(await markdownZip(world)).entries()].filter(([name]) => name.endsWith('.md'));
  assert.equal(files.length, 1, `The zip holds ${files.length} Markdown files`);
  return files[0]![1].toString('utf8');
}

// Not a zip: the Markdown text alone.
Then('the export is a single Markdown file', async function (this: OpenCMSWorld) {
  assert.ok(await isSingleMarkdownFile(this), `The export is named ${String((await currentExport(this)).filename)}`);
  const file = await exportFile(this, 'md');
  assert.notEqual(file.subarray(0, 2).toString('latin1'), 'PK', 'The export is a zip');
});

// A path per row.
Then('the exported zip holds the files:', async function (this: OpenCMSWorld, table: DataTable) {
  const names = [...(await markdownZip(this)).keys()].sort();
  assert.deepEqual(names, table.raw().map(r => r[0]!).sort());
});

Then('the exported Markdown reads:', async function (this: OpenCMSWorld, expected: string) {
  assert.equal((await markdownText(this)).trimEnd(), expected.trimEnd());
});

Then('the exported Markdown shows:', async function (this: OpenCMSWorld, expected: string) {
  const text = await markdownText(this);
  assert.ok(text.includes(expected), `The Markdown doesn't show:\n${expected}\n\nIt reads:\n${text}`);
});

// A line ending in the marker ends in a Markdown line break (two spaces, which wouldn't show).
const withLineBreaks = (expected: string, marker: string) => expected.split(`${marker}\n`).join('  \n');

Then('the exported Markdown reads, with {string} marking each line break:', async function (this: OpenCMSWorld, marker: string, expected: string) {
  assert.equal((await markdownText(this)).trimEnd(), withLineBreaks(expected, marker).trimEnd());
});

Then('the exported Markdown shows, with {string} marking each line break:', async function (this: OpenCMSWorld, marker: string, expected: string) {
  const text = await markdownText(this);
  const wanted = withLineBreaks(expected, marker);
  assert.ok(text.includes(wanted), `The Markdown doesn't show:\n${wanted}\n\nIt reads:\n${text}`);
});

Then('the exported Markdown has no backslashes', async function (this: OpenCMSWorld) {
  const text = await markdownText(this);
  assert.ok(!text.includes('\\'), `The Markdown has a backslash:\n${text}`);
});

Then('the exported Markdown doesn\'t show {string}', async function (this: OpenCMSWorld, unexpected: string) {
  const text = await markdownText(this);
  assert.ok(!text.includes(unexpected), `The Markdown shows "${unexpected}":\n${text}`);
});

// Formats: PNG or JPEG.
Then('the exported zip\'s {string} is a {word} of {int} by {int} pixels', async function (this: OpenCMSWorld, path: string, fmt: string, width: number, height: number) {
  const file = (await markdownZip(this)).get(path);
  assert.ok(file, `The zip has no "${path}"`);
  const meta = await sharp(file).metadata();
  assert.deepEqual({ format: meta.format, width: meta.width, height: meta.height }, { format: fmt.toLowerCase(), width, height });
});

// ── Images ──────────────────────────────────────────────────────────────────────────

// Uploaded by one of the project's owners; a .jpg is a JPEG, anything else a PNG. The
// asset's id is remembered as {var:<file name>}.
Given('the project has an image asset {string} of {int} by {int} pixels', async function (this: OpenCMSWorld, name: string, width: number, height: number) {
  const jpeg = /\.jpe?g$/i.test(name);
  const img = sharp({ create: { width, height, channels: 3, background: '#1a5276' } });
  const data = await (jpeg ? img.jpeg() : img.png()).toBuffer();
  const res = await request(app).post(this.projectPath('/assets')).set('Cookie', await this.cookie(await this.ownerOf())).use(withCsrfToken)
    .set('Content-Type', jpeg ? 'image/jpeg' : 'image/png').set('X-Filename', encodeURIComponent(name)).send(data);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  this.vars.set(name, res.body.id);
});

function pdfImages(html: string): { src: string; style: string }[] {
  return [...html.matchAll(/<img src="([^"]+)"[^>]*?(?:style="([^"]*)")?>/g)].map(m => ({ src: m[1]!, style: m[2] ?? '' }));
}

Then('the exported PDF has {int} picture(s)', async function (this: OpenCMSWorld, count: number) {
  assert.equal(pdfImages(await pdfHtml(this)).length, count);
});

// Embedded in the file as data: URIs, and nothing else may load (the page's CSP).
Then('the exported PDF\'s pictures are embedded in it', async function (this: OpenCMSWorld) {
  const html = await pdfHtml(this);
  for (const img of pdfImages(html)) assert.match(img.src, /^data:image\/(png|jpeg);base64,/);
  assert.ok(html.includes('img-src data:">'), 'Images may load from elsewhere');
});

// Formats: PNG or JPEG.
Then('picture {int} in the exported PDF is a {word} of {int} by {int} pixels', async function (this: OpenCMSWorld, n: number, fmt: string, width: number, height: number) {
  const img = pdfImages(await pdfHtml(this))[n - 1];
  assert.ok(img, `There's no picture ${n}`);
  const [, type, data] = /^data:image\/(\w+);base64,(.*)$/.exec(img.src) ?? [];
  assert.equal(type, fmt.toLowerCase());
  const meta = await sharp(Buffer.from(data!, 'base64')).metadata();
  assert.deepEqual({ width: meta.width, height: meta.height }, { width, height });
});

Then('picture {int} in the exported PDF takes {int}% of the text width', async function (this: OpenCMSWorld, n: number, percent: number) {
  const img = pdfImages(await pdfHtml(this))[n - 1];
  assert.ok(img, `There's no picture ${n}`);
  assert.equal(img.style, `width:${percent}%`);
});

Then('the exported Word document has {int} picture(s)', async function (this: OpenCMSWorld, count: number) {
  const zip = await JSZip.loadAsync(await wordDocument(this));
  const media = Object.keys(zip.files).filter(f => f.startsWith('word/media/') && !f.endsWith('/'));
  const xml = await zip.file('word/document.xml')!.async('string');
  assert.equal((xml.match(/<w:drawing>/g) ?? []).length, count, 'pictures in the text');
  assert.ok(media.length >= Math.min(count, 1) && media.length <= count, `${media.length} image files`);
});

// ── Tables ──────────────────────────────────────────────────────────────────────────

interface PrintedTable { header: boolean; labels: boolean; rows: string[][] }

function pdfTables(html: string): PrintedTable[] {
  const cell = (s: string) => squash(htmlText(s));
  return [...html.matchAll(/<table([^>]*)>([\s\S]*?)<\/table>/g)].map(t => ({
    header: t[2]!.includes('<thead>'),
    labels: /class="labels"/.test(t[1]!) && [...t[2]!.matchAll(/<tr[^>]*>(<t[hd][^>]*>)/g)].every(r => r[1] === '<th scope="row">'),
    rows: [...t[2]!.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(r => [...r[1]!.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map(c => cell(c[1]!))),
  }));
}

function wordTables(xml: string): PrintedTable[] {
  return [...xml.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>/g)].map(t => ({
    header: t[0].includes('<w:tblHeader/>'),
    // A label table: no header row, the first cell of each row bold.
    labels: !t[0].includes('<w:tblHeader/>'),
    rows: [...t[0].matchAll(/<w:tr[ >][\s\S]*?<\/w:tr>/g)].map(r => [...r[0].matchAll(/<w:tc>[\s\S]*?<\/w:tc>/g)]
      .map(c => squash(decodeEntities([...c[0].matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map(m => m[1]).join(''))))),
  }));
}

function findTable(tables: PrintedTable[], rows: string[][], kind: 'header' | 'labels') {
  const found = tables.find(t => JSON.stringify(t.rows) === JSON.stringify(rows));
  assert.ok(found, `No such table. The tables are:\n${tables.map(t => JSON.stringify(t.rows)).join('\n')}`);
  if (kind === 'header') assert.ok(found.header, 'The table has no header row');
  else assert.ok(!found.header && found.labels, 'The table isn\'t a table of names and values');
}

// The first row is the header row.
Then('the exported PDF has the table:', async function (this: OpenCMSWorld, table: DataTable) {
  findTable(pdfTables(await pdfHtml(this)), table.raw(), 'header');
});

// No header row; the first column names each row.
Then('the exported PDF has the table of names and values:', async function (this: OpenCMSWorld, table: DataTable) {
  findTable(pdfTables(await pdfHtml(this)), table.raw(), 'labels');
});

Then('the exported PDF has no tables', async function (this: OpenCMSWorld) {
  assert.deepEqual(pdfTables(await pdfHtml(this)), []);
});

Then('the exported Word document has the table:', async function (this: OpenCMSWorld, table: DataTable) {
  findTable(wordTables(zipPart(await wordDocument(this), 'word/document.xml')!), table.raw(), 'header');
});

Then('the exported Word document has the table of names and values:', async function (this: OpenCMSWorld, table: DataTable) {
  findTable(wordTables(zipPart(await wordDocument(this), 'word/document.xml')!), table.raw(), 'labels');
});

// ── Global fields ───────────────────────────────────────────────────────────────────

// Created by one of the project's owners; its uid comes from the title ("Address" → address).
Given('a global field {string} in the project with schema:', async function (this: OpenCMSWorld, title: string, schema: string) {
  await this.must(await this.ownerOf(), 'POST', this.projectPath('/global-fields'), { title, schema: this.json(schema) });
});
