// Roles and permissions: the default roles, customizing them, custom roles, content type
// restrictions and the own/any rules for entries.
import { Given, Then, When, type DataTable } from '@cucumber/cucumber';
import {
  ALL_PERMISSIONS, DEFAULT_ROLE_PERMISSIONS, PERMISSION_GROUPS, isPermission, isProjectRole, toUid, type Permission,
} from '@opencms/shared';
import { collections } from '../../server/src/db/mongo';
import { addProjectMember } from '../support/fixtures';
import { assert, expectSubset } from '../support/expect';
import type { OpenCMSWorld } from '../support/world';

interface RoleRow { role: string; name: string; defaults: Permission[] | null; effective: Permission[]; contentTypes: string[] | null }
interface RolesPage { permissionsVersion: number; roles: RoleRow[] }

const LABELS = new Map<string, Permission>(
  PERMISSION_GROUPS.flatMap(g => g.permissions.map(p => [p.label.toLowerCase(), p.key] as [string, Permission])),
);

// A permission by its key ("templates.manage") or its label in the app ("Manage document
// templates"). Anything else is passed on as is, for the server to refuse.
function permission(text: string): string {
  const t = text.trim();
  return isPermission(t) ? t : LABELS.get(t.toLowerCase()) ?? t;
}

// "Press release, Blog post" → ['blog_post', 'press_release']
function contentTypeUids(list: string): string[] {
  return list.split(',').map(t => toUid(t.trim())).filter(Boolean).sort();
}

const sorted = (values: Iterable<string>) => [...values].sort();

// ── The role permissions page ───────────────────────────────────────────────────────

const pageKey = (actor: string) => `role permissions seen by ${actor}`;

async function freshRoles(world: OpenCMSWorld): Promise<RolesPage> {
  return (await world.must(await world.ownerOf(), 'GET', world.projectPath('/roles'))).body as RolesPage;
}

// What `actor` edits from: the page they opened earlier (so a change made meanwhile
// makes theirs stale), or the current state.
async function rolesSeenBy(world: OpenCMSWorld, actor: string): Promise<RolesPage> {
  return (world.vars.get(pageKey(actor)) as RolesPage | undefined) ?? freshRoles(world);
}

// A role by its key ("editor", "custom:legal") or its name ("Legal Reviewer"); an unknown
// one is passed on as is.
function roleKey(page: RolesPage, text: string): string {
  const t = text.trim().toLowerCase();
  return page.roles.find(r => r.role.toLowerCase() === t || r.name.toLowerCase() === t)?.role ?? text.trim();
}

function remember(world: OpenCMSWorld, actor: string, res: { status: number; body: unknown }) {
  if (res.status < 300 && world.vars.has(pageKey(actor))) world.vars.set(pageKey(actor), res.body);
}

async function openRoles(world: OpenCMSWorld, actor: string) {
  const res = await world.send(actor, 'GET', world.projectPath('/roles'));
  if (res.status < 300) world.vars.set(pageKey(actor), res.body);
}

When('{string} opens the role permissions', async function (this: OpenCMSWorld, actor: string) {
  await openRoles(this, actor);
});

Given('{string} has the role permissions open', async function (this: OpenCMSWorld, actor: string) {
  await openRoles(this, actor);
  assert.equal(this.lastResponse().status, 200, JSON.stringify(this.lastResponse().body));
});

type Change = (current: Set<string>) => Iterable<string>;

// Saves a role's whole permission set (and, when given, its content types), as the
// Roles & permissions tab does on every tick.
async function saveRole(world: OpenCMSWorld, actor: string, roleText: string, change: Change, contentTypes?: string[] | null, must = false) {
  const page = await rolesSeenBy(world, actor);
  const key = roleKey(page, roleText);
  const current = new Set<string>(page.roles.find(r => r.role === key)?.effective ?? []);
  const body = { permissions: [...change(current)], permissionsVersion: page.permissionsVersion, ...(contentTypes !== undefined && { contentTypes }) };
  const res = must
    ? await world.must(actor, 'PUT', world.projectPath(`/roles/${key}`), body)
    : await world.send(actor, 'PUT', world.projectPath(`/roles/${key}`), body);
  remember(world, actor, res);
}

