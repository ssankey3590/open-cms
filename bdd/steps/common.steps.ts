// Steps every feature can use: people, teams, projects, content types, entries, plain
// API calls and their responses. Area steps live in their own <area>.steps.ts.
import { Given, Then, When, type DataTable } from '@cucumber/cucumber';
import { toUid, type FieldDef, type ProjectRole, type TeamRole } from '@opencms/shared';
import { runDueJobs } from '../../server/src/services/jobs';
import { addProjectMember, addTeamMember, insertProject, insertTeam, insertUser } from '../support/fixtures';
import { assert, expectSubset, valueAt } from '../support/expect';
import type { OpenCMSWorld, Method } from '../support/world';

// ── People ──────────────────────────────────────────────────────────────────────────

Given('a user {string}', async function (this: OpenCMSWorld, name: string) {
  this.users.set(name, await insertUser(name));
});

Given('an org admin {string}', async function (this: OpenCMSWorld, name: string) {
  this.users.set(name, await insertUser(name, { orgRole: 'org_admin' }));
});

Given('a deactivated user {string}', async function (this: OpenCMSWorld, name: string) {
  this.users.set(name, await insertUser(name, { isActive: false }));
});

async function ensureUser(world: OpenCMSWorld, name: string) {
  if (!world.users.has(name)) world.users.set(name, await insertUser(name));
  return world.user(name);
}

// ── Teams ───────────────────────────────────────────────────────────────────────────

const TEAM_ROLE: Record<string, TeamRole> = { owner: 'team_owner', admin: 'team_admin', member: 'member' };

function teamRole(role: string): TeamRole {
  const r = TEAM_ROLE[role.trim().toLowerCase()];
  if (!r) throw new Error(`Unknown team role "${role}" (owner, admin or member)`);
  return r;
}

async function createTeam(world: OpenCMSWorld, name: string) {
  const team = await insertTeam(name);
  world.teams.set(name, team);
  world.team = team;
  return team;
}

Given('a team {string}', async function (this: OpenCMSWorld, name: string) {
  await createTeam(this, name);
});

// | name | role |   role: owner, admin or member
Given('a team {string} with members:', async function (this: OpenCMSWorld, name: string, table: DataTable) {
  const team = await createTeam(this, name);
  for (const row of table.hashes()) {
    const user = await ensureUser(this, row.name!);
    await addTeamMember(team._id, user._id, teamRole(row.role!));
  }
});

Given('{string} is a team {word} of {string}', async function (this: OpenCMSWorld, name: string, role: string, teamName: string) {
  const user = await ensureUser(this, name);
  await addTeamMember(this.teamNamed(teamName)._id, user._id, teamRole(role));
});

// ── Projects ────────────────────────────────────────────────────────────────────────

async function createProject(world: OpenCMSWorld, name: string, teamName: string | undefined, table?: DataTable) {
  const team = teamName !== undefined ? world.teamNamed(teamName) : world.team ?? await createTeam(world, `${name} team`);
  const project = await insertProject(name, team._id);
  world.projects.set(name, project);
  world.project = project;
  for (const row of table?.hashes() ?? []) {
    const user = await ensureUser(world, row.name!);
    await addProjectMember(project, user._id, row.role!.trim().toLowerCase() as ProjectRole);
  }
}

// In the current team (or a new one named "<project> team").
// | name | role |   role: owner, admin, publisher, editor, author, contributor, subscriber
Given('a project {string} with members:', async function (this: OpenCMSWorld, name: string, table: DataTable) {
  await createProject(this, name, undefined, table);
});

Given('a project {string} in team {string} with members:', async function (this: OpenCMSWorld, name: string, team: string, table: DataTable) {
  await createProject(this, name, team, table);
});

Given('a project {string} in team {string}', async function (this: OpenCMSWorld, name: string, team: string) {
  await createProject(this, name, team);
});

Given('{string} is a(n) {word} of the project', async function (this: OpenCMSWorld, name: string, role: string) {
  const user = await ensureUser(this, name);
  await addProjectMember(this.projectNamed(), user._id, role.toLowerCase());
});

Given('the project {string} is the current project', function (this: OpenCMSWorld, name: string) {
  this.project = this.projectNamed(name);
});

// ── Content types ───────────────────────────────────────────────────────────────────

const yes = (v: string | undefined) => /^(yes|true|y|x)$/i.test(v?.trim() ?? '');

// | uid | name | type | required | multiple | localized | unique | options |   (options: JSON)
// Only uid, name and type are needed. Created through the API by one of the project's owners.
Given('the project has a content type {string} with fields:', async function (this: OpenCMSWorld, title: string, table: DataTable) {
  const schema = table.hashes().map(row => {
    const field: Record<string, unknown> = { uid: row.uid, displayName: row.name, type: row.type };
    if (yes(row.required)) field.required = true;
    if (yes(row.multiple)) field.multiple = true;
    if (yes(row.localized)) field.localized = true;
    if (yes(row.unique)) field.unique = true;
    if (row.options?.trim()) field.options = this.json(row.options);
    return field;
  });
  await this.must(await this.ownerOf(), 'POST', this.projectPath('/content-types'), { title, schema });
});

