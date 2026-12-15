// Content releases (features/09-delivery/content-releases.feature): named sets of entries
// published or unpublished together. Releases are found by name in the current project.
import { Given, Then, When, type DataTable } from '@cucumber/cucumber';
import { releaseAdder, type ReleaseChoice } from '../../client/src/utils/releaseAdder';
import { assert } from '../support/expect';
import type { OpenCMSWorld } from '../support/world';

const HOUR = 60 * 60 * 1000;

type ReleaseItem = { entry: { id: string; title: string }; action: string; state: 'ok' | 'trashed' | 'missing' };
type Release = {
  id: string; name: string; environment: string; status: string; summary: string;
  items: ReleaseItem[]; failure: { message: string; problems: { title: string; message: string }[] } | null;
};

const titles = (list: string) => list.split(',').map(t => t.trim()).filter(Boolean);
const NOTES: Record<ReleaseItem['state'], string> = { ok: '', trashed: 'In the Trash', missing: 'Deleted' };

async function releases(world: OpenCMSWorld, query = ''): Promise<Release[]> {
  return (await world.must(await world.ownerOf(), 'GET', world.projectPath(`/releases${query}`))).body.releases as Release[];
}

async function releaseNamed(world: OpenCMSWorld, name: string): Promise<Release> {
  const found = (await releases(world)).find(r => r.name === name);
  assert.ok(found, `No release "${name}"`);
  return found;
}

async function create(world: OpenCMSWorld, actor: string, name: string, environment: string) {
  return world.sendInProject(actor, 'POST', '/releases', { name, environment });
}

async function addEntries(world: OpenCMSWorld, actor: string, list: string, name: string, action: string) {
  const release = await releaseNamed(world, name);
  return world.sendInProject(actor, 'POST', `/releases/${release.id}/items`, { entryIds: titles(list).map(t => world.entryId(t)), action });
}

async function sendOut(world: OpenCMSWorld, actor: string, name: string) {
  return world.sendInProject(actor, 'POST', `/releases/${(await releaseNamed(world, name)).id}/release`);
}

async function schedule(world: OpenCMSWorld, actor: string, name: string, hours: number) {
  const at = new Date(Date.now() + hours * HOUR).toISOString();
  return world.sendInProject(actor, 'POST', `/releases/${(await releaseNamed(world, name)).id}/schedule`, { at });
}

When('{string} creates the release {string} for {string}', async function (this: OpenCMSWorld, actor: string, name: string, environment: string) {
  await create(this, actor, name, environment);
});

Given('{string} has created the release {string} for {string} with the entries {string} to {word}', async function (
  this: OpenCMSWorld, actor: string, name: string, environment: string, list: string, action: string,
) {
  assert.equal((await create(this, actor, name, environment)).status, 201);
  assert.equal((await addEntries(this, actor, list, name, action)).status, 200);
});

When('{string} adds the entries {string} to the release {string} to {word}', async function (this: OpenCMSWorld, actor: string, list: string, name: string, action: string) {
  await addEntries(this, actor, list, name, action);
});

// The Add to release dialog (AddToReleaseDialog.tsx): its adder sends through the app's API as
// the person, and "the connection drops" fails the next request that adds entries before it's sent.
type AddDialog = { actor: string; add: () => Promise<void>; error: string; dropItems: boolean };

function openAddDialog(world: OpenCMSWorld, actor: string, choice: ReleaseChoice, entryIds: string[]): AddDialog {
  const dialog: AddDialog = { actor, add: async () => {}, error: '', dropItems: false };
  const adder = releaseAdder(world.projectNamed()._id.toHexString(), async (path, method, body) => {
    if (path.endsWith('/items') && dialog.dropItems) {
      dialog.dropItems = false;
      throw new Error('Failed to fetch');
    }
    const res = await world.send(actor, method, `/api${path}`, body);
    if (res.status >= 300) throw new Error(res.body?.error ?? `HTTP ${res.status}`);
    return res.body;
  });
  dialog.add = async () => {
    dialog.error = '';
    try { await adder(choice, entryIds, 'publish'); } catch (err) { dialog.error = (err as Error).message; }
  };
  world.vars.set('add to release dialog', dialog);
  return dialog;
}

function addDialog(world: OpenCMSWorld): AddDialog {
  const dialog = world.vars.get('add to release dialog') as AddDialog | undefined;
  assert.ok(dialog, 'The Add to release dialog isn\'t open');
  return dialog;
}

