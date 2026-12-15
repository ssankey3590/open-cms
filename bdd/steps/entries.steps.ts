// Entries: creating, editing, finding, review and approval, history, translations and the
// project's languages, spreadsheets, bulk actions, and (through the code the browser runs) autosave and
// the document view.
import { Given, Then, When, type DataTable } from '@cucumber/cucumber';
import request, { type Response } from 'supertest';
import { ObjectId } from 'mongodb';
import {
  bulkSummary,
  bulkVerb,
  DEFAULT_PAGE,
  DEFAULT_THEME,
  defaultTemplate,
  renderHtml,
  resolveDocument,
  setValueAt,
  tableToSpreadsheet,
  targetAt,
  toUid,
  valueAt as entryValueAt,
  type BulkAction,
  type DocumentIR,
  type EntryValues,
  type FieldDef,
  type PathTarget,
  type PathCrumb,
  type PageSettings,
  type TemplateBlock,
  type WorkflowStage,
} from '@opencms/shared';
import { collections } from '../../server/src/db/mongo';
import { readSpreadsheet } from '../../server/src/services/spreadsheets';
import { Autosaver, type SaveStatus } from '../../client/src/utils/autosaver';
import { EntrySavers, hasConflict, hasUnsavedChanges, shownStatus, type SaveStatuses } from '../../client/src/utils/entrySavers';
import { beat } from './presence.steps';
import { stageKey, stageOrder } from './workflow.steps';
import { documentViewPage } from '../../client/src/utils/documentView';
import { spreadsheetRequest, type ExportSelection } from '../../client/src/utils/entryExport';
import { stepOfPath, stepPaths, type StepFields } from '../../client/src/utils/entrySteps';
import { pageOffset, pageRange } from '../../client/src/utils/paging';
import { emptyTrashQuestion, selectAllLabel } from '../../client/src/utils/trash';
import { passTime } from '../support/clock';
import { assert, expectSubset } from '../support/expect';
import { app, withCsrfToken, type OpenCMSWorld } from '../support/world';

const yes = (v: string | undefined) => /^(yes|true|y|x)$/i.test(v?.trim() ?? '');

function describeResponse(res: Response) {
  return `${res.status} ${JSON.stringify(res.body)}`;
}

// ── Entries ─────────────────────────────────────────────────────────────────────────

const entryPath = (world: OpenCMSWorld, title: string, sub = '') => world.projectPath(`/entries/${world.entryId(title)}${sub}`);

// The entry as it is now, read by one of the project's owners.
async function entryNow(world: OpenCMSWorld, title: string) {
  const owner = await world.ownerOf();
  const res = await request(app).get(world.interpolate(entryPath(world, title))).set('Cookie', await world.cookie(owner));
  assert.equal(res.status, 200, describeResponse(res));
  return res.body as { version: number; workflowStage: string; fields: EntryValues; translations: Record<string, EntryValues> };
}

function remember(world: OpenCMSWorld, res: Response) {
  if (res.status < 300 && res.body?.id && typeof res.body.title === 'string') world.entries.set(res.body.title, res.body.id);
}

When('{string} starts a(n) {string} entry with:', async function (this: OpenCMSWorld, actor: string, contentType: string, fields: string) {
  remember(this, await this.send(actor, 'POST', this.projectPath('/entries'), { contentType: toUid(contentType), fields: this.json(fields) }));
});

// A save based on an earlier version than the current one (someone else saved meanwhile).
When('{string} saves version {int} of the entry {string} with:', async function (this: OpenCMSWorld, actor: string, version: number, title: string, fields: string) {
  remember(this, await this.send(actor, 'PUT', entryPath(this, title), { fields: this.json(fields), version }));
});

// As the entry editor does: loads the entry, then says the person has it open
// (presence.steps.ts). The Then steps see the entry's response.
When('{string} opens the entry {string}', async function (this: OpenCMSWorld, actor: string, title: string) {
  const res = await this.send(actor, 'GET', entryPath(this, title));
  if (res.status !== 200) return;
  await beat(this, actor, title, false);
  this.response = res;
});

When('{string} deletes the entry {string}', async function (this: OpenCMSWorld, actor: string, title: string) {
  await this.send(actor, 'DELETE', entryPath(this, title));
});

Given('{string} has deleted the entry {string}', async function (this: OpenCMSWorld, actor: string, title: string) {
  await this.must(actor, 'DELETE', entryPath(this, title));
});

// ── The Trash ───────────────────────────────────────────────────────────────────────

const DAY = 24 * 60 * 60 * 1000;
type TrashItem = {
  id: string; title: string; contentType: { title: string }; deletedBy: { name: string | null }; purgeAt: string;
  canRestore: boolean; canDeleteForever: boolean;
};

When('{string} opens the Trash', async function (this: OpenCMSWorld, actor: string) {
  await this.send(actor, 'GET', this.projectPath('/trash'));
});

When('{string} restores the entry {string} from the Trash', async function (this: OpenCMSWorld, actor: string, title: string) {
  await this.send(actor, 'POST', entryPath(this, title, '/restore'));
});

When('{string} deletes the entry {string} forever', async function (this: OpenCMSWorld, actor: string, title: string) {
  await this.send(actor, 'DELETE', this.projectPath(`/trash/${this.entryId(title)}`));
});

When('{string} empties the Trash', async function (this: OpenCMSWorld, actor: string) {
  await this.send(actor, 'DELETE', this.projectPath('/trash'));
});

// | title | content type | deleted by | purged in |   newest first; any columns ("purged in": "30 days")
Then('the Trash lists:', function (this: OpenCMSWorld, table: DataTable) {
  const res = this.lastResponse();
  assert.equal(res.status, 200, describeResponse(res));
  const columns = table.raw()[0] ?? [];
  const actual = (res.body.items as TrashItem[]).map(item => {
    const days = Math.round((new Date(item.purgeAt).getTime() - Date.now()) / DAY);
    const all: Record<string, string> = {
      title: item.title, 'content type': item.contentType.title, 'deleted by': item.deletedBy.name ?? '',
      'purged in': `${days} ${days === 1 ? 'day' : 'days'}`,
    };
    return Object.fromEntries(columns.map(c => [c, all[c]]));
  });
  assert.deepStrictEqual(actual, table.hashes());
});

Then('the Trash is empty', function (this: OpenCMSWorld) {
  const res = this.lastResponse();
  assert.equal(res.status, 200, describeResponse(res));
  assert.deepStrictEqual(res.body.items, []);
});

// | person | restore | delete forever | empty the Trash |   (yes / no), as each sees it in the Trash
Then('in the Trash, people may do this with {string}:', async function (this: OpenCMSWorld, title: string, table: DataTable) {
  const id = this.entryId(title);
  for (const row of table.hashes()) {
    const res = await this.must(row.person!, 'GET', this.projectPath('/trash'));
    const item = (res.body.items as TrashItem[]).find(i => i.id === id);
    assert.ok(item, `${row.person} doesn't see "${title}" in the Trash: ${describeResponse(res)}`);
    const word = (b: boolean) => (b ? 'yes' : 'no');
    assert.deepStrictEqual(
      { person: row.person, restore: word(item.canRestore), 'delete forever': word(item.canDeleteForever), 'empty the Trash': word(res.body.canEmpty) },
      row,
    );
  }
});

// Not in the Trash, not openable, and its history is gone too.
Then('the entry {string} is gone for good', async function (this: OpenCMSWorld, title: string) {
  const id = this.entryId(title);
  const trash = await this.must(await this.ownerOf(), 'GET', this.projectPath('/trash'));
  assert.ok(!(trash.body.items as TrashItem[]).some(i => i.id === id), `"${title}" is still in the Trash`);
  const { entries, entryVersions } = collections();
  assert.equal(await entries.countDocuments({ _id: new ObjectId(id) }), 0, `"${title}" is still stored`);
  assert.equal(await entryVersions.countDocuments({ entryId: new ObjectId(id) }), 0, `"${title}"'s history is still stored`);
});