const granting = (p: string): Change => current => new Set([...current, permission(p)]);
const revoking = (p: string): Change => current => [...current].filter(x => x !== permission(p));

When('{string} grants {string} to the {string} role', async function (this: OpenCMSWorld, actor: string, p: string, role: string) {
  await saveRole(this, actor, role, granting(p));
});

When('{string} revokes {string} from the {string} role', async function (this: OpenCMSWorld, actor: string, p: string, role: string) {
  await saveRole(this, actor, role, revoking(p));
});

Given('{string} has granted {string} to the {string} role', async function (this: OpenCMSWorld, actor: string, p: string, role: string) {
  await saveRole(this, actor, role, granting(p), undefined, true);
});

Given('{string} has revoked {string} from the {string} role', async function (this: OpenCMSWorld, actor: string, p: string, role: string) {
  await saveRole(this, actor, role, revoking(p), undefined, true);
});

When('{string} resets the {string} role to its defaults', async function (this: OpenCMSWorld, actor: string, role: string) {
  const key = roleKey(await rolesSeenBy(this, actor), role);
  if (!isProjectRole(key)) throw new Error(`"${role}" isn't a default role`);
  await saveRole(this, actor, role, () => DEFAULT_ROLE_PERMISSIONS[key], null);
});

// One permission (key or label) per row.
When('{string} sets the permissions of the {string} role to:', async function (this: OpenCMSWorld, actor: string, role: string, table: DataTable) {
  await saveRole(this, actor, role, () => table.raw().flat().map(permission));
});

// ── Content type restrictions ───────────────────────────────────────────────────────

// Content types by title, separated by commas: "Press release" or "Press release, Blog post".
When('{string} limits the {string} role to the content types {string}', async function (this: OpenCMSWorld, actor: string, role: string, list: string) {
  await saveRole(this, actor, role, current => current, contentTypeUids(list));
});

Given('the {string} role is limited to the content types {string}', async function (this: OpenCMSWorld, role: string, list: string) {
  await saveRole(this, await this.ownerOf(), role, current => current, contentTypeUids(list), true);
});

When('{string} lifts the content type limit on the {string} role', async function (this: OpenCMSWorld, actor: string, role: string) {
  await saveRole(this, actor, role, current => current, null);
});

// Every content type unticked: the role's work on entries is read only everywhere.
When('{string} limits the {string} role to no content types', async function (this: OpenCMSWorld, actor: string, role: string) {
  await saveRole(this, actor, role, current => current, []);
});

async function myAccess(world: OpenCMSWorld, name: string) {
  return (await world.must(name, 'GET', world.projectPath('/me'))).body as { permissions: string[]; contentTypes: string[] | null };
}

Then('{string}\'s work on entries is limited to {string}', async function (this: OpenCMSWorld, name: string, list: string) {
  assert.deepEqual(sorted((await myAccess(this, name)).contentTypes ?? []), contentTypeUids(list));
});

Then('{string}\'s work on entries isn\'t limited to any content types', async function (this: OpenCMSWorld, name: string) {
  assert.equal((await myAccess(this, name)).contentTypes, null);
});

Then('{string}\'s work on entries is limited to no content types', async function (this: OpenCMSWorld, name: string) {
  assert.deepEqual((await myAccess(this, name)).contentTypes, []);
});

// ── Custom roles ────────────────────────────────────────────────────────────────────

async function createCustomRole(world: OpenCMSWorld, actor: string, name: string, from: string, must = false) {
  const page = await rolesSeenBy(world, actor);
  const body = { name, from: roleKey(page, from), permissionsVersion: page.permissionsVersion };
  const res = must
    ? await world.must(actor, 'POST', world.projectPath('/roles'), body)
    : await world.send(actor, 'POST', world.projectPath('/roles'), body);
  remember(world, actor, res);
}

When('{string} creates a custom role {string} starting from the {string} role', async function (this: OpenCMSWorld, actor: string, name: string, from: string) {
  await createCustomRole(this, actor, name, from);
});

