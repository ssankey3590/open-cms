import { describe, expect, it } from 'vitest';
import { collections } from '../src/db/mongo';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

async function setup() {
  const orgAdmin = await createUser({ orgRole: 'org_admin', name: 'Olga Org' });
  const teamAdmin = await createUser({ name: 'Tara Team' });
  const owner = await createUser({ name: 'Olive Owner' });
  const editor = await createUser({ name: 'Eddie Editor' });
  const author = await createUser({ name: 'Arthur Author' });
  const team = await createTeam([[teamAdmin, 'team_admin'], [orgAdmin, 'member']]);
  const project = await createProject(team._id, [
    [owner, 'owner'],
    [editor, 'editor'],
    [author, 'author'],
  ]);
  const base = `/api/projects/${project._id}`;
  const ownerCookie = await cookieFor(owner);
  const editorCookie = await cookieFor(editor);
  const authorCookie = await cookieFor(author);
  const orgAdminCookie = await cookieFor(orgAdmin);
  const teamAdminCookie = await cookieFor(teamAdmin);

  await api().post(`${base}/content-types`).set('Cookie', ownerCookie).send({
    title: 'Article',
    uid: 'article',
    titleField: 'title',
    schema: [
      { uid: 'title', displayName: 'Title', type: 'text', required: true },
      { uid: 'body', displayName: 'Body', type: 'multiline' },
    ],
  }).expect(201);

  await api().post(`${base}/content-types`).set('Cookie', ownerCookie).send({
    title: 'Note',
    uid: 'note',
    titleField: 'title',
    schema: [{ uid: 'title', displayName: 'Title', type: 'text', required: true }],
  }).expect(201);

  return {
    orgAdmin, teamAdmin, owner, editor, author, team, project, base,
    ownerCookie, editorCookie, authorCookie, orgAdminCookie, teamAdminCookie,
  };
}

