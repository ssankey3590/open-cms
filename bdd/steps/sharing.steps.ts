// Sharing content models and flexible documents: blueprints, the team library (and moving
// it between installations), team sections, flexible documents and their pages.
import { Given, Then, When, type DataTable } from '@cucumber/cucumber';
import { Document, Packer, Paragraph } from 'docx';
import { ObjectId } from 'mongodb';
import { initialBlock, libraryField, pageTitle, toUid, type FieldDef, type FieldMove } from '@opencms/shared';
import { placeAfter } from '../../client/src/utils/reorder';
import { collections } from '../../server/src/db/mongo';
import { BUILT_IN, libraryDto } from '../../server/src/services/blueprints';
import { runDueJobs } from '../../server/src/services/jobs';
import { seedTeamSections } from '../../server/src/services/sections';
import { renderers } from '../support/env';
import { assert, expectSubset } from '../support/expect';
import type { OpenCMSWorld } from '../support/world';

type Kind = 'content_type' | 'global_field';
const KINDS: [string, Kind][] = [['content type', 'content_type'], ['global field', 'global_field']];
const list = (text: string) => text.split(',').map(s => s.trim()).filter(Boolean);
type Page = Record<string, unknown>;

function describe(world: OpenCMSWorld) {
  const res = world.lastResponse();
  return `${res.status} ${JSON.stringify(res.body)}`;
}

// Compares rows of a table with a list of objects, column by column (as strings), in order.
function expectRows(actual: Record<string, unknown>[], table: DataTable, context: string) {
  const rows = table.hashes();
  const shown = actual.map(item => Object.fromEntries(Object.keys(rows[0] ?? {}).map(k => [k, String(item[k] ?? '')])));
  assert.deepStrictEqual(shown, rows, context);
}

// ── Setting the scene ───────────────────────────────────────────────────────────────

// Teams the fixtures make start without sections; the app gives new teams the built-in ones.
Given('the team {string} has the built-in sections', async function (this: OpenCMSWorld, team: string) {
  await seedTeamSections(this.teamNamed(team)._id, new ObjectId());
});

// A title and a "Pages" field that takes its block types from the team's sections.
Given('the project has a flexible content type {string}', async function (this: OpenCMSWorld, title: string) {
  await this.must(await this.ownerOf(), 'POST', this.projectPath('/content-types'), {
    title,
    schema: [
      { uid: 'title', displayName: 'Title', type: 'text', required: true },
      { uid: 'pages', displayName: 'Pages', type: 'blocks', library: true, blocks: [] },
    ],
  });
});

Given('{string} has created a global field {string} with schema:', async function (this: OpenCMSWorld, actor: string, title: string, schema: string) {
  await this.must(actor, 'POST', this.projectPath('/global-fields'), { title, schema: this.json(schema) });
});

Given('{string} has created a document template {string} for the {string} content type', async function (this: OpenCMSWorld, actor: string, name: string, contentType: string) {
  await this.must(actor, 'POST', this.projectPath('/templates'), { contentType: toUid(contentType), name });
});

Given('{string} has uploaded a Word template {string} for the {string} content type', async function (this: OpenCMSWorld, actor: string, name: string, contentType: string) {
  const file = await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph('{{title}}')] }] }));
  await this.must(actor, 'POST', this.projectPath(`/templates/docx?contentType=${toUid(contentType)}&name=${encodeURIComponent(name)}`), undefined, {
    raw: file,
    headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'X-Filename': `${encodeURIComponent(name)}.docx` },
  });
});

Given('{string} has uploaded a Markdown template {string} for the {string} content type', async function (this: OpenCMSWorld, actor: string, name: string, contentType: string) {
  await this.must(actor, 'POST', this.projectPath(`/templates/markdown?contentType=${toUid(contentType)}&name=${encodeURIComponent(name)}`), undefined, {
    raw: Buffer.from('# {{title}}\n'),
    headers: { 'Content-Type': 'text/markdown', 'X-Filename': `${encodeURIComponent(name)}.md` },
  });
});

async function renameContentType(world: OpenCMSWorld, actor: string, uid: string, project: string, title: string) {
  const path = world.projectPath(`/content-types/${uid}`, world.projectNamed(project));
  const ct = (await world.must(actor, 'GET', path)).body;
  return world.send(actor, 'PUT', path, { title, titleField: ct.titleField, schema: ct.schema, formLayout: ct.formLayout, version: ct.version });
}

Given('{string} has renamed the {string} content type of project {string} to {string}', async function (this: OpenCMSWorld, actor: string, uid: string, project: string, title: string) {
  const res = await renameContentType(this, actor, uid, project, title);
  assert.ok(res.status < 300, describe(this));
});

