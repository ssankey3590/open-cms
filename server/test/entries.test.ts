import { describe, expect, it, vi } from 'vitest';
import type { FieldDef } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { HISTORY_MERGE_WINDOW_MS } from '../src/services/entries';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'due', displayName: 'Due', type: 'date', required: true },
  { uid: 'budget', displayName: 'Budget', type: 'number' },
  { uid: 'contacts', displayName: 'Contacts', type: 'group', multiple: true, fields: [
    { uid: 'email', displayName: 'Email', type: 'text', options: { format: 'email' } },
  ] },
];

type Actor = Awaited<ReturnType<typeof actor>>;
async function actor(user: { _id: unknown }, base: string) {
  const cookie = await cookieFor(user as never);
  return {
    get: (path: string) => api().get(base + path).set('Cookie', cookie),
    post: (path: string, body: object) => api().post(base + path).set('Cookie', cookie).send(body),
    put: (path: string, body: object) => api().put(base + path).set('Cookie', cookie).send(body),
    del: (path: string) => api().delete(base + path).set('Cookie', cookie),
  };
}

async function setup() {
  const users = {
    owner: await createUser({ name: 'Olive Owner' }),
    contributor: await createUser({ name: 'Cora Contributor' }),
    contributor2: await createUser({ name: 'Carl Contributor' }),
    editor: await createUser({ name: 'Eddie Editor' }),
    subscriber: await createUser(),
    teamAdmin: await createUser(),
  };
  const team = await createTeam([[users.teamAdmin, 'team_admin']]);
  const project = await createProject(team._id, [
    [users.owner, 'owner'], [users.contributor, 'contributor'], [users.contributor2, 'contributor'],
    [users.editor, 'editor'], [users.subscriber, 'subscriber'],
  ]);
  const base = `/api/projects/${project._id}`;
  const as = Object.fromEntries(await Promise.all(Object.entries(users).map(async ([k, u]) => [k, await actor(u, base)]))) as Record<keyof typeof users, Actor>;

  const ct = await as.owner.post('/content-types', { title: 'Brief', schema });
  expect(ct.status).toBe(201);
  return { as, users, project, base };
}

async function createEntry(who: Actor, fields: object = { title: 'Kickoff' }) {
  const res = await who.post('/entries', { contentType: 'brief', fields });
  expect(res.status).toBe(201);
  return res.body as { id: string; version: number };
}