describe('Audit log filtering, cursor pagination, export, and Org Audit Log', () => {
  it('filters project audit log by action, actor, targetType, date range, q, paginates with before, and exports CSV/JSON', async () => {
    const { owner, editor, base, ownerCookie, editorCookie } = await setup();

    // Create two entries (one by owner, one by editor) and update project settings
    const e1 = (await api().post(`${base}/entries`).set('Cookie', ownerCookie).send({
      contentType: 'article', fields: { title: 'Alpha Launch' },
    }).expect(201)).body;
    await api().post(`${base}/entries`).set('Cookie', editorCookie).send({
      contentType: 'article', fields: { title: 'Beta Notes' },
    }).expect(201);
    await api().patch(base).set('Cookie', ownerCookie).send({ description: 'Updated desc' }).expect(200);

    // Editor cannot read or export audit log
    await api().get(`${base}/audit`).set('Cookie', editorCookie).expect(403);
    await api().get(`${base}/audit/export?format=csv`).set('Cookie', editorCookie).expect(403);

    // Filter by action prefix "entry"
    const entryEvents = await api().get(`${base}/audit?action=entry`).set('Cookie', ownerCookie).expect(200);
    expect(entryEvents.body.every((r: { action: string }) => r.action.startsWith('entry.'))).toBe(true);
    expect(entryEvents.body).toHaveLength(2);

    // Filter by exact action
    const updatedOnly = await api().get(`${base}/audit?action=project.updated`).set('Cookie', ownerCookie).expect(200);
    expect(updatedOnly.body).toHaveLength(1);
    expect(updatedOnly.body[0].details.description).toBe('Updated desc');

    // Filter by actorId
    const byEditor = await api().get(`${base}/audit?actorId=${editor._id}`).set('Cookie', ownerCookie).expect(200);
    expect(byEditor.body).toHaveLength(1);
    expect(byEditor.body[0].details.title).toBe('Beta Notes');

    // Filter by targetType
    const ctEvents = await api().get(`${base}/audit?targetType=content_type`).set('Cookie', ownerCookie).expect(200);
    expect(ctEvents.body).toHaveLength(2);

    // Filter by q
    const qMatch = await api().get(`${base}/audit?q=Alpha`).set('Cookie', ownerCookie).expect(200);
    expect(qMatch.body).toHaveLength(1);
    expect(qMatch.body[0].target.id).toBe(e1.id);

    // Cursor pagination with limit=2 and X-Has-More / X-Next-Before
    const page1 = await api().get(`${base}/audit?limit=2`).set('Cookie', ownerCookie).expect(200);
    expect(page1.body).toHaveLength(2);
    expect(page1.headers['x-has-more']).toBe('true');
    const nextBefore = page1.headers['x-next-before'];
    expect(nextBefore).toBeTruthy();

    const page2 = await api().get(`${base}/audit?limit=2&before=${encodeURIComponent(nextBefore!)}`).set('Cookie', ownerCookie).expect(200);
    expect(page2.body.length).toBeGreaterThan(0);
    const ids1 = new Set(page1.body.map((r: { id: string }) => r.id));
    for (const r of page2.body) expect(ids1.has(r.id)).toBe(false);

    // Date range filter (from in the future → empty)
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const emptyFuture = await api().get(`${base}/audit?from=${encodeURIComponent(future)}`).set('Cookie', ownerCookie).expect(200);
    expect(emptyFuture.body).toEqual([]);

    // CSV export
    const csvRes = await api().get(`${base}/audit/export?format=csv&action=entry`).set('Cookie', ownerCookie).expect(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.headers['content-disposition']).toContain('attachment;');
    expect(csvRes.text).toContain('entry.created');
    expect(csvRes.text).toContain('Alpha Launch');
    expect(csvRes.text).not.toContain('project.updated');

    // JSON export
    const jsonRes = await api().get(`${base}/audit/export?format=json&actorId=${owner._id}`).set('Cookie', ownerCookie).expect(200);
    expect(jsonRes.headers['content-type']).toContain('application/json');
    expect(jsonRes.headers['content-disposition']).toContain('attachment;');
    const parsed = JSON.parse(jsonRes.text);
    expect(parsed.count).toBeGreaterThan(0);
    expect(parsed.items.every((r: { actor: { id: string } }) => r.actor.id === owner._id.toHexString())).toBe(true);
  });

  it('exposes Org Audit Log to org admins only, surfacing org, team, and project events with export', async () => {
    const { orgAdminCookie, ownerCookie, editor, project } = await setup();

    // Non-org-admin is refused
    await api().get('/api/audit').set('Cookie', ownerCookie).expect(403);
    await api().get('/api/audit/export?format=csv').set('Cookie', ownerCookie).expect(403);

    // Trigger an org-level audit event (retention change + password reset)
    await api().put('/api/settings/retention').set('Cookie', orgAdminCookie).send({ jobs: 14 }).expect(200);
    await api().post(`/api/users/${editor._id}/password`).set('Cookie', orgAdminCookie).send({ password: 'NewPassword123!' }).expect(200);

    // List org-only events
    const orgOnly = await api().get('/api/audit?scope=org').set('Cookie', orgAdminCookie).expect(200);
    const orgActions = orgOnly.body.items.map((i: { action: string }) => i.action);
    expect(orgActions).toContain('retention.changed');
    expect(orgActions).toContain('user.password_reset');
    expect(orgOnly.body.items.every((i: { scope: string }) => i.scope === 'org')).toBe(true);

    // List project events scoped to this project
    const projEvents = await api().get(`/api/audit?scope=project&projectId=${project._id}`).set('Cookie', orgAdminCookie).expect(200);
    expect(projEvents.body.items.length).toBeGreaterThan(0);
    expect(projEvents.body.items.every((i: { project: { id: string } | null }) => i.project?.id === project._id.toHexString())).toBe(true);

    // Export org audit as CSV
    const csv = await api().get('/api/audit/export?format=csv&scope=org').set('Cookie', orgAdminCookie).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('Scope,Team,Project,Action');
    expect(csv.text).toContain('retention.changed');
  });
});

