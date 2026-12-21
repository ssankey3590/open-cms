import express, { Router, type Request, type Response } from 'express';
import { ObjectId, type ClientSession } from 'mongodb';
import { z } from 'zod';
import { SLUG_PATTERN, TEAM_ROLES, canSetTeamRole, isTeamAdmin, roleName, slugify, type TeamRole } from '@opencms/shared';
import { collections, withTransaction } from '../db/mongo';
import { badRequest, conflict, forbidden, notFound } from '../http/errors';
import { objectIdString, parseBody, parseId } from '../http/validate';
import { requireAuth, requireOrgAdmin } from '../middleware/auth';
import { loadTeam, requireTeamAdmin, requireTeamOwner } from '../middleware/access';
import { DEFAULT_LOCALE } from '@opencms/shared';
import { recordAudit, target } from '../services/audit';
import { libraryDto } from '../services/blueprints';
import { LIBRARY_TRANSFER_LIMITS, exportLibrary, importLibrary, previewImport, readLibraryFile } from '../services/libraryTransfer';
import { createDefaultEnvironments } from '../services/environments';
import { seedTeamSections } from '../services/sections';
import { deleteTeam, teamDeletionSummary } from '../services/deletion';
import teamSectionsRouter from './teamSections';
import { projectDto, teamDto, userDto } from '../services/dto';
import { notify } from '../services/notifications';

const router = Router();

router.use(requireAuth);

const slugField = z.string().regex(SLUG_PATTERN, 'Lowercase letters, numbers and hyphens only').max(60);

// GET /api/teams — org admins see every team; everyone else sees teams they belong to.
router.get('/', async (req: Request, res: Response) => {
  const { teams, teamMembers } = collections();
  const user = req.user!;

  const memberships = await teamMembers.find({ userId: user.id }).toArray();
  const roleByTeam = new Map(memberships.map(m => [m.teamId.toHexString(), m.teamRole]));

  const filter = user.orgRole === 'org_admin' ? {} : { _id: { $in: memberships.map(m => m.teamId) } };
  const list = await teams.find(filter).sort({ name: 1 }).toArray();

  res.json(list.map(t => ({
    ...teamDto(t),
    myRole: user.orgRole === 'org_admin' ? 'team_owner' : roleByTeam.get(t._id.toHexString()),
  })));
});

const createTeamBody = z.object({
  name: z.string().trim().min(1).max(120),
  slug: slugField.optional(),
  description: z.string().trim().max(2000).default(''),
  ownerId: objectIdString.optional(),   // the first team owner; defaults to the creator
});

// POST /api/teams — org admin only
router.post('/', requireOrgAdmin, async (req: Request, res: Response) => {
  const body = parseBody(createTeamBody, req.body);
  const slug = body.slug ?? slugify(body.name);
  if (!slug) throw badRequest('Could not derive a slug from the name; provide one');

  const { teams, teamMembers, users } = collections();
  const ownerId = body.ownerId ?? req.user!.id;
  if (body.ownerId && !(await users.findOne({ _id: body.ownerId, isActive: true }))) {
    throw badRequest('The team owner must be an active user');
  }

  const now = new Date();
  const team = {
    _id: new ObjectId(),
    name: body.name,
    slug,
    description: body.description,
    createdBy: req.user!.id,
    createdAt: now,
    updatedAt: now,
  };

  await withTransaction(async session => {
    await teams.insertOne(team, { session });
    // A member, so they're listed on the team's Members tab like everyone else.
    await teamMembers.insertOne({ _id: new ObjectId(), teamId: team._id, userId: ownerId, teamRole: 'team_owner', createdAt: now }, { session });
    await seedTeamSections(team._id, req.user!.id, session);
    await recordAudit({ teamId: team._id, actorId: req.user!.id, action: 'team.created', target: target('team', team._id) }, session);
  });

  res.status(201).json(teamDto(team));
});

// ── Routes for one team ──────────────────────────────────────────────────────

const team = Router({ mergeParams: true });
router.use('/:teamId', loadTeam, team);

// GET /api/teams/:teamId
team.get('/', (req: Request, res: Response) => {
  res.json({ ...teamDto(req.team!), myRole: req.teamRole });
});

const updateTeamBody = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(2000).optional(),
});

// PATCH /api/teams/:teamId — slug is immutable
team.patch('/', requireTeamAdmin, async (req: Request, res: Response) => {
  const body = parseBody(updateTeamBody, req.body);
  const updated = await collections().teams.findOneAndUpdate(
    { _id: req.team!._id },
    { $set: { ...body, updatedAt: new Date() } },
    { returnDocument: 'after' },
  );
  res.json(teamDto(updated!));
});