When('{string} renames the {string} content type of project {string} to {string}', async function (this: OpenCMSWorld, actor: string, uid: string, project: string, title: string) {
  await renameContentType(this, actor, uid, project, title);
});

// ── Content models in a project ─────────────────────────────────────────────────────

async function contentType(world: OpenCMSWorld, uid: string, project: string) {
  const p = world.projectNamed(project);
  return collections().contentTypes.findOne({ projectId: p._id, uid });
}

Then('the project {string} has a content type {string} titled {string} at version {int}', async function (this: OpenCMSWorld, project: string, uid: string, title: string, version: number) {
  const ct = await contentType(this, uid, project);
  assert.ok(ct, `Project "${project}" has no content type "${uid}"`);
  assert.deepStrictEqual({ title: ct.title, version: ct.version }, { title, version });
});

Then('the project {string} has no content type {string}', async function (this: OpenCMSWorld, project: string, uid: string) {
  assert.equal(await contentType(this, uid, project), null);
});

Then('the {string} content type of project {string} is at version {int}', async function (this: OpenCMSWorld, uid: string, project: string, version: number) {
  assert.equal((await contentType(this, uid, project))?.version, version);
});

Then('the {string} content type of project {string} has the form steps {string}', async function (this: OpenCMSWorld, uid: string, project: string, steps: string) {
  const ct = await contentType(this, uid, project);
  assert.deepStrictEqual(ct?.formLayout?.steps.map(s => s.title), list(steps));
});

Then('the {string} content type of project {string} has the document templates {string}', async function (this: OpenCMSWorld, uid: string, project: string, names: string) {
  const templates = await collections().documentTemplates.find({ projectId: this.projectNamed(project)._id, contentTypeUid: uid }).sort({ name: 1 }).toArray();
  assert.deepStrictEqual(templates.map(t => t.name), list(names));
});

Then('the project {string} has a global field {string} with the fields {string}', async function (this: OpenCMSWorld, project: string, uid: string, fields: string) {
  const gf = await collections().globalFields.findOne({ projectId: this.projectNamed(project)._id, uid });
  assert.ok(gf, `Project "${project}" has no global field "${uid}"`);
  assert.deepStrictEqual(gf.schema.map(f => f.uid), list(fields));
});

function pagesField(schema: FieldDef[]) {
  const field = libraryField(schema);
  assert.ok(field, 'The content type has no field that takes the team’s sections');
  return field;
}

// The kinds of page (block types) of a flexible content type, by name.
Then('the {string} content type of project {string} offers the pages {string}', async function (this: OpenCMSWorld, uid: string, project: string, names: string) {
  const ct = await contentType(this, uid, project);
  const field = ct?.schema.find(f => f.uid === 'pages');
  assert.ok(field?.type === 'blocks', `No pages field in "${uid}"`);
  assert.deepStrictEqual(field.blocks.map(b => b.displayName), list(names));
});

Then('the {string} pages of the {string} content type in project {string} have the fields {string}', async function (this: OpenCMSWorld, section: string, uid: string, project: string, fields: string) {
  const ct = await contentType(this, uid, project);
  const block = pagesField(ct!.schema).blocks.find(b => b.displayName === section);
  assert.ok(block, `"${uid}" has no "${section}" pages`);
  assert.deepStrictEqual(block.fields.map(f => f.uid), list(fields));
});

Then('the content type is refused because {string}', function (this: OpenCMSWorld, reason: string) {
  const res = this.lastResponse();
  assert.equal(res.status, 400, describe(this));
  const issues = (res.body?.details?.issues ?? []) as { message: string }[];
  assert.ok(issues.some(i => i.message.includes(reason)), `Expected an issue saying "${reason}", got ${describe(this)}`);
});

// ── Blueprints ──────────────────────────────────────────────────────────────────────

When('{string} lists the project\'s blueprints', async function (this: OpenCMSWorld, actor: string) {
  await this.send(actor, 'GET', this.projectPath('/blueprints'));
});

// | source | kind | uid | title |   (any of these columns)
Then('the blueprints offered are:', function (this: OpenCMSWorld, table: DataTable) {
  expectRows(this.lastResponse().body, table, describe(this));
});

function builtIn(title: string) {
  const bp = BUILT_IN.find(b => b.title === title);
  if (!bp) throw new Error(`No built-in blueprint "${title}"`);
  return bp;
}

When('{string} adds the built-in {string} blueprint to the project', async function (this: OpenCMSWorld, actor: string, title: string) {
  await this.send(actor, 'POST', this.projectPath(`/blueprints/${builtIn(title).id}`));
});