// A JSON array of field definitions (the schema format in skills/opencms/reference/).
Given('the project has a content type {string} with schema:', async function (this: OpenCMSWorld, title: string, schema: string) {
  await this.must(await this.ownerOf(), 'POST', this.projectPath('/content-types'), { title, schema: this.json<FieldDef[]>(schema) });
});

// ── Entries ─────────────────────────────────────────────────────────────────────────

async function createEntry(world: OpenCMSWorld, actor: string, contentType: string, fields: unknown) {
  const res = await world.must(actor, 'POST', world.projectPath('/entries'), { contentType: toUid(contentType), fields });
  world.entries.set(res.body.title, res.body.id);
  return res;
}

Given('{string} has created a(n) {string} entry titled {string}', async function (this: OpenCMSWorld, actor: string, contentType: string, title: string) {
  await createEntry(this, actor, contentType, { title });
});

// Fields as JSON, keyed by field uid. The entry is then known by its title.
Given('{string} has created a(n) {string} entry with:', async function (this: OpenCMSWorld, actor: string, contentType: string, fields: string) {
  await createEntry(this, actor, contentType, this.json(fields));
});

async function entryVersion(world: OpenCMSWorld, title: string): Promise<number> {
  const res = await world.must(await world.ownerOf(), 'GET', world.projectPath(`/entries/${world.entryId(title)}`));
  return res.body.version as number;
}

// Saves the entry's fields (all of them: the save replaces them) at its current version.
When('{string} saves the entry {string} with:', async function (this: OpenCMSWorld, actor: string, title: string, fields: string) {
  const version = await entryVersion(this, title);
  const res = await this.send(actor, 'PUT', this.projectPath(`/entries/${this.entryId(title)}`), { fields: this.json(fields), version });
  if (res.status < 300) this.entries.set(res.body.title, res.body.id);
});

const STAGE: Record<string, string> = { draft: 'draft', 'in review': 'in_review', approved: 'approved' };

function stage(name: string): string {
  const s = STAGE[name.trim().toLowerCase()];
  if (!s) throw new Error(`Unknown workflow stage "${name}" (draft, in review or approved)`);
  return s;
}

// Stages: "draft", "in review", "approved".
When('{string} moves the entry {string} to {string}', async function (this: OpenCMSWorld, actor: string, title: string, to: string) {
  const version = await entryVersion(this, title);
  await this.send(actor, 'POST', this.projectPath(`/entries/${this.entryId(title)}/workflow`), { to: stage(to), version });
});

Given('{string} has moved the entry {string} to {string}', async function (this: OpenCMSWorld, actor: string, title: string, to: string) {
  const version = await entryVersion(this, title);
  await this.must(actor, 'POST', this.projectPath(`/entries/${this.entryId(title)}/workflow`), { to: stage(to), version });
});

// Submitted and approved by one of the project's owners.
Given('the entry {string} has been approved', async function (this: OpenCMSWorld, title: string) {
  const owner = await this.ownerOf();
  const path = this.projectPath(`/entries/${this.entryId(title)}`);
  const { workflowStage } = (await this.must(owner, 'GET', path)).body as { workflowStage: string };
  const steps = workflowStage === 'draft' ? ['in_review', 'approved'] : workflowStage === 'in_review' ? ['approved'] : [];
  for (const to of steps) await this.must(owner, 'POST', `${path}/workflow`, { to, version: await entryVersion(this, title) });
});

// Environments by uid, separated by commas: "production" or "staging, production".
When('{string} publishes the entry {string} to {string}', async function (this: OpenCMSWorld, actor: string, title: string, environments: string) {
  const version = await entryVersion(this, title);
  await this.send(actor, 'POST', this.projectPath(`/entries/${this.entryId(title)}/publish`), { environments: environments.split(',').map(e => e.trim()), version });
});

Given('the entry {string} has been published to {string}', async function (this: OpenCMSWorld, title: string, environments: string) {
  const version = await entryVersion(this, title);
  await this.must(await this.ownerOf(), 'POST', this.projectPath(`/entries/${this.entryId(title)}/publish`), { environments: environments.split(',').map(e => e.trim()), version });
});

// ── The API's request limit ─────────────────────────────────────────────────────────

// API_RATE_LIMIT, read on every request; the counts start again after every scenario.
Given('the API allows {int} requests a minute', function (this: OpenCMSWorld, limit: number) {
  const before = process.env.API_RATE_LIMIT;
  process.env.API_RATE_LIMIT = String(limit);
  this.onCleanup(() => {
    if (before === undefined) delete process.env.API_RATE_LIMIT;
    else process.env.API_RATE_LIMIT = before;
  });
});

// ── Delivery ────────────────────────────────────────────────────────────────────────