// GET /api/teams/:teamId/deletion — what deleting the team would delete (team owners)
team.get('/deletion', requireTeamOwner, async (req: Request, res: Response) => {
  res.json({ team: teamDto(req.team!), ...await teamDeletionSummary(req.team!._id) });
});

// DELETE /api/teams/:teamId — team owners (and org admins) only. Deletes the team and everything in it:
// members, library, sections and every project with all its content and files
// (services/teamDeletion.ts). Can't be undone, so the body must repeat the team's slug.
team.delete('/', requireTeamOwner, async (req: Request, res: Response) => {
  const { confirm } = parseBody(z.object({ confirm: z.string().optional() }), req.body ?? {});
  if (confirm !== req.team!.slug) {
    throw badRequest(`To delete this team and everything in it, send its slug ("${req.team!.slug}") as "confirm"`, { code: 'confirmation_required' });
  }
  await deleteTeam(req.team!, req.user!.id);
  res.status(204).send();
});

// GET /api/teams/:teamId/members
team.get('/members', async (req: Request, res: Response) => {
  const { teamMembers, users } = collections();
  const members = await teamMembers.find({ teamId: req.team!._id }).toArray();
  const people = await users.find({ _id: { $in: members.map(m => m.userId) } }).toArray();
  const byId = new Map(people.map(u => [u._id.toHexString(), u]));

  res.json(
    members
      .map(m => {
        const u = byId.get(m.userId.toHexString());
        return u && { user: userDto(u), teamRole: m.teamRole, joinedAt: m.createdAt };
      })
      .filter(Boolean),
  );
});

// Team admins manage admins and members; only owners give or take the owner role.
function checkTeamRoleChange(req: Request, current: TeamRole | null, next: TeamRole | null) {
  if (!canSetTeamRole(req.teamRole, current, next)) throw forbidden('Only team owners can appoint, change or remove team owners');
}

// A team always keeps an owner: refuses to demote or remove its last one. Bumping the
// team's membershipVersion makes concurrent owner changes write-conflict (one retries and
// re-reads), so two owners demoting each other can't leave the team ownerless.
async function keepAnOwner(teamId: ObjectId, current: TeamRole, next: TeamRole | null, session: ClientSession) {
  if (current !== 'team_owner' || next === 'team_owner') return;
  const { teams, teamMembers } = collections();
  await teams.updateOne({ _id: teamId }, { $inc: { membershipVersion: 1 } }, { session });
  const owners = await teamMembers.countDocuments({ teamId, teamRole: 'team_owner' }, { session });
  if (owners <= 1) throw conflict('A team needs an owner. Appoint another owner first.');
}

const memberBody = z.object({
  userId: objectIdString,
  teamRole: z.enum(TEAM_ROLES).default('member'),
});

// POST /api/teams/:teamId/members
team.post('/members', requireTeamAdmin, async (req: Request, res: Response) => {
  const { userId, teamRole } = parseBody(memberBody, req.body);
  const { users, teamMembers } = collections();

  checkTeamRoleChange(req, null, teamRole);
  if (!(await users.findOne({ _id: userId, isActive: true }))) throw badRequest('User not found or inactive');
  if (await teamMembers.findOne({ teamId: req.team!._id, userId })) throw conflict('Already a member of this team');

  await teamMembers.insertOne({ _id: new ObjectId(), teamId: req.team!._id, userId, teamRole, createdAt: new Date() });
  await recordAudit({
    teamId: req.team!._id, actorId: req.user!.id, action: 'team_member.added',
    target: target('user', userId), details: { teamRole },
  });
  await notify({ userId, type: 'added_to_team', teamId: req.team!._id, entryIds: [], title: req.team!.name, actorId: req.user!.id });
  res.status(201).json({ userId: userId.toHexString(), teamRole });
});