Given('the built-in {string} blueprint has been added to the project', async function (this: OpenCMSWorld, title: string) {
  await this.must(await this.ownerOf(), 'POST', this.projectPath(`/blueprints/${builtIn(title).id}`));
});

// ── The team library ────────────────────────────────────────────────────────────────

// A library item by kind and name (its uid comes from the name), preferably in the
// project's own team.
async function libraryItemId(world: OpenCMSWorld, kind: Kind, name: string, teamId?: ObjectId): Promise<string> {
  const items = await collections().teamBlueprints.find({ kind, uid: toUid(name) }).toArray();
  const item = items.find(i => teamId && i.teamId.equals(teamId)) ?? items[0];
  if (!item) throw new Error(`No ${kind} "${name}" in any team library`);
  return item._id.toHexString();
}

for (const [words, kind] of KINDS) {
  const save = (world: OpenCMSWorld, actor: string, name: string, project: string) =>
    world.send(actor, 'POST', world.projectPath('/library', world.projectNamed(project)), { kind, uid: toUid(name) });

  When(`{string} saves the {string} ${words} from {string} to the team library`, async function (this: OpenCMSWorld, actor: string, name: string, project: string) {
    await save(this, actor, name, project);
  });

  Given(`{string} has saved the {string} ${words} from {string} to the team library`, async function (this: OpenCMSWorld, actor: string, name: string, project: string) {
    await save(this, actor, name, project);
    assert.ok(this.lastResponse().status < 300, describe(this));
  });

  const add = async (world: OpenCMSWorld, actor: string, name: string, project: string) => {
    const p = world.projectNamed(project);
    return world.send(actor, 'POST', world.projectPath(`/blueprints/${await libraryItemId(world, kind, name, p.teamId)}`, p));
  };

  When(`{string} adds the library's {string} ${words} to the project {string}`, async function (this: OpenCMSWorld, actor: string, name: string, project: string) {
    await add(this, actor, name, project);
  });

  Given(`{string} has added the library's {string} ${words} to the project {string}`, async function (this: OpenCMSWorld, actor: string, name: string, project: string) {
    await add(this, actor, name, project);
    assert.ok(this.lastResponse().status < 300, describe(this));
  });

  When(`{string} removes the {string} ${words} from the library of team {string}`, async function (this: OpenCMSWorld, actor: string, name: string, team: string) {
    const t = this.teamNamed(team);
    await this.send(actor, 'DELETE', `/api/teams/${t._id.toHexString()}/library/${await libraryItemId(this, kind, name, t._id)}`);
  });
}

When('{string} looks at the library of team {string}', async function (this: OpenCMSWorld, actor: string, team: string) {
  await this.send(actor, 'GET', `/api/teams/${this.teamNamed(team)._id.toHexString()}/library`);
});

type LibraryRow = Record<string, unknown> & { importedFrom?: { team: string | null } | null };
const libraryRows = (items: LibraryRow[]) => items.map(i => ({ ...i, importedFrom: i.importedFrom?.team ?? '' }));

// | kind | uid | title | version | sourceProject | importedFrom |   (any of these columns; by title)
Then('the library listed is:', function (this: OpenCMSWorld, table: DataTable) {
  expectRows(libraryRows(this.lastResponse().body), table, describe(this));
});

async function teamLibrary(world: OpenCMSWorld, team: string) {
  const docs = await collections().teamBlueprints.find({ teamId: world.teamNamed(team)._id }).sort({ title: 1 }).toArray();
  return libraryRows(JSON.parse(JSON.stringify(await libraryDto(docs))) as LibraryRow[]);
}

Then('the library of team {string} lists:', async function (this: OpenCMSWorld, team: string, table: DataTable) {
  const items = await teamLibrary(this, team);
  expectRows(items, table, JSON.stringify(items));
});

Then('the library of team {string} is empty', async function (this: OpenCMSWorld, team: string) {
  assert.deepStrictEqual(await teamLibrary(this, team), []);
});

// ── Moving a library between installations ──────────────────────────────────────────

// The exported file is remembered for the import steps.
async function exportLibrary(world: OpenCMSWorld, actor: string, team: string, query = '') {
  const res = await world.send(actor, 'GET', `/api/teams/${world.teamNamed(team)._id.toHexString()}/library/export${query}`);
  if (res.status === 200) world.vars.set('library file', JSON.stringify(res.body));
  return res;
}

async function mustExport(world: OpenCMSWorld, actor: string, team: string, query = '') {
  const res = await exportLibrary(world, actor, team, query);
  assert.equal(res.status, 200, describe(world));
}