// Time passes (support/clock.ts): the Trash's purges and every queued job come that much nearer.
When('{int} day(s) go(es) by', async function (this: OpenCMSWorld, days: number) {
  await passTime(days * DAY);
});

// | field | error |   the field's path, as the form highlights it ("contacts.1.email")
Then('the entry is refused with these field errors:', function (this: OpenCMSWorld, table: DataTable) {
  const res = this.lastResponse();
  assert.equal(res.status, 400, describeResponse(res));
  assert.equal(res.body?.details?.code, 'invalid_entry', describeResponse(res));
  const expected = Object.fromEntries(table.hashes().map(r => [r.field!, r.error!]));
  assert.deepStrictEqual(res.body.details.errors, expected);
});

Then('the entry {string} has the values:', async function (this: OpenCMSWorld, title: string, fields: string) {
  expectSubset((await entryNow(this, title)).fields, this.json(fields));
});

Then('the entry {string} can no longer be found', async function (this: OpenCMSWorld, title: string) {
  const owner = await this.ownerOf();
  for (const sub of ['', '/versions']) {
    const res = await request(app).get(entryPath(this, title, sub)).set('Cookie', await this.cookie(owner));
    assert.equal(res.status, 404, `GET ${sub || 'entry'}: ${describeResponse(res)}`);
  }
});

// | edit | yes | … rows: edit, delete, publish, export (yes / no) and moves (the workflow
// buttons offered, separated by commas; empty for none).
Then('the entry\'s actions for them are:', function (this: OpenCMSWorld, table: DataTable) {
  const res = this.lastResponse();
  assert.equal(res.status, 200, describeResponse(res));
  const actions = res.body.actions as { canEdit: boolean; canDelete: boolean; canPublish: boolean; canExport: boolean; transitions: { label: string }[] };
  const expected = table.rowsHash();
  const actual: Record<string, string> = {
    edit: actions.canEdit ? 'yes' : 'no',
    delete: actions.canDelete ? 'yes' : 'no',
    publish: actions.canPublish ? 'yes' : 'no',
    export: actions.canExport ? 'yes' : 'no',
    moves: actions.transitions.map(t => t.label).join(', '),
  };
  assert.deepStrictEqual(Object.fromEntries(Object.keys(expected).map(k => [k, actual[k]])), expected);
});

// ── What the Trash's buttons say (client/src/utils/trash.ts) ────────────────────────

When('the Trash shows {int} of its {int} entries', function (this: OpenCMSWorld, shown: number, total: number) {
  this.vars.set('trash counts', { shown, total });
});

const trashCounts = (world: OpenCMSWorld) => world.vars.get('trash counts') as { shown: number; total: number };

Then('Empty trash asks {string}', function (this: OpenCMSWorld, question: string) {
  assert.equal(emptyTrashQuestion(trashCounts(this).total), question);
});

Then('the header box reads {string}', function (this: OpenCMSWorld, label: string) {
  const { shown, total } = trashCounts(this);
  assert.equal(selectAllLabel(shown, total), label);
});

// ── Content type changes made while entries exist ───────────────────────────────────

async function changeContentType(world: OpenCMSWorld, title: string, change: (schema: FieldDef[]) => FieldDef[]) {
  const owner = await world.ownerOf();
  const path = world.projectPath(`/content-types/${toUid(title)}`);
  const ct = (await world.must(owner, 'GET', path)).body as { title: string; description: string; titleField: string; schema: FieldDef[]; version: number };
  await world.must(owner, 'PUT', path, {
    title: ct.title, description: ct.description, titleField: ct.titleField, schema: change(ct.schema),
    version: ct.version, acknowledgeBreakingChanges: true,
  });
}

// The field's definition is remembered, so it can come back.
Given('the {string} content type has dropped its {string} field', async function (this: OpenCMSWorld, title: string, uid: string) {
  await changeContentType(this, title, schema => {
    const field = schema.find(f => f.uid === uid);
    if (!field) throw new Error(`"${title}" has no field "${uid}"`);
    this.vars.set(`dropped field ${uid}`, JSON.stringify(field));
    return schema.filter(f => f.uid !== uid);
  });
});

Given('the {string} content type has got its {string} field back', async function (this: OpenCMSWorld, title: string, uid: string) {
  const field = JSON.parse(String(this.vars.get(`dropped field ${uid}`))) as FieldDef;
  await changeContentType(this, title, schema => [...schema, field]);
});

Given('the {string} content type now requires a text field {string}', async function (this: OpenCMSWorld, title: string, name: string) {
  await changeContentType(this, title, schema => [...schema, { uid: toUid(name), displayName: name, type: 'text', required: true }]);
});

// ── Finding entries ─────────────────────────────────────────────────────────────────

const STAGE_NAME: Record<string, string> = { draft: 'Draft', in_review: 'In review', approved: 'Approved' };

When('{string} lists the entries', async function (this: OpenCMSWorld, actor: string) {
  await this.send(actor, 'GET', this.projectPath('/entries'));
});

// | content type | Brief, Note |  | stage | in review |  | only mine | yes |  | search | plan |
// | page size | 10 |  | starting at | 10 |   (the list's filters and paging, in its words)
When('{string} lists the entries with the filters:', async function (this: OpenCMSWorld, actor: string, table: DataTable) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(table.rowsHash())) {
    switch (key.trim().toLowerCase()) {
      case 'content type': query.set('contentType', value.split(',').map(t => toUid(t.trim())).join(',')); break;
      case 'stage': query.set('stage', await stageKey(this, value)); break;
      case 'only mine': query.set('mine', yes(value) ? 'true' : 'false'); break;
      case 'search': query.set('q', value); break;
      case 'page size': query.set('limit', value); break;
      case 'starting at': query.set('offset', value); break;
      default: throw new Error(`Unknown filter "${key}" (content type, stage, only mine, search, page size, starting at)`);
    }
  }
  await this.send(actor, 'GET', `${this.projectPath('/entries')}?${query.toString()}`);
});

// | title | content type | stage | created by | can edit | found in | excerpt |   (title and any of the others;
// "found in" and "excerpt" say where a search found the entry when not in its title)
Then('the entries listed are:', function (this: OpenCMSWorld, table: DataTable) {
  const res = this.lastResponse();
  assert.equal(res.status, 200, describeResponse(res));
  type Item = {
    title: string; contentType: { title: string }; workflowStage: string; createdBy: { name: string }; canEdit: boolean;
    match?: { field: string; text: string };
  };
  const rows = table.hashes();
  const actual = (res.body.items as Item[]).map((item, i) => {
    const columns: Record<string, string> = {
      title: item.title,
      'content type': item.contentType.title,
      stage: STAGE_NAME[item.workflowStage] ?? item.workflowStage,
      'created by': item.createdBy.name,
      'can edit': item.canEdit ? 'yes' : 'no',
      'found in': item.match?.field ?? '',
      excerpt: item.match?.text ?? '',
    };
    return Object.fromEntries(Object.keys(rows[i] ?? rows[0] ?? { title: '' }).map(k => [k, columns[k]]));
  });
  assert.deepStrictEqual(actual, rows);
});

Then('the list counts {int} entries in all', function (this: OpenCMSWorld, total: number) {
  const res = this.lastResponse();
  assert.equal(res.body?.total, total, describeResponse(res));
});

Then('the list shows {int} entries', function (this: OpenCMSWorld, count: number) {
  const res = this.lastResponse();
  assert.equal(res.status, 200, describeResponse(res));
  assert.equal((res.body.items as unknown[]).length, count);
});

