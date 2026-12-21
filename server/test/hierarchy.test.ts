import { describe, expect, it } from 'vitest';
import { ALL_PERMISSIONS, DEFAULT_ROLE_PERMISSIONS, type FieldDef } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { runDueJobs } from '../src/services/jobs';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'body', displayName: 'Body', type: 'multiline' },
];

async function actor(user: { _id: unknown }) {
  const cookie = await cookieFor(user as never);
  return {
    get: (path: string) => api().get(path).set('Cookie', cookie),
    post: (path: string, body?: object) => api().post(path).set('Cookie', cookie).send(body),
    put: (path: string, body: object) => api().put(path).set('Cookie', cookie).send(body),
    patch: (path: string, body: object) => api().patch(path).set('Cookie', cookie).send(body),
    del: (path: string, body?: object) => (body ? api().delete(path).set('Cookie', cookie).send(body) : api().delete(path).set('Cookie', cookie)),
  };
}

async function setupHierarchy() {
  const orgAdmin = await createUser({ orgRole: 'org_admin', name: 'Olga OrgAdmin' });
  const teamOwner = await createUser({ name: 'Tess TeamOwner' });
  const teamAdmin = await createUser({ name: 'Tara TeamAdmin' });
  const teamMember = await createUser({ name: 'Mia TeamMember' });
  const projectOwner = await createUser({ name: 'Olive ProjectOwner' });
  const author = await createUser({ name: 'Arthur Author' });
  const otherTeamOwner = await createUser({ name: 'Owen OtherOwner' });

  // Notice: orgAdmin is NOT added to the team or project.
  // teamOwner and teamAdmin are on the team, NOT assigned to the project.
  const team = await createTeam([
    [teamOwner, 'team_owner'],
    [teamAdmin, 'team_admin'],
    [teamMember, 'member'],
  ]);
  const project = await createProject(team._id, [
    [projectOwner, 'owner'],
    [author, 'author'],
  ]);

  const otherTeam = await createTeam([[otherTeamOwner, 'team_owner']]);
  const otherProject = await createProject(otherTeam._id, [[otherTeamOwner, 'owner']]);

  const base = `/api/projects/${project._id}`;
  const asProjectOwner = await actor(projectOwner);
  await asProjectOwner.post(`${base}/content-types`, { title: 'Article', uid: 'article', titleField: 'title', schema }).expect(201);
  await asProjectOwner.post(`${base}/content-types`, { title: 'Note', uid: 'note', titleField: 'title', schema }).expect(201);

  const asAuthor = await actor(author);
  const existingEntry = (await asAuthor.post(`${base}/entries`, {
    contentType: 'article',
    fields: { title: 'Author Draft', body: 'Original' },
  }).expect(201)).body as { id: string; version: number };

  return {
    orgAdmin,
    teamOwner,
    teamAdmin,
    teamMember,
    projectOwner,
    author,
    otherTeamOwner,
    team,
    project,
    otherTeam,
    otherProject,
    base,
    existingEntry,
    asOrgAdmin: await actor(orgAdmin),
    asTeamOwner: await actor(teamOwner),
    asTeamAdmin: await actor(teamAdmin),
    asTeamMember: await actor(teamMember),
    asProjectOwner,
    asAuthor,
  };
}