const sectionsQuery = (uids: string) => `?sections=${list(uids).join(',')}`;

When('{string} exports the library of team {string}', async function (this: OpenCMSWorld, actor: string, team: string) {
  await exportLibrary(this, actor, team);
});

Given('{string} has exported the library of team {string}', async function (this: OpenCMSWorld, actor: string, team: string) {
  await mustExport(this, actor, team);
});

// Section uids, separated by commas.
When('{string} exports only the sections {string} from the library of team {string}', async function (this: OpenCMSWorld, actor: string, uids: string, team: string) {
  await exportLibrary(this, actor, team, sectionsQuery(uids));
});

Given('{string} has exported only the sections {string} from the library of team {string}', async function (this: OpenCMSWorld, actor: string, uids: string, team: string) {
  await mustExport(this, actor, team, sectionsQuery(uids));
});

// Every library item, none of the sections (as when they're all ticked but the sections).
When('{string} exports only the library items of team {string}', async function (this: OpenCMSWorld, actor: string, team: string) {
  const ids = await collections().teamBlueprints.find({ teamId: this.teamNamed(team)._id }).map(d => d._id.toHexString()).toArray();
  await exportLibrary(this, actor, team, `?ids=${ids.join(',')}`);
});

function libraryFile(world: OpenCMSWorld): string {
  const file = world.vars.get('library file');
  if (typeof file !== 'string') throw new Error('No library file has been exported in this scenario');
  return file;
}

Then('the file holds no ids from this installation', function (this: OpenCMSWorld) {
  assert.doesNotMatch(libraryFile(this), /[0-9a-f]{24}/);
});

// | kind | uid |
Then('the file holds, in order:', function (this: OpenCMSWorld, table: DataTable) {
  expectRows((JSON.parse(libraryFile(this)) as { items: Record<string, unknown>[] }).items, table, libraryFile(this));
});

// The file goes as the raw request body, as the app sends it.
function sendFile(world: OpenCMSWorld, actor: string, team: string, action: 'import' | 'import/preview', file: string, query = '') {
  return world.send(actor, 'POST', `/api/teams/${world.teamNamed(team)._id.toHexString()}/library/${action}${query}`, undefined, {
    raw: file, headers: { 'Content-Type': 'text/plain' },
  });
}

When('{string} previews importing the file into team {string}', async function (this: OpenCMSWorld, actor: string, team: string) {
  await sendFile(this, actor, team, 'import/preview', libraryFile(this));
});

When('{string} imports the file into team {string}', async function (this: OpenCMSWorld, actor: string, team: string) {
  await sendFile(this, actor, team, 'import', libraryFile(this));
});

Given('{string} has imported the file into team {string}', async function (this: OpenCMSWorld, actor: string, team: string) {
  const res = await sendFile(this, actor, team, 'import', libraryFile(this));
  assert.equal(res.status, 200, describe(this));
});

When('{string} imports the file into team {string}, confirming any breaking changes', async function (this: OpenCMSWorld, actor: string, team: string) {
  await sendFile(this, actor, team, 'import', libraryFile(this), '?acknowledgeBreakingChanges=true');
});

When('{string} imports this file into team {string}:', async function (this: OpenCMSWorld, actor: string, team: string, file: string) {
  await sendFile(this, actor, team, 'import', file);
});

When('{string} imports a file containing {string} into team {string}', async function (this: OpenCMSWorld, actor: string, content: string, team: string) {
  await sendFile(this, actor, team, 'import', content);
});

When('{string} imports a file of {int} MB into team {string}', async function (this: OpenCMSWorld, actor: string, megabytes: number, team: string) {
  await sendFile(this, actor, team, 'import', 'x'.repeat(megabytes * 1024 * 1024));
});

// | item | status |   item: kind:uid; status: new, changed or same
Then('the import lists:', function (this: OpenCMSWorld, table: DataTable) {
  const items = (this.lastResponse().body?.items ?? []) as { key: string; status: string }[];
  expectRows(items.map(i => ({ item: i.key, status: i.status })), table, describe(this));
});

// | item | message |   (an empty message: any)
Then('the mistakes named are:', function (this: OpenCMSWorld, table: DataTable) {
  const errors = (this.lastResponse().body?.details?.errors ?? []) as { item: string; message: string }[];
  const rows = table.hashes();
  assert.deepStrictEqual(errors.map(e => e.item), rows.map(r => r.item), describe(this));
  rows.forEach((r, i) => {
    if (r.message) assert.ok(errors[i]!.message.includes(r.message), `"${errors[i]!.message}" doesn't say "${r.message}"`);
  });
});