// Titled "<content type> 1", "<content type> 2"…, created one after the other.
Given('{string} has created {int} {string} entries', async function (this: OpenCMSWorld, actor: string, count: number, contentType: string) {
  for (let i = 1; i <= count; i++) {
    remember(this, await this.must(actor, 'POST', this.projectPath('/entries'), { contentType: toUid(contentType), fields: { title: `${contentType} ${i}` } }));
  }
});

// Many entries at once, written straight to the database (titled "<content type> extra <n>",
// created by one of the project's owners).
Given('the project has {int} more {string} entries', async function (this: OpenCMSWorld, count: number, contentType: string) {
  const owner = this.user(await this.ownerOf());
  const project = this.projectNamed();
  const ct = await collections().contentTypes.findOne({ projectId: project._id, uid: toUid(contentType) });
  if (!ct) throw new Error(`The project has no content type "${contentType}"`);
  const now = Date.now();
  await collections().entries.insertMany(Array.from({ length: count }, (_, i) => {
    const at = new Date(now - (i + 1) * 1000);
    return {
      _id: new ObjectId(), projectId: project._id, contentTypeUid: ct.uid, contentTypeVersion: ct.version,
      title: `${contentType} extra ${i + 1}`, fields: { [ct.titleField]: `${contentType} extra ${i + 1}` }, assetIds: [],
      version: 1, workflowStage: 'draft' as const, createdBy: owner._id, updatedBy: owner._id, createdAt: at, updatedAt: at,
    };
  }));
});

// ── Review and approval ─────────────────────────────────────────────────────────────

// Moved there by one of the project's owners. Stages: "draft", "in review", "approved".
Given('the entry {string} has reached the {string} stage', async function (this: OpenCMSWorld, title: string, to: string) {
  const owner = await this.ownerOf();
  const target = await stageKey(this, to);
  const order = await stageOrder(this);
  const { workflowStage } = await entryNow(this, title);
  for (const next of order.slice(order.indexOf(workflowStage) + 1, order.indexOf(target) + 1)) {
    await this.must(owner, 'POST', entryPath(this, title, '/workflow'), { to: next, version: (await entryNow(this, title)).version });
  }
  assert.equal((await entryNow(this, title)).workflowStage, target);
});

When('{string} moves the entry {string} to {string} with the comment {string}', async function (this: OpenCMSWorld, actor: string, title: string, to: string, comment: string) {
  const { version } = await entryNow(this, title);
  await this.send(actor, 'POST', entryPath(this, title, '/workflow'), { to: await stageKey(this, to), version, comment });
});

When('{string} moves version {int} of the entry {string} to {string}', async function (this: OpenCMSWorld, actor: string, version: number, title: string, to: string) {
  await this.send(actor, 'POST', entryPath(this, title, '/workflow'), { to: await stageKey(this, to), version });
});

Then('the entry {string} has the stage {string}', async function (this: OpenCMSWorld, title: string, expected: string) {
  assert.equal((await entryNow(this, title)).workflowStage, await stageKey(this, expected));
});

// "allowed" (it succeeds) or "refused" (403: their role doesn't allow it).
Then('the move is {word}', function (this: OpenCMSWorld, outcome: string) {
  const res = this.lastResponse();
  if (outcome === 'allowed') assert.ok(res.status < 300, `Expected the move to succeed, got ${describeResponse(res)}`);
  else if (outcome === 'refused') assert.equal(res.status, 403, describeResponse(res));
  else throw new Error(`Unknown outcome "${outcome}" (allowed or refused)`);
});

// ── Audit log ───────────────────────────────────────────────────────────────────────

interface AuditRecord { action: string; target?: { type: string; id: string }; actor: { name: string } | null; details: Record<string, unknown> }

async function auditOfEntry(world: OpenCMSWorld, title: string): Promise<AuditRecord[]> {
  const res = await world.must(await world.ownerOf(), 'GET', world.projectPath('/audit?limit=200'));
  const id = world.entryId(title);
  return (res.body as AuditRecord[]).filter(r => r.target?.type === 'entry' && r.target.id === id);
}

const sorted = <T>(rows: T[]) => [...rows].map(r => JSON.stringify(r)).sort();

// | action |   in any order (records made in the same instant have no order)
Then('the audit log lists these actions on the entry {string}:', async function (this: OpenCMSWorld, title: string, table: DataTable) {
  const actual = (await auditOfEntry(this, title)).map(r => ({ action: r.action }));
  assert.deepStrictEqual(sorted(actual), sorted(table.hashes().map(r => ({ action: r.action! }))));
});

// | from | to | by | comment | by editing |   in any order
Then('the audit log records these stage changes of the entry {string}:', async function (this: OpenCMSWorld, title: string, table: DataTable) {
  const records = (await auditOfEntry(this, title)).filter(r => r.action === 'entry.workflow_changed');
  const columns = table.raw()[0] ?? [];
  const actual = records.map(r => {
    const all: Record<string, string> = {
      from: String(r.details.fromName ?? STAGE_NAME[String(r.details.from)] ?? ''), to: String(r.details.toName ?? STAGE_NAME[String(r.details.to)] ?? ''),
      by: r.actor?.name ?? '', comment: String(r.details.comment ?? ''), 'by editing': r.details.byEdit ? 'yes' : 'no',
    };
    return Object.fromEntries(columns.map(c => [c, all[c]]));
  });
  assert.deepStrictEqual(sorted(actual), sorted(table.hashes()));
});

// ── History ─────────────────────────────────────────────────────────────────────────

// Time passes for the history: the entries' latest snapshots are made that much older.
Given('{int} minutes go by before the next save', async function (this: OpenCMSWorld, minutes: number) {
  const versions = collections().entryVersions;
  const project = this.projectNamed();
  for (const v of await versions.find({ projectId: project._id }).toArray()) {
    await versions.updateOne({ _id: v._id }, { $set: { createdAt: new Date(v.createdAt.getTime() - minutes * 60_000) } });
  }
});

const CHANGE: Record<string, string> = { created: 'created', updated: 'saved', workflow: 'stage changed', restored: 'restored', moved: 'field moved', restored_from_trash: 'restored from Trash' };

// | version | change | title | by | stage | restored from | comment |   newest first; any columns
// (change: created, saved, stage changed, restored).
Then('the history of the entry {string} is:', async function (this: OpenCMSWorld, title: string, table: DataTable) {
  const res = await this.must(await this.ownerOf(), 'GET', entryPath(this, title, '/versions'));
  type Version = { version: number; reason: string; title: string; workflowStage: string; createdBy: { name: string }; restoredFrom?: number; comment?: string };
  const columns = table.raw()[0] ?? [];
  const actual = (res.body as Version[]).map(v => {
    const all: Record<string, string> = {
      version: String(v.version), change: CHANGE[v.reason] ?? v.reason, title: v.title, by: v.createdBy.name,
      stage: STAGE_NAME[v.workflowStage] ?? v.workflowStage, 'restored from': v.restoredFrom === undefined ? '' : String(v.restoredFrom),
      comment: v.comment ?? '',
    };
    return Object.fromEntries(columns.map(c => [c, all[c]]));
  });
  assert.deepStrictEqual(actual, table.hashes());
});

Then('the history of the entry {string} holds {int} version(s)', async function (this: OpenCMSWorld, title: string, count: number) {
  const res = await this.must(await this.ownerOf(), 'GET', entryPath(this, title, '/versions'));
  assert.equal((res.body as unknown[]).length, count, JSON.stringify(res.body));
});

When('{string} views version {int} of the entry {string}', async function (this: OpenCMSWorld, actor: string, version: number, title: string) {
  await this.send(actor, 'GET', entryPath(this, title, `/versions/${version}`));
});

When('{string} compares version {int} of the entry {string} with the current one', async function (this: OpenCMSWorld, actor: string, version: number, title: string) {
  await this.send(actor, 'GET', entryPath(this, title, `/versions/compare?from=${version}`));
});