describe('Live Project Overview Dashboard', () => {
  it('returns stage counts, entries waiting for caller review (respecting content-type scope), stale published, scheduled, and releases', async () => {
    const { base, ownerCookie, editorCookie, authorCookie, teamAdminCookie } = await setup();

    // Create 3 entries:
    // 1. Draft
    await api().post(`${base}/entries`).set('Cookie', ownerCookie).send({
      contentType: 'article', fields: { title: 'Draft One' },
    }).expect(201);

    // 2. In review (Article)
    const reviewArticle = (await api().post(`${base}/entries`).set('Cookie', ownerCookie).send({
      contentType: 'article', fields: { title: 'Review Me Article' },
    }).expect(201)).body;
    await api().post(`${base}/entries/${reviewArticle.id}/workflow`).set('Cookie', ownerCookie).send({
      to: 'in_review', version: reviewArticle.version,
    }).expect(200);

    // 3. Published then edited → stale published
    const staleEntry = (await api().post(`${base}/entries`).set('Cookie', ownerCookie).send({
      contentType: 'note', fields: { title: 'Published Note' },
    }).expect(201)).body;
    await api().post(`${base}/entries/${staleEntry.id}/publish`).set('Cookie', ownerCookie).send({
      environments: ['production'], version: staleEntry.version,
    }).expect(200);
    await api().put(`${base}/entries/${staleEntry.id}`).set('Cookie', ownerCookie).send({
      fields: { title: 'Published Note (edited)' }, version: staleEntry.version,
    }).expect(200);

    // 4. Upcoming scheduled publish + open release
    const future = new Date(Date.now() + 3_600_000).toISOString();
    await api().post(`${base}/entries/${staleEntry.id}/schedule`).set('Cookie', ownerCookie).send({
      action: 'publish', environment: 'staging', at: future,
    }).expect(201);
    await api().post(`${base}/releases`).set('Cookie', ownerCookie).send({
      name: 'Q3 Launch', environment: 'production',
    }).expect(201);

    // Owner sees full overview including recentActivity
    const ownerRes = await api().get(`${base}/overview`).set('Cookie', ownerCookie).expect(200);
    expect(ownerRes.body.entries.total).toBe(3);
    expect(ownerRes.body.waitingForReview.count).toBe(1);
    expect(ownerRes.body.waitingForReview.items[0].title).toBe('Review Me Article');
    expect(ownerRes.body.stalePublished.count).toBe(1);
    expect(ownerRes.body.stalePublished.items[0].staleEnvironments).toEqual(['production']);
    expect(ownerRes.body.scheduled.count).toBe(1);
    expect(ownerRes.body.releases.count).toBe(1);
    expect(ownerRes.body.recentActivity).not.toBeNull();

    // Author cannot approve entries, so waitingForReview is 0 and recentActivity is null
    const authorRes = await api().get(`${base}/overview`).set('Cookie', authorCookie).expect(200);
    expect(authorRes.body.waitingForReview.count).toBe(0);
    expect(authorRes.body.recentActivity).toBeNull();

    // Restrict editor to 'note' only: editor shouldn't see 'article' in waitingForReview
    const roles = (await api().get(`${base}/roles`).set('Cookie', ownerCookie).expect(200)).body;
    const editorRole = roles.roles.find((r: { role: string }) => r.role === 'editor');
    await api().put(`${base}/roles/editor`).set('Cookie', ownerCookie).send({
      permissions: editorRole.effective,
      contentTypes: ['note'],
      permissionsVersion: roles.permissionsVersion,
    }).expect(200);
    const editorRes = await api().get(`${base}/overview`).set('Cookie', editorCookie).expect(200);
    expect(editorRes.body.waitingForReview.count).toBe(0);

    // Non-member team admin has no entries.read: entries/waitingForReview/stalePublished are null, recentActivity is present
    const teamAdminRes = await api().get(`${base}/overview`).set('Cookie', teamAdminCookie).expect(200);
    expect(teamAdminRes.body.entries).toBeNull();
    expect(teamAdminRes.body.waitingForReview).toBeNull();
    expect(teamAdminRes.body.recentActivity).not.toBeNull();
  });
});