Given('the project has a custom role {string} copied from the {string} role', async function (this: OpenCMSWorld, name: string, from: string) {
  await createCustomRole(this, await this.ownerOf(), name, from, true);
});

// Named "Role 1", "Role 2"…, copied from the subscriber role.
Given('the project has {int} custom roles', async function (this: OpenCMSWorld, count: number) {
  const owner = await this.ownerOf();
  for (let i = 1; i <= count; i++) await createCustomRole(this, owner, `Role ${i}`, 'subscriber', true);
});

When('{string} renames the custom role {string} to {string}', async function (this: OpenCMSWorld, actor: string, role: string, name: string) {
  const page = await rolesSeenBy(this, actor);
  const res = await this.send(actor, 'PATCH', this.projectPath(`/roles/${roleKey(page, role)}`), { name, permissionsVersion: page.permissionsVersion });
  remember(this, actor, res);
});

When('{string} deletes the custom role {string}', async function (this: OpenCMSWorld, actor: string, role: string) {
  const page = await rolesSeenBy(this, actor);
  const res = await this.send(actor, 'DELETE', this.projectPath(`/roles/${roleKey(page, role)}?permissionsVersion=${page.permissionsVersion}`));
  remember(this, actor, res);
});

Given('{string} is a member of the project with the custom role {string}', async function (this: OpenCMSWorld, name: string, role: string) {
  await addProjectMember(this.projectNamed(), this.user(name)._id, roleKey(await freshRoles(this), role));
});

// The person must already be on the project's team.
When('{string} adds {string} to the project with the role {string}', async function (this: OpenCMSWorld, actor: string, name: string, role: string) {
  const key = roleKey(await freshRoles(this), role);
  await this.send(actor, 'POST', this.projectPath('/members'), { userId: this.user(name)._id.toHexString(), role: key });
});

When('{string} gives {string} the {string} role instead', async function (this: OpenCMSWorld, actor: string, name: string, role: string) {
  const key = roleKey(await freshRoles(this), role);
  await this.send(actor, 'PATCH', this.projectPath(`/members/${this.user(name)._id.toHexString()}`), { role: key });
});

// ── What the API reports ────────────────────────────────────────────────────────────

When('{string} checks what their role lets them do', async function (this: OpenCMSWorld, name: string) {
  await this.send(name, 'GET', this.projectPath('/me'));
});

When('{string} views what they may do with the entry {string}', async function (this: OpenCMSWorld, name: string, title: string) {
  await this.send(name, 'GET', this.projectPath(`/entries/${this.entryId(title)}`));
});

Then('the permissions listed are exactly the {string} role\'s defaults', function (this: OpenCMSWorld, role: string) {
  if (!isProjectRole(role)) throw new Error(`"${role}" isn't a default role`);
  assert.deepEqual(this.lastResponse().body.permissions, sorted(DEFAULT_ROLE_PERMISSIONS[role]));
});

// One permission (key or label) per row.
Then('the permissions listed are exactly:', function (this: OpenCMSWorld, table: DataTable) {
  assert.deepEqual(this.lastResponse().body.permissions, sorted(table.raw().flat().map(permission)));
});

Then('{string} has the permission {string}', async function (this: OpenCMSWorld, name: string, p: string) {
  assert.ok((await myAccess(this, name)).permissions.includes(permission(p)), `${name} doesn't have ${permission(p)}`);
});

Then('{string} doesn\'t have the permission {string}', async function (this: OpenCMSWorld, name: string, p: string) {
  assert.ok(!(await myAccess(this, name)).permissions.includes(permission(p)), `${name} has ${permission(p)}`);
});

// | permission | subscriber | contributor | author | editor | publisher | admin | owner |
// with "x" where the role has it. Every permission of the catalog must be listed.
Then('the default roles have these permissions:', async function (this: OpenCMSWorld, table: DataTable) {
  const rows = table.hashes();
  assert.deepEqual(sorted(rows.map(r => permission(r.permission!))), sorted(ALL_PERMISSIONS), 'The table must list every permission once');
  const page = await freshRoles(this);
  for (const role of Object.keys(rows[0]!).filter(k => k !== 'permission')) {
    const expected = sorted(rows.filter(r => r[role]?.trim()).map(r => permission(r.permission!)));
    const shown = page.roles.find(r => r.role === role);
    assert.ok(shown, `No "${role}" role`);
    assert.deepEqual(sorted(shown.defaults ?? []), expected, `Defaults of ${role}`);
    assert.deepEqual(sorted(shown.effective), expected, `What ${role} may do`);
  }
});