// Created by one of the project's owners; the token is remembered as {var:delivery token}.
Given('a delivery token for the {string} environment', async function (this: OpenCMSWorld, environment: string) {
  const res = await this.must(await this.ownerOf(), 'POST', this.projectPath('/tokens'), { name: `${environment} site`, environment });
  this.vars.set('delivery token', res.body.token);
});

// Calls the Delivery API with the remembered token: path relative to /v1/delivery.
When('the website requests {string}', async function (this: OpenCMSWorld, path: string) {
  await this.send(null, 'GET', `/v1/delivery${path}`, undefined, { headers: { Authorization: `Bearer ${String(this.vars.get('delivery token'))}` } });
});

// ── Plain API calls ─────────────────────────────────────────────────────────────────
// For what is itself an API (the Delivery API, webhooks…) or an edge a business step
// doesn't cover. Paths take {project}, {team}, {user:Name}, {entry:Title}, {var:name}.

When('{string} sends {word} {string}', async function (this: OpenCMSWorld, actor: string, method: Method, path: string) {
  await this.send(actor, method, path);
});

When('{string} sends {word} {string} with:', async function (this: OpenCMSWorld, actor: string, method: Method, path: string, body: string) {
  await this.send(actor, method, path, this.json(body));
});

When('an anonymous visitor sends {word} {string}', async function (this: OpenCMSWorld, method: Method, path: string) {
  await this.send(null, method, path);
});

When('an anonymous visitor sends {word} {string} with:', async function (this: OpenCMSWorld, method: Method, path: string, body: string) {
  await this.send(null, method, path, this.json(body));
});

// Remember part of the last response for later steps: {var:<name>}.
When('the response\'s {string} is remembered as {string}', function (this: OpenCMSWorld, path: string, name: string) {
  const value = valueAt(this.lastResponse().body, path);
  assert.notEqual(value, undefined, `The response has no "${path}": ${JSON.stringify(this.lastResponse().body)}`);
  this.vars.set(name, value);
});

// ── Background work ─────────────────────────────────────────────────────────────────

// Exports, webhook deliveries and purges run as queued jobs; this runs every due one
// (including those the jobs themselves queue).
When('the job worker runs', async function () {
  for (let i = 0; i < 20 && (await runDueJobs()) > 0; i++) { /* until nothing is due */ }
});

// ── Responses ───────────────────────────────────────────────────────────────────────

function describe(world: OpenCMSWorld) {
  const res = world.lastResponse();
  return `${res.status} ${JSON.stringify(res.body)}`;
}

Then('the request succeeds', function (this: OpenCMSWorld) {
  const { status } = this.lastResponse();
  assert.ok(status >= 200 && status < 300, `Expected success, got ${describe(this)}`);
});

Then('the request succeeds with status {int}', function (this: OpenCMSWorld, status: number) {
  assert.equal(this.lastResponse().status, status, `Expected ${status}, got ${describe(this)}`);
});

Then('the request is refused with status {int}', function (this: OpenCMSWorld, status: number) {
  assert.equal(this.lastResponse().status, status, `Expected ${status}, got ${describe(this)}`);
});

// The machine-readable reason: details.code in the error body.
Then('the request is refused with status {int} and code {string}', function (this: OpenCMSWorld, status: number, code: string) {
  const res = this.lastResponse();
  assert.equal(res.status, status, `Expected ${status}, got ${describe(this)}`);
  assert.equal(res.body?.details?.code, code, `Expected code "${code}", got ${describe(this)}`);
});

Then('the error message contains {string}', function (this: OpenCMSWorld, text: string) {
  const error = String(this.lastResponse().body?.error ?? '');
  assert.ok(error.includes(text), `Expected the error to mention "${text}", got ${describe(this)}`);
});

// JSON that the response body must contain (only the keys and items it lists).
Then('the response contains:', function (this: OpenCMSWorld, expected: string) {
  expectSubset(this.lastResponse().body, this.json(expected));
});

Then('the response\'s {string} is {string}', function (this: OpenCMSWorld, path: string, expected: string) {
  assert.equal(String(valueAt(this.lastResponse().body, path)), this.interpolate(expected), describe(this));
});

// A setting left out (for example "schema.1.options": none set).
Then('the response\'s {string} has no {string}', function (this: OpenCMSWorld, path: string, key: string) {
  const value = valueAt(this.lastResponse().body, path);
  assert.ok(value && typeof value === 'object', `There's no "${path}": ${describe(this)}`);
  assert.equal((value as Record<string, unknown>)[key], undefined, describe(this));
});

Then('the response\'s {string} has {int} item(s)', function (this: OpenCMSWorld, path: string, count: number) {
  const value = valueAt(this.lastResponse().body, path);
  assert.ok(Array.isArray(value), `"${path}" isn't a list: ${describe(this)}`);
  assert.equal(value.length, count, describe(this));
});

Then('the response has the header {string} containing {string}', function (this: OpenCMSWorld, header: string, text: string) {
  const value = this.lastResponse().headers[header.toLowerCase()];
  assert.ok(String(value ?? '').includes(text), `Header ${header} is "${value}"`);
});
