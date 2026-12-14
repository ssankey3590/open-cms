// Auto IDs: lists whose items are numbered automatically ("CAD-7"), with Parent IDs and
// Child IDs, and recounting them on request.
import { Then, When, type DataTable } from '@cucumber/cucumber';
import { assert } from '../support/expect';
import type { OpenCMSWorld } from '../support/world';

type Body = Record<string, unknown>;

async function readEntry(world: OpenCMSWorld, title: string): Promise<Body> {
  return (await world.must(await world.ownerOf(), 'GET', world.projectPath(`/entries/${world.entryId(title)}`))).body as Body;
}

async function recount(world: OpenCMSWorld, actor: string, list: string, title: string, mode: 'gaps' | 'order') {
  const { version } = await readEntry(world, title);
  await world.send(actor, 'POST', world.projectPath(`/entries/${world.entryId(title)}/recount-ids`), { field: list, mode, version });
}

When('{string} recounts the IDs of {string} in the entry {string}, closing the gaps', async function (this: OpenCMSWorld, actor: string, list: string, title: string) {
  await recount(this, actor, list, title, 'gaps');
});

When('{string} recounts the IDs of {string} in the entry {string}, in list order', async function (this: OpenCMSWorld, actor: string, list: string, title: string) {
  await recount(this, actor, list, title, 'order');
});

// A row per item, a column per field uid (only the columns given). Values as they read:
// a list (Child IDs) as "CAD-2, CAD-3", no value (no parent, no children) as an empty cell.
Then('the list {string} of the entry {string} holds:', async function (this: OpenCMSWorld, list: string, title: string, table: DataTable) {
  const fields = (await readEntry(this, title)).fields as Record<string, unknown>;
  const items = (fields[list] ?? []) as Body[];
  const shown = (v: unknown) => (v == null ? '' : Array.isArray(v) ? v.join(', ') : String(v));
  const expected = table.hashes();
  const columns = table.raw()[0] ?? [];
  const actual = items.map(item => Object.fromEntries(columns.map(c => [c, shown(item[c])])));
  assert.deepEqual(actual, expected, JSON.stringify(items));
});
