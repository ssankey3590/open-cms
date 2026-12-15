// The content model: content types, field settings, global fields, form steps, moving
// and copying fields, modular blocks and references.
import { Given, Then, When, type DataTable } from '@cucumber/cucumber';
import { markdownBlocks, toUid, validateSchema, type FieldDef, type RichBlockIR, type TextRunIR } from '@opencms/shared';
import { getField, pasteField, pasteProblem, type FieldPath, type SchemaKind } from '../../client/src/utils/schemaTree';
import { LEAVE_UNSAVED_QUESTION, blocksLeaving } from '../../client/src/utils/leaveGuard';
import { assert, expectSubset } from '../support/expect';
import type { OpenCMSWorld, Method } from '../support/world';

type Body = Record<string, unknown>;

function describe(world: OpenCMSWorld) {
  const res = world.lastResponse();
  return `${res.status} ${JSON.stringify(res.body)}`;
}

// Content types and global fields are named by title; their uid comes from it.
const contentTypePath = (world: OpenCMSWorld, title: string) => world.projectPath(`/content-types/${toUid(title)}`);
const globalFieldPath = (world: OpenCMSWorld, title: string) => world.projectPath(`/global-fields/${toUid(title)}`);

// Reads a schema (content type, global field) as the actor, or as an owner when the
// actor may not read it.
async function current(world: OpenCMSWorld, actor: string, path: string): Promise<Body> {
  const res = await world.send(actor, 'GET', path);
  if (res.status === 200) return res.body as Body;
  return (await world.must(await world.ownerOf(), 'GET', path)).body as Body;
}

// The last schema save, so "confirms the changes" can send it again.
const LAST_SAVE = 'content model: last save';
interface Save { actor: string; method: Method; path: string; body: Body }

async function sendSave(world: OpenCMSWorld, save: Save) {
  world.vars.set(LAST_SAVE, save);
  await world.send(save.actor, save.method, save.path, save.body);
}

// A content type save at its current version, keeping what the body doesn't say.
async function saveContentType(world: OpenCMSWorld, actor: string, title: string, body: Body) {
  const path = contentTypePath(world, title);
  const ct = await current(world, actor, path);
  const base = { title: ct.title, description: ct.description, titleField: ct.titleField, schema: ct.schema, version: ct.version };
  await sendSave(world, { actor, method: 'PUT', path, body: { ...base, ...body } });
}

async function saveGlobalField(world: OpenCMSWorld, actor: string, title: string, body: Body) {
  const path = globalFieldPath(world, title);
  const gf = await current(world, actor, path);
  const base = { title: gf.title, description: gf.description, schema: gf.schema, version: gf.version };
  await sendSave(world, { actor, method: 'PUT', path, body: { ...base, ...body } });
}

// ── Content types ───────────────────────────────────────────────────────────────────

When('{string} creates a content type titled {string}', async function (this: OpenCMSWorld, actor: string, title: string) {
  await this.send(actor, 'POST', this.projectPath('/content-types'), { title });
});

When('{string} creates a content type titled {string} with uid {string}', async function (this: OpenCMSWorld, actor: string, title: string, uid: string) {
  await this.send(actor, 'POST', this.projectPath('/content-types'), { title, uid });
});

// A JSON array of field definitions.
When('{string} creates a content type titled {string} with schema:', async function (this: OpenCMSWorld, actor: string, title: string, schema: string) {
  await this.send(actor, 'POST', this.projectPath('/content-types'), { title, schema: this.json(schema) });
});

// The rest of the request as JSON: schema, titleField, formLayout…
When('{string} creates a content type titled {string} with:', async function (this: OpenCMSWorld, actor: string, title: string, body: string) {
  await this.send(actor, 'POST', this.projectPath('/content-types'), { title, ...this.json<Body>(body) });
});

When('{string} lists the content types', async function (this: OpenCMSWorld, actor: string) {
  await this.send(actor, 'GET', this.projectPath('/content-types'));
});

When('{string} saves the content type {string} with schema:', async function (this: OpenCMSWorld, actor: string, title: string, schema: string) {
  await saveContentType(this, actor, title, { schema: this.json(schema) });
});

// The parts of the save to change, as JSON: schema, moves, formLayout, title…
When('{string} saves the content type {string} with:', async function (this: OpenCMSWorld, actor: string, title: string, body: string) {
  await saveContentType(this, actor, title, this.json<Body>(body));
});

