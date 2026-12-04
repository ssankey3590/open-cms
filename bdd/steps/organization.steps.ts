// Teams, projects and their members; deleting teams and projects; the audit log.
import { Given, Then, When, type DataTable } from '@cucumber/cucumber';
import { Collection, ObjectId } from 'mongodb';
import sharp from 'sharp';
import type { Response } from 'supertest';
import { collections } from '../../server/src/db/mongo';
import { forProject } from '../../server/src/db/projectScope';
import { insertUser, type ProjectFixture, type TeamFixture } from '../support/fixtures';
import { assert, expectSubset } from '../support/expect';
import type { OpenCMSWorld } from '../support/world';

// ── Helpers ─────────────────────────────────────────────────────────────────────────

// An org admin outside the scenario's story, for Thens that look at what everyone else
// sees (org admins act as owner of every team, so they can read any team or project).
async function overseer(world: OpenCMSWorld): Promise<string> {
  const name = 'An Admin';
  if (!world.users.has(name)) world.users.set(name, await insertUser(name, { orgRole: 'org_admin' }));
  return name;
}

const TEAM_ROLE: Record<string, string> = { owner: 'team_owner', admin: 'team_admin', member: 'member' };
const TEAM_ROLE_LABEL = Object.fromEntries(Object.entries(TEAM_ROLE).map(([label, role]) => [role, label]));

function teamRole(label: string): string {
  const role = TEAM_ROLE[label.trim().toLowerCase()];
  if (!role) throw new Error(`Unknown team role "${label}" (owner, admin or member)`);
  return role;
}

const teamPath = (world: OpenCMSWorld, team: string, subpath = '') => `/api/teams/${world.teamNamed(team)._id.toHexString()}${subpath}`;
const userId = (world: OpenCMSWorld, name: string) => world.user(name)._id.toHexString();

function body<T>(res: Response): T {
  return res.body as T;
}

// Names (and a second column) of a list, sorted by name, against a table's rows.
function sameRows(actual: [string, string][], table: DataTable) {
  const sort = (rows: [string, string][]) => [...rows].sort((a, b) => a[0].localeCompare(b[0]));
  assert.deepStrictEqual(sort(actual), sort(table.rows().map(([a, b]) => [a!.trim(), (b ?? '').trim()])));
}

// ── Teams ───────────────────────────────────────────────────────────────────────────

function rememberTeam(world: OpenCMSWorld, res: Response) {
  if (res.status !== 201) return;
  const team: TeamFixture = { _id: new ObjectId(String(res.body.id)), name: res.body.name, slug: res.body.slug };
  world.teams.set(team.name, team);
  world.team = team;
}

When('{string} creates a team named {string}', async function (this: OpenCMSWorld, actor: string, name: string) {
  rememberTeam(this, await this.send(actor, 'POST', '/api/teams', { name }));
});

When('{string} creates a team named {string} owned by {string}', async function (this: OpenCMSWorld, actor: string, name: string, owner: string) {
  rememberTeam(this, await this.send(actor, 'POST', '/api/teams', { name, ownerId: userId(this, owner) }));
});

// JSON: name, and optionally slug, description, ownerId.
When('{string} creates a team with:', async function (this: OpenCMSWorld, actor: string, json: string) {
  rememberTeam(this, await this.send(actor, 'POST', '/api/teams', this.json(json)));
});

When('{string} lists their teams', async function (this: OpenCMSWorld, actor: string) {
  await this.send(actor, 'GET', '/api/teams');
});

// | name | my role |   my role: owner, admin or member
Then('the teams listed are:', function (this: OpenCMSWorld, table: DataTable) {
  const list = body<{ name: string; myRole: string }[]>(this.lastResponse());
  sameRows(list.map(t => [t.name, TEAM_ROLE_LABEL[t.myRole] ?? String(t.myRole)]), table);
});

Then('no teams are listed', function (this: OpenCMSWorld) {
  assert.deepStrictEqual(this.lastResponse().body, []);
});

When('{string} opens team {string}', async function (this: OpenCMSWorld, actor: string, team: string) {
  await this.send(actor, 'GET', teamPath(this, team));
});

// JSON: name and/or description.
When('{string} changes the settings of team {string} to:', async function (this: OpenCMSWorld, actor: string, team: string, json: string) {
  await this.send(actor, 'PATCH', teamPath(this, team), this.json(json));
});

// ── Team members ────────────────────────────────────────────────────────────────────

When('{string} adds {string} to team {string}', async function (this: OpenCMSWorld, actor: string, name: string, team: string) {
  await this.send(actor, 'POST', teamPath(this, team, '/members'), { userId: userId(this, name) });
});

