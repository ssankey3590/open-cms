import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ObjectId } from 'mongodb';
import type { FieldDef } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import { runDueJobs } from '../src/services/jobs';
import { seedTeamSections } from '../src/services/sections';
import { memoryStore, setStore } from '../src/services/storage';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

let store: ReturnType<typeof memoryStore>;
beforeEach(() => { store = memoryStore(); setStore(store); });
afterEach(() => setStore(null));

const schema: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'photo', displayName: 'Photo', type: 'asset', options: { kind: 'image' } },
];

// A team with a project full of content, and a second team that must survive.
async function setup() {
  const orgAdmin = await createUser({ orgRole: 'org_admin' });
  const teamAdmin = await createUser();
  const owner = await createUser();
  const teamOwner = await createUser();
  const team = await createTeam([[teamOwner, 'team_owner'], [teamAdmin, 'team_admin'], [owner, 'member']]);
  await seedTeamSections(team._id, orgAdmin._id);
  const project = await createProject(team._id, [[owner, 'owner']]);
  const other = await createTeam([[owner, 'member']]);
  const otherProject = await createProject(other._id, [[owner, 'owner']]);

  const cookie = await cookieFor(owner);
  const base = `/api/projects/${project._id}`;
  for (const b of [base, `/api/projects/${otherProject._id}`]) {
    await api().post(`${b}/content-types`).set('Cookie', cookie).send({ title: 'Article', schema }).expect(201);
    const image = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#336699' } }).png().toBuffer();
    const asset = await api().post(`${b}/assets`).set('Cookie', cookie).set('Content-Type', 'image/png').set('X-Filename', 'a.png').send(image).expect(201);
    const entry = await api().post(`${b}/entries`).set('Cookie', cookie)
      .send({ contentType: 'article', fields: { title: 'Hello', photo: asset.body.id } }).expect(201);
    await api().post(`${b}/entries/${entry.body.id}/publish`).set('Cookie', cookie).send({ environments: ['production'], version: entry.body.version }).expect(200);
    await api().post(`${b}/tokens`).set('Cookie', cookie).send({ name: 'Website', environment: 'production' }).expect(201);
  }
  const token = (await api().post(`${base}/tokens`).set('Cookie', cookie).send({ name: 'Site', environment: 'production' })).body.token as string;
  return { orgAdmin, teamOwner, teamAdmin, owner, team, project, other, otherProject, token };
}

const projectData = async (projectId: ObjectId) => {
  const c = collections();
  const counts = await Promise.all([
    c.projects, c.projectMembers, c.contentTypes, c.contentTypeVersions, c.entries, c.entryVersions, c.documentTemplates,
    c.environments, c.publishedEntries, c.deliveryTokens, c.assets,
  ].map(coll => (coll === c.projects ? c.projects.countDocuments({ _id: projectId }) : (coll as typeof c.entries).countDocuments({ projectId }))));
  return counts.reduce((a, b) => a + b, 0);
};
const filesOf = (projectId: ObjectId) => [...store.files.keys()].filter(k => k.startsWith(`projects/${projectId.toHexString()}/`));

describe('deleting a team', () => {
  it('is for team owners and org admins only, and needs the team slug as confirmation', async () => {
    const { orgAdmin, teamOwner, teamAdmin, team } = await setup();
    expect((await api().get(`/api/teams/${team._id}/deletion`).set('Cookie', await cookieFor(teamOwner))).status).toBe(200);
    expect((await api().delete(`/api/teams/${team._id}`).set('Cookie', await cookieFor(teamAdmin)).send({ confirm: team.slug })).status).toBe(403);
    expect((await api().get(`/api/teams/${team._id}/deletion`).set('Cookie', await cookieFor(teamAdmin))).status).toBe(403);

    const none = await api().delete(`/api/teams/${team._id}`).set('Cookie', await cookieFor(orgAdmin));
    expect(none.status).toBe(400);
    expect(none.body.details).toEqual({ code: 'confirmation_required' });
    const wrong = await api().delete(`/api/teams/${team._id}`).set('Cookie', await cookieFor(orgAdmin)).send({ confirm: 'something-else' });
    expect(wrong.status).toBe(400);
    expect(await collections().teams.countDocuments({ _id: team._id })).toBe(1);
  });

  it('summarizes what would be deleted', async () => {
    const { orgAdmin, team, project } = await setup();
    const res = await api().get(`/api/teams/${team._id}/deletion`).set('Cookie', await cookieFor(orgAdmin));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      team: { id: team._id.toHexString(), slug: team.slug },
      projects: [{ id: project._id.toHexString(), name: project.name }],
      members: 3, contentTypes: 1, entries: 1, assets: 1, globalFields: 0, libraryItems: 0,
    });
    expect(res.body.sections).toBeGreaterThan(0);
  });

  it('can be done by a team owner', async () => {
    const { teamOwner, team } = await setup();
    expect((await api().delete(`/api/teams/${team._id}`).set('Cookie', await cookieFor(teamOwner)).send({ confirm: team.slug })).status).toBe(204);
    expect(await collections().teams.countDocuments({ _id: team._id })).toBe(0);
  });

  it('deletes the team, its projects and all their content and files, leaving other teams alone', async () => {
    const { orgAdmin, owner, team, project, other, otherProject, token } = await setup();
    expect(await projectData(project._id)).toBeGreaterThan(0);
    expect(filesOf(project._id).length).toBeGreaterThan(0);
    const otherBefore = { data: await projectData(otherProject._id), files: filesOf(otherProject._id).length };

    const res = await api().delete(`/api/teams/${team._id}`).set('Cookie', await cookieFor(orgAdmin)).send({ confirm: team.slug });
    expect(res.status).toBe(204);

    // Gone at once: the team, its projects, and the way in for websites.
    expect((await api().get(`/api/teams/${team._id}`).set('Cookie', await cookieFor(orgAdmin))).status).toBe(404);
    expect((await api().get(`/api/projects/${project._id}`).set('Cookie', await cookieFor(owner))).status).toBe(404);
    expect((await api().get('/v1/delivery/entries/article').set('Authorization', `Bearer ${token}`)).status).toBe(401);
    const c = collections();
    expect(await c.teamMembers.countDocuments({ teamId: team._id })).toBe(0);
    expect(await c.teamSections.countDocuments({ teamId: team._id })).toBe(0);

    // The rest goes in the background.
    await runDueJobs();
    expect(await projectData(project._id)).toBe(0);
    expect(filesOf(project._id)).toEqual([]);
    expect(await c.auditLog.countDocuments({ $or: [{ teamId: team._id }, { projectId: project._id }] })).toBe(0);
    expect(await c.auditLog.findOne({ action: 'team.deleted' })).toMatchObject({
      actorId: orgAdmin._id, details: { name: team.name, slug: team.slug, projects: [project.name] },
    });

    expect(await c.teams.countDocuments({ _id: other._id })).toBe(1);
    expect(await projectData(otherProject._id)).toBe(otherBefore.data);
    expect(filesOf(otherProject._id)).toHaveLength(otherBefore.files);
    expect((await api().get('/api/teams').set('Cookie', await cookieFor(owner))).body).toEqual([expect.objectContaining({ id: other._id.toHexString() })]);
  });
});