// From the last response's role list (Roles & permissions).
function shownRole(world: OpenCMSWorld, text: string): RoleRow {
  const page = world.lastResponse().body as RolesPage;
  assert.ok(Array.isArray(page.roles), `Not a role list: ${JSON.stringify(page)}`);
  const key = roleKey(page, text);
  const role = page.roles.find(r => r.role === key);
  assert.ok(role, `No role "${text}" in ${JSON.stringify(page.roles.map(r => r.name))}`);
  return role;
}

Then('the {string} role is shown with {string} added to its defaults', function (this: OpenCMSWorld, role: string, p: string) {
  const shown = shownRole(this, role);
  assert.ok(shown.effective.includes(permission(p) as Permission), `${role} doesn't have ${p}`);
  assert.ok(!(shown.defaults ?? []).includes(permission(p) as Permission), `${p} is one of ${role}'s defaults`);
});

Then('the role list shows the role {string} with:', function (this: OpenCMSWorld, role: string, expected: string) {
  expectSubset(shownRole(this, role), this.json(expected));
});

Then('the role list doesn\'t show the role {string}', function (this: OpenCMSWorld, role: string) {
  const page = this.lastResponse().body as RolesPage;
  assert.ok(!page.roles.some(r => r.name === role || r.role === role), `"${role}" is still listed`);
});

Then('the role {string} has the same permissions as the {string} role, without the owner-only ones', function (this: OpenCMSWorld, role: string, from: string) {
  if (!isProjectRole(from)) throw new Error(`"${from}" isn't a default role`);
  const expected = DEFAULT_ROLE_PERMISSIONS[from].filter(p => p !== 'roles.manage' && p !== 'project.delete');
  assert.deepEqual(sorted(shownRole(this, role).effective), sorted(expected));
});

Then('the project\'s members list shows {string} holding {string}', async function (this: OpenCMSWorld, name: string, role: string) {
  const res = await this.must(await this.ownerOf(), 'GET', this.projectPath('/members'));
  const member = (res.body as { user: { id: string }; roleName: string }[]).find(m => m.user.id === this.user(name)._id.toHexString());
  assert.ok(member, `${name} isn't a member`);
  assert.equal(member.roleName, role);
});

// What the project keeps for a default role: only the difference from its defaults.
Then('the project keeps only these changes to the {string} role:', async function (this: OpenCMSWorld, role: string, expected: string) {
  const project = await collections().projects.findOne({ _id: this.projectNamed()._id });
  assert.deepEqual((project?.roleOverrides as Record<string, unknown>)[role], this.json(expected));
});

Then('the project keeps no changes to the {string} role', async function (this: OpenCMSWorld, role: string) {
  const project = await collections().projects.findOne({ _id: this.projectNamed()._id });
  assert.equal((project?.roleOverrides as Record<string, unknown>)[role], undefined);
});

// ── Trying things out ───────────────────────────────────────────────────────────────

async function entryPath(world: OpenCMSWorld, title: string) {
  return world.projectPath(`/entries/${world.entryId(title)}`);
}

async function currentEntry(world: OpenCMSWorld, title: string) {
  return (await world.must(await world.ownerOf(), 'GET', await entryPath(world, title))).body as { version: number; fields: unknown };
}

async function moveEntry(world: OpenCMSWorld, actor: string, title: string, to: string) {
  const { version } = await currentEntry(world, title);
  await world.send(actor, 'POST', `${await entryPath(world, title)}/workflow`, { to, version });
}

type Action = (world: OpenCMSWorld, actor: string, match: RegExpMatchArray) => Promise<unknown>;

