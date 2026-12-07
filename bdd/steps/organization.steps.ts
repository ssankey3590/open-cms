// Teams, projects and their members; deleting teams and projects; the audit log; backups
// and restore of the file store (the operator's scripts, through services/backup.ts).
import { createHash } from 'node:crypto';
import { mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Given, Then, When, type DataTable } from '@cucumber/cucumber';
import { Collection, ObjectId } from 'mongodb';
import sharp from 'sharp';
import { RETENTION_KINDS, RETENTION_LABELS, type RetentionKind } from '@opencms/shared';
import type { Response } from 'supertest';
import { collections } from '../../server/src/db/mongo';
import { forProject } from '../../server/src/db/projectScope';
import { BackupError, readManifest, backup, restoreFiles } from '../../server/src/services/backup';
import { MAINTENANCE_JOB, runMaintenance, scheduleMaintenance } from '../../server/src/services/retention';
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

// ── Backups and restore ─────────────────────────────────────────────────────────────
// scripts/backup.sh runs mongodump, then services/backup.ts copies the file store and
// writes the manifest; scripts/restore.sh checks the backup, runs mongorestore and puts
// the files back. Here a stand-in takes mongodump's place, and the file store is the
// scenario's memory store.

interface BackupState {
  dir: string;
  atBackup?: Record<string, string>;      // key → sha256, when the backup was made
  beforeRestore?: Record<string, string>;
  restoreError?: unknown;
}
const backups = new WeakMap<OpenCMSWorld, BackupState>();

const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');

function storeContents(world: OpenCMSWorld): Record<string, string> {
  return Object.fromEntries([...world.store.files].map(([key, data]) => [key, sha256(data)]).sort());
}

function backupOf(world: OpenCMSWorld): BackupState {
  const state = backups.get(world);
  if (!state?.atBackup) throw new Error('No backup has been made in this scenario');
  return state;
}

async function makeBackup(world: OpenCMSWorld) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'opencms-bdd-backup-'));
  world.onCleanup(() => rm(dir, { recursive: true, force: true }));
  await writeFile(path.join(dir, 'mongo.archive.gz'), 'stand-in for mongodump --archive --gzip --oplog');
  await backup(world.store, dir);
  backups.set(world, { dir, atBackup: storeContents(world) });
}

Given('the operator has made a backup', async function (this: OpenCMSWorld) {
  await makeBackup(this);
});

When('the operator makes a backup', async function (this: OpenCMSWorld) {
  await makeBackup(this);
});

Then('the backup\'s manifest lists the database dump and every file in the file store', async function (this: OpenCMSWorld) {
  const { dir } = backupOf(this);
  const manifest = await readManifest(dir);
  assert.equal(manifest.database?.path, 'mongo.archive.gz');
  const listed = Object.fromEntries(manifest.files.map(f => [f.path, f.sha256]));
  const expected = Object.fromEntries(Object.entries(storeContents(this)).map(([key, hash]) => [`files/${key}`, hash]));
  assert.deepStrictEqual(listed, expected);
  for (const f of manifest.files) assert.equal(f.size, this.store.files.get(f.path.slice('files/'.length))!.length);
});

Then('the backup holds {int} file(s)', async function (this: OpenCMSWorld, count: number) {
  const manifest = await readManifest(backupOf(this).dir);
  assert.equal(manifest.objects.count, count);
  assert.equal(manifest.files.length, count);
});

Given('the file store has been lost', function (this: OpenCMSWorld) {
  this.store.files.clear();
});

// What can happen to a backup on its way back: a disk error, a partial copy, tampering.
const DAMAGE: Record<string, (dir: string, world: OpenCMSWorld) => Promise<void>> = {
  'a file in the backup has been changed': async (dir, world) => {
    const key = [...world.store.files.keys()].sort()[0]!;
    await writeFile(path.join(dir, 'files', key), 'not what was backed up');
  },
  'a file in the backup has been deleted': async (dir, world) => {
    await unlink(path.join(dir, 'files', [...world.store.files.keys()].sort()[0]!));
  },
  'a file has been added to the backup': async dir => {
    await writeFile(path.join(dir, 'files', 'projects', 'slipped-in.txt'), 'never backed up');
  },
  'the database dump in the backup has been changed': async dir => {
    await writeFile(path.join(dir, 'mongo.archive.gz'), 'another database');
  },
  'the database dump has been deleted from the backup': async dir => {
    await unlink(path.join(dir, 'mongo.archive.gz'));
  },
  'the backup\'s manifest has been deleted': async dir => {
    await unlink(path.join(dir, 'manifest.json'));
  },
};
for (const [text, damage] of Object.entries(DAMAGE)) {
  Given(text, async function (this: OpenCMSWorld) {
    await damage(backupOf(this).dir, this);
  });
}