describe('Entries list sorting, publishStatus filtering, and stale indicators', () => {
  it('sorts by title, createdAt, updatedAt and filters by published / unpublished / stale', async () => {
    const { base, ownerCookie } = await setup();

    const zebra = (await api().post(`${base}/entries`).set('Cookie', ownerCookie).send({
      contentType: 'article', fields: { title: 'Zebra' },
    }).expect(201)).body;
    await api().post(`${base}/entries`).set('Cookie', ownerCookie).send({
      contentType: 'article', fields: { title: 'apple' },
    }).expect(201);
    const mango = (await api().post(`${base}/entries`).set('Cookie', ownerCookie).send({
      contentType: 'article', fields: { title: 'Mango' },
    }).expect(201)).body;

    // Give deterministic createdAt / updatedAt ordering
    const now = Date.now();
    await collections().entries.updateOne({ _id: (await collections().entries.findOne({ title: 'Zebra' }))!._id }, { $set: { createdAt: new Date(now - 3000), updatedAt: new Date(now - 1000) } });
    await collections().entries.updateOne({ _id: (await collections().entries.findOne({ title: 'apple' }))!._id }, { $set: { createdAt: new Date(now - 2000), updatedAt: new Date(now - 3000) } });
    await collections().entries.updateOne({ _id: (await collections().entries.findOne({ title: 'Mango' }))!._id }, { $set: { createdAt: new Date(now - 1000), updatedAt: new Date(now - 2000) } });

    // Publish Zebra (up-to-date) and Mango (then edit → stale); leave apple unpublished
    await api().post(`${base}/entries/${zebra.id}/publish`).set('Cookie', ownerCookie).send({
      environments: ['production'], version: zebra.version,
    }).expect(200);
    await api().post(`${base}/entries/${mango.id}/publish`).set('Cookie', ownerCookie).send({
      environments: ['production'], version: mango.version,
    }).expect(200);
    await api().put(`${base}/entries/${mango.id}`).set('Cookie', ownerCookie).send({
      fields: { title: 'Mango' }, version: mango.version,
    }).expect(200);

    // Sort title_asc (case-insensitive)
    const titleAsc = await api().get(`${base}/entries?sort=title_asc`).set('Cookie', ownerCookie).expect(200);
    expect(titleAsc.body.items.map((i: { title: string }) => i.title)).toEqual(['apple', 'Mango', 'Zebra']);

    // Sort title_desc
    const titleDesc = await api().get(`${base}/entries?sort=title_desc`).set('Cookie', ownerCookie).expect(200);
    expect(titleDesc.body.items.map((i: { title: string }) => i.title)).toEqual(['Zebra', 'Mango', 'apple']);

    // Sort created_asc
    const createdAsc = await api().get(`${base}/entries?sort=created_asc`).set('Cookie', ownerCookie).expect(200);
    expect(createdAsc.body.items.map((i: { title: string }) => i.title)).toEqual(['Zebra', 'apple', 'Mango']);

    // Filter publishStatus=published
    const published = await api().get(`${base}/entries?publishStatus=published&sort=title_asc`).set('Cookie', ownerCookie).expect(200);
    expect(published.body.total).toBe(2);
    expect(published.body.items.map((i: { title: string }) => i.title)).toEqual(['Mango', 'Zebra']);

    // Filter publishStatus=unpublished
    const unpublished = await api().get(`${base}/entries?publishStatus=unpublished`).set('Cookie', ownerCookie).expect(200);
    expect(unpublished.body.total).toBe(1);
    expect(unpublished.body.items[0].title).toBe('apple');

    // Filter publishStatus=stale
    const stale = await api().get(`${base}/entries?publishStatus=stale`).set('Cookie', ownerCookie).expect(200);
    expect(stale.body.total).toBe(1);
    expect(stale.body.items[0].title).toBe('Mango');
    expect(stale.body.items[0].hasUnpublishedChanges).toBe(true);
    expect(stale.body.items[0].staleIn).toEqual(['production']);

    // Zebra is published and NOT stale
    const zebraRow = published.body.items.find((i: { title: string }) => i.title === 'Zebra');
    expect(zebraRow.hasUnpublishedChanges).toBe(false);
    expect(zebraRow.staleIn).toEqual([]);
  });
});