describe('Org > Team > Project hierarchy', () => {
  describe('Org Admin (not a member of the team or project)', () => {
    it('acts as team owner on every team and can perform full team CRUD', async () => {
      const { team, asOrgAdmin, otherTeamOwner } = await setupHierarchy();
      const tBase = `/api/teams/${team._id}`;

      // Sees all teams as team_owner
      const list = await asOrgAdmin.get('/api/teams').expect(200);
      expect(list.body).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: team._id.toHexString(), myRole: 'team_owner' }),
      ]));

      // Reads and updates the team
      const single = await asOrgAdmin.get(tBase).expect(200);
      expect(single.body.myRole).toBe('team_owner');
      await asOrgAdmin.patch(tBase, { description: 'Managed by org admin' }).expect(200);

      // Manages team members including appointing, changing and removing team owners
      await asOrgAdmin.post(`${tBase}/members`, { userId: otherTeamOwner._id.toHexString(), teamRole: 'team_owner' }).expect(201);
      await asOrgAdmin.patch(`${tBase}/members/${otherTeamOwner._id}`, { teamRole: 'team_admin' }).expect(200);
      await asOrgAdmin.del(`${tBase}/members/${otherTeamOwner._id}`).expect(204);

      // Creates a project in the team
      const created = await asOrgAdmin.post(`${tBase}/projects`, { name: 'Org Admin Project' }).expect(201);
      expect(created.body.name).toBe('Org Admin Project');

      // Can inspect and delete the team
      await asOrgAdmin.get(`${tBase}/deletion`).expect(200);
      await asOrgAdmin.del(tBase, { confirm: team.slug }).expect(204);
    });

    it('has full project owner CRUD access on every project without team or project membership', async () => {
      const { project, base, existingEntry, asOrgAdmin, asProjectOwner } = await setupHierarchy();

      // Effective access reports full owner permissions and org admin flag
      const me = await asOrgAdmin.get(`${base}/me`).expect(200);
      expect(me.body).toMatchObject({
        role: null,
        roleName: null,
        isTeamAdmin: true,
        isTeamOwner: true,
        isOrgAdmin: true,
        contentTypes: null,
      });
      expect(me.body.permissions).toEqual([...ALL_PERMISSIONS].sort());

      // Content type CRUD
      await asOrgAdmin.get(`${base}/content-types`).expect(200);
      await asOrgAdmin.post(`${base}/content-types`, { title: 'Press Release', uid: 'press_release', titleField: 'title', schema }).expect(201);
      await asOrgAdmin.del(`${base}/content-types/press_release`).expect(204);

      // Entry CRUD on someone else's entry and creating their own
      const listed = await asOrgAdmin.get(`${base}/entries`).expect(200);
      expect(listed.body.total).toBe(1);

      const read = await asOrgAdmin.get(`${base}/entries/${existingEntry.id}`).expect(200);
      expect(read.body.actions).toMatchObject({
        canEdit: true,
        canDelete: true,
        canPublish: true,
        canUnpublish: true,
        canCreateSections: true,
        canManageContentTypes: true,
      });

      const updated = await asOrgAdmin.put(`${base}/entries/${existingEntry.id}`, {
        fields: { title: 'Org Admin Updated', body: 'Edited' },
        version: existingEntry.version,
      }).expect(200);
      expect(updated.body.title).toBe('Org Admin Updated');

      // Custom workflow stages: Org Admin bypasses stage role restrictions like a project owner
      await asProjectOwner.put(`${base}/workflow`, {
        version: 0,
        stages: [{ name: 'Legal', enter: ['editor'], leave: ['editor'] }],
      }).expect(200);
      const submitted = await asOrgAdmin.post(`${base}/entries/${existingEntry.id}/workflow`, {
        to: 'in_review', version: updated.body.version,
      }).expect(200);
      const inLegal = await asOrgAdmin.post(`${base}/entries/${existingEntry.id}/workflow`, {
        to: 'stage:legal', version: submitted.body.version,
      }).expect(200);
      const approved = await asOrgAdmin.post(`${base}/entries/${existingEntry.id}/workflow`, {
        to: 'approved', version: inLegal.body.version,
      }).expect(200);

      // Publish & unpublish
      await asOrgAdmin.post(`${base}/entries/${existingEntry.id}/publish`, {
        environments: ['production'], version: approved.body.version,
      }).expect(200);
      await asOrgAdmin.post(`${base}/entries/${existingEntry.id}/unpublish`, {
        environments: ['production'],
      }).expect(200);

      // Create, trash, restore, and permanently delete an entry
      const mine = (await asOrgAdmin.post(`${base}/entries`, {
        contentType: 'article', fields: { title: 'Created by Org Admin' },
      }).expect(201)).body as { id: string };
      await asOrgAdmin.del(`${base}/entries/${mine.id}`).expect(204);
      await asOrgAdmin.post(`${base}/entries/${mine.id}/restore`).expect(200);
      await asOrgAdmin.del(`${base}/entries/${mine.id}`).expect(204);
      await asOrgAdmin.del(`${base}/trash/${mine.id}`).expect(204);

      // Role permissions & project deletion (owner-only operations)
      await asOrgAdmin.put(`${base}/roles/editor`, {
        permissions: [...DEFAULT_ROLE_PERMISSIONS.editor, 'templates.manage'],
        permissionsVersion: 0,
      }).expect(200);
      await asOrgAdmin.get(`${base}/deletion`).expect(200);
      await asOrgAdmin.del(base, { confirm: project.slug }).expect(204);
    });

    it('can schedule publishing and scheduled releases without being an explicit project member', async () => {
      const { base, existingEntry, asOrgAdmin } = await setupHierarchy();
      const soon = new Date(Date.now() + 60_000).toISOString();

      // Scheduled publish
      const sched = (await asOrgAdmin.post(`${base}/entries/${existingEntry.id}/schedule`, {
        action: 'publish', environment: 'staging', at: soon,
      }).expect(201)).body as { id: string };
      await collections().scheduledActions.updateOne({}, { $set: { at: new Date(Date.now() - 1000) } });
      await collections().jobs.updateMany({ type: 'scheduled_action' }, { $set: { runAt: new Date(Date.now() - 1000) } });
      await runDueJobs();

      const scheduledList = await asOrgAdmin.get(`${base}/scheduled`).expect(200);
      expect(scheduledList.body.recent).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: sched.id, status: 'done' }),
      ]));

      // Scheduled release
      const release = (await asOrgAdmin.post(`${base}/releases`, {
        name: 'Org Release', environment: 'production',
      }).expect(201)).body as { id: string };
      await asOrgAdmin.post(`${base}/releases/${release.id}/items`, {
        entryIds: [existingEntry.id], action: 'publish',
      }).expect(200);
      await asOrgAdmin.post(`${base}/releases/${release.id}/schedule`, { at: soon }).expect(200);
      await collections().releases.updateOne({}, { $set: { at: new Date(Date.now() - 1000) } });
      await collections().jobs.updateMany({ type: 'release' }, { $set: { runAt: new Date(Date.now() - 1000) } });
      await runDueJobs();

      const rel = await asOrgAdmin.get(`${base}/releases/${release.id}`).expect(200);
      expect(rel.body.status).toBe('released');
    });

    it('cannot be demoted or removed from a team by a team admin even if explicitly listed as member', async () => {
      const { orgAdmin, team, asTeamAdmin, asTeamOwner } = await setupHierarchy();
      await collections().teamMembers.insertOne({
        _id: new (await import('mongodb')).ObjectId(),
        teamId: team._id,
        userId: orgAdmin._id,
        teamRole: 'member',
        createdAt: new Date(),
      });

      await asTeamAdmin.patch(`/api/teams/${team._id}/members/${orgAdmin._id}`, { teamRole: 'team_admin' }).expect(403);
      await asTeamAdmin.del(`/api/teams/${team._id}/members/${orgAdmin._id}`).expect(403);
      // Team owners can still manage explicit membership rows
      await asTeamOwner.del(`/api/teams/${team._id}/members/${orgAdmin._id}`).expect(204);
    });
  });

  describe('Team Owner (not assigned to the project)', () => {
    it('has full project owner CRUD access on every project in their team, and 404 on other teams', async () => {
      const { project, otherProject, base, existingEntry, asTeamOwner } = await setupHierarchy();

      const me = await asTeamOwner.get(`${base}/me`).expect(200);
      expect(me.body).toMatchObject({
        role: null,
        isTeamAdmin: true,
        isTeamOwner: true,
        isOrgAdmin: false,
        contentTypes: null,
      });
      expect(me.body.permissions).toEqual([...ALL_PERMISSIONS].sort());

      // Full entry CRUD
      const created = (await asTeamOwner.post(`${base}/entries`, {
        contentType: 'article', fields: { title: 'Team Owner Entry' },
      }).expect(201)).body as { id: string; version: number };
      await asTeamOwner.put(`${base}/entries/${existingEntry.id}`, {
        fields: { title: 'Team Owner Edited' }, version: existingEntry.version,
      }).expect(200);
      await asTeamOwner.post(`${base}/entries/${created.id}/publish`, {
        environments: ['production'], version: created.version,
      }).expect(200);
      await asTeamOwner.del(`${base}/entries/${created.id}`).expect(204);
      await asTeamOwner.del(`${base}/trash/${created.id}`).expect(204);

      // Content type CRUD, role management, and project deletion
      await asTeamOwner.post(`${base}/content-types`, { title: 'Guide', uid: 'guide', titleField: 'title', schema }).expect(201);
      await asTeamOwner.put(`${base}/roles/author`, {
        permissions: [...DEFAULT_ROLE_PERMISSIONS.author, 'templates.manage'],
        permissionsVersion: 0,
      }).expect(200);
      await asTeamOwner.del(base, { confirm: project.slug }).expect(204);

      // Other team's project remains completely hidden
      await asTeamOwner.get(`/api/projects/${otherProject._id}`).expect(404);
      await asTeamOwner.get(`/api/projects/${otherProject._id}/entries`).expect(404);
    });
  });

  describe('Team Admin (not assigned to the project)', () => {
    it('has full project admin entry/content CRUD on every project in their team, without owner-only permissions', async () => {
      const { project, otherProject, base, existingEntry, asTeamAdmin } = await setupHierarchy();

      const me = await asTeamAdmin.get(`${base}/me`).expect(200);
      expect(me.body).toMatchObject({
        role: null,
        isTeamAdmin: true,
        isTeamOwner: false,
        isOrgAdmin: false,
        contentTypes: null,
      });
      expect(me.body.permissions).toEqual([...DEFAULT_ROLE_PERMISSIONS.admin].sort());
      expect(me.body.permissions).not.toContain('roles.manage');
      expect(me.body.permissions).not.toContain('project.delete');

      // Full entry CRUD (read, create, update, approve, publish, trash, restore, delete forever)
      const list = await asTeamAdmin.get(`${base}/entries`).expect(200);
      expect(list.body.total).toBe(1);

      const edited = await asTeamAdmin.put(`${base}/entries/${existingEntry.id}`, {
        fields: { title: 'Team Admin Edited' }, version: existingEntry.version,
      }).expect(200);
      const submitted = await asTeamAdmin.post(`${base}/entries/${existingEntry.id}/workflow`, {
        to: 'in_review', version: edited.body.version,
      }).expect(200);
      const approved = await asTeamAdmin.post(`${base}/entries/${existingEntry.id}/workflow`, {
        to: 'approved', version: submitted.body.version,
      }).expect(200);
      await asTeamAdmin.post(`${base}/entries/${existingEntry.id}/publish`, {
        environments: ['production'], version: approved.body.version,
      }).expect(200);

      const created = (await asTeamAdmin.post(`${base}/entries`, {
        contentType: 'article', fields: { title: 'Team Admin Created' },
      }).expect(201)).body as { id: string };
      await asTeamAdmin.del(`${base}/entries/${created.id}`).expect(204);
      await asTeamAdmin.post(`${base}/entries/${created.id}/restore`).expect(200);
      await asTeamAdmin.del(`${base}/entries/${created.id}`).expect(204);
      await asTeamAdmin.del(`${base}/trash/${created.id}`).expect(204);

      // Content types, settings, audit, overview
      await asTeamAdmin.post(`${base}/content-types`, { title: 'FAQ', uid: 'faq', titleField: 'title', schema }).expect(201);
      await asTeamAdmin.patch(base, { description: 'Updated by team admin' }).expect(200);
      const overview = await asTeamAdmin.get(`${base}/overview`).expect(200);
      expect(overview.body.entries.total).toBe(1);
      expect(overview.body.recentActivity).not.toBeNull();

      // Owner-only permissions remain restricted unless explicitly a project owner
      await asTeamAdmin.put(`${base}/roles/editor`, {
        permissions: ['entries.read'], permissionsVersion: 0,
      }).expect(403);
      await asTeamAdmin.del(base, { confirm: project.slug }).expect(403);

      // Other team's project remains hidden
      await asTeamAdmin.get(`/api/projects/${otherProject._id}`).expect(404);
      await asTeamAdmin.get(`/api/projects/${otherProject._id}/entries`).expect(404);
    });
  });

  describe('Precedence: Org > Team > Project overrides lower project roles and project overrides', () => {
    it('never downgrades Org Admin, Team Owner, or Team Admin when given a restricted project role or when admin role is revoked', async () => {
      const { orgAdmin, teamOwner, teamAdmin, base, existingEntry, asOrgAdmin, asTeamOwner, asTeamAdmin, asProjectOwner } = await setupHierarchy();

      // Restrict subscriber and editor, and revoke entry delete/update from the project's `admin` role
      await asProjectOwner.put(`${base}/roles/admin`, {
        permissions: ['entries.read'],
        contentTypes: ['note'],
        permissionsVersion: 0,
      }).expect(200);
      await asProjectOwner.put(`${base}/roles/author`, {
        permissions: ['entries.read'],
        contentTypes: ['note'],
        permissionsVersion: 1,
      }).expect(200);

      // Explicitly add orgAdmin, teamOwner, and teamAdmin with restricted/lower project roles
      await asProjectOwner.post(`${base}/members`, { userId: orgAdmin._id.toHexString(), role: 'subscriber' }).expect(201);
      await asProjectOwner.post(`${base}/members`, { userId: teamOwner._id.toHexString(), role: 'author' }).expect(201);
      await asProjectOwner.post(`${base}/members`, { userId: teamAdmin._id.toHexString(), role: 'admin' }).expect(201);

      // Org Admin still has full owner permissions across all content types
      const orgMe = await asOrgAdmin.get(`${base}/me`).expect(200);
      expect(orgMe.body.contentTypes).toBeNull();
      expect(orgMe.body.permissions).toEqual([...ALL_PERMISSIONS].sort());
      await asOrgAdmin.post(`${base}/entries`, { contentType: 'article', fields: { title: 'Org Override' } }).expect(201);

      // Team Owner still has full owner permissions across all content types
      const ownerMe = await asTeamOwner.get(`${base}/me`).expect(200);
      expect(ownerMe.body.contentTypes).toBeNull();
      expect(ownerMe.body.permissions).toEqual([...ALL_PERMISSIONS].sort());
      await asTeamOwner.post(`${base}/entries`, { contentType: 'article', fields: { title: 'Team Owner Override' } }).expect(201);

      // Team Admin still has full default admin permissions across all content types (unaffected by project admin roleOverrides)
      const adminMe = await asTeamAdmin.get(`${base}/me`).expect(200);
      expect(adminMe.body.contentTypes).toBeNull();
      expect(adminMe.body.permissions).toEqual([...DEFAULT_ROLE_PERMISSIONS.admin].sort());
      const edited = await asTeamAdmin.put(`${base}/entries/${existingEntry.id}`, {
        fields: { title: 'Still Editable' }, version: existingEntry.version,
      }).expect(200);
      expect(edited.body.title).toBe('Still Editable');
    });

    it('still hides projects from regular team members who are not assigned to them', async () => {
      const { base, asTeamMember } = await setupHierarchy();
      await asTeamMember.get(base).expect(404);
      await asTeamMember.get(`${base}/entries`).expect(404);
    });
  });
});