describe('creating and saving entries', () => {
  it('creates a draft, leaving required fields empty, and returns the resolved content type', async () => {
    const { as } = await setup();
    const res = await as.contributor.post('/entries', { contentType: 'brief', fields: { title: 'Kickoff' } });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      title: 'Kickoff', version: 1, workflowStage: 'draft', fields: { title: 'Kickoff' },
      contentType: { uid: 'brief', titleField: 'title', version: 1, formLayout: { steps: [] } },
      createdBy: { name: 'Cora Contributor' },
      actions: { canEdit: true, canDelete: true, transitions: [{ to: 'in_review', label: 'Submit for review' }] },
    });
  });

  it('rejects invalid values, keyed by field path, even in a draft', async () => {
    const { as } = await setup();
    const res = await as.contributor.post('/entries', {
      contentType: 'brief', fields: { title: 'x', budget: 'lots', contacts: [{ email: 'nope' }] },
    });
    expect(res.status).toBe(400);
    expect(res.body.details).toEqual({
      code: 'invalid_entry',
      errors: { budget: 'Enter a number', 'contacts.0.email': 'Enter a valid email address' },
    });
  });

  it('checks regex patterns on save, and refuses content types whose pattern RE2 can’t run', async () => {
    const { as } = await setup();
    const bad = await as.owner.post('/content-types', { title: 'Code', schema: [
      { uid: 'title', displayName: 'Title', type: 'text', required: true, options: { format: 'regex', pattern: '(a)\\1' } },
    ] });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).toMatch(/Backreferences/);

    const ct = await as.owner.post('/content-types', { title: 'Code', schema: [
      { uid: 'title', displayName: 'Title', type: 'text', required: true, options: { format: 'regex', pattern: '[A-Z]{3}-\\d{4}', patternMessage: 'Use the form ABC-1234' } },
    ] });
    expect(ct.status).toBe(201);
    const res = await as.contributor.post('/entries', { contentType: 'code', fields: { title: 'ABC-12' } });
    expect(res.status).toBe(400);
    expect(res.body.details).toEqual({ code: 'invalid_entry', errors: { title: 'Use the form ABC-1234' } });
    expect((await as.contributor.post('/entries', { contentType: 'code', fields: { title: 'ABC-1234' } })).status).toBe(201);
  });

  it('saves with optimistic concurrency', async () => {
    const { as } = await setup();
    const { id } = await createEntry(as.contributor);

    const saved = await as.contributor.put(`/entries/${id}`, { fields: { title: 'Renamed', budget: 5 }, version: 1 });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ title: 'Renamed', version: 2, fields: { title: 'Renamed', budget: 5 } });

    const stale = await as.contributor.put(`/entries/${id}`, { fields: { title: 'Lost' }, version: 1 });
    expect(stale.status).toBe(409);
    expect(stale.body.details.code).toBe('stale_version');
  });

  it('keeps values of fields removed from the content type, hidden', async () => {
    const { as } = await setup();
    const { id } = await createEntry(as.contributor, { title: 'Kickoff', budget: 10 });

    const ct = await as.owner.get('/content-types/brief');
    await as.owner.put('/content-types/brief', {
      title: 'Brief', titleField: 'title', schema: schema.filter(f => f.uid !== 'budget'),
      version: ct.body.version, acknowledgeBreakingChanges: true,
    }).expect(200);

    const saved = await as.contributor.put(`/entries/${id}`, { fields: { title: 'Still here' }, version: 1 });
    expect(saved.body.hiddenFields).toEqual(['budget']);
    expect(saved.body.fields).toEqual({ title: 'Still here', budget: 10 });
    expect(saved.body.contentTypeVersion).toBe(2);
  });

  it('lists entries newest first, with filters and search', async () => {
    const { as } = await setup();
    await createEntry(as.contributor, { title: 'Alpha plan' });
    await createEntry(as.editor, { title: 'Beta (draft)' });

    const all = await as.subscriber.get('/entries');
    expect(all.body.total).toBe(2);
    expect(all.body.items.map((e: { title: string }) => e.title)).toEqual(['Beta (draft)', 'Alpha plan']);
    expect(all.body.items[0]).toMatchObject({ contentType: { uid: 'brief', title: 'Brief' }, canEdit: false });

    expect((await as.contributor.get('/entries?mine=true')).body.total).toBe(1);
    // Regex characters are matched literally.
    expect((await as.contributor.get('/entries?q=(draft')).body.items).toHaveLength(1);
    expect((await as.contributor.get('/entries?stage=in_review')).body.total).toBe(0);
  });
});