// As someone who opened the builder at an earlier version.
When('{string} saves the content type {string} as of version {int} with schema:', async function (this: OpenCMSWorld, actor: string, title: string, version: number, schema: string) {
  await saveContentType(this, actor, title, { schema: this.json(schema), version });
});

// Sends the last content type or global field save again, acknowledging its breaking changes.
When('{string} confirms the changes', async function (this: OpenCMSWorld, actor: string) {
  const save = this.vars.get(LAST_SAVE) as Save | undefined;
  if (!save) throw new Error('No content type or global field has been saved in this scenario');
  await sendSave(this, { ...save, actor, body: { ...save.body, acknowledgeBreakingChanges: true } });
});

// The confirmation's "Also remove these fields from the document templates".
When('{string} confirms the changes and removes the fields from the templates', async function (this: OpenCMSWorld, actor: string) {
  const save = this.vars.get(LAST_SAVE) as Save | undefined;
  if (!save) throw new Error('No content type or global field has been saved in this scenario');
  await sendSave(this, { ...save, actor, body: { ...save.body, acknowledgeBreakingChanges: true, removeFromTemplates: true } });
});

When('{string} deletes the content type {string}', async function (this: OpenCMSWorld, actor: string, title: string) {
  await this.send(actor, 'DELETE', contentTypePath(this, title));
});

Then('the content type {string} is at version {int}', async function (this: OpenCMSWorld, title: string, version: number) {
  const ct = await current(this, await this.ownerOf(), contentTypePath(this, title));
  assert.equal(ct.version, version, JSON.stringify(ct));
});

Then('the content type {string} no longer exists', async function (this: OpenCMSWorld, title: string) {
  const res = await this.send(await this.ownerOf(), 'GET', contentTypePath(this, title));
  assert.equal(res.status, 404, describe(this));
});

// | version | reason | by |   (newest first; reasons: created, updated, global_field_updated…)
Then('the history of the content type {string} lists:', async function (this: OpenCMSWorld, title: string, table: DataTable) {
  const res = await this.must(await this.ownerOf(), 'GET', `${contentTypePath(this, title)}/versions`);
  const actual = (res.body as { version: number; reason: string; createdBy: string | null }[])
    .map(v => ({ version: String(v.version), reason: v.reason, by: v.createdBy ?? '' }));
  assert.deepEqual(actual, table.hashes().map(r => ({ version: r.version, reason: r.reason, by: r.by })));
});

// Top-level field uids, in order, separated by commas.
Then('the content type {string} has the fields {string}', async function (this: OpenCMSWorld, title: string, uids: string) {
  const ct = await current(this, await this.ownerOf(), contentTypePath(this, title));
  assert.deepEqual((ct.schema as FieldDef[]).map(f => f.uid), list(uids));
});

const list = (text: string) => text.split(',').map(s => s.trim()).filter(Boolean);

// ── Schema issues ───────────────────────────────────────────────────────────────────

// "1.options.pattern" → [1, 'options', 'pattern']; "(the schema)" → [].
function issuePath(text: string): (string | number)[] {
  if (text.trim() === '(the schema)') return [];
  return text.trim().split('.').map(p => (/^\d+$/.test(p) ? Number(p) : p));
}

// | path | message |   path: field indexes and properties, as the builder gets them
// ("1.options.pattern": the pattern of the second top-level field).
Then('the schema is refused with the issues:', function (this: OpenCMSWorld, table: DataTable) {
  const res = this.lastResponse();
  assert.equal(res.status, 400, describe(this));
  assert.equal(res.body?.details?.code, 'invalid_schema', describe(this));
  const expected = table.hashes().map(r => ({ path: issuePath(r.path!), message: r.message! }));
  assert.deepEqual(res.body.details.issues, expected);
});

// For messages that are long or worded by the validation library: the issue's message
// contains the text.
Then('the schema is refused with an issue at {string} mentioning {string}', function (this: OpenCMSWorld, path: string, text: string) {
  const res = this.lastResponse();
  assert.equal(res.status, 400, describe(this));
  assert.equal(res.body?.details?.code, 'invalid_schema', describe(this));
  const issues = res.body.details.issues as { path: (string | number)[]; message: string }[];
  assert.ok(issues.some(i => JSON.stringify(i.path) === JSON.stringify(issuePath(path)) && i.message.includes(text)), describe(this));
});