// What a person can try, in the words features use. Each is one API call, as the app
// makes it; the Then steps check whether it was allowed.
const ACTIONS: [RegExp, Action][] = [
  [/^read the entries$/, (w, a) => w.send(a, 'GET', w.projectPath('/entries'))],
  [/^create an? (.+) entry$/, async (w, a, [, type]) => {
    const res = await w.send(a, 'POST', w.projectPath('/entries'), { contentType: toUid(type!), fields: { title: `A new ${type}` } });
    if (res.status < 300) w.entries.set(res.body.title, res.body.id);
  }],
  [/^read the entry "(.+)"$/, async (w, a, [, t]) => w.send(a, 'GET', await entryPath(w, t!))],
  [/^edit the entry "(.+)"$/, async (w, a, [, t]) => {
    const { version, fields } = await currentEntry(w, t!);
    return w.send(a, 'PUT', await entryPath(w, t!), { fields, version });
  }],
  [/^delete the entry "(.+)"$/, async (w, a, [, t]) => w.send(a, 'DELETE', await entryPath(w, t!))],
  [/^submit the entry "(.+)" for review$/, (w, a, [, t]) => moveEntry(w, a, t!, 'in_review')],
  [/^approve the entry "(.+)"$/, (w, a, [, t]) => moveEntry(w, a, t!, 'approved')],
  [/^return the entry "(.+)" to draft$/, (w, a, [, t]) => moveEntry(w, a, t!, 'draft')],
  [/^reopen the entry "(.+)"$/, (w, a, [, t]) => moveEntry(w, a, t!, 'draft')],
  [/^publish the entry "(.+)"$/, async (w, a, [, t]) => {
    const { version } = await currentEntry(w, t!);
    return w.send(a, 'POST', `${await entryPath(w, t!)}/publish`, { environments: ['production'], version });
  }],
  [/^unpublish the entry "(.+)"$/, async (w, a, [, t]) => w.send(a, 'POST', `${await entryPath(w, t!)}/unpublish`, { environments: ['production'] })],
  [/^export the entry "(.+)"$/, async (w, a, [, t]) => w.send(a, 'POST', `${await entryPath(w, t!)}/exports`, { format: 'pdf' })],
  [/^upload a file$/, (w, a) => w.send(a, 'POST', w.projectPath('/assets'), undefined, {
    raw: Buffer.from('Meeting notes\n'), headers: { 'Content-Type': 'text/plain', 'X-Filename': 'notes.txt' },
  })],
  [/^add a content type$/, (w, a) => w.send(a, 'POST', w.projectPath('/content-types'), {
    title: 'Extra', schema: [{ uid: 'title', displayName: 'Title', type: 'text', required: true }],
  })],
  [/^edit the project settings$/, (w, a) => w.send(a, 'PATCH', w.projectPath(), { description: 'Updated' })],
  [/^create a delivery token$/, (w, a) => w.send(a, 'POST', w.projectPath('/tokens'), { name: 'Website', environment: 'production' })],
  [/^view the audit log$/, (w, a) => w.send(a, 'GET', w.projectPath('/audit'))],
  [/^change what a role may do$/, async (w, a) => {
    const page = await freshRoles(w);
    return w.send(a, 'PUT', w.projectPath('/roles/subscriber'), { permissions: page.roles.find(r => r.role === 'subscriber')!.effective, permissionsVersion: page.permissionsVersion });
  }],
  [/^delete the project$/, (w, a) => w.send(a, 'DELETE', w.projectPath(), { confirm: w.projectNamed().slug })],
];

When(/^"([^"]+)" attempts to (.+)$/, async function (this: OpenCMSWorld, actor: string, action: string) {
  for (const [pattern, run] of ACTIONS) {
    const match = action.match(pattern);
    if (match) {
      await run(this, actor, match);
      return;
    }
  }
  throw new Error(`Unknown action "${action}". Known: ${ACTIONS.map(([p]) => p.source).join(', ')}`);
});

// Submitted by one of the project's owners.
Given('the entry {string} is waiting for review', async function (this: OpenCMSWorld, title: string) {
  const { version } = await currentEntry(this, title);
  await this.must(await this.ownerOf(), 'POST', `${await entryPath(this, title)}/workflow`, { to: 'in_review', version });
});