// Roles: owner, admin or member.
When('{string} adds {string} to team {string} as a team {word}', async function (this: OpenCMSWorld, actor: string, name: string, team: string, role: string) {
  await this.send(actor, 'POST', teamPath(this, team, '/members'), { userId: userId(this, name), teamRole: teamRole(role) });
});

When('{string} changes the team role of {string} in team {string} to {word}', async function (this: OpenCMSWorld, actor: string, name: string, team: string, role: string) {
  await this.send(actor, 'PATCH', teamPath(this, team, `/members/${userId(this, name)}`), { teamRole: teamRole(role) });
});

When('{string} removes {string} from team {string}', async function (this: OpenCMSWorld, actor: string, name: string, team: string) {
  await this.send(actor, 'DELETE', teamPath(this, team, `/members/${userId(this, name)}`));
});

When('{string} lists the members of team {string}', async function (this: OpenCMSWorld, actor: string, team: string) {
  await this.send(actor, 'GET', teamPath(this, team, '/members'));
});

// | name | role |   role: owner, admin or member (in any order)
Then('the members of team {string} are:', async function (this: OpenCMSWorld, team: string, table: DataTable) {
  const res = await this.must(await overseer(this), 'GET', teamPath(this, team, '/members'));
  const list = body<{ user: { name: string }; teamRole: string }[]>(res);
  sameRows(list.map(m => [m.user.name, TEAM_ROLE_LABEL[m.teamRole] ?? m.teamRole]), table);
});

// ── Projects ────────────────────────────────────────────────────────────────────────

function rememberProject(world: OpenCMSWorld, res: Response) {
  if (res.status !== 201) return;
  const project: ProjectFixture = { _id: new ObjectId(String(res.body.id)), name: res.body.name, slug: res.body.slug, teamId: new ObjectId(String(res.body.teamId)) };
  world.projects.set(project.name, project);
  world.project = project;
}

When('{string} creates a project named {string} in team {string}', async function (this: OpenCMSWorld, actor: string, name: string, team: string) {
  rememberProject(this, await this.send(actor, 'POST', teamPath(this, team, '/projects'), { name }));
});

When('{string} creates a project named {string} in team {string} owned by {string}', async function (this: OpenCMSWorld, actor: string, name: string, team: string, owner: string) {
  rememberProject(this, await this.send(actor, 'POST', teamPath(this, team, '/projects'), { name, ownerId: userId(this, owner) }));
});

// JSON: name, and optionally slug, description, ownerId.
When('{string} creates a project in team {string} with:', async function (this: OpenCMSWorld, actor: string, team: string, json: string) {
  rememberProject(this, await this.send(actor, 'POST', teamPath(this, team, '/projects'), this.json(json)));
});

When('{string} lists the projects of team {string}', async function (this: OpenCMSWorld, actor: string, team: string) {
  await this.send(actor, 'GET', teamPath(this, team, '/projects'));
});

// | name | my role |   my role: the project role, or empty when they aren't a member
Then('the projects listed are:', function (this: OpenCMSWorld, table: DataTable) {
  const list = body<{ name: string; myRole: string | null }[]>(this.lastResponse());
  sameRows(list.map(p => [p.name, p.myRole ?? '']), table);
});

When('{string} views the project {string}', async function (this: OpenCMSWorld, actor: string, project: string) {
  await this.send(actor, 'GET', this.projectPath('', this.projectNamed(project)));
});

// JSON: name and/or description.
When('{string} changes the project settings to:', async function (this: OpenCMSWorld, actor: string, json: string) {
  await this.send(actor, 'PATCH', this.projectPath(), this.json(json));
});

// What the app asks to decide which tabs and buttons to show (GET /projects/:id/me).
When('{string} checks what they may do in the project', async function (this: OpenCMSWorld, actor: string) {
  await this.send(actor, 'GET', this.projectPath('/me'));
});

const listed = (text: string) => text.split(',').map(s => s.trim()).filter(Boolean);

Then('the permissions listed include {string}', function (this: OpenCMSWorld, permissions: string) {
  const have = body<{ permissions: string[] }>(this.lastResponse()).permissions;
  for (const p of listed(permissions)) assert.ok(have.includes(p), `"${p}" isn't among ${JSON.stringify(have)}`);
});

Then('the permissions listed don\'t include {string}', function (this: OpenCMSWorld, permissions: string) {
  const have = body<{ permissions: string[] }>(this.lastResponse()).permissions;
  for (const p of listed(permissions)) assert.ok(!have.includes(p), `"${p}" is among ${JSON.stringify(have)}`);
});

// ── Project members ─────────────────────────────────────────────────────────────────

const memberPath = (world: OpenCMSWorld, name: string) => world.projectPath(`/members/${userId(world, name)}`);