// | field | change |   field: the display path ("Contacts › Email"). Only breaking changes are listed.
Then('the save asks to confirm these changes:', function (this: OpenCMSWorld, table: DataTable) {
  const res = this.lastResponse();
  assert.equal(res.status, 409, describe(this));
  assert.equal(res.body?.details?.code, 'breaking_changes', describe(this));
  const actual = (res.body.details.changes as { path: string; message: string }[]).map(c => ({ field: c.path, change: c.message }));
  assert.deepEqual(actual, table.hashes().map(r => ({ field: r.field, change: r.change })));
});

// ── Form steps ──────────────────────────────────────────────────────────────────────

// | title | fields |   fields: top-level uids, separated by commas
Then('the content type {string} has the form steps:', async function (this: OpenCMSWorld, title: string, table: DataTable) {
  const ct = await current(this, await this.ownerOf(), contentTypePath(this, title));
  const expected = table.hashes().map(r => ({ title: r.title!, fields: list(r.fields!) }));
  assert.deepEqual((ct.formLayout as { steps: unknown[] }).steps, expected);
});

Then('the content type {string} has a single-page form', async function (this: OpenCMSWorld, title: string) {
  const ct = await current(this, await this.ownerOf(), contentTypePath(this, title));
  assert.deepEqual(ct.formLayout, { steps: [] });
});

Then('the form steps are refused because {string}', function (this: OpenCMSWorld, message: string) {
  const res = this.lastResponse();
  assert.equal(res.status, 400, describe(this));
  assert.equal(res.body?.details?.code, 'invalid_form_layout', describe(this));
  assert.ok((res.body.details.issues as { message: string }[]).some(i => i.message === message), describe(this));
});

// ── Global fields ───────────────────────────────────────────────────────────────────

// Created through the API by one of the project's owners.
Given('the project has a global field {string} with schema:', async function (this: OpenCMSWorld, title: string, schema: string) {
  await this.must(await this.ownerOf(), 'POST', this.projectPath('/global-fields'), { title, schema: this.json(schema) });
});

When('{string} creates a global field titled {string} with schema:', async function (this: OpenCMSWorld, actor: string, title: string, schema: string) {
  await this.send(actor, 'POST', this.projectPath('/global-fields'), { title, schema: this.json(schema) });
});

When('{string} saves the global field {string} with schema:', async function (this: OpenCMSWorld, actor: string, title: string, schema: string) {
  await saveGlobalField(this, actor, title, { schema: this.json(schema) });
});

// The parts of the save to change, as JSON: schema, moves…
When('{string} saves the global field {string} with:', async function (this: OpenCMSWorld, actor: string, title: string, body: string) {
  await saveGlobalField(this, actor, title, this.json<Body>(body));
});

When('{string} deletes the global field {string}', async function (this: OpenCMSWorld, actor: string, title: string) {
  await this.send(actor, 'DELETE', globalFieldPath(this, title));
});

// Content type titles, separated by commas, or "nothing".
Then('the global field {string} is used by {string}', async function (this: OpenCMSWorld, title: string, users: string) {
  const gf = await current(this, await this.ownerOf(), globalFieldPath(this, title));
  const expected = users.trim() === 'nothing' ? [] : list(users);
  assert.deepEqual((gf.usedBy as { title: string }[]).map(u => u.title), expected);
});

// ── Entries of the content model ────────────────────────────────────────────────────

// Fields as JSON, keyed by uid; on success the entry is known by its title.
When('{string} saves a new {string} entry with:', async function (this: OpenCMSWorld, actor: string, contentType: string, fields: string) {
  const res = await this.send(actor, 'POST', this.projectPath('/entries'), { contentType: toUid(contentType), fields: this.json(fields) });
  if (res.status < 300) this.entries.set(res.body.title, res.body.id);
});

// | field | message |   field: the value's path ("contacts.0.email"). Exactly these errors.
Then('the entry\'s values are refused with:', function (this: OpenCMSWorld, table: DataTable) {
  const res = this.lastResponse();
  assert.equal(res.status, 400, describe(this));
  assert.equal(res.body?.details?.code, 'invalid_entry', describe(this));
  assert.deepEqual(res.body.details.errors, Object.fromEntries(table.hashes().map(r => [r.field!, r.message!])));
});

