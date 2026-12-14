// Sections in long modular blocks lists: block types that start a section (content types and
// block groups, through the API) and how the entry editor splits a list into the sections it
// shows one at a time (the shared code FormRenderer runs: blockSections, sectionsWithProblems).
import { Given, Then, When, type DataTable } from '@cucumber/cucumber';
import { blockSections, buildEntryValidator, entryErrors, sectionsWithProblems, toUid, type BlocksField, type FieldDef } from '@opencms/shared';
import { assert } from '../support/expect';
import type { OpenCMSWorld } from '../support/world';

interface ContentType { uid: string; title: string; titleField: string; version: number; schema: FieldDef[] }

async function readContentType(world: OpenCMSWorld, uid: string): Promise<ContentType> {
  return (await world.must(await world.ownerOf(), 'GET', world.projectPath(`/content-types/${uid}`))).body as ContentType;
}

const topBlocksField = (schema: FieldDef[], uid: string) => {
  const f = schema.find(x => x.uid === uid);
  assert.ok(f?.type === 'blocks', `No blocks field ${uid} in ${JSON.stringify(schema)}`);
  return f as BlocksField;
};

Then('in the blocks field {string} of the content type {string}, the options that start a section are {string}', async function (this: OpenCMSWorld, field: string, title: string, names: string) {
  const ct = await readContentType(this, toUid(title));
  assert.equal(topBlocksField(ct.schema, field).blocks.filter(b => b.startsSection).map(b => b.displayName).join(', '), names);
});

// The builder's "Start new section" on one of the field's options, then Save.
When('{string} marks the option {string} of the blocks field {string} of the content type {string} as starting a section', async function (this: OpenCMSWorld, actor: string, option: string, field: string, title: string) {
  const ct = await readContentType(this, toUid(title));
  const schema = structuredClone(ct.schema);
  const blocks = topBlocksField(schema, field);
  // A group's options come from the group: the field makes the option its own (as "Detach" would) to change it.
  const block = blocks.blocks.find(b => b.displayName === option);
  assert.ok(block, `No option ${option} in ${field}`);
  delete blocks.group;
  blocks.blocks.forEach(b => delete b.fromGroup);
  block.startsSection = true;
  await this.send(actor, 'PUT', this.projectPath(`/content-types/${ct.uid}`), { title: ct.title, titleField: ct.titleField, schema, version: ct.version });
});

Given('{string} has created a(n) {string} entry titled {string} with {int} {string} blocks in {string}', async function (this: OpenCMSWorld, actor: string, contentType: string, title: string, count: number, block: string, field: string) {
  const fields = { title, [field]: Array.from({ length: count }, (_, i) => ({ _block: block, body: `Paragraph ${i + 1}` })) };
  const res = await this.must(actor, 'POST', this.projectPath('/entries'), { contentType: toUid(contentType), fields });
  this.entries.set(res.body.title, res.body.id);
});

// | block (type uid) | count | text (the title of a header block; other blocks get a filled-in body) |
Given('{string} has created a(n) {string} entry titled {string} with these blocks in {string}:', async function (this: OpenCMSWorld, actor: string, contentType: string, title: string, field: string, table: DataTable) {
  const blocks = table.hashes().flatMap(row => Array.from({ length: Number(row.count) }, (_, i) =>
    (row.text ? { _block: row.block, text: row.text } : { _block: row.block, body: `Paragraph ${i + 1}` })));
  const res = await this.must(actor, 'POST', this.projectPath('/entries'), { contentType: toUid(contentType), fields: { title, [field]: blocks } });
  this.entries.set(res.body.title, res.body.id);
});

// What the entry editor works out for the field: its sections, and the problems a full check finds.
When('the editor shows the field {string} of the entry {string}', async function (this: OpenCMSWorld, field: string, title: string) {
  const entry = (await this.must(await this.ownerOf(), 'GET', this.projectPath(`/entries/${this.entryId(title)}`))).body;
  const schema = entry.contentType.schema as FieldDef[];   // resolved, as the editor gets it
  const items = (entry.fields[field] ?? []) as unknown[];
  const sections = blockSections(topBlocksField(schema, field), items);
  const checked = buildEntryValidator(schema).safeParse(entry.fields);
  const problems = sectionsWithProblems(sections, field, checked.success ? {} : entryErrors(checked.error));
  this.vars.set('sections', sections.map((s, n) => ({ section: s.label, blocks: `${s.start + 1}–${s.end}`, problems: problems.includes(n) ? 'yes' : 'no' })));
});

// | section | blocks (first–last, from 1) | problems (yes / no) |
Then('the field is shown in sections:', function (this: OpenCMSWorld, table: DataTable) {
  assert.deepEqual(this.vars.get('sections'), table.hashes());
});