// ── Team sections ───────────────────────────────────────────────────────────────────

const sectionsPath = (world: OpenCMSWorld, team: string, rest = '') => `/api/teams/${world.teamNamed(team)._id.toHexString()}/sections${rest}`;

When('{string} lists the sections of team {string}', async function (this: OpenCMSWorld, actor: string, team: string) {
  await this.send(actor, 'GET', sectionsPath(this, team));
});

Then('the sections listed are {string}', function (this: OpenCMSWorld, titles: string) {
  const body = this.lastResponse().body as { title: string }[];
  assert.ok(Array.isArray(body), describe(this));
  assert.deepStrictEqual(body.map(s => s.title), list(titles));
});

Then('the sections of team {string} are {string}', async function (this: OpenCMSWorld, team: string, titles: string) {
  const sections = await collections().teamSections.find({ teamId: this.teamNamed(team)._id }).sort({ createdAt: 1, _id: 1 }).toArray();
  assert.deepStrictEqual(sections.map(s => s.title), list(titles));
});

Then('the section {string} of team {string} is at version {int}', async function (this: OpenCMSWorld, title: string, team: string, version: number) {
  const section = await collections().teamSections.findOne({ teamId: this.teamNamed(team)._id, title });
  assert.equal(section?.version, version);
});

// With a page title and a text field, as "Create section" starts.
When('{string} creates the section {string} in team {string}', async function (this: OpenCMSWorld, actor: string, title: string, team: string) {
  await this.send(actor, 'POST', sectionsPath(this, team), { title });
});

Given('{string} has created the section {string} in team {string}', async function (this: OpenCMSWorld, actor: string, title: string, team: string) {
  await this.must(actor, 'POST', sectionsPath(this, team), { title });
});

When('{string} creates the section {string} in team {string} with {int} text fields', async function (this: OpenCMSWorld, actor: string, title: string, team: string, count: number) {
  const fields = Array.from({ length: count }, (_, i) => ({ uid: `f${i}`, displayName: `F${i}`, type: 'text' }));
  await this.send(actor, 'POST', sectionsPath(this, team), { title, fields, titleField: null });
});

// The section as JSON: title, titleField, description, fields.
When('{string} creates a section in team {string} with:', async function (this: OpenCMSWorld, actor: string, team: string, body: string) {
  await this.send(actor, 'POST', sectionsPath(this, team), this.json(body));
});

Given('{string} has created a section in team {string} with:', async function (this: OpenCMSWorld, actor: string, team: string, body: string) {
  await this.must(actor, 'POST', sectionsPath(this, team), this.json(body));
});

Then('the section is refused because {string}', function (this: OpenCMSWorld, reason: string) {
  const res = this.lastResponse();
  assert.equal(res.status, 400, describe(this));
  assert.equal(res.body?.details?.code, 'invalid_schema', describe(this));
  const issues = (res.body.details.issues ?? []) as { message: string }[];
  assert.ok(issues.some(i => i.message.includes(reason)), `Expected an issue saying "${reason}", got ${describe(this)}`);
});

async function changeSection(world: OpenCMSWorld, actor: string, title: string, team: string, fields: string, extra: { acknowledgeBreakingChanges?: boolean; moves?: FieldMove[] }) {
  const section = await collections().teamSections.findOne({ teamId: world.teamNamed(team)._id, title });
  if (!section) throw new Error(`Team "${team}" has no section "${title}"`);
  return world.send(actor, 'PUT', sectionsPath(world, team, `/${section.uid}`), {
    title: section.title, description: section.description, titleField: section.titleField ?? null,
    fields: world.json(fields), version: section.version, ...extra,
  });
}

When('{string} changes the fields of section {string} in team {string} to:', async function (this: OpenCMSWorld, actor: string, title: string, team: string, fields: string) {
  await changeSection(this, actor, title, team, fields, {});
});

When('{string} changes the fields of section {string} in team {string}, confirming any breaking changes, to:', async function (this: OpenCMSWorld, actor: string, title: string, team: string, fields: string) {
  await changeSection(this, actor, title, team, fields, { acknowledgeBreakingChanges: true });
});

Given('{string} has changed the fields of section {string} in team {string}, confirming any breaking changes, to:', async function (this: OpenCMSWorld, actor: string, title: string, team: string, fields: string) {
  const res = await changeSection(this, actor, title, team, fields, { acknowledgeBreakingChanges: true });
  assert.ok(res.status < 300, describe(this));
});