describe('deleting a project', () => {
  it('is for project owners, team owners, and org admins only, and needs the project slug as confirmation', async () => {
    const { orgAdmin, teamOwner, teamAdmin, owner, team, project } = await setup();
    const admin = await createUser();
    await collections().projectMembers.insertOne({
      _id: new ObjectId(), projectId: project._id, userId: admin._id, role: 'admin', addedBy: owner._id, createdAt: new Date(), updatedAt: new Date(),
    });
    await collections().teamMembers.insertOne({ _id: new ObjectId(), teamId: team._id, userId: admin._id, teamRole: 'member', createdAt: new Date() });

    // Project admins and non-owner team admins cannot delete a project.
    for (const who of [admin, teamAdmin]) {
      expect((await api().delete(`/api/projects/${project._id}`).set('Cookie', await cookieFor(who)).send({ confirm: project.slug })).status).toBe(403);
      expect((await api().get(`/api/projects/${project._id}/deletion`).set('Cookie', await cookieFor(who))).status).toBe(403);
    }
    // Team owners and org admins inherit project owner permissions (including project.delete).
    for (const who of [teamOwner, orgAdmin]) {
      expect((await api().get(`/api/projects/${project._id}/deletion`).set('Cookie', await cookieFor(who))).status).toBe(200);
    }
    const none = await api().delete(`/api/projects/${project._id}`).set('Cookie', await cookieFor(owner));
    expect(none.status).toBe(400);
    expect(none.body.details).toEqual({ code: 'confirmation_required' });
    expect((await api().delete(`/api/projects/${project._id}`).set('Cookie', await cookieFor(owner)).send({ confirm: 'nope' })).status).toBe(400);
    expect(await collections().projects.countDocuments({ _id: project._id })).toBe(1);
  });

  it('summarizes what would be deleted', async () => {
    const { owner, project } = await setup();
    const res = await api().get(`/api/projects/${project._id}/deletion`).set('Cookie', await cookieFor(owner));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      project: { id: project._id.toHexString(), slug: project.slug },
      members: 1, contentTypes: 1, entries: 1, assets: 1, globalFields: 0, environments: 3,
    });
  });

  it('deletes the project with all its content and files, leaving the team and its other projects alone', async () => {
    const { owner, team, project, otherProject, token } = await setup();
    const sibling = await createProject(team._id, [[owner, 'owner']]);
    await collections().teamBlueprints.insertOne({
      _id: new ObjectId(), teamId: team._id, kind: 'global_field', uid: 'kept', title: 'Kept', description: '', schema: [], version: 1,
      sourceProjectId: project._id, createdBy: owner._id, updatedBy: owner._id, createdAt: new Date(), updatedAt: new Date(),
    });
    const otherBefore = { data: await projectData(otherProject._id), files: filesOf(otherProject._id).length };

    const res = await api().delete(`/api/projects/${project._id}`).set('Cookie', await cookieFor(owner)).send({ confirm: project.slug });
    expect(res.status).toBe(204);
    expect((await api().get(`/api/projects/${project._id}`).set('Cookie', await cookieFor(owner))).status).toBe(404);
    expect((await api().get('/v1/delivery/entries/article').set('Authorization', `Bearer ${token}`)).status).toBe(401);

    await runDueJobs();
    const c = collections();
    expect(await projectData(project._id)).toBe(0);
    expect(filesOf(project._id)).toEqual([]);
    expect(await c.auditLog.countDocuments({ projectId: project._id })).toBe(0);
    expect(await c.auditLog.findOne({ action: 'project.deleted' })).toMatchObject({
      teamId: team._id, actorId: owner._id, details: { name: project.name, slug: project.slug },
    });
    expect(await c.teamBlueprints.findOne({ uid: 'kept' })).not.toHaveProperty('sourceProjectId');

    expect(await c.teams.countDocuments({ _id: team._id })).toBe(1);
    expect(await c.projects.countDocuments({ _id: sibling._id })).toBe(1);
    expect(await projectData(otherProject._id)).toBe(otherBefore.data);
    expect(filesOf(otherProject._id)).toHaveLength(otherBefore.files);
  });
});