// PATCH /api/teams/:teamId/members/:userId
team.patch('/members/:userId', requireTeamAdmin, async (req: Request<{ userId: string }>, res: Response) => {
  const userId = parseId(req.params.userId);
  const { teamRole } = parseBody(z.object({ teamRole: z.enum(TEAM_ROLES) }), req.body);

  const { teamMembers } = collections();
  await withTransaction(async session => {
    const membership = await teamMembers.findOne({ teamId: req.team!._id, userId }, { session });
    if (!membership) throw notFound('Not a member of this team');
    const targetUser = await collections().users.findOne({ _id: userId }, { session, projection: { orgRole: 1 } });
    const effectiveRole: TeamRole = targetUser?.orgRole === 'org_admin' ? 'team_owner' : membership.teamRole;
    checkTeamRoleChange(req, effectiveRole, teamRole);
    await keepAnOwner(req.team!._id, membership.teamRole, teamRole, session);
    // Matching the role read keeps a concurrent change from slipping past the check.
    const result = await teamMembers.updateOne({ _id: membership._id, teamRole: membership.teamRole }, { $set: { teamRole } }, { session });
    if (result.matchedCount === 0) throw conflict('Their team role just changed; reload and try again');

    await recordAudit({
      teamId: req.team!._id, actorId: req.user!.id, action: 'team_member.role_changed',
      target: target('user', userId), details: { teamRole },
    }, session);
  });
  res.json({ userId: userId.toHexString(), teamRole });
});

// DELETE /api/teams/:teamId/members/:userId
// Also removes the user from the team's projects. Refused if they're the only
// owner of any of those projects: appoint another owner first.
team.delete('/members/:userId', requireTeamAdmin, async (req: Request<{ userId: string }>, res: Response) => {
  const userId = parseId(req.params.userId);
  const teamId = req.team!._id;
  const { teamMembers, projects, projectMembers } = collections();

  await withTransaction(async session => {
    const membership = await teamMembers.findOne({ teamId, userId }, { session });
    if (!membership) throw notFound('Not a member of this team');
    const targetUser = await collections().users.findOne({ _id: userId }, { session, projection: { orgRole: 1 } });
    const effectiveRole: TeamRole = targetUser?.orgRole === 'org_admin' ? 'team_owner' : membership.teamRole;
    checkTeamRoleChange(req, effectiveRole, null);
    await keepAnOwner(teamId, membership.teamRole, null, session);

    const teamProjectIds = (await projects.find({ teamId }, { session, projection: { _id: 1 } }).toArray()).map(p => p._id);
    const owned = await projectMembers
      .find({ projectId: { $in: teamProjectIds }, userId, role: 'owner' }, { session })
      .toArray();

    for (const o of owned) {
      const owners = await projectMembers.countDocuments({ projectId: o.projectId, role: 'owner' }, { session });
      if (owners <= 1) throw conflict('This user is the only owner of a project in this team. Appoint another owner first.');
      // Conflicts with any concurrent owner change on the same project (see routes/projects.ts).
      await projects.updateOne({ _id: o.projectId }, { $inc: { membershipVersion: 1 } }, { session });
    }

    await projectMembers.deleteMany({ projectId: { $in: teamProjectIds }, userId }, { session });
    await teamMembers.deleteOne({ _id: membership._id }, { session });
    await recordAudit({ teamId, actorId: req.user!.id, action: 'team_member.removed', target: target('user', userId) }, session);
  });

  res.status(204).send();
});

// GET /api/teams/:teamId/library — content types and global fields saved for the team's projects
team.get('/library', async (req: Request, res: Response) => {
  const docs = await collections().teamBlueprints.find({ teamId: req.team!._id }).sort({ title: 1 }).toArray();
  res.json(await libraryDto(docs));
});

// GET /api/teams/:teamId/library/export?ids=a,b&sections=x,y — the library and the team's
// sections (or some of them) as a file, to import into a team in another installation
team.get('/library/export', async (req: Request, res: Response) => {
  const ids = typeof req.query.ids === 'string' ? req.query.ids.split(',').filter(Boolean).map(id => parseId(id)) : undefined;
  const sections = typeof req.query.sections === 'string' ? req.query.sections.split(',').filter(Boolean) : undefined;
  const file = await exportLibrary(req.team!, ids, sections);
  await recordAudit({ teamId: req.team!._id, actorId: req.user!.id, action: 'library.exported', details: { items: file.items.length } });
  res.set('Content-Disposition', `attachment; filename="${req.team!.slug}-library-${file.exportedAt.slice(0, 10)}.json"`).json(file);
});

// The file is the raw request body (any content type), so it isn't held to the
// app-wide 1 MB JSON limit; a body sent as application/json arrives already parsed.
const libraryFile = express.text({ type: () => true, limit: LIBRARY_TRANSFER_LIMITS.maxBytes });
const fileFrom = (req: Request) => {
  if (req.body === undefined || req.body === '' || (typeof req.body === 'object' && !Object.keys(req.body).length)) throw badRequest('Send the library file as the request body');
  return readLibraryFile(req.body);
};