describe('who may do what', () => {
  it('lets contributors edit and delete only their own entries', async () => {
    const { as } = await setup();
    const { id } = await createEntry(as.contributor);

    expect((await as.contributor2.put(`/entries/${id}`, { fields: { title: 'Mine now' }, version: 1 })).status).toBe(403);
    expect((await as.contributor2.del(`/entries/${id}`)).status).toBe(403);
    expect((await as.contributor2.get(`/entries/${id}`)).body.actions).toEqual({ canEdit: false, canDelete: false, canDuplicate: true, transitions: [], canExport: true, canPublish: false, canUnpublish: false, canUploadAssets: false, canCreateSections: false, canManageContentTypes: false });

    expect((await as.editor.put(`/entries/${id}`, { fields: { title: 'Edited' }, version: 1 })).status).toBe(200);
  });

  it('gives subscribers read-only access and team admins full entry CRUD', async () => {
    const { as } = await setup();
    const { id } = await createEntry(as.contributor);

    expect((await as.subscriber.get(`/entries/${id}`)).status).toBe(200);
    expect((await as.subscriber.post('/entries', { contentType: 'brief', fields: {} })).status).toBe(403);
    expect((await as.subscriber.put(`/entries/${id}`, { fields: {}, version: 1 })).status).toBe(403);
    expect((await as.teamAdmin.get('/entries')).status).toBe(200);
    expect((await as.teamAdmin.get(`/entries/${id}`)).status).toBe(200);
    expect((await as.teamAdmin.put(`/entries/${id}`, { fields: { title: 'Updated by team admin' }, version: 1 })).status).toBe(200);
  });

  it('keeps entries inside their project', async () => {
    const { as, users, project } = await setup();
    const { id } = await createEntry(as.contributor);

    const other = await createProject(project.teamId, [[users.contributor, 'owner']]);
    const res = await api().get(`/api/projects/${other._id}/entries/${id}`).set('Cookie', await cookieFor(users.contributor));
    expect(res.status).toBe(404);
  });

  it('moves a deleted entry to the Trash, keeping its history', async () => {
    const { as } = await setup();
    const { id } = await createEntry(as.contributor);

    expect((await as.contributor.del(`/entries/${id}`)).status).toBe(204);
    expect((await as.contributor.get(`/entries/${id}`)).status).toBe(404);
    expect(await collections().entryVersions.countDocuments({})).toBe(1);
    expect((await as.contributor.get('/trash')).body.items).toEqual([expect.objectContaining({ id })]);
  });
});

describe('workflow', () => {
  it('needs required fields filled in before review', async () => {
    const { as } = await setup();
    const { id } = await createEntry(as.contributor);

    const res = await as.contributor.post(`/entries/${id}/workflow`, { to: 'in_review', version: 1 });
    expect(res.status).toBe(400);
    expect(res.body.details).toEqual({ code: 'invalid_entry', errors: { due: 'Required' } });
  });

  it('goes draft → in review → approved, and back to draft when an approved entry is edited', async () => {
    const { as } = await setup();
    const { id } = await createEntry(as.contributor, { title: 'Kickoff', due: '2026-11-02' });

    const submitted = await as.contributor.post(`/entries/${id}/workflow`, { to: 'in_review', version: 1 });
    expect(submitted.status).toBe(200);
    expect(submitted.body).toMatchObject({ workflowStage: 'in_review', version: 2, actions: { transitions: [{ to: 'draft' }] } });

    // A contributor can't approve, even their own entry.
    expect((await as.contributor.post(`/entries/${id}/workflow`, { to: 'approved', version: 2 })).status).toBe(403);

    const approved = await as.editor.post(`/entries/${id}/workflow`, { to: 'approved', version: 2, comment: 'Looks good' });
    expect(approved.body.workflowStage).toBe('approved');

    const edited = await as.contributor.put(`/entries/${id}`, { fields: { title: 'Kickoff v2', due: '2026-11-02' }, version: 3 });
    expect(edited.body.workflowStage).toBe('draft');

    const audit = await as.owner.get('/audit');
    expect(audit.body.map((e: { action: string; details: object }) => [e.action, e.details])).toEqual(expect.arrayContaining([
      ['entry.workflow_changed', expect.objectContaining({ from: 'approved', to: 'draft', byEdit: true })],
      ['entry.workflow_changed', expect.objectContaining({ from: 'in_review', to: 'approved', comment: 'Looks good' })],
    ]));
  });

  it('refuses transitions that do not exist or are stale', async () => {
    const { as } = await setup();
    const { id } = await createEntry(as.editor, { title: 'Kickoff', due: '2026-11-02' });

    expect((await as.editor.post(`/entries/${id}/workflow`, { to: 'approved', version: 1 })).status).toBe(400);
    expect((await as.editor.post(`/entries/${id}/workflow`, { to: 'in_review', version: 7 })).status).toBe(409);
  });
});