When('{string} compares version {int} of the entry {string} with version {int}', async function (this: OpenCMSWorld, actor: string, from: number, title: string, to: number) {
  await this.send(actor, 'GET', entryPath(this, title, `/versions/compare?from=${from}&to=${to}`));
});

// | field | change | before | after |   the changes in the last comparison, in order (field: its label).
Then('the comparison shows:', function (this: OpenCMSWorld, table: DataTable) {
  const res = this.lastResponse();
  assert.equal(res.status, 200, describeResponse(res));
  type Change = { label: string; kind: string; before: string; after: string };
  const actual = (res.body.changes as Change[]).map(c => ({ field: c.label, change: c.kind, before: c.before, after: c.after }));
  assert.deepStrictEqual(actual, table.hashes());
});

Then('the comparison shows no changes', function (this: OpenCMSWorld) {
  const res = this.lastResponse();
  assert.deepStrictEqual(res.body.changes, [], describeResponse(res));
});

// As the history panel does: the old version's values, saved over the current version.
When('{string} restores version {int} of the entry {string}', async function (this: OpenCMSWorld, actor: string, version: number, title: string) {
  const old = await this.must(actor, 'GET', entryPath(this, title, `/versions/${version}`));
  const { version: current } = await entryNow(this, title);
  remember(this, await this.send(actor, 'PUT', entryPath(this, title), { fields: old.body.fields, version: current, restoredFrom: version }));
});

// ── Languages ───────────────────────────────────────────────────────────────────────

function localesFrom(table: DataTable) {
  return table.hashes().map(r => ({ code: r.code!, name: r.name!, ...(r.fallback?.trim() && { fallback: r.fallback.trim() }) }));
}

// | code | name | fallback |   set by one of the project's owners
Given('the project\'s languages are set to:', async function (this: OpenCMSWorld, table: DataTable) {
  await this.must(await this.ownerOf(), 'PUT', this.projectPath('/locales'), { locales: localesFrom(table) });
});

When('{string} sets the project\'s languages to:', async function (this: OpenCMSWorld, actor: string, table: DataTable) {
  await this.send(actor, 'PUT', this.projectPath('/locales'), { locales: localesFrom(table) });
});

// | code | name | fallback |   as the project's settings show them
Then('the project\'s languages are:', async function (this: OpenCMSWorld, table: DataTable) {
  const res = await this.must(await this.ownerOf(), 'GET', this.projectPath());
  assert.deepStrictEqual(res.body.locales, localesFrom(table));
});

Then('the project\'s default language is {string}', async function (this: OpenCMSWorld, code: string) {
  const res = await this.must(await this.ownerOf(), 'GET', this.projectPath());
  assert.equal(res.body.defaultLocale, code);
});

// ── Translations ────────────────────────────────────────────────────────────────────

When('{string} saves the {string} translation of the entry {string} with:', async function (this: OpenCMSWorld, actor: string, locale: string, title: string, fields: string) {
  const { version } = await entryNow(this, title);
  await this.send(actor, 'PUT', entryPath(this, title, `/translations/${locale}`), { fields: this.json(fields), version });
});

When('{string} saves the {string} translation of version {int} of the entry {string} with:', async function (this: OpenCMSWorld, actor: string, locale: string, version: number, title: string, fields: string) {
  await this.send(actor, 'PUT', entryPath(this, title, `/translations/${locale}`), { fields: this.json(fields), version });
});

Given('the entry {string} has been translated to {string}:', async function (this: OpenCMSWorld, title: string, locale: string, fields: string) {
  const { version } = await entryNow(this, title);
  await this.must(await this.ownerOf(), 'PUT', entryPath(this, title, `/translations/${locale}`), { fields: this.json(fields), version });
});

When('{string} removes the {string} translation of the entry {string}', async function (this: OpenCMSWorld, actor: string, locale: string, title: string) {
  const { version } = await entryNow(this, title);
  await this.send(actor, 'DELETE', entryPath(this, title, `/translations/${locale}?version=${version}`));
});

// Exactly these values (nothing else is kept in the translation).
Then('the entry {string} has the {string} translation:', async function (this: OpenCMSWorld, title: string, locale: string, fields: string) {
  assert.deepStrictEqual((await entryNow(this, title)).translations[locale], this.json(fields));
});

Then('the entry {string} has no {string} translation', async function (this: OpenCMSWorld, title: string, locale: string) {
  assert.ok(!((await entryNow(this, title)).translations ?? {})[locale], `The entry still has a "${locale}" translation`);
});

Then('the entry {string} has no translations', async function (this: OpenCMSWorld, title: string) {
  assert.deepStrictEqual((await entryNow(this, title)).translations, {});
});

// ── Spreadsheets ────────────────────────────────────────────────────────────────────

// The file as bytes (JSON errors as JSON), kept as the last response.
async function exportEntries(world: OpenCMSWorld, actor: string, body: Record<string, unknown>) {
  const res = await request(app).post(world.projectPath('/entries/spreadsheet')).set('Cookie', await world.cookie(actor)).use(withCsrfToken).send(body)
    .buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => {
        const data = Buffer.concat(chunks);
        cb(null, String(r.headers['content-type'] ?? '').includes('json') ? JSON.parse(data.toString('utf8')) : data);
      });
    });
  world.response = res;
}

When('{string} exports the {string} entries to a spreadsheet', async function (this: OpenCMSWorld, actor: string, contentType: string) {
  await exportEntries(this, actor, { contentType: toUid(contentType) });
});

// What the entries list's "Export all…" sends (client/src/utils/entryExport.ts), with the
// list filtered by a stage as the list names it.
When('{string} filters the entries list by the stage {string} and exports all the {string} entries', async function (this: OpenCMSWorld, actor: string, stageName: string, contentType: string) {
  const { workflow } = (await this.must(actor, 'GET', this.projectPath('/workflow'))).body as { workflow: { stage: WorkflowStage; name: string }[] };
  const stage = workflow.find(s => s.name === stageName);
  assert.ok(stage, `No stage "${stageName}" in the list's Stage filter`);
  const uid = toUid(contentType);
  const selection: ExportSelection = { kind: 'all', contentTypes: [{ uid, title: contentType }], contentType: uid, filters: { stage: stage.stage, stageName: stage.name } };
  await exportEntries(this, actor, spreadsheetRequest(selection, uid, { columns: ['title'], format: 'xlsx' }));
});

// Options as the API takes them: entryIds, columns, format, locale, stage, mine, q.
When('{string} exports the {string} entries to a spreadsheet with:', async function (this: OpenCMSWorld, actor: string, contentType: string, options: string) {
  await exportEntries(this, actor, { contentType: toUid(contentType), ...this.json<object>(options) });
});

function spreadsheetRows(world: OpenCMSWorld): string[][] {
  const res = world.lastResponse();
  assert.equal(res.status, 200, `Expected the file, got ${res.status} ${JSON.stringify(res.body)}`);
  const csv = String(res.headers['content-disposition'] ?? '').includes('.csv');
  return readSpreadsheet(res.body as Buffer, csv ? 'entries.csv' : 'entries.xlsx')[0]!.rows;
}

const trimRow = (row: string[]) => {
  const out = [...row];
  while (out.length && out[out.length - 1] === '') out.pop();
  return out;
};

// The first row is the headings. Cells take {entry:Title} and \n for a line break.
Then('the spreadsheet\'s rows are:', function (this: OpenCMSWorld, table: DataTable) {
  const expected = table.raw().map(row => trimRow(row.map(c => this.interpolate(c))));
  assert.deepStrictEqual(spreadsheetRows(this).map(trimRow), expected);
});

const FILE_TYPES: Record<string, string> = { 'excel workbook': 'spreadsheetml', 'csv file': 'text/csv' };

