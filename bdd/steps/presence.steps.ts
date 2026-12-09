// Who else has an entry open (features/05-entries/edit-presence.feature, and the Claude
// scenarios that open an entry in the app first). Each person's editor is a tab id: their
// name, plus "-2" for another tab.
import { Given, Then, When, type DataTable } from '@cucumber/cucumber';
import { PRESENCE_LIMITS, editWarning, presenceSummary, type PresencePerson } from '@opencms/shared';
import { beforeSignOut, runBeforeSignOut } from '../../client/src/utils/signOut';
import { collections } from '../../server/src/db/mongo';
import { assert } from '../support/expect';
import type { OpenCMSWorld } from '../support/world';

const presencePath = (world: OpenCMSWorld, title: string, query = '') => world.projectPath(`/entries/${world.entryId(title)}/presence${query}`);
const tabOf = (actor: string, other = false) => `${actor.replace(/\W+/g, '-')}${other ? '-2' : ''}`;

// What each person's editor knows: who else the server said is there, and their own state.
type Editor = { title: string; people: PresencePerson[]; editing: boolean; confirmed: boolean };
function editorOf(world: OpenCMSWorld, actor: string): Editor {
  const key = `presence:${actor}`;
  const editor = (world.vars.get(key) as Editor | undefined) ?? { title: '', people: [], editing: false, confirmed: false };
  world.vars.set(key, editor);
  return editor;
}

export async function beat(world: OpenCMSWorld, actor: string, title: string, editing: boolean, other = false) {
  const res = await world.send(actor, 'PUT', presencePath(world, title), { tab: tabOf(actor, other), editing });
  if (res.status === 200) {
    const editor = editorOf(world, actor);
    editor.title = title;
    editor.people = res.body.people as PresencePerson[];
    if (editing) editor.editing = true;
  }
  return res;
}

// Opening the entry in the editor ("… opens the entry …", entries.steps.ts) loads it and
// then says you're there.
Given('{string} has the entry {string} open', async function (this: OpenCMSWorld, actor: string, title: string) {
  assert.equal((await beat(this, actor, title, false)).status, 200);
});

When('{string} edits the entry {string}', async function (this: OpenCMSWorld, actor: string, title: string) {
  await beat(this, actor, title, true);
});

Given('{string} is editing the entry {string}', async function (this: OpenCMSWorld, actor: string, title: string) {
  assert.equal((await beat(this, actor, title, true)).status, 200);
});

When('{string} edits the entry {string} in another tab', async function (this: OpenCMSWorld, actor: string, title: string) {
  assert.equal((await beat(this, actor, title, true, true)).status, 200);
});

When('{string} closes the entry {string}', async function (this: OpenCMSWorld, actor: string, title: string) {
  await this.send(actor, 'DELETE', presencePath(this, title, `?tab=${tabOf(actor)}`));
});

// Signing out as the app does (AuthProvider's logout): what the open editor registered with
// beforeSignOut (usePresence: leave the entry) runs first, while the session still works.
When('{string} signs out with the entry {string} open', async function (this: OpenCMSWorld, actor: string, title: string) {
  const stop = beforeSignOut(() => this.send(actor, 'DELETE', presencePath(this, title, `?tab=${tabOf(actor)}`)));
  try {
    await runBeforeSignOut();
  } finally {
    stop();
  }
  await this.send(actor, 'POST', '/api/auth/logout');
});

When('{string} closes the entry {string} in the other tab', async function (this: OpenCMSWorld, actor: string, title: string) {
  await this.send(actor, 'DELETE', presencePath(this, title, `?tab=${tabOf(actor, true)}`));
});

When('{string} asks who has the entry {string} open', async function (this: OpenCMSWorld, actor: string, title: string) {
  await this.send(actor, 'GET', presencePath(this, title));
});

// Their last word came `seconds` ago (the server tells people apart by when it last heard).
When('{string} isn\'t heard from for {int} seconds', async function (this: OpenCMSWorld, actor: string, seconds: number) {
  const seenAt = new Date(Date.now() - seconds * 1000);
  await collections().entryPresence.updateMany(
    { userId: this.user(actor)._id },
    { $set: { seenAt, expiresAt: new Date(seenAt.getTime() + PRESENCE_LIMITS.timeoutMs) } },
  );
});

When('{string} chooses {string}', async function (this: OpenCMSWorld, actor: string, button: string) {
  assert.equal(button, 'Edit anyway');
  editorOf(this, actor).confirmed = true;
});

// As one of the project's owners sees it (owners don't have it open themselves).
async function present(world: OpenCMSWorld, title: string): Promise<PresencePerson[]> {
  return (await world.must(await world.ownerOf(), 'GET', presencePath(world, title))).body.people;
}

Then('the people with the entry {string} open are:', async function (this: OpenCMSWorld, title: string, table: DataTable) {
  assert.deepStrictEqual((await present(this, title)).map(p => ({ name: p.name, state: p.state })), table.hashes());
});

Then('no one has the entry {string} open', async function (this: OpenCMSWorld, title: string) {
  assert.deepStrictEqual(await present(this, title), []);
});

Then('{string} sees {string} above the entry', async function (this: OpenCMSWorld, actor: string, text: string) {
  const editor = editorOf(this, actor);
  assert.equal((await beat(this, actor, editor.title, editor.editing)).status, 200);   // their next heartbeat
  assert.equal(presenceSummary(editor.people), text);
});

const warningOf = (world: OpenCMSWorld, actor: string) => {
  const { people, editing, confirmed } = editorOf(world, actor);
  return editWarning(people, { editing, confirmed });
};

Then('the entry editor of {string} stops them before they type:', function (this: OpenCMSWorld, actor: string, text: string) {
  assert.deepStrictEqual(warningOf(this, actor), { blocking: true, message: text });
});

Then('the entry editor of {string} warns them without stopping them', async function (this: OpenCMSWorld, actor: string) {
  const editor = editorOf(this, actor);
  assert.equal((await beat(this, actor, editor.title, editor.editing)).status, 200);   // their next heartbeat
  assert.equal(warningOf(this, actor)?.blocking, false);
});

Then('the entry editor of {string} shows no warning', function (this: OpenCMSWorld, actor: string) {
  assert.equal(warningOf(this, actor), null);
});

Then('no one is recorded with an entry open in the project', async function (this: OpenCMSWorld) {
  assert.equal(await collections().entryPresence.countDocuments({ projectId: this.projectNamed()._id }), 0);
});