describe('history', () => {
  it('merges quick autosaves by one person into one snapshot', async () => {
    const { as } = await setup();
    const { id } = await createEntry(as.contributor);
    for (let v = 1; v <= 3; v++) {
      await as.contributor.put(`/entries/${id}`, { fields: { title: `Save ${v}` }, version: v }).expect(200);
    }
    await as.editor.put(`/entries/${id}`, { fields: { title: 'Editor change' }, version: 4 }).expect(200);

    const history = await as.contributor.get(`/entries/${id}/versions`);
    expect(history.body.map((v: { version: number; reason: string; title: string }) => [v.version, v.reason, v.title])).toEqual([
      [5, 'updated', 'Editor change'],
      [4, 'updated', 'Save 3'],
      [1, 'created', 'Kickoff'],
    ]);
  });

  it('starts a new snapshot once the merge window has passed', async () => {
    const { as } = await setup();
    const { id } = await createEntry(as.contributor);
    await as.contributor.put(`/entries/${id}`, { fields: { title: 'Morning' }, version: 1 }).expect(200);

    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + HISTORY_MERGE_WINDOW_MS + 1000 });
    try {
      await as.contributor.put(`/entries/${id}`, { fields: { title: 'Afternoon' }, version: 2 }).expect(200);
    } finally {
      vi.useRealTimers();
    }
    expect((await as.contributor.get(`/entries/${id}/versions`)).body).toHaveLength(3);
  });

  it('restores an old version as a new save', async () => {
    const { as } = await setup();
    const { id } = await createEntry(as.contributor, { title: 'Original', budget: 1 });
    await as.contributor.put(`/entries/${id}`, { fields: { title: 'Changed', budget: 2 }, version: 1 }).expect(200);

    const v1 = await as.contributor.get(`/entries/${id}/versions/1`);
    expect(v1.body).toMatchObject({ version: 1, reason: 'created', fields: { title: 'Original', budget: 1 } });

    const restored = await as.contributor.put(`/entries/${id}`, { fields: v1.body.fields, version: 2, restoredFrom: 1 });
    expect(restored.body).toMatchObject({ title: 'Original', version: 3 });

    const history = await as.contributor.get(`/entries/${id}/versions`);
    expect(history.body[0]).toMatchObject({ version: 3, reason: 'restored', restoredFrom: 1 });
    expect((await as.contributor.get(`/entries/${id}/versions/99`)).status).toBe(404);
  });

  it('records the workflow change and comment in the history', async () => {
    const { as } = await setup();
    const { id } = await createEntry(as.editor, { title: 'Kickoff', due: '2026-11-02' });
    await as.editor.post(`/entries/${id}/workflow`, { to: 'in_review', version: 1 }).expect(200);
    await as.editor.post(`/entries/${id}/workflow`, { to: 'draft', version: 2, comment: 'Needs a budget' }).expect(200);

    const history = await as.editor.get(`/entries/${id}/versions`);
    expect(history.body[0]).toMatchObject({
      reason: 'workflow', transition: { from: 'in_review', to: 'draft' }, comment: 'Needs a budget', createdBy: { name: 'Eddie Editor' },
    });
  });
});

describe('content types with entries', () => {
  it('cannot be deleted while entries exist', async () => {
    const { as } = await setup();
    const { id } = await createEntry(as.contributor);

    const res = await as.owner.del('/content-types/brief');
    expect(res.status).toBe(409);
    expect(res.body.details).toEqual({ code: 'has_entries', entryCount: 1, trashedCount: 0 });

    await as.contributor.del(`/entries/${id}`).expect(204);
    await as.owner.del(`/trash/${id}`).expect(204);
    expect((await as.owner.del('/content-types/brief')).status).toBe(204);
  });

  it('report their entry count in the list and in breaking-change warnings', async () => {
    const { as } = await setup();
    await createEntry(as.contributor);

    expect((await as.owner.get('/content-types')).body[0].entryCount).toBe(1);
    const res = await as.owner.put('/content-types/brief', { title: 'Brief', titleField: 'title', schema: schema.slice(0, 1), version: 1 });
    expect(res.status).toBe(409);
    expect(res.body.details).toMatchObject({ code: 'breaking_changes', entryCount: 1 });
  });
});