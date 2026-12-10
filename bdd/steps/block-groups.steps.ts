// Block groups: sets of block options offered by many modular blocks fields, each field at
// a version of the group (plus options of its own), updated field by field when owners choose.
import { Given, Then, When, type DataTable } from '@cucumber/cucumber';
import { toUid, type BlockDef, type BlocksField, type FieldDef } from '@opencms/shared';
import { assert } from '../support/expect';
import type { OpenCMSWorld } from '../support/world';

type Body = Record<string, unknown>;
interface ContentType { uid: string; title: string; titleField: string; version: number; schema: FieldDef[]; formLayout: unknown }

// Named by title; their uid comes from it.
const groupPath = (world: OpenCMSWorld, title: string) => world.projectPath(`/block-groups/${toUid(title)}`);

async function readGroup(world: OpenCMSWorld, title: string): Promise<Body> {
  return (await world.must(await world.ownerOf(), 'GET', groupPath(world, title))).body as Body;
}

// A save at the group's current version, keeping what the body doesn't say.
async function saveGroup(world: OpenCMSWorld, actor: string, title: string, body: Body) {
  const group = await readGroup(world, title);
  const base = { title: group.title, description: group.description, contentType: group.contentType, blocks: group.blocks, version: group.version };
  return world.send(actor, 'PUT', groupPath(world, title), { ...base, ...body });
}

const diagramOption = (name: string): BlockDef => ({ uid: toUid(name), displayName: name, type: 'group', fields: [{ uid: 'diagram', displayName: 'Diagram', type: 'diagram' }] });

async function readContentType(world: OpenCMSWorld, title: string): Promise<ContentType> {
  return (await world.must(await world.ownerOf(), 'GET', world.projectPath(`/content-types/${toUid(title)}`))).body as ContentType;
}

// The blocks field with that uid, at the top or in a group.
function blocksField(schema: FieldDef[], uid: string): BlocksField | undefined {
  for (const f of schema) {
    if (f.type === 'blocks' && f.uid === uid) return f;
    if (f.type === 'group') {
      const inside = blocksField(f.fields, uid);
      if (inside) return inside;
    }
  }
  return undefined;
}

// Saves the content type with `edit` made to the blocks field `field`.
async function editBlocksField(world: OpenCMSWorld, actor: string, title: string, field: string, edit: (f: BlocksField) => void) {
  const ct = await readContentType(world, title);
  const schema = structuredClone(ct.schema);
  const target = blocksField(schema, field);
  assert.ok(target, `No blocks field ${field} in ${JSON.stringify(ct.schema)}`);
  edit(target);
  await world.send(actor, 'PUT', world.projectPath(`/content-types/${ct.uid}`), { title: ct.title, titleField: ct.titleField, schema, version: ct.version });
}

// ── The groups ──────────────────────────────────────────────────────────────────────

// Created through the API by one of the project's owners. A JSON array of block options.
Given('the project has a block group {string} with options:', async function (this: OpenCMSWorld, title: string, blocks: string) {
  await this.must(await this.ownerOf(), 'POST', this.projectPath('/block-groups'), { title, blocks: this.json(blocks) });
});

When('{string} creates a block group titled {string} with options:', async function (this: OpenCMSWorld, actor: string, title: string, blocks: string) {
  await this.send(actor, 'POST', this.projectPath('/block-groups'), { title, blocks: this.json(blocks) });
});

When('{string} creates a block group titled {string} for the content type {string} with options:', async function (this: OpenCMSWorld, actor: string, title: string, contentType: string, blocks: string) {
  await this.send(actor, 'POST', this.projectPath('/block-groups'), { title, contentType: toUid(contentType), blocks: this.json(blocks) });
});

// An option holding one diagram field, after the group's others.
When('{string} adds the option {string} with a diagram field to the block group {string}', async function (this: OpenCMSWorld, actor: string, name: string, title: string) {
  const group = await readGroup(this, title);
  await saveGroup(this, actor, title, { blocks: [...group.blocks as BlockDef[], diagramOption(name)] });
});

Given('{string} has added the option {string} with a diagram field to the block group {string}', async function (this: OpenCMSWorld, actor: string, name: string, title: string) {
  const group = await readGroup(this, title);
  const res = await saveGroup(this, actor, title, { blocks: [...group.blocks as BlockDef[], diagramOption(name)] });
  assert.equal(res.status, 200, JSON.stringify(res.body));
});

// The parts of the save to change, as JSON: blocks, moves, contentType, version…
Given('{string} has saved the block group {string} with:', async function (this: OpenCMSWorld, actor: string, title: string, body: string) {
  const res = await saveGroup(this, actor, title, this.json<Body>(body));
  assert.equal(res.status, 200, JSON.stringify(res.body));
});

