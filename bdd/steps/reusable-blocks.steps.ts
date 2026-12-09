// Reusable blocks: block types defined once for the project, offered by the modular blocks
// fields of content types, each at a version, and updated by owners when they choose.
import { Given, Then, When, type DataTable } from '@cucumber/cucumber';
import { toUid, type BlocksField, type FieldDef } from '@opencms/shared';
import { assert } from '../support/expect';
import type { OpenCMSWorld } from '../support/world';

type Body = Record<string, unknown>;

// Named by title; their uid comes from it.
const blockPath = (world: OpenCMSWorld, title: string) => world.projectPath(`/reusable-blocks/${toUid(title)}`);

async function readBlock(world: OpenCMSWorld, title: string): Promise<Body> {
  return (await world.must(await world.ownerOf(), 'GET', blockPath(world, title))).body as Body;
}

// A save at the block's current version, keeping what the body doesn't say.
async function saveBlock(world: OpenCMSWorld, actor: string, title: string, body: Body) {
  const block = await readBlock(world, title);
  const base = { title: block.title, description: block.description, titleField: block.titleField ?? null, fields: block.fields, version: block.version };
  return world.send(actor, 'PUT', blockPath(world, title), { ...base, ...body });
}

// ── The library ─────────────────────────────────────────────────────────────────────

// Created through the API by one of the project's owners. A JSON array of fields.
Given('the project has a reusable block {string} with fields:', async function (this: OpenCMSWorld, title: string, fields: string) {
  await this.must(await this.ownerOf(), 'POST', this.projectPath('/reusable-blocks'), { title, fields: this.json(fields) });
});

When('{string} creates a reusable block titled {string} with fields:', async function (this: OpenCMSWorld, actor: string, title: string, fields: string) {
  await this.send(actor, 'POST', this.projectPath('/reusable-blocks'), { title, fields: this.json(fields) });
});

When('{string} saves the reusable block {string} with fields:', async function (this: OpenCMSWorld, actor: string, title: string, fields: string) {
  await saveBlock(this, actor, title, { fields: this.json(fields) });
});

Given('{string} has saved the reusable block {string} with fields:', async function (this: OpenCMSWorld, actor: string, title: string, fields: string) {
  const res = await saveBlock(this, actor, title, { fields: this.json(fields) });
  assert.equal(res.status, 200, JSON.stringify(res.body));
});

// The parts of the save to change, as JSON: fields, moves, titleField, version…
When('{string} saves the reusable block {string} with:', async function (this: OpenCMSWorld, actor: string, title: string, body: string) {
  await saveBlock(this, actor, title, this.json<Body>(body));
});

Given('{string} has saved the reusable block {string} with:', async function (this: OpenCMSWorld, actor: string, title: string, body: string) {
  const res = await saveBlock(this, actor, title, this.json<Body>(body));
  assert.equal(res.status, 200, JSON.stringify(res.body));
});

When('{string} deletes the reusable block {string}', async function (this: OpenCMSWorld, actor: string, title: string) {
  await this.send(actor, 'DELETE', blockPath(this, title));
});

When('{string} looks at the reusable blocks', async function (this: OpenCMSWorld, actor: string) {
  await this.send(actor, 'GET', this.projectPath('/reusable-blocks'));
});

// ── In content types ────────────────────────────────────────────────────────────────

// Title, then a "Body" blocks field whose one block type is the reusable block at its
// latest version, named after it.
Given('the project has a content type {string} with the reusable block {string} as a block type', async function (this: OpenCMSWorld, title: string, block: string) {
  const def = await readBlock(this, block);
  const schema: FieldDef[] = [
    { uid: 'title', displayName: 'Title', type: 'text', required: true },
    {
      uid: 'body', displayName: 'Body', type: 'blocks', blocks: [{
        uid: def.uid as string, displayName: def.title as string, type: 'group', fields: def.fields as FieldDef[],
        source: { uid: def.uid as string, version: def.version as number },
      }],
    },
  ];
  await this.must(await this.ownerOf(), 'POST', this.projectPath('/content-types'), { title, schema });
});

