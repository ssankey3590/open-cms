// Comments and mentions on entries (features/05-entries/comments.feature).
import { Given, Then, When, type DataTable } from '@cucumber/cucumber';
import { collections } from '../../server/src/db/mongo';
import { assert } from '../support/expect';
import type { OpenCMSWorld } from '../support/world';

type CommentItem = { id: string; body: string; author: { name: string }; editedAt: string | null; deleted: boolean };
type ThreadItem = { id: string; field: string | null; resolved: boolean; comments: CommentItem[] };

const commentsPath = (world: OpenCMSWorld, title: string, sub = '') => world.projectPath(`/entries/${world.entryId(title)}/comments${sub}`);

// As one of the project's owners sees them.
async function threadsOf(world: OpenCMSWorld, title: string): Promise<{ threads: ThreadItem[]; open: number }> {
  return (await world.must(await world.ownerOf(), 'GET', commentsPath(world, title))).body;
}

// The comment with this text (or, deleted, the one that read so), as anyone in the project sees it.
async function commentId(world: OpenCMSWorld, title: string, text: string): Promise<string> {
  const remembered = world.vars.get(`comment:${text}`);
  if (remembered) return String(remembered);
  const { threads } = await threadsOf(world, title);
  const found = threads.flatMap(t => t.comments).find(c => c.body === text);
  assert.ok(found, `no comment "${text}" on "${title}"`);
  return found.id;
}

async function comment(world: OpenCMSWorld, actor: string, title: string, body: Record<string, unknown>) {
  const res = await world.send(actor, 'POST', commentsPath(world, title), body);
  if (res.status === 201) {
    for (const c of (res.body as ThreadItem).comments) world.vars.set(`comment:${c.body}`, c.id);
  }
  return res;
}

When('{string} comments on the entry {string}:', async function (this: OpenCMSWorld, actor: string, title: string, text: string) {
  await comment(this, actor, title, { body: text });
});

Given('{string} has commented on the entry {string}:', async function (this: OpenCMSWorld, actor: string, title: string, text: string) {
  assert.equal((await comment(this, actor, title, { body: text })).status, 201);
});

When('{string} comments on the entry {string} with nothing in it', async function (this: OpenCMSWorld, actor: string, title: string) {
  await comment(this, actor, title, { body: '   ' });
});

When('{string} comments on the field {string} of the entry {string}:', async function (this: OpenCMSWorld, actor: string, field: string, title: string, text: string) {
  await comment(this, actor, title, { body: text, field });
});

async function reply(world: OpenCMSWorld, actor: string, to: string, title: string, text: string) {
  return comment(world, actor, title, { body: text, replyTo: await commentId(world, title, to) });
}

When('{string} replies to {string} on the entry {string}:', async function (this: OpenCMSWorld, actor: string, to: string, title: string, text: string) {
  await reply(this, actor, to, title, text);
});

Given('{string} has replied to {string} on the entry {string}:', async function (this: OpenCMSWorld, actor: string, to: string, title: string, text: string) {
  assert.equal((await reply(this, actor, to, title, text)).status, 201);
});

When('{string} edits the comment {string} on the entry {string} to {string}', async function (this: OpenCMSWorld, actor: string, text: string, title: string, next: string) {
  const id = await commentId(this, title, text);
  const res = await this.send(actor, 'PATCH', commentsPath(this, title, `/${id}`), { body: next });
  if (res.status === 200) this.vars.set(`comment:${next}`, id);
});

When('{string} deletes the comment {string} on the entry {string}', async function (this: OpenCMSWorld, actor: string, text: string, title: string) {
  await this.send(actor, 'DELETE', commentsPath(this, title, `/${await commentId(this, title, text)}`));
});

When('{string} resolves the thread {string} on the entry {string}', async function (this: OpenCMSWorld, actor: string, text: string, title: string) {
  await this.send(actor, 'POST', commentsPath(this, title, `/${await commentId(this, title, text)}/resolve`));
});

When('{string} reopens the thread {string} on the entry {string}', async function (this: OpenCMSWorld, actor: string, text: string, title: string) {
  await this.send(actor, 'POST', commentsPath(this, title, `/${await commentId(this, title, text)}/reopen`));
});

When('{string} reads the comments on the entry {string}', async function (this: OpenCMSWorld, actor: string, title: string) {
  await this.send(actor, 'GET', commentsPath(this, title));
});

When('{string} asks who can be mentioned on the entry {string}', async function (this: OpenCMSWorld, actor: string, title: string) {
  await this.send(actor, 'GET', commentsPath(this, title, '/people'));
});

// | author | comment | reply | field | thread | edited |   any of these columns, in thread order
Then('the comments on the entry {string} are:', async function (this: OpenCMSWorld, title: string, table: DataTable) {
  const { threads } = await threadsOf(this, title);
  const rows = threads.flatMap(t => t.comments.map((c, i) => ({
    author: c.author.name,
    comment: c.deleted ? 'Comment deleted' : c.body,
    reply: i > 0 ? 'yes' : 'no',
    field: i === 0 ? t.field ?? '' : '',
    thread: i === 0 ? (t.resolved ? 'resolved' : 'open') : 'open',
    edited: c.editedAt ? 'yes' : 'no',
  })));
  const expected = table.hashes();
  const columns = Object.keys(expected[0] ?? {}) as (keyof (typeof rows)[number])[];
  assert.deepStrictEqual(rows.map(r => Object.fromEntries(columns.map(k => [k, r[k]]))), expected);
});

Then('there are no comments on the entry {string}', async function (this: OpenCMSWorld, title: string) {
  assert.deepStrictEqual((await threadsOf(this, title)).threads, []);
});

Then('the entry {string} has {int} open comment thread(s)', async function (this: OpenCMSWorld, title: string, n: number) {
  assert.equal((await threadsOf(this, title)).open, n);
});

Then('no comments are left in the project', async function (this: OpenCMSWorld) {
  assert.equal(await collections().entryComments.countDocuments({ projectId: this.projectNamed()._id }), 0);
});