// Every saved value, hidden ones (of fields no longer in the schema) included.
Then('the entry {string} holds exactly:', async function (this: OpenCMSWorld, title: string, fields: string) {
  const res = await this.must(await this.ownerOf(), 'GET', this.projectPath(`/entries/${this.entryId(title)}`));
  assert.deepEqual(res.body.fields, this.json(fields));
});

// Only the values listed.
Then('the entry {string} holds:', async function (this: OpenCMSWorld, title: string, fields: string) {
  const res = await this.must(await this.ownerOf(), 'GET', this.projectPath(`/entries/${this.entryId(title)}`));
  expectSubset(res.body.fields, this.json(fields));
});

Then('the entry {string} is at version {int}', async function (this: OpenCMSWorld, title: string, version: number) {
  const res = await this.must(await this.ownerOf(), 'GET', this.projectPath(`/entries/${this.entryId(title)}`));
  assert.equal(res.body.version, version);
});

Then('the latest version in the history of the entry {string} is {string}', async function (this: OpenCMSWorld, title: string, reason: string) {
  const res = await this.must(await this.ownerOf(), 'GET', this.projectPath(`/entries/${this.entryId(title)}/versions`));
  assert.equal((res.body as { reason: string }[])[0]?.reason, reason, JSON.stringify(res.body));
});

// The titles the entry editor shows for the entry's links (by entry title); missing ones are left out.
Then('the entry {string} shows links to {string}', async function (this: OpenCMSWorld, title: string, titles: string) {
  const res = await this.must(await this.ownerOf(), 'GET', this.projectPath(`/entries/${this.entryId(title)}`));
  const shown = Object.values(res.body.referenced as Record<string, { title: string }>).map(r => r.title).sort();
  assert.deepEqual(shown, titles.trim() === 'nothing' ? [] : list(titles).sort());
});

// ── Team sections (moves inside them) ───────────────────────────────────────────────

const sectionPath = (world: OpenCMSWorld, title: string) => `/api/teams/${world.teamNamed()._id.toHexString()}/sections/${toUid(title)}`;

Given('{string} has added the team section {string} with fields:', async function (this: OpenCMSWorld, actor: string, title: string, fields: string) {
  await this.must(actor, 'POST', `/api/teams/${this.teamNamed()._id.toHexString()}/sections`, { title, fields: this.json(fields), titleField: 'title' });
});

// The parts of the save to change, as JSON: fields and moves.
When('{string} moves fields in the team section {string} with:', async function (this: OpenCMSWorld, actor: string, title: string, body: string) {
  const path = sectionPath(this, title);
  const section = (await this.must(actor, 'GET', path)).body as Body;
  const base = { title: section.title, description: section.description, titleField: section.titleField, fields: section.fields, version: section.version };
  await this.send(actor, 'PUT', path, { ...base, ...this.json<Body>(body) });
});

// ── Copy and paste in the builder ───────────────────────────────────────────────────
// Browser-side: the builder's own code (client/src/utils/schemaTree.ts), no API.

interface Builder {
  kind: SchemaKind;
  schema: FieldDef[];
  original: FieldDef[];
  copied?: FieldDef;
  copiedOriginal?: FieldDef;
  problem?: string | null;
  result?: { schema: FieldDef[]; path: FieldPath };
}

const BUILDER = 'content model: builder';

function builder(world: OpenCMSWorld): Builder {
  const b = world.vars.get(BUILDER) as Builder | undefined;
  if (!b) throw new Error('The builder isn’t open in this scenario');
  return b;
}

function openBuilder(world: OpenCMSWorld, kind: SchemaKind, fields: string) {
  const schema = world.json<FieldDef[]>(fields);
  world.vars.set(BUILDER, { kind, schema, original: structuredClone(schema) } satisfies Builder);
}

Given('the builder is editing a content type with fields:', function (this: OpenCMSWorld, fields: string) {
  openBuilder(this, 'content-type', fields);
});

Given('the builder is editing a global field with fields:', function (this: OpenCMSWorld, fields: string) {
  openBuilder(this, 'global-field', fields);
});

Given('the builder is editing a team section with fields:', function (this: OpenCMSWorld, fields: string) {
  openBuilder(this, 'section', fields);
});

const children = (f: FieldDef | undefined): FieldDef[] | null =>
  f?.type === 'group' ? f.fields : f?.type === 'blocks' ? (f.blocks as FieldDef[]) : null;