When('{string} deletes the block group {string}', async function (this: OpenCMSWorld, actor: string, title: string) {
  await this.send(actor, 'DELETE', groupPath(this, title));
});

When('{string} looks at the block groups', async function (this: OpenCMSWorld, actor: string) {
  await this.send(actor, 'GET', this.projectPath('/block-groups'));
});

// | content type | field | version | own options |   field: where it's used ("Details › Sections")
Then('the block group {string} is used by:', async function (this: OpenCMSWorld, title: string, table: DataTable) {
  const group = await readGroup(this, title);
  const actual = (group.usedBy as { title: string; uses: { label: string; version: number; localBlocks: string[] }[] }[])
    .flatMap(ct => ct.uses.map(u => ({ 'content type': ct.title, field: u.label, version: String(u.version), 'own options': u.localBlocks.join(', ') })));
  assert.deepEqual(actual, table.hashes());
});

// ── In content types ────────────────────────────────────────────────────────────────

// Title, then a blocks field per uid (named after it), each using the group's latest version.
Given('the project has a content type {string} whose fields {string} use the block group {string}', async function (this: OpenCMSWorld, title: string, uids: string, group: string) {
  const def = await readGroup(this, group);
  const schema: FieldDef[] = [
    { uid: 'title', displayName: 'Title', type: 'text', required: true },
    ...uids.split(',').map(s => s.trim()).map((uid): FieldDef => ({
      uid, displayName: { intro: 'Introduction', findings: 'Findings' }[uid] ?? uid, type: 'blocks', group: { uid: def.uid as string, version: def.version as number }, blocks: [],
    })),
  ];
  await this.must(await this.ownerOf(), 'POST', this.projectPath('/content-types'), { title, schema });
});

// The block options, in order; "(group)" marks the group's.
Then('the blocks field {string} of the content type {string} offers {string}', async function (this: OpenCMSWorld, field: string, title: string, options: string) {
  const ct = await readContentType(this, title);
  const blocks = blocksField(ct.schema, field);
  assert.ok(blocks, `No blocks field ${field} in ${JSON.stringify(ct.schema)}`);
  assert.equal(blocks.blocks.map(b => `${b.displayName}${b.fromGroup ? ' (group)' : ''}`).join(', '), options);
});

When('{string} renames the option {string} of the blocks field {string} of the content type {string} to {string}', async function (this: OpenCMSWorld, actor: string, option: string, field: string, title: string, name: string) {
  await editBlocksField(this, actor, title, field, f => {
    const block = f.blocks.find(b => b.uid === option);
    assert.ok(block, `No option ${option} in ${field}`);
    block.displayName = name;
  });
});

// What the builder's "Detach from group" saves: the field without its group, its options kept.
When('{string} detaches the blocks field {string} of the content type {string} from its block group', async function (this: OpenCMSWorld, actor: string, field: string, title: string) {
  await editBlocksField(this, actor, title, field, f => {
    delete f.group;
    for (const b of f.blocks) delete b.fromGroup;
  });
});

// ── Updating fields ─────────────────────────────────────────────────────────────────

When('{string} looks at what updating to the latest version of the block group {string} would change', async function (this: OpenCMSWorld, actor: string, title: string) {
  await this.send(actor, 'GET', `${groupPath(this, title)}/updates`);
});

// | content type | fields (on an older version) | field | change | breaking (yes / no) |
Then('updating the fields would change:', function (this: OpenCMSWorld, table: DataTable) {
  const res = this.lastResponse();
  const actual = (res.body.contentTypes as { title: string; fields: { label: string }[]; changes: { path: string; message: string; breaking: boolean }[] }[])
    .flatMap(ct => ct.changes.map(c => ({
      'content type': ct.title, fields: ct.fields.map(f => f.label).join(', '), field: c.path, change: c.message, breaking: c.breaking ? 'yes' : 'no',
    })));
  assert.deepEqual(actual, table.hashes());
});

const LAST_UPDATE = 'block groups: last update';
interface Update { path: string; body: Body }

When('{string} updates the field {string} of {string} to the latest version of the block group {string}', async function (this: OpenCMSWorld, actor: string, field: string, contentType: string, title: string) {
  const update: Update = { path: `${groupPath(this, title)}/apply`, body: { fields: [{ contentType: toUid(contentType), chain: field.split('.') }] } };
  this.vars.set(LAST_UPDATE, update);
  await this.send(actor, 'POST', update.path, update.body);
});

When('{string} confirms the block group update', async function (this: OpenCMSWorld, actor: string) {
  const update = this.vars.get(LAST_UPDATE) as Update | undefined;
  if (!update) throw new Error('No field has been updated to a block group’s version in this scenario');
  await this.send(actor, 'POST', update.path, { ...update.body, acknowledgeBreakingChanges: true });
});