// Paths in the section's fields, with dots: "owner" → "details.owner".
When('{string} changes the fields of section {string} in team {string}, moving {string} to {string}, to:', async function (this: OpenCMSWorld, actor: string, title: string, team: string, from: string, to: string, fields: string) {
  await changeSection(this, actor, title, team, fields, { moves: [{ from: from.split('.'), to: to.split('.') }] });
});

async function removeSection(world: OpenCMSWorld, actor: string, title: string, team: string, acknowledged: boolean) {
  const section = await collections().teamSections.findOne({ teamId: world.teamNamed(team)._id, title });
  if (!section) throw new Error(`Team "${team}" has no section "${title}"`);
  return world.send(actor, 'DELETE', sectionsPath(world, team, `/${section.uid}${acknowledged ? '?acknowledgeBreakingChanges=true' : ''}`));
}

When('{string} removes the section {string} from team {string}', async function (this: OpenCMSWorld, actor: string, title: string, team: string) {
  await removeSection(this, actor, title, team, false);
});

When('{string} removes the section {string} from team {string}, confirming any breaking changes', async function (this: OpenCMSWorld, actor: string, title: string, team: string) {
  await removeSection(this, actor, title, team, true);
});

Given('{string} has removed the section {string} from team {string}, confirming any breaking changes', async function (this: OpenCMSWorld, actor: string, title: string, team: string) {
  const res = await removeSection(this, actor, title, team, true);
  assert.ok(res.status < 300, describe(this));
});

// "Project › Content type" titles, separated by commas.
Then('the content types affected are {string}', function (this: OpenCMSWorld, titles: string) {
  const usedBy = (this.lastResponse().body?.details?.usedBy ?? []) as { title: string }[];
  assert.deepStrictEqual(usedBy.map(u => u.title), list(titles), describe(this));
});

Then('the changes to confirm include {string}', function (this: OpenCMSWorld, path: string) {
  const changes = (this.lastResponse().body?.details?.changes ?? []) as { path: string }[];
  assert.ok(changes.some(c => c.path === path), `No change at "${path}": ${describe(this)}`);
});

// ── Flexible documents and their pages ──────────────────────────────────────────────

interface EntryBody { id: string; title: string; version: number; fields: Record<string, unknown>; contentType: { uid: string; schema: FieldDef[] } }

async function loadEntry(world: OpenCMSWorld, title: string, project?: string): Promise<EntryBody> {
  const res = await world.must(await world.ownerOf(world.projectNamed(project)), 'GET', world.projectPath(`/entries/${world.entryId(title)}`, world.projectNamed(project)));
  return res.body as EntryBody;
}

function pagesOf(entry: EntryBody): Page[] {
  const field = pagesField(entry.contentType.schema);
  return Array.isArray(entry.fields[field.uid]) ? (entry.fields[field.uid] as Page[]) : [];
}

// Saves the entry with these pages (and its other fields as they are), as the editor does.
async function savePages(world: OpenCMSWorld, actor: string, entry: EntryBody, pages: Page[]) {
  const field = pagesField(entry.contentType.schema);
  return world.send(actor, 'PUT', world.projectPath(`/entries/${entry.id}`), { fields: { ...entry.fields, [field.uid]: pages }, version: entry.version });
}

When('{string} opens the flexible document {string}', async function (this: OpenCMSWorld, actor: string, title: string) {
  await this.send(actor, 'GET', this.projectPath(`/entries/${this.entryId(title)}`));
});

// + Add page → a section, then its page title.
async function addPage(world: OpenCMSWorld, actor: string, section: string, pageName: string, title: string) {
  const entry = await loadEntry(world, title);
  const field = pagesField(entry.contentType.schema);
  const block = field.blocks.find(b => b.displayName === section);
  if (!block) throw new Error(`No "${section}" section among the pages of "${title}"`);
  const page = initialBlock(field, block.uid);
  if (block.titleField) page[block.titleField] = pageName;
  return savePages(world, actor, entry, [...pagesOf(entry), page]);
}

When('{string} adds a {string} page titled {string} to the entry {string}', async function (this: OpenCMSWorld, actor: string, section: string, pageName: string, title: string) {
  await addPage(this, actor, section, pageName, title);
});

Given('{string} has added a {string} page titled {string} to the entry {string}', async function (this: OpenCMSWorld, actor: string, section: string, pageName: string, title: string) {
  const res = await addPage(this, actor, section, pageName, title);
  assert.ok(res.status < 300, describe(this));
});

// Pages are numbered from 1, as listed; the arrows and dragging place a page after another.
async function movePage(world: OpenCMSWorld, actor: string, page: number, title: string, after: number) {
  const entry = await loadEntry(world, title);
  return savePages(world, actor, entry, placeAfter(pagesOf(entry), page - 1, after - 1).list);
}