// "Sections › Hero" → [2, 0]: display names down the field tree (block types under their blocks field).
function pathOf(schema: FieldDef[], names: string): FieldPath {
  const path: FieldPath = [];
  let level: FieldDef[] | null = schema;
  for (const name of names.split('›').map(n => n.trim())) {
    const i: number = level?.findIndex(f => f.displayName === name) ?? -1;
    if (i === -1) throw new Error(`No field "${name}" in ${names}`);
    path.push(i);
    level = children(level![i]);
  }
  return path;
}

Given('the field {string} has been copied', function (this: OpenCMSWorld, names: string) {
  const b = builder(this);
  b.copied = getField(b.schema, pathOf(b.schema, names))!;
  b.copiedOriginal = structuredClone(b.copied);
});

// From another content type, global field or section.
Given('this field has been copied elsewhere:', function (this: OpenCMSWorld, field: string) {
  const b = builder(this);
  b.copied = this.json<FieldDef>(field);
  b.copiedOriginal = structuredClone(b.copied);
});

function paste(world: OpenCMSWorld, into: string | null, after?: string) {
  const b = builder(world);
  if (!b.copied) throw new Error('Nothing has been copied');
  const parentPath = into === null ? [] : pathOf(b.schema, into);
  b.problem = pasteProblem(b.schema, b.copied, parentPath, b.kind);
  if (b.problem) return;
  const siblings = parentPath.length ? children(getField(b.schema, parentPath)) ?? [] : b.schema;
  const afterIndex = after === undefined ? undefined : siblings.findIndex(f => f.displayName === after);
  if (afterIndex === -1) throw new Error(`No field "${after}" there`);
  b.result = pasteField(b.schema, b.copied, parentPath, b.kind, afterIndex);
}

When('the copied field is pasted at the top level', function (this: OpenCMSWorld) {
  paste(this, null);
});

When('the copied field is pasted at the top level after {string}', function (this: OpenCMSWorld, after: string) {
  paste(this, null, after);
});

When('the copied field is pasted into {string}', function (this: OpenCMSWorld, into: string) {
  paste(this, into);
});

When('the copied field is pasted into {string} after {string}', function (this: OpenCMSWorld, into: string, after: string) {
  paste(this, into, after);
});

// Pasting the result again, as a second Ctrl+V does.
When('the copied field is pasted at the top level again', function (this: OpenCMSWorld) {
  const b = builder(this);
  if (b.result) b.schema = b.result.schema;
  paste(this, null);
});

Then('the paste is refused: {string}', function (this: OpenCMSWorld, message: string) {
  assert.equal(builder(this).problem, message);
});

// The field as it was pasted (exactly).
Then('the pasted field is:', function (this: OpenCMSWorld, field: string) {
  const b = builder(this);
  assert.equal(b.problem, null, `The paste was refused: ${b.problem}`);
  assert.deepEqual(getField(b.result!.schema, b.result!.path), this.json(field));
});

// | name | uid |   the fields of the list, in order, after the paste
Then('the fields at the top level are:', function (this: OpenCMSWorld, table: DataTable) {
  const b = builder(this);
  assert.deepEqual(b.result!.schema.map(f => ({ name: f.displayName, uid: f.uid })), table.hashes().map(r => ({ name: r.name, uid: r.uid })));
});

Then('the fields in {string} are:', function (this: OpenCMSWorld, names: string, table: DataTable) {
  const b = builder(this);
  const fields = children(getField(b.result!.schema, pathOf(b.result!.schema, names))) ?? [];
  assert.deepEqual(fields.map(f => ({ name: f.displayName, uid: f.uid })), table.hashes().map(r => ({ name: r.name, uid: r.uid })));
});

// Copy and original share nothing, and nothing else in the schema changed.
Then('the copied field and the rest of the schema are unchanged', function (this: OpenCMSWorld) {
  const b = builder(this);
  assert.deepEqual(b.copied, b.copiedOriginal);
  assert.deepEqual(b.schema, b.original);
});

// The schema checks the save will run (validateSchema, for that kind of schema).
Then('the schema with the paste passes the save checks', function (this: OpenCMSWorld) {
  const b = builder(this);
  const { issues } = validateSchema(b.result!.schema, { isGlobalField: b.kind === 'global-field', isSection: b.kind === 'section' });
  assert.deepEqual(issues, []);
});

// ── Markdown text: the form's preview (markdownBlocks, as the preview renders it) ───

const PREVIEW = 'content model: Markdown preview';

