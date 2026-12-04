// Deleting a team or a project deletes everything in it. A project's content: content
// types, entries, history, templates, exports, assets, environments, published copies,
// tokens, webhooks, audit and stored files. A team: its members, library and sections,
// and all its projects.
//
// One transaction removes everything that leads to the data: the team (with its
// memberships, library and sections), the projects and their members, delivery tokens,
// webhooks and assets (the only records public URLs look up), and queues a
// `project_purge` job per project. The job then deletes the rest of each project's
// records and its files, outside a transaction (a project's history can be far more than
// one transaction should hold); it only deletes, so a retry after a failure picks up
// where it stopped.
import { ObjectId, type ClientSession } from 'mongodb';
import { collections, withTransaction } from '../db/mongo';
import { forProject } from '../db/projectScope';
import type { ProjectDoc, TeamDoc } from '../db/schema';
import { recordAudit, target } from './audit';
import { enqueueJob, registerJob } from './jobs';
import { getStore } from './storage';

// What deleting projects would delete, for the confirmations.
async function contentCounts(ids: ObjectId[]) {
  const c = collections();
  const projectId = { $in: ids };
  const [contentTypes, globalFields, entries, templates, assets] = await Promise.all([
    c.contentTypes.countDocuments({ projectId }),
    c.globalFields.countDocuments({ projectId }),
    c.entries.countDocuments({ projectId }),
    c.documentTemplates.countDocuments({ projectId }),
    c.assets.countDocuments({ projectId }),
  ]);
  return { contentTypes, globalFields, entries, templates, assets };
}

export async function teamDeletionSummary(teamId: ObjectId) {
  const c = collections();
  const projects = await c.projects.find({ teamId }, { projection: { name: 1 } }).sort({ name: 1 }).toArray();
  const [counts, members, sections, libraryItems] = await Promise.all([
    contentCounts(projects.map(p => p._id)),
    c.teamMembers.countDocuments({ teamId }),
    c.teamSections.countDocuments({ teamId }),
    c.teamBlueprints.countDocuments({ teamId }),
  ]);
  return { projects: projects.map(p => ({ id: p._id.toHexString(), name: p.name })), members, ...counts, sections, libraryItems };
}

export async function projectDeletionSummary(projectId: ObjectId) {
  const c = collections();
  const [counts, members, environments] = await Promise.all([
    contentCounts([projectId]),
    c.projectMembers.countDocuments({ projectId }),
    c.environments.countDocuments({ projectId }),
  ]);
  return { members, ...counts, environments };
}

// Inside a transaction: removes the projects and everything leading to their data, and
// queues the purge of the rest.
async function removeProjects(ids: ObjectId[], session: ClientSession) {
  const c = collections();
  const projectId = { $in: ids };
  // Anything concurrently reading or changing these conflicts with the deletes and retries.
  await c.projects.deleteMany({ _id: projectId }, { session });
  await c.projectMembers.deleteMany({ projectId }, { session });
  await c.deliveryTokens.deleteMany({ projectId }, { session });
  await c.webhooks.deleteMany({ projectId }, { session });
  await c.assets.deleteMany({ projectId }, { session });
  await c.auditLog.deleteMany({ projectId }, { session });
  // Exports and webhook deliveries waiting to run would find nothing left to work on.
  await c.jobs.deleteMany({ status: 'queued', 'payload.projectId': { $in: ids.map(id => id.toHexString()) } }, { session });
  for (const id of ids) await enqueueJob('project_purge', { projectId: id.toHexString() }, session, 5);
}

export async function deleteTeam(team: TeamDoc, actorId: ObjectId): Promise<void> {
  const c = collections();
  await withTransaction(async session => {
    const projects = await c.projects.find({ teamId: team._id }, { session, projection: { name: 1 } }).toArray();
    await c.teams.deleteOne({ _id: team._id }, { session });
    await c.teamMembers.deleteMany({ teamId: team._id }, { session });
    await c.teamBlueprints.deleteMany({ teamId: team._id }, { session });
    await c.teamSections.deleteMany({ teamId: team._id }, { session });
    await c.auditLog.deleteMany({ teamId: team._id }, { session });
    await removeProjects(projects.map(p => p._id), session);

    // Org-level (no teamId), so it outlives the team.
    await recordAudit({
      actorId, action: 'team.deleted', target: target('team', team._id),
      details: { name: team.name, slug: team.slug, projects: projects.map(p => p.name) },
    }, session);
  });
}

export async function deleteProject(project: ProjectDoc, actorId: ObjectId): Promise<void> {
  await withTransaction(async session => {
    await removeProjects([project._id], session);
    // The team library keeps what was saved from it, without the link back.
    await collections().teamBlueprints.updateMany({ sourceProjectId: project._id }, { $unset: { sourceProjectId: '' } }, { session });
    // Team-level (no projectId), so it outlives the project.
    await recordAudit({
      teamId: project.teamId, actorId, action: 'project.deleted', target: target('project', project._id),
      details: { name: project.name, slug: project.slug },
    }, session);
  });
}

// Deletes what's left of a deleted project: its records and its files.
export async function purgeProject(projectId: ObjectId): Promise<void> {
  // Every collection forProject() reaches, so a new project-scoped one is covered too.
  for (const repo of Object.values(forProject(projectId))) {
    if (repo instanceof ObjectId) continue;   // its projectId
    await repo.deleteMany();
  }
  await getStore().deletePrefix(`projects/${projectId.toHexString()}/`);
}

registerJob('project_purge', {
  run: async payload => {
    const projectId = new ObjectId(String(payload.projectId));
    // Never purge a project that exists (a job queued by mistake, or replayed).
    if (await collections().projects.findOne({ _id: projectId }, { projection: { _id: 1 } })) return;
    await purgeProject(projectId);
  },
});