When('{string} moves page {int} of the entry {string} to after page {int}', async function (this: OpenCMSWorld, actor: string, page: number, title: string, after: number) {
  await movePage(this, actor, page, title, after);
});

When('{string} moves page {int} of the entry {string} to the top', async function (this: OpenCMSWorld, actor: string, page: number, title: string) {
  await movePage(this, actor, page, title, 0);
});

Given('{string} has moved page {int} of the entry {string} to the top', async function (this: OpenCMSWorld, actor: string, page: number, title: string) {
  const res = await movePage(this, actor, page, title, 0);
  assert.ok(res.status < 300, describe(this));
});

When('{string} removes page {int} of the entry {string}', async function (this: OpenCMSWorld, actor: string, page: number, title: string) {
  const entry = await loadEntry(this, title);
  await savePages(this, actor, entry, pagesOf(entry).filter((_, i) => i !== page - 1));
});

// The names in the editor's list of pages (pageTitle: the page title, or the section's name).
Then('the pages of the entry {string} are listed as {string}', async function (this: OpenCMSWorld, title: string, names: string) {
  const entry = await loadEntry(this, title);
  const field = pagesField(entry.contentType.schema);
  assert.deepStrictEqual(pagesOf(entry).map(p => pageTitle(field, p)), list(names));
});

Then('the entry {string} in project {string} has exactly the pages:', async function (this: OpenCMSWorld, title: string, project: string, pages: string) {
  assert.deepStrictEqual(pagesOf(await loadEntry(this, title, project)), this.json(pages));
});

Then('the entry {string} in project {string} still has {int} pages', async function (this: OpenCMSWorld, title: string, project: string, count: number) {
  assert.equal(pagesOf(await loadEntry(this, title, project)).length, count);
});

Then('the entry\'s errors include {string}', function (this: OpenCMSWorld, path: string) {
  const errors = (this.lastResponse().body?.details?.errors ?? {}) as Record<string, string>;
  assert.ok(path in errors, `No error at "${path}": ${describe(this)}`);
});

// New section… in the Add page dialog: a page title, then fields of these types; the
// section is saved to the team and a page of it added at the end of the entry.
// | name | type |   type: text, multiline, rich_text, number, date, boolean, table, diagram
When('{string} makes a new section {string} from the entry {string} with the fields:', async function (this: OpenCMSWorld, actor: string, sectionTitle: string, title: string, table: DataTable) {
  const fields: FieldDef[] = [
    { uid: 'title', displayName: 'Page title', type: 'text', required: true },
    ...table.hashes().map(r => ({ uid: toUid(r.name!), displayName: r.name!, type: r.type! }) as FieldDef),
  ];
  const project = (await this.must(actor, 'GET', this.projectPath())).body as { teamId: string };
  const created = await this.send(actor, 'POST', `/api/teams/${project.teamId}/sections`, { title: sectionTitle, description: '', fields, titleField: 'title' });
  if (created.status >= 300) return;
  const entry = await loadEntry(this, title);
  const field = pagesField(entry.contentType.schema);
  const block = { uid: created.body.uid as string, displayName: sectionTitle, type: 'group' as const, fields, titleField: 'title' };
  await savePages(this, actor, entry, [...pagesOf(entry), initialBlock({ ...field, blocks: [...field.blocks, block] }, block.uid)]);
});

// ── Making a fixed content type from a flexible entry ───────────────────────────────

async function makeContentType(world: OpenCMSWorld, actor: string, ctTitle: string, title: string, copyEntry: boolean) {
  const res = await world.send(actor, 'POST', world.projectPath(`/entries/${world.entryId(title)}/content-type`), { title: ctTitle, copyEntry });
  if (res.status === 201) {
    world.vars.set('new content type', res.body.contentType.uid);
    if (res.body.entry) world.vars.set('copy', res.body.entry.id);
  }
}

When('{string} makes a content type {string} from the entry {string}', async function (this: OpenCMSWorld, actor: string, ctTitle: string, title: string) {
  await makeContentType(this, actor, ctTitle, title, true);
});

When('{string} makes a content type {string} from the entry {string}, without copying the entry', async function (this: OpenCMSWorld, actor: string, ctTitle: string, title: string) {
  await makeContentType(this, actor, ctTitle, title, false);
});

async function newContentType(world: OpenCMSWorld) {
  const uid = world.vars.get('new content type');
  if (typeof uid !== 'string') throw new Error('No content type was made from an entry in this scenario');
  return (await contentType(world, uid, world.projectNamed().name))!;
}