function preview(world: OpenCMSWorld): RichBlockIR[] {
  const blocks = world.vars.get(PREVIEW) as RichBlockIR[] | undefined;
  if (!blocks) throw new Error('Nothing has been previewed');
  return blocks;
}

When('someone previews the Markdown:', function (this: OpenCMSWorld, md: string) {
  this.vars.set(PREVIEW, markdownBlocks(md));
});

When('someone previews the Markdown {string}', function (this: OpenCMSWorld, md: string) {
  this.vars.set(PREVIEW, markdownBlocks(md));
});

When('someone previews the single-line Markdown {string}', function (this: OpenCMSWorld, md: string) {
  this.vars.set(PREVIEW, markdownBlocks(md, { inline: true }));
});

const runsText = (runs: TextRunIR[]) => runs.map(r => r.text).join('');
const allRuns = (blocks: RichBlockIR[]): TextRunIR[] => blocks.flatMap(b =>
  b.type === 'paragraph' || b.type === 'heading' ? b.runs : b.type === 'list' ? b.items.flatMap(allRuns) : b.type === 'quote' ? allRuns(b.blocks) : []);

// | block | text |   a row per paragraph, heading ("heading 2"), list item ("bullet",
// "numbered") or paragraph in a quote ("quote").
Then('the preview shows:', function (this: OpenCMSWorld, table: DataTable) {
  const rows: { block: string; text: string }[] = [];
  const walk = (blocks: RichBlockIR[], within?: string) => blocks.forEach(b => {
    if (b.type === 'paragraph') rows.push({ block: within ?? 'paragraph', text: runsText(b.runs) });
    else if (b.type === 'heading') rows.push({ block: `heading ${b.level}`, text: runsText(b.runs) });
    else if (b.type === 'list') b.items.forEach(i => walk(i, b.ordered ? 'numbered' : 'bullet'));
    else if (b.type === 'quote') walk(b.blocks, 'quote');
  });
  walk(preview(this));
  assert.deepEqual(rows, table.hashes().map(r => ({ block: r.block!, text: r.text! })));
});

const MARK: Record<string, keyof TextRunIR> = { 'in bold': 'bold', 'in italics': 'italic', 'as code': 'code', 'struck through': 'strike' };

Then(/^the preview shows "([^"]*)" (in bold|in italics|as code|struck through)$/, function (this: OpenCMSWorld, text: string, how: string) {
  const runs = allRuns(preview(this));
  assert.ok(runs.some(r => r.text === text && r[MARK[how]!]), `"${text}" isn't ${how}: ${JSON.stringify(runs)}`);
});

Then('the preview links {string} to {string}', function (this: OpenCMSWorld, text: string, href: string) {
  const runs = allRuns(preview(this));
  assert.ok(runs.some(r => r.text === text && r.href === href), `"${text}" doesn't link to ${href}: ${JSON.stringify(runs)}`);
});

Then('the preview has no links', function (this: OpenCMSWorld) {
  assert.deepEqual(allRuns(preview(this)).filter(r => r.href), []);
});

// Leaving a builder: its leave check, as the builder page's links run it.
const LEAVING = 'content model: builder leaving';
interface BuilderLeaving { pathname: string; unsaved: boolean; allowed: boolean; asks?: boolean }
const builderLeaving = (world: OpenCMSWorld) => world.vars.get(LEAVING) as BuilderLeaving;

Given('the builder at {string} has unsaved changes', function (this: OpenCMSWorld, pathname: string) {
  this.vars.set(LEAVING, { pathname, unsaved: true, allowed: false });
});

Given('the builder at {string} has no unsaved changes', function (this: OpenCMSWorld, pathname: string) {
  this.vars.set(LEAVING, { pathname, unsaved: false, allowed: false });
});

Given('what the builder edits has just been deleted', function (this: OpenCMSWorld) {
  builderLeaving(this).allowed = true;
});

When('a link in the builder goes to {string}', function (this: OpenCMSWorld, to: string) {
  const b = builderLeaving(this);
  b.asks = blocksLeaving(b, { pathname: b.pathname }, { pathname: new URL(to, 'http://app').pathname });
});

Then('the builder asks {string}', function (this: OpenCMSWorld, question: string) {
  assert.equal(builderLeaving(this).asks, true);
  assert.equal(LEAVE_UNSAVED_QUESTION, question);
});

Then('the builder leaves without asking', function (this: OpenCMSWorld) {
  assert.equal(builderLeaving(this).asks, false);
});