// "Excel workbook" or "CSV file"
Then('the file is a(n) {string} named {string}', function (this: OpenCMSWorld, kind: string, filename: string) {
  const res = this.lastResponse();
  assert.equal(res.status, 200, `Expected the file, got ${res.status} ${JSON.stringify(res.body)}`);
  const type = FILE_TYPES[kind.toLowerCase()];
  if (!type) throw new Error(`Unknown kind of file "${kind}" (Excel workbook or CSV file)`);
  assert.ok(String(res.headers['content-type']).includes(type), `Content-Type is ${res.headers['content-type']}`);
  assert.ok(String(res.headers['content-disposition']).includes(`filename="${filename}"`), `Content-Disposition is ${res.headers['content-disposition']}`);
});

Then('the spreadsheet holds {int} entries', function (this: OpenCMSWorld, count: number) {
  assert.equal(spreadsheetRows(this).length, count + 1);
  assert.equal(this.lastResponse().headers['x-entry-count'], String(count));
});

When('{string} asks which columns {string} entries can be exported with', async function (this: OpenCMSWorld, actor: string, contentType: string) {
  await this.send(actor, 'GET', `${this.projectPath('/entries/spreadsheet-columns')}?contentType=${toUid(contentType)}`);
});

// | column | heading |   in order
Then('the columns offered are:', function (this: OpenCMSWorld, table: DataTable) {
  const res = this.lastResponse();
  assert.equal(res.status, 200, describeResponse(res));
  const actual = (res.body.columns as { key: string; label: string }[]).map(c => ({ column: c.key, heading: c.label }));
  assert.deepStrictEqual(actual, table.hashes());
});

// ── Importing entries ───────────────────────────────────────────────────────────────

// First row: the headings. Cells take {entry:Title} and \n for a line break. Written as CSV
// by the app's own spreadsheet writer, as the export makes it.
Given('a spreadsheet {string}:', function (this: OpenCMSWorld, name: string, table: DataTable) {
  const [header = [], ...rows] = table.raw().map(row => row.map(c => this.interpolate(c).replace(/\\n/g, '\n')));
  this.vars.set(`file:${name}`, Buffer.from(tableToSpreadsheet({ header, rows }, 'csv', 'Sheet')));
});

interface ImportPreviewRow { row: number; action: string; title: string; problems: { column: string | null; message: string }[] }

async function sendImport(world: OpenCMSWorld, actor: string, name: string, contentType: string, path: string, query: Record<string, string>) {
  const data = world.vars.get(`file:${name}`);
  if (!Buffer.isBuffer(data)) throw new Error(`No file called "${name}" in this scenario`);
  const qs = new URLSearchParams({ contentType: toUid(contentType), ...query });
  await world.send(actor, 'POST', `${world.projectPath(`/entries/${path}`)}?${qs}`, undefined, {
    headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(name) },
    raw: data,
  });
  const res = world.lastResponse();
  // Entries the import made can be named in later steps.
  for (const r of (res.status === 200 && Array.isArray(res.body?.rows) ? res.body.rows : []) as { id?: string; title?: string }[]) {
    if (r.id && r.title) world.entries.set(r.title, r.id);
  }
}

When('{string} previews importing {string} as {string} entries', async function (this: OpenCMSWorld, actor: string, name: string, contentType: string) {
  await sendImport(this, actor, name, contentType, 'import/preview', {});
});

When('{string} previews importing {string} as {string} entries, updating existing ones', async function (this: OpenCMSWorld, actor: string, name: string, contentType: string) {
  await sendImport(this, actor, name, contentType, 'import/preview', { update: 'true' });
});

When('{string} imports {string} as {string} entries', async function (this: OpenCMSWorld, actor: string, name: string, contentType: string) {
  await sendImport(this, actor, name, contentType, 'import', {});
});

When('{string} imports {string} as {string} entries, updating existing ones', async function (this: OpenCMSWorld, actor: string, name: string, contentType: string) {
  await sendImport(this, actor, name, contentType, 'import', { update: 'true' });
});

When('{string} imports {string} as {string} entries, skipping rows with problems', async function (this: OpenCMSWorld, actor: string, name: string, contentType: string) {
  await sendImport(this, actor, name, contentType, 'import', { skipProblems: 'true' });
});

// | row | action | title | problems |   problems as "Heading: message", separated by "; "
Then('the import preview\'s rows are:', function (this: OpenCMSWorld, table: DataTable) {
  const res = this.lastResponse();
  assert.equal(res.status, 200, describeResponse(res));
  const actual = (res.body.rows as ImportPreviewRow[]).map(r => ({
    row: String(r.row), action: r.action, title: r.title,
    problems: r.problems.map(p => p.column ? `${p.column}: ${p.message}` : p.message).join('; '),
  }));
  assert.deepStrictEqual(actual, table.hashes().map(r => ({ row: r.row!, action: r.action!, title: r.title!, problems: r.problems!.trim() })));
});

// | heading | reason |   unknown, read_only or duplicate
Then('the import preview leaves out the columns:', function (this: OpenCMSWorld, table: DataTable) {
  const res = this.lastResponse();
  assert.equal(res.status, 200, describeResponse(res));
  const actual = (res.body.columns as { heading: string; ignored?: string }[]).filter(c => c.ignored).map(c => ({ heading: c.heading, reason: c.ignored! }));
  assert.deepStrictEqual(actual, table.hashes());
});

Then('the import made {int} entry/entries and updated {int}', function (this: OpenCMSWorld, created: number, updated: number) {
  const res = this.lastResponse();
  assert.equal(res.status, 200, describeResponse(res));
  assert.equal(res.body.created, created, describeResponse(res));
  assert.equal(res.body.updated, updated, describeResponse(res));
});

// ── Autosave (client/src/utils/autosaver.ts, with real timers) ──────────────────────

interface PendingSave { value: string; resolve: () => void; reject: (e: unknown) => void; settled: boolean }

interface AutosaveState {
  saver: Autosaver<string>;
  translation?: Autosaver<string>;   // a translation open in the editor, with its own saver
  savers: EntrySavers;               // both, as the editor holds them
  saves: PendingSave[];
  statuses: SaveStatus[];
  holdBack?: string;
  flushed?: Promise<boolean>;
}

const CONFLICT = new Error('stale_version');

function autosave(world: OpenCMSWorld): AutosaveState {
  const state = world.vars.get('autosaver') as AutosaveState | undefined;
  if (!state) throw new Error('No autosaver in this scenario: start with "Given an autosaver…"');
  return state;
}