When('the operator restores the backup', async function (this: OpenCMSWorld) {
  const state = backupOf(this);
  state.beforeRestore = storeContents(this);
  state.restoreError = undefined;
  try {
    // restore.sh restores the database too, so it needs the dump.
    await restoreFiles(this.store, state.dir, { requireDatabase: true });
  } catch (err) {
    state.restoreError = err;
  }
});

Then('the restore succeeds', function (this: OpenCMSWorld) {
  const { restoreError } = backupOf(this);
  if (restoreError) throw restoreError;
});

Then('the restore is refused because {string}', function (this: OpenCMSWorld, problem: string) {
  const { restoreError } = backupOf(this);
  assert.ok(restoreError instanceof BackupError, `Expected the restore to be refused, got ${String(restoreError)}`);
  assert.ok(restoreError.message.includes(problem), `"${restoreError.message}" doesn't say "${problem}"`);
});

Then('the file store holds exactly what it held when the backup was made', function (this: OpenCMSWorld) {
  assert.deepStrictEqual(storeContents(this), backupOf(this).atBackup);
});

Then('the file store is as it was before the restore', function (this: OpenCMSWorld) {
  assert.deepStrictEqual(storeContents(this), backupOf(this).beforeRestore);
});

Then('the file store is empty', function (this: OpenCMSWorld) {
  assert.deepStrictEqual([...this.store.files.keys()], []);
});

// ── Data retention (services/retention.ts) ─────────────────────────────────────────────

When('{string} opens the data retention settings', async function (this: OpenCMSWorld, actor: string) {
  await this.send(actor, 'GET', '/api/settings/retention');
});

// Periods in days by kind (jobs, webhookDeliveries, scheduledActions, exports, auditLog,
// entryHistory); null keeps that kind forever. Kinds left out keep their period.
When('{string} sets the data retention to:', async function (this: OpenCMSWorld, actor: string, json: string) {
  await this.send(actor, 'PUT', '/api/settings/retention', this.json(json));
});

const kindNamed = (label: string): RetentionKind => {
  const kind = RETENTION_KINDS.find(k => RETENTION_LABELS[k] === label.trim());
  if (!kind) throw new Error(`Unknown records "${label}" (${RETENTION_KINDS.map(k => RETENTION_LABELS[k]).join(', ')})`);
  return kind;
};

async function retention(world: OpenCMSWorld) {
  return (await world.must(await overseer(world), 'GET', '/api/settings/retention')).body as {
    settings: Record<RetentionKind, number | null>;
    lastRun: { at: string; removed: Record<RetentionKind, number> } | null;
  };
}

// | records | kept for |   "7 days", "1 day" or "forever", in the page's order
Then('the data retention settings are:', async function (this: OpenCMSWorld, table: DataTable) {
  const { settings } = await retention(this);
  const actual = RETENTION_KINDS.map(k => ({
    records: RETENTION_LABELS[k],
    'kept for': settings[k] === null ? 'forever' : `${settings[k]} day${settings[k] === 1 ? '' : 's'}`,
  }));
  assert.deepStrictEqual(actual, table.hashes());
});

// The job the worker runs every day, run now.
When('the daily clean-up runs', async function () {
  await runMaintenance();
});

Given('the daily clean-up is scheduled', async function () {
  await scheduleMaintenance();
});

// | records | count |   only the kinds listed
Then('the last clean-up removed:', async function (this: OpenCMSWorld, table: DataTable) {
  const { lastRun } = await retention(this);
  assert.ok(lastRun, 'The clean-up hasn\'t run');
  const rows = table.hashes();
  assert.deepStrictEqual(
    rows.map(r => ({ records: r.records, count: String(lastRun.removed[kindNamed(r.records!)]) })),
    rows,
  );
});

Then('the next clean-up is due in {int} day(s)', async function (this: OpenCMSWorld, days: number) {
  const queued = await collections().jobs.find({ type: MAINTENANCE_JOB, status: 'queued' }).toArray();
  assert.equal(queued.length, 1, `${queued.length} clean-ups are queued`);
  const inMs = queued[0]!.runAt.getTime() - Date.now();
  assert.ok(Math.abs(inMs - days * 24 * 60 * 60 * 1000) < 60_000, `The next clean-up is due in ${Math.round(inMs / 3_600_000)} hours`);
});

// Org-level records (no project or team), such as changes to the organization's settings.
Then('the organization\'s audit log records {string} by {string} with:', async function (this: OpenCMSWorld, action: string, actor: string, json: string) {
  const records = await collections().auditLog.find({ action, projectId: { $exists: false }, teamId: { $exists: false } }).toArray();
  const by = this.users.get(actor);
  assert.ok(by, `No user "${actor}"`);
  const found = records.filter(r => r.actorId.equals(by._id));
  assert.equal(found.length, 1, `${found.length} "${action}" records by ${actor}`);
  expectSubset(found[0]!.details, this.json(json));
});