// | uid | type |
Then('the new content type has the fields:', async function (this: OpenCMSWorld, table: DataTable) {
  expectRows((await newContentType(this)).schema as unknown as Record<string, unknown>[], table, 'the new content type');
});

Then('the new content type has the form steps {string}', async function (this: OpenCMSWorld, steps: string) {
  assert.deepStrictEqual((await newContentType(this)).formLayout?.steps.map(s => s.title), list(steps));
});

Then('the copy of the entry is a draft with:', async function (this: OpenCMSWorld, expected: string) {
  const id = this.vars.get('copy');
  if (typeof id !== 'string') throw new Error('No copy of an entry was made in this scenario');
  const copy = (await this.must(await this.ownerOf(), 'GET', this.projectPath(`/entries/${id}`))).body;
  assert.equal(copy.workflowStage, 'draft');
  expectSubset(copy, this.json(expected));
});

// The builder's setting turned off: the field keeps the block types it has, as its own.
When('{string} stops the {string} field of the {string} content type taking the team\'s sections', async function (this: OpenCMSWorld, actor: string, field: string, uid: string) {
  const path = this.projectPath(`/content-types/${uid}`);
  const ct = (await this.must(actor, 'GET', path)).body;
  const schema = (ct.schema as FieldDef[]).map(f => (f.uid === field ? { ...f, library: false } : f));
  await this.send(actor, 'PUT', path, { title: ct.title, titleField: ct.titleField, schema, formLayout: ct.formLayout, version: ct.version });
});

// Locales en-us (default) and fr-fr, and the field made translatable.
Given('the project {string} is written in English and French, with the {string} of {string} translatable', async function (this: OpenCMSWorld, project: string, field: string, uid: string) {
  const p = this.projectNamed(project);
  const owner = await this.ownerOf(p);
  await this.must(owner, 'PUT', this.projectPath('/locales', p), { locales: [{ code: 'en-us', name: 'English' }, { code: 'fr-fr', name: 'French' }] });
  const path = this.projectPath(`/content-types/${uid}`, p);
  const ct = (await this.must(owner, 'GET', path)).body;
  const schema = (ct.schema as FieldDef[]).map(f => (f.uid === field ? { ...f, localized: true } : f));
  await this.must(owner, 'PUT', path, { title: ct.title, titleField: ct.titleField, schema, formLayout: ct.formLayout, version: ct.version });
});

Given('{string} has translated the {string} of the entry {string} into {string} as {string}', async function (this: OpenCMSWorld, actor: string, field: string, title: string, locale: string, value: string) {
  const entry = await loadEntry(this, title);
  await this.must(actor, 'PUT', this.projectPath(`/entries/${entry.id}/translations/${locale}`), { fields: { [field]: value }, version: entry.version });
});

// ── In documents ────────────────────────────────────────────────────────────────────

// With the generated template; the "PDF" is the HTML Chromium would print (support/env.ts).
When('{string} exports the entry {string} to PDF and the export finishes', async function (this: OpenCMSWorld, actor: string, title: string) {
  const res = await this.must(actor, 'POST', this.projectPath(`/entries/${this.entryId(title)}/exports`), { format: 'pdf', templateId: null });
  for (let i = 0; i < 20 && (await runDueJobs()) > 0; i++) { /* until nothing is due */ }
  const done = await this.must(actor, 'GET', this.projectPath(`/exports/${res.body.id}`));
  assert.equal(done.body.status, 'done', JSON.stringify(done.body));
});

function pdfHtml(): string {
  const html = renderers.pdfHtml.at(-1);
  assert.ok(html, 'No PDF was rendered');
  return html;
}

const textOf = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim();

Then('in the PDF, new pages start with the headings {string}', function (this: OpenCMSWorld, headings: string) {
  const found = [...pdfHtml().matchAll(/<h(\d) class="page-break-before">([\s\S]*?)<\/h\1>/g)].map(m => textOf(m[2]!));
  assert.deepStrictEqual(found, list(headings));
});

Then('the PDF shows {string}', function (this: OpenCMSWorld, text: string) {
  assert.ok(textOf(pdfHtml()).includes(text), `The PDF doesn't show "${text}"`);
});

Then('the PDF has no heading {string}', function (this: OpenCMSWorld, text: string) {
  const headings = [...pdfHtml().matchAll(/<h(\d)[^>]*>([\s\S]*?)<\/h\1>/g)].map(m => textOf(m[2]!));
  assert.ok(!headings.includes(text), `The PDF has a heading "${text}": ${headings.join(' | ')}`);
});