// Until `check` passes (timers here are real), or fails after three seconds.
async function eventually(check: () => boolean, what: string) {
  const until = Date.now() + 3000;
  while (!check()) {
    if (Date.now() > until) throw new Error(`Timed out waiting until ${what}`);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

// Lets the saver react to a save finishing (promise callbacks only).
const settle = () => new Promise(resolve => setImmediate(resolve));

// A saver like the editor's, whose saves wait in `state.saves` until a step settles them.
function makeSaver(state: AutosaveState, initial: string, delayMs: number) {
  return new Autosaver<string>(initial, {
    delayMs,
    save: value => new Promise<void>((resolve, reject) => {
      state.saves.push({ value, resolve, reject, settled: false });
    }),
    canSave: value => !(state.holdBack && value.includes(state.holdBack)),
    isConflict: err => err === CONFLICT,
    onStatus: status => state.statuses.push(status),
  });
}

Given('an autosaver holding {string} that saves {int} ms after the last change', function (this: OpenCMSWorld, initial: string, delayMs: number) {
  const state = { saves: [], statuses: [], savers: new EntrySavers() } as unknown as AutosaveState;
  state.saver = makeSaver(state, initial, delayMs);
  state.savers.main = state.saver;
  this.vars.set('autosaver', state);
  this.vars.set('autosaveDelay', delayMs);
  // Clears a pending timer, so nothing runs after the scenario.
  this.onCleanup(() => state.saver.reset(initial));
});

// The editor switched to another language: its translation saves on its own, with the same pause.
Given('a translation holding {string} is open', function (this: OpenCMSWorld, initial: string) {
  const state = autosave(this);
  const translation = makeSaver(state, initial, this.vars.get('autosaveDelay') as number);
  state.translation = translation;
  state.savers.translation = translation;
  this.onCleanup(() => translation.reset(initial));
});

When('the translation changes to {string}', function (this: OpenCMSWorld, value: string) {
  const { translation } = autosave(this);
  if (!translation) throw new Error('No translation is open: start with "Given a translation holding … is open"');
  translation.update(value);
});

// The statuses the editor holds: the entry's, and the open translation's (null: none open).
function statuses(world: OpenCMSWorld): SaveStatuses {
  const { saver, translation } = autosave(world);
  return { main: saver.status, translation: translation?.status ?? null };
}

// The status line's Try again.
When('the editor tries again', function (this: OpenCMSWorld) {
  const state = autosave(this);
  void state.savers.retry(!!state.translation);
});

// The browser's "Leave site?" question (beforeunload).
Then('leaving the page asks first', function (this: OpenCMSWorld) {
  assert.equal(hasUnsavedChanges(statuses(this)), true);
});

Then('leaving the page doesn\'t ask first', function (this: OpenCMSWorld) {
  assert.equal(hasUnsavedChanges(statuses(this)), false);
});

// The notice with "Load their version", which also stops the form being changed.
Then('the editor offers to load their version', function (this: OpenCMSWorld) {
  assert.equal(hasConflict(statuses(this)), true);
});

// As when the form's own checks find a value invalid.
Given('values containing {string} fail the form\'s checks', function (this: OpenCMSWorld, text: string) {
  autosave(this).holdBack = text;
});

When('the value changes to {string}', function (this: OpenCMSWorld, value: string) {
  autosave(this).saver.update(value);
});

When('{int} milliseconds go by', async function (this: OpenCMSWorld, ms: number) {
  await new Promise(resolve => setTimeout(resolve, ms));
});

Then('nothing has been saved', function (this: OpenCMSWorld) {
  assert.deepStrictEqual(autosave(this).saves.map(s => s.value), []);
});

Then('{string} is being saved', async function (this: OpenCMSWorld, value: string) {
  const state = autosave(this);
  await eventually(() => state.saves.some(s => s.value === value && !s.settled), `"${value}" is being saved`);
});

// Every save sent so far, in order, separated by commas.
Then('the saves sent are {string}', function (this: OpenCMSWorld, values: string) {
  assert.deepStrictEqual(autosave(this).saves.map(s => s.value), values.split(',').map(v => v.trim()));
});

function inFlight(world: OpenCMSWorld): PendingSave {
  const save = autosave(world).saves.find(s => !s.settled);
  if (!save) throw new Error('No save is in progress');
  save.settled = true;
  return save;
}

When('the save succeeds', async function (this: OpenCMSWorld) {
  inFlight(this).resolve();
  await settle();
});

When('the save fails because someone else saved the entry first', async function (this: OpenCMSWorld) {
  inFlight(this).reject(CONFLICT);
  await settle();
});

When('the save fails because the connection dropped', async function (this: OpenCMSWorld) {
  inFlight(this).reject(new Error('Failed to fetch'));
  await settle();
});

// As the editor does before leaving the entry or moving it to another stage.
When('the editor asks for everything to be saved now', function (this: OpenCMSWorld) {
  autosave(this).flushed = autosave(this).savers.saveAll();
});

Then('saving everything now {word}', async function (this: OpenCMSWorld, outcome: string) {
  const flushed = autosave(this).flushed;
  if (!flushed) throw new Error('Nothing asked for everything to be saved');
  const ok = await flushed;
  if (outcome === 'succeeds') assert.equal(ok, true);
  else if (outcome === 'fails') assert.equal(ok, false);
  else throw new Error(`Unknown outcome "${outcome}" (succeeds or fails)`);
});

// "Load their version": the entry's current value replaces the form's.
When('their version {string} is loaded', function (this: OpenCMSWorld, value: string) {
  autosave(this).saver.reset(value);
});

// What the editor shows next to the entry's title (EntryEditorPage's STATUS_TEXT).
const STATUS_TEXT: Record<SaveStatus, string> = {
  saved: 'All changes saved',
  pending: 'Unsaved changes',
  saving: 'Saving…',
  invalid: 'Not saved: fix the highlighted fields',
  error: 'Couldn’t save',
  conflict: 'Not saved',
};

Then('the save status reads {string}', function (this: OpenCMSWorld, text: string) {
  assert.equal(STATUS_TEXT[shownStatus(statuses(this))], text);
});

// ── The document view (client/src/utils/documentView.ts: edit mode, or the print view) ──

interface DocumentView {
  schema: FieldDef[];
  values: EntryValues;
  layout?: TemplateBlock[];
  page?: PageSettings;
  ir?: DocumentIR;
  html?: string;
  print?: boolean;
  before?: string;   // the values before a change, as JSON
  changed?: EntryValues;
  target?: { target: PathTarget; crumbs: PathCrumb[] } | null;
  steps?: StepFields[];
  pagesField?: string;
  pageCount?: number;
}

function documentView(world: OpenCMSWorld): DocumentView {
  let view = world.vars.get('document view') as DocumentView | undefined;
  if (!view) {
    view = { schema: [], values: {} };
    world.vars.set('document view', view);
  }
  return view;
}

const docTemplate = (layout: TemplateBlock[], page = DEFAULT_PAGE) => ({ layout, theme: DEFAULT_THEME, page });

function show(world: OpenCMSWorld, layout: TemplateBlock[], page = DEFAULT_PAGE, print = false) {
  const view = documentView(world);
  view.layout = layout;
  view.page = page;
  view.print = print;
  ({ ir: view.ir, html: view.html } = documentViewPage({ layout, theme: DEFAULT_THEME, page }, view.schema, view.values, String(view.values.title ?? ''), {}, {}, { print }));
}

// A JSON array of field definitions.
Given('an entry for the document view with the fields:', function (this: OpenCMSWorld, schema: string) {
  documentView(this).schema = this.json<FieldDef[]>(schema);
});

Given('the entry\'s values in the document view are:', function (this: OpenCMSWorld, values: string) {
  documentView(this).values = this.json<EntryValues>(values);
});

// A JSON array of template blocks (the template format in skills/opencms/reference/).
When('the entry is shown in the document view with the template:', function (this: OpenCMSWorld, layout: string) {
  show(this, this.json<TemplateBlock[]>(layout));
});

When('the entry is shown in the document view with its default template', function (this: OpenCMSWorld) {
  const view = documentView(this);
  show(this, defaultTemplate('Plan', 'title', view.schema).layout);
});

// The page settings' footer: {{title}} and {{$page}} work.
When('the entry is shown in the document view with the footer {string} | {string} and the template:', function (this: OpenCMSWorld, left: string, right: string, layout: string) {
  show(this, this.json<TemplateBlock[]>(layout), { ...DEFAULT_PAGE, footer: { left, right } });
});

When('the entry is shown in the print view with the template:', function (this: OpenCMSWorld, layout: string) {
  show(this, this.json<TemplateBlock[]>(layout), DEFAULT_PAGE, true);
});

When('the entry is shown in the print view with the footer {string} | {string} and the template:', function (this: OpenCMSWorld, left: string, right: string, layout: string) {
  show(this, this.json<TemplateBlock[]>(layout), { ...DEFAULT_PAGE, footer: { left, right } }, true);
});

interface Mark { as: string; path: string; text: string }

const unescape = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, '\'').replace(/&amp;/g, '&');

// What can be clicked in the document view's HTML: elements carrying data-path.
function marks(html: string): Mark[] {
  const out: Mark[] = [];
  for (const m of html.matchAll(/<(\w+)(?: class="([^"]*)")? data-path="([^"]*)" tabindex="0">([^<]*)/g)) {
    const [, tag, cls = '', path, text] = m;
    const as = tag === 'span' ? (cls.includes('empty') ? 'empty field' : 'field')
      : cls.startsWith('slot') ? (cls.includes('add') ? 'add to list' : 'slot')
      : tag === 'tr' ? 'list item row'
      : tag!;
    out.push({ as, path: unescape(path!), text: unescape(text!) });
  }
  return out;
}

// | text | path | as |   every part that can be clicked, in order. as: field, empty field,
// slot (an empty field or hidden section), add to list, list item row (text left empty), table…
Then('the parts that can be clicked are:', function (this: OpenCMSWorld, table: DataTable) {
  const html = documentView(this).html;
  if (!html) throw new Error('The entry hasn\'t been shown in the document view');
  const actual = marks(html).map(m => ({ text: m.as === 'list item row' || m.as === 'table' ? '' : m.text, path: m.path, as: m.as }));
  assert.deepStrictEqual(actual, table.hashes());
});

// The text a reader sees: no markup, no styles.
const shownText = (html: string) => unescape(html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ''));

Then('the document view shows the text {string}', function (this: OpenCMSWorld, text: string) {
  assert.ok(shownText(documentView(this).html ?? '').includes(text), `The document view doesn't show "${text}"`);
});

Then('the document view doesn\'t show the text {string}', function (this: OpenCMSWorld, text: string) {
  assert.ok(!shownText(documentView(this).html ?? '').includes(text), `The document view shows "${text}"`);
});

Then('nothing in the document view can be clicked', function (this: OpenCMSWorld) {
  const html = documentView(this).html;
  if (!html) throw new Error('The entry hasn\'t been shown in the document view');
  assert.deepStrictEqual(marks(html), []);
  assert.doesNotMatch(html, /data-path|tabindex/);
});

// The pages' contents, without the sheets and their header and footer bands, are the
// exported HTML's body (whose page breaks the sheets stand for).
Then('the print view holds exactly what the export prints', function (this: OpenCMSWorld) {
  const view = documentView(this);
  if (!view.html || !view.print) throw new Error('The entry hasn\'t been shown in the print view');
  const body = (html: string) => html.split('<body>')[1]!.split('</body>')[0]!.replace(/\s*\n\s*/g, '');
  const exported = renderHtml(resolveDocument(docTemplate(view.layout!, view.page), view.schema, view.values, 'pdf', String(view.values.title ?? '')));
  const pages = body(view.html).replace(/<div class="sheet-(header|footer)">.*?<\/div>/g, '').replace(/<\/?section[^>]*>/g, '');
  assert.equal(pages, body(exported).replace(/<div class="page-break"><\/div>/g, ''));
});

Then('the document view\'s HTML contains {string} but not {string}', function (this: OpenCMSWorld, present: string, absent: string) {
  const html = documentView(this).html ?? '';
  assert.ok(html.includes(present), `Expected the HTML to contain ${present}`);
  assert.ok(!html.includes(absent), `Expected the HTML not to contain ${absent}`);
});

Then('the document view shows {int} page(s)', function (this: OpenCMSWorld, count: number) {
  assert.equal((documentView(this).html ?? '').match(/<section class="sheet"/g)?.length ?? 0, count);
});

Then('page {int}\'s footer reads {string} and {string}', function (this: OpenCMSWorld, page: number, left: string, right: string) {
  const sheet = (documentView(this).html ?? '').split('<section class="sheet"')[page];
  assert.ok(sheet, `There's no page ${page}`);
  assert.ok(sheet.includes(`<div class="sheet-footer"><span>${left}</span><span>${right}</span></div>`), `Page ${page}'s footer isn't "${left}" | "${right}"`);
});

// Exports resolve the same template without edit mode.
Then('exporting the same entry gives exactly what it gave before the document view existed', function (this: OpenCMSWorld) {
  const view = documentView(this);
  const title = String(view.values.title ?? '');
  const plain = resolveDocument(docTemplate(view.layout!), view.schema, view.values, 'pdf', title);
  const editOff = resolveDocument(docTemplate(view.layout!), view.schema, view.values, 'pdf', title, {}, {}, { edit: false });
  assert.deepStrictEqual(editOff, plain);
  assert.doesNotMatch(JSON.stringify(plain), /"(parts|source|slot|rowSources|cells)"/);
  const html = renderHtml(plain);
  assert.doesNotMatch(html, /data-path|class="slot|class="sheet/);
  // An edit mode IR rendered for export shows no marks either.
  assert.doesNotMatch(renderHtml(view.ir!), /data-path|class="slot|class="sheet/);
});

When('the part for {string} is opened in the panel', function (this: OpenCMSWorld, path: string) {
  const view = documentView(this);
  view.target = targetAt(view.schema, view.values, path);
});

// The trail at the top of the panel: "Contacts / Item 2 / Email".
Then('the panel shows the trail {string}', function (this: OpenCMSWorld, trail: string) {
  const target = documentView(this).target;
  assert.ok(target, 'Nothing opened in the panel');
  assert.equal(target.crumbs.map(c => c.label).join(' / '), trail);
});

// "the field <path>" or "the item <path>" (a list item with all its fields).
Then('the panel edits the {word} {string}', function (this: OpenCMSWorld, kind: string, path: string) {
  const target = documentView(this).target;
  assert.ok(target, 'Nothing opened in the panel');
  assert.deepStrictEqual({ kind: target.target.kind, path: target.target.path }, { kind, path });
});

Then('every part that can be clicked opens in the panel', function (this: OpenCMSWorld) {
  const view = documentView(this);
  if (!view.html) throw new Error('The entry hasn\'t been shown in the document view');
  const stuck = marks(view.html).map(m => m.path).filter(path => !targetAt(view.schema, view.values, path));
  assert.deepStrictEqual(stuck, [], 'These parts say they "aren\'t there any more" when clicked');
});

Then('nothing opens in the panel', function (this: OpenCMSWorld) {
  assert.equal(documentView(this).target, null);
});

// A value as text, or JSON.
When('{string} is changed to {string} in the panel', function (this: OpenCMSWorld, path: string, value: string) {
  const view = documentView(this);
  view.before = JSON.stringify(view.values);
  view.changed = setValueAt(view.values, path, value);
});

Then('the entry\'s value at {string} is now {string}', function (this: OpenCMSWorld, path: string, value: string) {
  const view = documentView(this);
  assert.equal(entryValueAt(view.changed ?? view.values, path), value);
});

Then('the entry\'s value at {string} is still {string}', function (this: OpenCMSWorld, path: string, value: string) {
  const view = documentView(this);
  assert.equal(entryValueAt(view.changed ?? view.values, path), value);
});

Then('the values from before the change are untouched', function (this: OpenCMSWorld) {
  const view = documentView(this);
  assert.equal(JSON.stringify(view.values), view.before);
});

// | step | fields |   fields: top-level uids, separated by commas
Given('the entry form has the steps:', function (this: OpenCMSWorld, table: DataTable) {
  documentView(this).steps = table.hashes().map(r => ({ fields: r.fields!.split(',').map(uid => ({ uid: uid.trim() })) }));
});

Given('its pages are in the field {string}, with {int} pages', function (this: OpenCMSWorld, uid: string, count: number) {
  const view = documentView(this);
  view.pagesField = uid;
  view.pageCount = count;
});

function viewName(index: number, steps: readonly StepFields[]): string {
  if (index < 0) return 'nowhere';
  return index < steps.length ? `step ${index + 1}` : `page ${index - steps.length + 1}`;
}

// "step 2", "page 1" (after the steps), or "nowhere"
Then('scrolling to {string} marks {string}', function (this: OpenCMSWorld, path: string, expected: string) {
  const view = documentView(this);
  const steps = view.steps ?? [];
  assert.equal(viewName(stepOfPath(path, steps, view.pagesField, view.pageCount ?? 0), steps), expected);
});

// The paths a step (or page) starts from, separated by commas; "nothing" for none.
Then('going to {string} jumps to {string}', function (this: OpenCMSWorld, name: string, paths: string) {
  const view = documentView(this);
  const steps = view.steps ?? [];
  const [kind, n] = name.split(' ');
  const index = kind === 'page' ? steps.length + Number(n) - 1 : Number(n) - 1;
  const actual = stepPaths(index, steps, view.pagesField);
  assert.deepStrictEqual(actual, paths === 'nothing' ? [] : paths.split(',').map(p => p.trim()));
});

// ── Bulk actions ────────────────────────────────────────────────────────────────────

interface BulkResult { id: string; title: string; ok: boolean; error?: { code: string; message: string } }

// The entries are named by title, separated by commas: "Alpha, Beta".
async function bulkAction(world: OpenCMSWorld, actor: string, titles: string, body: { action: BulkAction; environments?: string[]; at?: string; to?: string }, stageName?: string) {
  const entryIds = titles.split(',').map(t => world.entryId(t.trim()));
  await world.send(actor, 'POST', world.projectPath('/entries/bulk'), { ...body, entryIds });
  world.vars.set('bulk verb', bulkVerb(body.action, { to: body.to as WorkflowStage | undefined, scheduled: !!body.at, stageName }));
}

const environmentList = (s: string) => s.split(',').map(e => e.trim());

When('{string} selects the entries {string} and publishes them to {string}', async function (this: OpenCMSWorld, actor: string, titles: string, environments: string) {
  await bulkAction(this, actor, titles, { action: 'publish', environments: environmentList(environments) });
});

When('{string} selects the entries {string} and unpublishes them from {string}', async function (this: OpenCMSWorld, actor: string, titles: string, environments: string) {
  await bulkAction(this, actor, titles, { action: 'unpublish', environments: environmentList(environments) });
});

When('{string} selects the entries {string} and schedules publishing them to {string} in {int} hour(s)', async function (this: OpenCMSWorld, actor: string, titles: string, environments: string, hours: number) {
  const at = new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
  await bulkAction(this, actor, titles, { action: 'publish', environments: environmentList(environments), at });
});

When('{string} selects the entries {string} and submits them for review', async function (this: OpenCMSWorld, actor: string, titles: string) {
  await bulkAction(this, actor, titles, { action: 'workflow', to: 'in_review' });
});

When('{string} selects the entries {string} and approves them', async function (this: OpenCMSWorld, actor: string, titles: string) {
  await bulkAction(this, actor, titles, { action: 'workflow', to: 'approved' });
});

// A stage by name: "Legal review" (or "approved", "in review"…).
When('{string} selects the entries {string} and moves them to {string}', async function (this: OpenCMSWorld, actor: string, titles: string, stage: string) {
  await bulkAction(this, actor, titles, { action: 'workflow', to: await stageKey(this, stage) }, stage);
});

When('{string} selects the entries {string} and returns them to draft', async function (this: OpenCMSWorld, actor: string, titles: string) {
  await bulkAction(this, actor, titles, { action: 'workflow', to: 'draft' });
});

When('{string} selects the entries {string} and moves them to the Trash', async function (this: OpenCMSWorld, actor: string, titles: string) {
  await bulkAction(this, actor, titles, { action: 'trash' });
});

When('{string} selects the entries {string} in the Trash and restores them', async function (this: OpenCMSWorld, actor: string, titles: string) {
  await bulkAction(this, actor, titles, { action: 'restore' });
});

When('{string} selects the entries {string} in the Trash and deletes them forever', async function (this: OpenCMSWorld, actor: string, titles: string) {
  await bulkAction(this, actor, titles, { action: 'delete_forever' });
});

When('{string} moves {int} entries to the Trash at once', async function (this: OpenCMSWorld, actor: string, n: number) {
  const entryIds = Array.from({ length: n }, () => new ObjectId().toHexString());
  await this.send(actor, 'POST', this.projectPath('/entries/bulk'), { action: 'trash', entryIds });
});

function bulkResults(world: OpenCMSWorld): BulkResult[] {
  const res = world.lastResponse();
  assert.equal(res.status, 200, describeResponse(res));
  return res.body.results as BulkResult[];
}

// The line the results dialog shows: "12 published, 2 skipped".
Then('the bulk results say {string}', function (this: OpenCMSWorld, expected: string) {
  assert.equal(bulkSummary(bulkResults(this), String(this.vars.get('bulk verb'))), expected);
});

// | entry | done | reason |   in the order the entries were picked
Then('the bulk results are:', function (this: OpenCMSWorld, table: DataTable) {
  const titles = new Map([...this.entries].map(([title, id]) => [id, title]));
  assert.deepStrictEqual(
    bulkResults(this).map(r => ({ entry: titles.get(r.id) ?? r.title, done: r.ok ? 'yes' : 'no', reason: r.error?.message ?? '' })),
    table.hashes(),
  );
});

Then('the bulk result for {string} has the code {string}', function (this: OpenCMSWorld, title: string, code: string) {
  const result = bulkResults(this).find(r => r.id === this.entryId(title));
  assert.ok(result, `No result for "${title}"`);
  assert.equal(result.error?.code, code);
});

Then('the audit records {string} of the entries {string} say they were done in bulk', async function (this: OpenCMSWorld, action: string, titles: string) {
  for (const title of titles.split(',').map(t => t.trim())) {
    const records = (await auditOfEntry(this, title)).filter(r => r.action === action);
    assert.equal(records.length, 1, `"${title}" has ${records.length} "${action}" records`);
    assert.equal(records[0]!.details.bulk, true, `"${title}"'s "${action}" record doesn't say bulk`);
  }
});

// Each save a day after the one before, so none merges into the last version of the history.
Given('{string} has saved the entry {string} {int} times, a day apart', async function (this: OpenCMSWorld, actor: string, title: string, times: number) {
  for (let i = 1; i <= times; i++) {
    await passTime(DAY);
    const { body } = await this.must(actor, 'GET', this.projectPath(`/entries/${this.entryId(title)}`));
    await this.must(actor, 'PUT', this.projectPath(`/entries/${this.entryId(title)}`), { fields: { ...body.fields, title }, version: body.version });
  }
});

Then('the history of the entry {string} holds versions {int} to {int}', async function (this: OpenCMSWorld, title: string, from: number, to: number) {
  const res = await this.must(await this.ownerOf(), 'GET', entryPath(this, title, '/versions'));
  const versions = (res.body as { version: number }[]).map(v => v.version).sort((a, b) => a - b);
  assert.deepStrictEqual(versions, Array.from({ length: to - from + 1 }, (_, i) => from + i));
});

// ── Pages of the entries list and the file library (client/src/utils/paging.ts) ──────

interface ListPage { limit: number; offset: number; total: number }
const listPage = (world: OpenCMSWorld) => world.vars.get('list page') as ListPage;

Given(/^the (?:entries list|file library) shows (\d+) rows a page$/, function (this: OpenCMSWorld, limit: string) {
  this.vars.set('list page', { limit: Number(limit), offset: 0, total: 0 });
});

Given('it shows page {int} of {int} rows', function (this: OpenCMSWorld, page: number, total: number) {
  const list = listPage(this);
  Object.assign(list, { offset: (page - 1) * list.limit, total });
});

When(/^(\d+) of them (?:is|are) deleted$/, function (this: OpenCMSWorld, count: string) {
  const list = listPage(this);
  list.total -= Number(count);
  list.offset = pageOffset(list.offset, list.limit, list.total);
});

Then('the list shows {string}', function (this: OpenCMSWorld, range: string) {
  const { offset, limit, total } = listPage(this);
  assert.equal(pageRange(offset, limit, total), range);
});

Then('the list is empty', function (this: OpenCMSWorld) {
  const { offset, total } = listPage(this);
  assert.deepEqual({ offset, total }, { offset: 0, total: 0 });
});