// Roles: owner, admin, publisher, editor, author, contributor, subscriber.
When('{string} adds {string} to the project as a(n) {word}', async function (this: OpenCMSWorld, actor: string, name: string, role: string) {
  await this.send(actor, 'POST', this.projectPath('/members'), { userId: userId(this, name), role: role.toLowerCase() });
});

When('{string} changes the project role of {string} to {word}', async function (this: OpenCMSWorld, actor: string, name: string, role: string) {
  await this.send(actor, 'PATCH', memberPath(this, name), { role: role.toLowerCase() });
});

When('{string} removes {string} from the project', async function (this: OpenCMSWorld, actor: string, name: string) {
  await this.send(actor, 'DELETE', memberPath(this, name));
});

When('{string} leaves the project', async function (this: OpenCMSWorld, actor: string) {
  await this.send(actor, 'DELETE', memberPath(this, actor));
});

async function projectMembers(world: OpenCMSWorld) {
  const res = await world.must(await overseer(world), 'GET', world.projectPath('/members'));
  return body<{ user: { name: string }; role: string }[]>(res);
}

// | name | role |   (in any order)
Then('the project members are:', async function (this: OpenCMSWorld, table: DataTable) {
  sameRows((await projectMembers(this)).map(m => [m.user.name, m.role]), table);
});

Then('the project has exactly {int} owner(s)', async function (this: OpenCMSWorld, count: number) {
  assert.equal((await projectMembers(this)).filter(m => m.role === 'owner').length, count);
});

// Two owners each demote the other at the same moment. Both requests are held at the
// start of their membership transactions until both have got there (both callers have
// then been let in as owners), so this checks the transaction, not which request is faster.
When('{string} and {string} demote each other to {word} at the same time', async function (this: OpenCMSWorld, a: string, b: string, role: string) {
  let arrived = 0;
  let release!: () => void;
  const bothIn = new Promise<void>(resolve => { release = resolve; });
  const proto = Collection.prototype as unknown as { findOneAndUpdate: (...args: unknown[]) => Promise<unknown> };
  const write = proto.findOneAndUpdate;
  proto.findOneAndUpdate = async function (this: Collection, ...args: unknown[]) {
    if (this.collectionName === 'projects' && arrived < 2) {
      if (++arrived === 2) release();
      await bothIn;
    }
    return write.apply(this, args);
  };
  let results: Response[];
  try {
    results = await Promise.all([
      this.send(a, 'PATCH', memberPath(this, b), { role }),
      this.send(b, 'PATCH', memberPath(this, a), { role }),
    ]);
  } finally {
    proto.findOneAndUpdate = write;
  }
  assert.equal(arrived, 2, 'The two changes didn\'t run at the same time');
  this.vars.set('simultaneous changes', results);
});

Then('one of the two changes succeeds and the other is refused with the message {string}', function (this: OpenCMSWorld, message: string) {
  const results = this.vars.get('simultaneous changes') as Response[];
  assert.deepStrictEqual(results.map(r => r.status).sort(), [200, 409], JSON.stringify(results.map(r => r.body)));
  assert.equal(results.find(r => r.status === 409)!.body.error, message);
});

// ── Deleting teams and projects ─────────────────────────────────────────────────────

// Set up by one of the project's owners: an "Article" content type with an image field,
// an uploaded image, an entry using it published to production, and a delivery token
// for production (remembered as {var:delivery token}).
Given('the project {string} has content, files and a delivery token', async function (this: OpenCMSWorld, name: string) {
  const project = this.projectNamed(name);
  const owner = await this.ownerOf(project);
  const path = (sub: string) => this.projectPath(sub, project);
  await this.must(owner, 'POST', path('/content-types'), {
    title: 'Article',
    schema: [
      { uid: 'title', displayName: 'Title', type: 'text', required: true },
      { uid: 'photo', displayName: 'Photo', type: 'asset', options: { kind: 'image' } },
    ],
  });
  const image = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#336699' } }).png().toBuffer();
  const asset = await this.must(owner, 'POST', path('/assets'), undefined, { raw: image, headers: { 'Content-Type': 'image/png', 'X-Filename': 'photo.png' } });
  const entry = await this.must(owner, 'POST', path('/entries'), { contentType: 'article', fields: { title: 'Hello', photo: asset.body.id } });
  this.entries.set('Hello', entry.body.id);
  await this.must(owner, 'POST', path(`/entries/${entry.body.id}/publish`), { environments: ['production'], version: entry.body.version });
  const token = await this.must(owner, 'POST', path('/tokens'), { name: 'Website', environment: 'production' });
  this.vars.set('delivery token', token.body.token);
});

When('{string} asks what deleting team {string} would delete', async function (this: OpenCMSWorld, actor: string, team: string) {
  await this.send(actor, 'GET', teamPath(this, team, '/deletion'));
});