// POST /api/teams/:teamId/library/import/preview — what importing the file would do
team.post('/library/import/preview', requireTeamAdmin, libraryFile, async (req: Request, res: Response) => {
  const file = fileFrom(req);
  res.json({ team: file.team, exportedAt: file.exportedAt, items: await previewImport(req.team!._id, file) });
});

// POST /api/teams/:teamId/library/import[?acknowledgeBreakingChanges=true] — adds new items
// and replaces changed ones. To import only some, send a file with just those (the client
// filters it). Sections that change flexible content types may need the acknowledgement.
team.post('/library/import', requireTeamAdmin, libraryFile, async (req: Request, res: Response) => {
  const file = fileFrom(req);
  res.json({ items: await importLibrary(req.team!, file, req.user!.id, req.query.acknowledgeBreakingChanges === 'true') });
});

// DELETE /api/teams/:teamId/library/:id — projects that copied it keep their copy
team.delete('/library/:id', requireTeamAdmin, async (req: Request<{ id: string }>, res: Response) => {
  const doc = await collections().teamBlueprints.findOneAndDelete({ _id: parseId(req.params.id), teamId: req.team!._id });
  if (!doc) throw notFound('Not in the library');
  await recordAudit({ teamId: req.team!._id, actorId: req.user!.id, action: 'library.removed', target: target(doc.kind, doc.uid), details: { title: doc.title } });
  res.status(204).send();
});

// The sections flexible documents in the team's projects are written with
team.use('/sections', teamSectionsRouter);

// GET /api/teams/:teamId/projects — team admins see all; members see projects they belong to.
team.get('/projects', async (req: Request, res: Response) => {
  const { projects, projectMembers } = collections();
  const teamProjects = await projects.find({ teamId: req.team!._id }).sort({ name: 1 }).toArray();

  const memberships = await projectMembers
    .find({ userId: req.user!.id, projectId: { $in: teamProjects.map(p => p._id) } })
    .toArray();
  const roleByProject = new Map(memberships.map(m => [m.projectId.toHexString(), m.role]));

  const visible = isTeamAdmin(req.teamRole)
    ? teamProjects
    : teamProjects.filter(p => roleByProject.has(p._id.toHexString()));

  res.json(visible.map(p => {
    const myRole = roleByProject.get(p._id.toHexString()) ?? null;
    return { ...projectDto(p), myRole, myRoleName: myRole && roleName(myRole, p) };
  }));
});

const createProjectBody = z.object({
  name: z.string().trim().min(1).max(120),
  slug: slugField.optional(),
  description: z.string().trim().max(2000).default(''),
  ownerId: objectIdString.optional(),   // defaults to the creator
});

// POST /api/teams/:teamId/projects — team admins create projects and appoint the first owner.
team.post('/projects', requireTeamAdmin, async (req: Request, res: Response) => {
  const body = parseBody(createProjectBody, req.body);
  const slug = body.slug ?? slugify(body.name);
  if (!slug) throw badRequest('Could not derive a slug from the name; provide one');

  const teamId = req.team!._id;
  const ownerId = body.ownerId ?? req.user!.id;
  const { projects, projectMembers, teamMembers } = collections();

  if (body.ownerId) {
    const ownerUser = await collections().users.findOne({ _id: { $eq: body.ownerId }, isActive: true });
    if (!ownerUser || (ownerUser.orgRole !== 'org_admin' && !(await teamMembers.findOne({ teamId, userId: { $eq: body.ownerId } })))) {
      throw badRequest('The owner must be a member of this team');
    }
  }

  const now = new Date();
  const project = {
    _id: new ObjectId(),
    teamId,
    name: body.name,
    slug,
    description: body.description,
    roleOverrides: {},
    permissionsVersion: 0,
    membershipVersion: 0,
    locales: [DEFAULT_LOCALE],
    defaultLocale: DEFAULT_LOCALE.code,
    createdBy: req.user!.id,
    createdAt: now,
    updatedAt: now,
  };

  await withTransaction(async session => {
    await projects.insertOne(project, { session });
    await projectMembers.insertOne(
      { _id: new ObjectId(), projectId: project._id, userId: ownerId, role: 'owner', addedBy: req.user!.id, createdAt: now, updatedAt: now },
      { session },
    );
    await createDefaultEnvironments(project._id, session);
    await recordAudit({
      projectId: project._id, teamId, actorId: req.user!.id, action: 'project.created',
      target: target('project', project._id), details: { ownerId: ownerId.toHexString() },
    }, session);
  });

  res.status(201).json(projectDto(project));
});

export default router;