When('{string} adds the entries {string} to a new release {string} for {string} in the Add to release dialog, but the connection drops as the entries are sent', async function (
  this: OpenCMSWorld, actor: string, list: string, name: string, environment: string,
) {
  const dialog = openAddDialog(this, actor, { make: { name, environment } }, titles(list).map(t => this.entryId(t)));
  dialog.dropItems = true;
  await dialog.add();
});

When('{string} clicks Add again', async function (this: OpenCMSWorld, actor: string) {
  const dialog = addDialog(this);
  assert.equal(dialog.actor, actor, `The Add to release dialog is ${dialog.actor}'s`);
  await dialog.add();
});

Then('the dialog shows the error {string}', function (this: OpenCMSWorld, message: string) {
  assert.equal(addDialog(this).error, message);
});

Then('the dialog shows no error', function (this: OpenCMSWorld) {
  assert.equal(addDialog(this).error, '');
});

Then('there is/are {int} release(s) named {string}', async function (this: OpenCMSWorld, count: number, name: string) {
  assert.equal((await releases(this)).filter(r => r.name === name).length, count);
});

When('{string} takes the entry {string} out of the release {string}', async function (this: OpenCMSWorld, actor: string, title: string, name: string) {
  await this.sendInProject(actor, 'DELETE', `/releases/${(await releaseNamed(this, name)).id}/items/${this.entryId(title)}`);
});

When('{string} sends out the release {string}', async function (this: OpenCMSWorld, actor: string, name: string) {
  await sendOut(this, actor, name);
});

Given('{string} has sent out the release {string}', async function (this: OpenCMSWorld, actor: string, name: string) {
  assert.equal((await sendOut(this, actor, name)).status, 200);
});

When('{string} schedules the release {string} in {int} hour(s)', async function (this: OpenCMSWorld, actor: string, name: string, hours: number) {
  await schedule(this, actor, name, hours);
});

Given('{string} has scheduled the release {string} in {int} hour(s)', async function (this: OpenCMSWorld, actor: string, name: string, hours: number) {
  assert.equal((await schedule(this, actor, name, hours)).status, 200);
});

When('{string} cancels the schedule of the release {string}', async function (this: OpenCMSWorld, actor: string, name: string) {
  await this.sendInProject(actor, 'DELETE', `/releases/${(await releaseNamed(this, name)).id}/schedule`);
});

When('{string} deletes the release {string}', async function (this: OpenCMSWorld, actor: string, name: string) {
  await this.sendInProject(actor, 'DELETE', `/releases/${(await releaseNamed(this, name)).id}`);
});

When('{string} lists the releases', async function (this: OpenCMSWorld, actor: string) {
  await this.sendInProject(actor, 'GET', '/releases');
});

When('{string} lists the releases holding the entry {string}', async function (this: OpenCMSWorld, actor: string, title: string) {
  await this.sendInProject(actor, 'GET', `/releases?entry=${this.entryId(title)}`);
});

// | name | environment | status | summary |   as the last list answered, in its order
Then('the releases listed are:', function (this: OpenCMSWorld, table: DataTable) {
  const listed = this.response!.body.releases as Release[];
  assert.deepStrictEqual(listed.map(r => ({ name: r.name, environment: r.environment, status: r.status, summary: r.summary })), table.hashes());
});

// | entry | action | (note) |
Then('the release {string} holds:', async function (this: OpenCMSWorld, name: string, table: DataTable) {
  const release = await releaseNamed(this, name);
  const withNote = table.raw()[0]!.includes('note');
  assert.deepStrictEqual(
    release.items.map(i => ({ entry: i.entry.title, action: i.action, ...(withNote && { note: NOTES[i.state] }) })),
    table.hashes(),
  );
});

Then('the release {string} says {string}', async function (this: OpenCMSWorld, name: string, summary: string) {
  assert.equal((await releaseNamed(this, name)).summary, summary);
});

Then('the release {string} is {string}', async function (this: OpenCMSWorld, name: string, status: string) {
  assert.equal((await releaseNamed(this, name)).status, status);
});

// | entry | reason |   the last attempt's
Then('the release {string} lists the problems:', async function (this: OpenCMSWorld, name: string, table: DataTable) {
  const { failure } = await releaseNamed(this, name);
  assert.ok(failure, `The release "${name}" has no problems`);
  assert.deepStrictEqual(failure.problems.map(p => ({ entry: p.title, reason: p.message })), table.hashes());
});

Then('the release {string} has no problems', async function (this: OpenCMSWorld, name: string) {
  assert.equal((await releaseNamed(this, name)).failure, null);
});