When('{string} deletes team {string}, confirming with its slug', async function (this: OpenCMSWorld, actor: string, team: string) {
  await this.send(actor, 'DELETE', teamPath(this, team), { confirm: this.teamNamed(team).slug });
});

When('{string} deletes team {string}, confirming with {string}', async function (this: OpenCMSWorld, actor: string, team: string, confirm: string) {
  await this.send(actor, 'DELETE', teamPath(this, team), { confirm });
});

When('{string} deletes team {string} without confirming', async function (this: OpenCMSWorld, actor: string, team: string) {
  await this.send(actor, 'DELETE', teamPath(this, team));
});

When('{string} asks what deleting the project {string} would delete', async function (this: OpenCMSWorld, actor: string, project: string) {
  await this.send(actor, 'GET', this.projectPath('/deletion', this.projectNamed(project)));
});

When('{string} deletes the project {string}, confirming with its slug', async function (this: OpenCMSWorld, actor: string, name: string) {
  const project = this.projectNamed(name);
  await this.send(actor, 'DELETE', this.projectPath('', project), { confirm: project.slug });
});

When('{string} deletes the project {string}, confirming with {string}', async function (this: OpenCMSWorld, actor: string, project: string, confirm: string) {
  await this.send(actor, 'DELETE', this.projectPath('', this.projectNamed(project)), { confirm });
});

When('{string} deletes the project {string} without confirming', async function (this: OpenCMSWorld, actor: string, project: string) {
  await this.send(actor, 'DELETE', this.projectPath('', this.projectNamed(project)));
});

const filesOf = (world: OpenCMSWorld, project: string) =>
  [...world.store.files.keys()].filter(k => k.startsWith(`projects/${world.projectNamed(project)._id.toHexString()}/`));

// Every record a project has, in every project-scoped collection, plus the project itself.
async function recordsOf(world: OpenCMSWorld, name: string): Promise<number> {
  const id = world.projectNamed(name)._id;
  let count = await collections().projects.countDocuments({ _id: id });
  for (const repo of Object.values(forProject(id))) {
    if (repo instanceof ObjectId) continue;
    count += await repo.countDocuments();
  }
  return count;
}

Then('the files of project {string} are still stored', function (this: OpenCMSWorld, project: string) {
  assert.ok(filesOf(this, project).length > 0, `Project "${project}" has no files`);
});

Then('no files of project {string} are left', function (this: OpenCMSWorld, project: string) {
  assert.deepStrictEqual(filesOf(this, project), []);
});

Then('the records of project {string} are still there', async function (this: OpenCMSWorld, project: string) {
  assert.ok((await recordsOf(this, project)) > 1, `Project "${project}" has no records`);
});

Then('no records of project {string} are left', async function (this: OpenCMSWorld, project: string) {
  assert.equal(await recordsOf(this, project), 0);
});

// ── Audit log ───────────────────────────────────────────────────────────────────────

When('{string} reads the project\'s audit log', async function (this: OpenCMSWorld, actor: string) {
  await this.send(actor, 'GET', this.projectPath('/audit'));
});

interface AuditItem { action: string; actor: { name: string } | null; details: Record<string, unknown>; createdAt: string }

// | action | by | details |   newest first; details (optional): JSON the entry's details contain.
// The whole log, as someone who may read it sees it. Entries recorded in the same
// millisecond may be listed in either order.
Then('the project\'s audit log lists, newest first:', async function (this: OpenCMSWorld, table: DataTable) {
  const res = await this.must(await overseer(this), 'GET', this.projectPath('/audit'));
  const log = body<AuditItem[]>(res);
  const rows = table.hashes();
  const describe = () => JSON.stringify(log.map(e => [e.action, e.actor?.name]));
  assert.equal(log.length, rows.length, `The log has ${log.length} entries: ${describe()}`);
  // Group entries recorded at the same time; within a group, match rows in any order.
  let i = 0;
  while (i < log.length) {
    let j = i;
    while (j < log.length && log[j]!.createdAt === log[i]!.createdAt) j++;
    const left = log.slice(i, j);
    for (const row of rows.slice(i, j)) {
      const k = left.findIndex(e => {
        if (e.action !== row.action || e.actor?.name !== row.by) return false;
        if (!row.details?.trim()) return true;
        try { expectSubset(e.details, this.json(row.details)); return true; } catch { return false; }
      });
      assert.ok(k >= 0, `No "${row.action}" by ${row.by}${row.details ? ` with ${row.details}` : ''} at position ${i + 1}: ${describe()}`);
      left.splice(k, 1);
    }
    i = j;
  }
});

Then('the project\'s audit log is empty', async function (this: OpenCMSWorld) {
  const res = await this.must(await overseer(this), 'GET', this.projectPath('/audit'));
  assert.deepStrictEqual(res.body, []);
});