// path: the blocks field's uid and the block type's ("body.media").
Then('the block type {string} of the content type {string} has the fields {string}', async function (this: OpenCMSWorld, path: string, title: string, uids: string) {
  const ct = (await this.must(await this.ownerOf(), 'GET', this.projectPath(`/content-types/${toUid(title)}`))).body as { schema: FieldDef[] };
  const [field, blockType] = path.split('.');
  const blocks = ct.schema.find((f): f is BlocksField => f.uid === field && f.type === 'blocks');
  const block = blocks?.blocks.find(b => b.uid === blockType);
  assert.ok(block, `No block type ${path} in ${JSON.stringify(ct.schema)}`);
  assert.deepEqual(block.fields.map(f => f.uid), uids.split(',').map(s => s.trim()));
});

// | content type | block type | version |   block type: where it's used ("Body › Media")
Then('the reusable block {string} is used by:', async function (this: OpenCMSWorld, title: string, table: DataTable) {
  const block = await readBlock(this, title);
  const actual = (block.usedBy as { title: string; uses: { label: string; version: number }[] }[])
    .flatMap(ct => ct.uses.map(u => ({ 'content type': ct.title, 'block type': u.label, version: String(u.version) })));
  assert.deepEqual(actual, table.hashes());
});

// ── Updating content types ──────────────────────────────────────────────────────────

When('{string} looks at what updating to the latest version of the reusable block {string} would change', async function (this: OpenCMSWorld, actor: string, title: string) {
  await this.send(actor, 'GET', `${blockPath(this, title)}/updates`);
});

// | content type | field | change | breaking (yes / no) |
Then('updating would change:', function (this: OpenCMSWorld, table: DataTable) {
  const res = this.lastResponse();
  const actual = (res.body.contentTypes as { title: string; changes: { path: string; message: string; breaking: boolean }[] }[])
    .flatMap(ct => ct.changes.map(c => ({ 'content type': ct.title, field: c.path, change: c.message, breaking: c.breaking ? 'yes' : 'no' })));
  assert.deepEqual(actual, table.hashes());
});

const LAST_UPDATE = 'reusable blocks: last update';
interface Update { path: string; body: Body }

// Content type titles, separated by commas.
When('{string} updates {string} to the latest version of the reusable block {string}', async function (this: OpenCMSWorld, actor: string, titles: string, title: string) {
  const update: Update = { path: `${blockPath(this, title)}/apply`, body: { contentTypes: titles.split(',').map(t => toUid(t.trim())) } };
  this.vars.set(LAST_UPDATE, update);
  await this.send(actor, 'POST', update.path, update.body);
});

When('{string} confirms the update', async function (this: OpenCMSWorld, actor: string) {
  const update = this.vars.get(LAST_UPDATE) as Update | undefined;
  if (!update) throw new Error('No content type has been updated to a reusable block’s version in this scenario');
  await this.send(actor, 'POST', update.path, { ...update.body, acknowledgeBreakingChanges: true });
});

// The confirmation's "Also remove these fields from the document templates".
When('{string} confirms the update and removes the fields from the templates', async function (this: OpenCMSWorld, actor: string) {
  const update = this.vars.get(LAST_UPDATE) as Update | undefined;
  if (!update) throw new Error('No content type has been updated to a reusable block’s version in this scenario');
  await this.send(actor, 'POST', update.path, { ...update.body, acknowledgeBreakingChanges: true, removeFromTemplates: true });
});

// ── The team library ────────────────────────────────────────────────────────────────

Then('the {string} content type of project {string} uses no reusable blocks', async function (this: OpenCMSWorld, uid: string, project: string) {
  const ct = (await this.must(await this.ownerOf(this.projectNamed(project)), 'GET', this.projectPath(`/content-types/${uid}`, this.projectNamed(project)))).body as { schema: unknown };
  assert.ok(!JSON.stringify(ct.schema).includes('"source"'), JSON.stringify(ct.schema));
});
