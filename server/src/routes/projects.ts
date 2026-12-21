import { Router, type Request, type Response } from 'express';
import type { ClientSession, UpdateFilter } from 'mongodb';
import { z } from 'zod';
import {
  DEFAULT_ROLE_PERMISSIONS,
  MAX_CUSTOM_ROLES,
  OWNER_ONLY_PERMISSIONS,
  PROJECT_ROLES,
  ROLE_LABELS,
  UID_PATTERN,
  diffFromDefaults,
  isCustomRoleKey,
  isMemberRole,
  isPermission,
  isProjectRole,
  roleContentTypes,
  roleName,
  rolePermissions,
  toUid,
  validateLocales,
  type CustomRole,
  type CustomRoleKey,
  type MemberRole,
  type Permission,
  type RoleOverride,
} from '@opencms/shared';
import { collections, withTransaction } from '../db/mongo';
import { forProject } from '../db/projectScope';
import type { ProjectDoc } from '../db/schema';
import { HttpError, badRequest, conflict, forbidden, notFound, stale } from '../http/errors';
import { objectIdString, parseBody, parseId } from '../http/validate';
import { requireAuth } from '../middleware/auth';
import { loadProject, requireAnyPermission, requirePermission } from '../middleware/access';
import { canManageOwners } from '../services/access';
import { deleteProject, projectDeletionSummary } from '../services/deletion';
import { recordAudit, target } from '../services/audit';
import { auditExportQuerySchema, auditQuerySchema, exportAuditLog, queryAuditLog } from '../services/auditQuery';
import { projectOverview } from '../services/overview';
import { loadContentTypeUids } from '../services/schemas';
import { rebuildProjectSearch } from '../services/search';
import { teamSectionBlocks } from '../services/sections';
import { blueprintsFor, findBlueprint, installBlueprint, libraryDto, saveToLibrary } from '../services/blueprints';
import { projectDto, teamDto, userDto } from '../services/dto';
import { projectLocales } from '../services/locales';
import { projectTypes } from '../services/types';
import contentTypesRouter from './contentTypes';
import globalFieldsRouter from './globalFields';
import reusableBlocksRouter from './reusableBlocks';
import blockGroupsRouter from './blockGroups';
import taxonomiesRouter from './taxonomies';
import entriesRouter from './entries';
import trashRouter from './trash';
import scheduledRouter from './scheduled';
import releasesRouter from './releases';
import exportsRouter from './exports';
import templatesRouter from './templates';
import environmentsRouter from './environments';
import tokensRouter from './tokens';
import webhooksRouter from './webhooks';
import notificationChannelsRouter from './notificationChannels';
import assetFoldersRouter from './assetFolders';
import workflowStagesRouter from './workflowStages';
import assetsRouter from './assets';
import spreadsheetsRouter from './spreadsheets';
import diagramsRouter from './diagrams';
import { notify } from '../services/notifications';

const router = Router();
const project = Router({ mergeParams: true });

router.use('/:projectId', requireAuth, loadProject, project);

// GET /api/projects/:projectId
project.get('/', async (req: Request, res: Response) => {
  const team = await collections().teams.findOne({ _id: req.project!.teamId });
  const role = req.access!.role;
  res.json({ ...projectDto(req.project!), team: team && teamDto(team), myRole: role, myRoleName: role && roleName(role, req.project!) });
});

// GET /api/projects/:projectId/me — the caller's effective permissions, so the UI
// can hide controls. The server still checks every request.
project.get('/me', (req: Request, res: Response) => {
  const a = req.access!;
  res.json({
    role: a.role,
    roleName: a.role && roleName(a.role, req.project!),
    isTeamAdmin: a.isTeamAdmin,
    isTeamOwner: a.isTeamOwner,
    isOrgAdmin: a.isOrgAdmin,
    permissions: [...a.permissions].sort(),
    contentTypes: a.contentTypes,
  });
});

// GET /api/projects/:projectId/overview — live project metrics (stages, waiting for your
// review, stale published entries, upcoming scheduled actions, open releases, recent activity).
project.get('/overview', async (req: Request, res: Response) => {
  res.json(await projectOverview(req.project!._id, req.access!, req.user!.id));
});

const updateProjectBody = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(2000).optional(),
});

// PATCH /api/projects/:projectId — slug is immutable
project.patch('/', requirePermission('settings.manage'), async (req: Request, res: Response) => {
  const body = parseBody(updateProjectBody, req.body);
  const updated = await collections().projects.findOneAndUpdate(
    { _id: req.project!._id },
    { $set: { ...body, updatedAt: new Date() } },
    { returnDocument: 'after' },
  );
  await recordAudit({ projectId: req.project!._id, actorId: req.user!.id, action: 'project.updated', details: body });
  res.json(projectDto(updated!));
});

// GET /api/projects/:projectId/deletion — what deleting the project would delete (owners)
project.get('/deletion', requirePermission('project.delete'), async (req: Request, res: Response) => {
  res.json({ project: projectDto(req.project!), ...await projectDeletionSummary(req.project!._id) });
});

// DELETE /api/projects/:projectId — owners only (project.delete is owner-only). Deletes the
// project with all its content and files (services/deletion.ts). Can't be undone, so the
// body must repeat the project's slug.
project.delete('/', requirePermission('project.delete'), async (req: Request, res: Response) => {
  const { confirm } = parseBody(z.object({ confirm: z.string().optional() }), req.body ?? {});
  if (confirm !== req.project!.slug) {
    throw badRequest(`To delete this project and everything in it, send its slug ("${req.project!.slug}") as "confirm"`, { code: 'confirmation_required' });
  }
  await deleteProject(req.project!, req.user!.id);
  res.status(204).send();
});

// ── Members ──────────────────────────────────────────────────────────────────

// Runs a membership change that may affect owners. Bumping membershipVersion first
// makes concurrent owner changes on the same project conflict (one retries and
// re-reads), so two owners demoting each other can't leave the project ownerless.
// `role`, when given, is checked again inside the transaction: deleting a custom role
// bumps membershipVersion too, so a member can't be given a role being deleted.
async function changeMembership(p: ProjectDoc, fn: (session: ClientSession) => Promise<void>, role?: MemberRole) {
  const repos = forProject(p._id);
  await withTransaction(async session => {
    const fresh = await collections().projects.findOneAndUpdate({ _id: p._id }, { $inc: { membershipVersion: 1 } }, { session, returnDocument: 'after' });
    if (role && (!fresh || !isMemberRole(role, fresh))) throw badRequest('That role no longer exists');
    await fn(session);
    if ((await repos.members.countDocuments({ role: 'owner' }, { session })) === 0) {
      throw conflict('A project must have at least one owner.');
    }
  });
}

// GET /api/projects/:projectId/members
project.get('/members', async (req: Request, res: Response) => {
  const members = await forProject(req.project!._id).members.find().toArray();
  const people = await collections().users.find({ _id: { $in: members.map(m => m.userId) } }).toArray();
  const byId = new Map(people.map(u => [u._id.toHexString(), u]));

  // Owners first, down to subscribers; custom roles after the defaults.
  const order = (r: MemberRole) => (isProjectRole(r) ? -PROJECT_ROLES.indexOf(r) : 1);
  res.json(
    members
      .sort((a, b) => order(a.role) - order(b.role))
      .map(m => {
        const u = byId.get(m.userId.toHexString());
        return u && { user: userDto(u), role: m.role, roleName: roleName(m.role, req.project!), addedAt: m.createdAt };
      })
      .filter(Boolean),
  );
});

// A default role, or one of the project's custom roles (checked against the project).
const roleField = z.string().max(80);
const memberRole = (p: ProjectDoc, role: string): MemberRole => {
  if (!isMemberRole(role, p)) throw badRequest('Unknown role');
  return role;
};
const addMemberBody = z.object({ userId: objectIdString, role: roleField });

// POST /api/projects/:projectId/members — the user must already be on the project's team.
project.post('/members', requirePermission('members.manage'), async (req: Request, res: Response) => {
  const body = parseBody(addMemberBody, req.body);
  const { userId } = body;
  const p = req.project!;
  const role = memberRole(p, body.role);
  if (role === 'owner' && !canManageOwners(req.access!)) throw forbidden('Only owners and team admins can appoint owners.');

  const { users, teamMembers } = collections();
  const targetUser = await users.findOne({ _id: { $eq: userId }, isActive: true });
  if (!targetUser) throw badRequest('User not found or inactive');
  if (targetUser.orgRole !== 'org_admin' && !(await teamMembers.findOne({ teamId: p.teamId, userId: { $eq: userId } }))) {
    throw badRequest('Add this user to the team before adding them to a project.');
  }

  const repos = forProject(p._id);
  if (await repos.members.findOne({ userId })) throw conflict('Already a member of this project');

  const now = new Date();
  await changeMembership(p, async session => {
    await repos.members.insertOne({ userId, role, addedBy: req.user!.id, createdAt: now, updatedAt: now }, { session });
    await recordAudit({ projectId: p._id, actorId: req.user!.id, action: 'member.added', target: target('user', userId), details: { role, roleName: roleName(role, p) } }, session);
  }, role);
  await notify({ userId, type: 'added_to_project', projectId: p._id, entryIds: [], title: p.name, actorId: req.user!.id });
  res.status(201).json({ userId: userId.toHexString(), role });
});

// PATCH /api/projects/:projectId/members/:userId
project.patch('/members/:userId', requirePermission('members.manage'), async (req: Request<{ userId: string }>, res: Response) => {
  const userId = parseId(req.params.userId);
  const p = req.project!;
  const role = memberRole(p, parseBody(z.object({ role: roleField }), req.body).role);
  const repos = forProject(p._id);

  const member = await repos.members.findOne({ userId });
  if (!member) throw notFound('Not a member of this project');
  if ((member.role === 'owner' || role === 'owner') && !canManageOwners(req.access!)) {
    throw forbidden('Only owners and team admins can appoint or demote owners.');
  }

  await changeMembership(p, async session => {
    await repos.members.updateOne({ userId }, { $set: { role, updatedAt: new Date() } }, { session });
    await recordAudit({
      projectId: p._id, actorId: req.user!.id, action: 'member.role_changed',
      target: target('user', userId), details: { from: member.role, to: role, fromName: roleName(member.role, p), toName: roleName(role, p) },
    }, session);
  }, role);
  res.json({ userId: userId.toHexString(), role });
});

// DELETE /api/projects/:projectId/members/:userId — members.manage, or anyone leaving the project.
project.delete('/members/:userId', async (req: Request<{ userId: string }>, res: Response) => {
  const userId = parseId(req.params.userId);
  const p = req.project!;
  const access = req.access!;
  const isSelf = userId.equals(req.user!.id);
  const repos = forProject(p._id);

  if (!isSelf && !access.permissions.has('members.manage')) throw forbidden();

  const member = await repos.members.findOne({ userId });
  if (!member) throw notFound('Not a member of this project');
  if (member.role === 'owner' && !isSelf && !canManageOwners(access)) {
    throw forbidden('Only owners and team admins can remove owners.');
  }

  await changeMembership(p, async session => {
    await repos.members.deleteOne({ userId }, { session });
    await recordAudit({
      projectId: p._id, actorId: req.user!.id, action: isSelf ? 'member.left' : 'member.removed',
      target: target('user', userId), details: { role: member.role },
    }, session);
  });
  res.status(204).send();
});

// ── Role permissions ─────────────────────────────────────────────────────────

// The default roles, then the project's custom roles, with how many members hold each.
async function rolesResponse(p: ProjectDoc) {
  const held = (await forProject(p._id).members.find({}, { projection: { role: 1 } }).toArray()).map(m => m.role);
  const members = (role: MemberRole) => held.filter(r => r === role).length;
  return {
    permissionsVersion: p.permissionsVersion,
    maxCustomRoles: MAX_CUSTOM_ROLES,
    roles: [
      ...PROJECT_ROLES.map(role => ({
        role, name: ROLE_LABELS[role], custom: false, customizable: role !== 'owner', members: members(role),
        defaults: [...DEFAULT_ROLE_PERMISSIONS[role]] as Permission[] | null,
        effective: [...rolePermissions(role, p)], contentTypes: roleContentTypes(role, p),
      })),
      ...(p.customRoles ?? []).map(r => ({
        role: r.key as MemberRole, name: r.name, custom: true, customizable: true, members: members(r.key),
        defaults: null, effective: [...rolePermissions(r.key, p)], contentTypes: r.contentTypes ?? null,
      })),
    ],
  };
}

// GET /api/projects/:projectId/roles
project.get('/roles', async (req: Request, res: Response) => {
  res.json(await rolesResponse(req.project!));
});

const stalePermissions = () => stale('These permissions were changed by someone else. Reload and try again.');
// The version the editor started from; a stale one means someone else changed roles meanwhile.
const permissionsVersion = z.number().int().nonnegative();

const setRoleBody = z.object({
  permissions: z.array(z.string()).refine(ps => ps.every(isPermission), 'Unknown permission'),
  // Content types the role's entry permissions are limited to (null: all; []: none, so its
  // entries are read only everywhere). Omitted: unchanged.
  contentTypes: z.array(z.string().regex(UID_PATTERN)).nullable().optional(),
  permissionsVersion,
});

// A custom role of the project, by its key in the URL; 404 if there's none.
function customRole(p: ProjectDoc, key: string): CustomRole {
  const r = isCustomRoleKey(key) ? p.customRoles?.find(c => c.key === key) : undefined;
  if (!r) throw notFound('Role not found');
  return r;
}

// PUT /api/projects/:projectId/roles/:role — Project Owners only. Body is the full
// desired permission set (and optionally the content types the role's entry
// permissions are limited to). For a default role only the difference from its
// defaults is stored; a custom role stores the set as it is.
project.put('/roles/:role', requirePermission('roles.manage'), async (req: Request<{ role: string }>, res: Response) => {
  const role = req.params.role;
  const p = req.project!;
  if (role === 'owner') throw badRequest('The owner role cannot be customized.');
  const custom = isCustomRoleKey(role) ? customRole(p, role) : null;
  if (!custom && !isProjectRole(role)) throw notFound('Role not found');
  const key = role as MemberRole;

  const body = parseBody(setRoleBody, req.body);
  const permissions = [...new Set(body.permissions.filter(isPermission))].sort();
  const ownerOnly = permissions.filter(x => OWNER_ONLY_PERMISSIONS.includes(x));
  if (ownerOnly.length) throw badRequest(`Only owners can hold: ${ownerOnly.join(', ')}`);

  const before = [...rolePermissions(key, p)];
  const scopeBefore = roleContentTypes(key, p);
  const scope = body.contentTypes === undefined ? scopeBefore : body.contentTypes && [...new Set(body.contentTypes)].sort();
  if (scope && body.contentTypes) {
    const known = await loadContentTypeUids(forProject(p._id));
    const unknown = scope.filter(u => !known.includes(u));
    if (unknown.length) throw badRequest(`Unknown content type: ${unknown.join(', ')}`);
  }

  let update: UpdateFilter<ProjectDoc>;
  let isDefault = false;
  if (custom) {
    update = {
      $set: { 'customRoles.$.permissions': permissions, ...(scope && { 'customRoles.$.contentTypes': scope }) },
      ...(!scope && { $unset: { 'customRoles.$.contentTypes': '' as const } }),
    };
  } else {
    const builtIn = role as Exclude<typeof key, CustomRoleKey | 'owner'>;
    const override: RoleOverride = { ...diffFromDefaults(builtIn, permissions), ...(scope && { contentTypes: scope }) };
    isDefault = override.grant.length === 0 && override.revoke.length === 0 && !scope;
    const path = `roleOverrides.${builtIn}`;
    update = isDefault ? { $unset: { [path]: '' as const } } : { $set: { [path]: override } };
  }
  const updated = await collections().projects.findOneAndUpdate(
    { _id: p._id, permissionsVersion: body.permissionsVersion, ...(custom && { 'customRoles.key': custom.key }) },
    { ...update, $inc: { permissionsVersion: 1 }, $currentDate: { updatedAt: true } },
    { returnDocument: 'after' },
  );
  if (!updated) throw stalePermissions();

  const after = [...rolePermissions(key, updated)];
  const scopeChanged = JSON.stringify(scopeBefore) !== JSON.stringify(scope);
  await recordAudit({
    projectId: p._id, actorId: req.user!.id, action: 'role.permissions_changed', target: target('role', key),
    details: {
      ...(custom && { name: custom.name }),
      granted: after.filter(x => !before.includes(x)),
      revoked: before.filter(x => !after.includes(x)),
      resetToDefaults: isDefault,
      ...(scopeChanged && { contentTypes: scope }),
    },
  });

  res.json(await rolesResponse(updated));
});

// A custom role's name: unique in the project (ignoring case), and not a default role's.
const roleNameField = z.string().trim().min(1).max(60);
function checkRoleName(p: ProjectDoc, name: string, except?: CustomRoleKey) {
  const taken = [...Object.values(ROLE_LABELS), ...(p.customRoles ?? []).filter(r => r.key !== except).map(r => r.name)];
  if (taken.some(t => t.toLowerCase() === name.toLowerCase())) throw conflict(`There's already a role called "${name}"`);
}

const createRoleBody = z.object({
  name: roleNameField,
  from: roleField,   // the role whose permissions (and content types) it starts with
  permissionsVersion,
});

// POST /api/projects/:projectId/roles — a new custom role, starting as a copy of another role
project.post('/roles', requirePermission('roles.manage'), async (req: Request, res: Response) => {
  const body = parseBody(createRoleBody, req.body);
  const p = req.project!;
  if ((p.customRoles?.length ?? 0) >= MAX_CUSTOM_ROLES) throw badRequest(`A project can have at most ${MAX_CUSTOM_ROLES} custom roles`);
  checkRoleName(p, body.name);
  const from = memberRole(p, body.from);

  // The key stays the same when the role is renamed.
  const base = toUid(body.name) || 'role';
  const keys = new Set((p.customRoles ?? []).map(r => r.key));
  let key = `custom:${base}` as CustomRoleKey;
  for (let i = 2; keys.has(key); i++) key = `custom:${base}_${i}`;
  const scope = roleContentTypes(from, p);
  const role: CustomRole = {
    key, name: body.name,
    permissions: [...rolePermissions(from, p)].filter(x => !OWNER_ONLY_PERMISSIONS.includes(x)).sort(),
    ...(scope && { contentTypes: scope }),
  };

  const updated = await collections().projects.findOneAndUpdate(
    { _id: p._id, permissionsVersion: body.permissionsVersion },
    { $push: { customRoles: role }, $inc: { permissionsVersion: 1 }, $currentDate: { updatedAt: true } },
    { returnDocument: 'after' },
  );
  if (!updated) throw stalePermissions();
  await recordAudit({ projectId: p._id, actorId: req.user!.id, action: 'role.created', target: target('role', key), details: { name: role.name, from: roleName(from, p) } });
  res.status(201).json(await rolesResponse(updated));
});

// PATCH /api/projects/:projectId/roles/:role — renames a custom role
project.patch('/roles/:role', requirePermission('roles.manage'), async (req: Request<{ role: string }>, res: Response) => {
  const { name, permissionsVersion: version } = parseBody(z.object({ name: roleNameField, permissionsVersion }), req.body);
  const p = req.project!;
  const role = customRole(p, req.params.role);
  checkRoleName(p, name, role.key);
  const updated = await collections().projects.findOneAndUpdate(
    { _id: p._id, permissionsVersion: version, 'customRoles.key': role.key },
    { $set: { 'customRoles.$.name': name }, $inc: { permissionsVersion: 1 }, $currentDate: { updatedAt: true } },
    { returnDocument: 'after' },
  );
  if (!updated) throw stalePermissions();
  await recordAudit({ projectId: p._id, actorId: req.user!.id, action: 'role.renamed', target: target('role', role.key), details: { from: role.name, to: name } });
  res.json(await rolesResponse(updated));
});

// DELETE /api/projects/:projectId/roles/:role?permissionsVersion=n — a custom role nobody holds
project.delete('/roles/:role', requirePermission('roles.manage'), async (req: Request<{ role: string }>, res: Response) => {
  const version = z.coerce.number().int().nonnegative().parse(req.query.permissionsVersion);
  const p = req.project!;
  const role = customRole(p, req.params.role);
  const repos = forProject(p._id);
  let updated: ProjectDoc | null = null;
  // Bumping membershipVersion too makes a concurrent "give someone this role" conflict.
  await withTransaction(async session => {
    const holders = await repos.members.countDocuments({ role: role.key }, { session });
    if (holders > 0) {
      throw new HttpError(409, `${holders} member${holders === 1 ? ' has' : 's have'} this role. Give them another role first.`, { code: 'role_in_use', members: holders });
    }
    updated = await collections().projects.findOneAndUpdate(
      { _id: p._id, permissionsVersion: version },
      { $pull: { customRoles: { key: role.key } }, $inc: { permissionsVersion: 1, membershipVersion: 1 }, $currentDate: { updatedAt: true } },
      { returnDocument: 'after', session },
    );
    if (!updated) throw stalePermissions();
    // Workflow stages it could move entries in or out of no longer list it.
    if (p.workflowStages?.length) {
      updated = await collections().projects.findOneAndUpdate(
        { _id: p._id },
        { $pull: { 'workflowStages.$[].enter': role.key, 'workflowStages.$[].leave': role.key } },
        { returnDocument: 'after', session },
      );
    }
    await recordAudit({ projectId: p._id, actorId: req.user!.id, action: 'role.deleted', target: target('role', role.key), details: { name: role.name } }, session);
  });
  res.json(await rolesResponse(updated!));
});

// ── Locales ──────────────────────────────────────────────────────────────────

const localesBody = z.object({
  locales: z.array(z.object({
    code: z.string().trim().toLowerCase(),
    name: z.string().trim().max(80),
    fallback: z.string().trim().toLowerCase().optional().transform(v => v || undefined),
  })).min(1),
});

// PUT /api/projects/:projectId/locales — the full list. The default locale stays as it
// is (entries' main values are in it); a removed locale takes its translations with it.
project.put('/locales', requirePermission('settings.manage'), async (req: Request, res: Response) => {
  const { locales } = parseBody(localesBody, req.body);
  const current = projectLocales(req.project!);
  const issues = validateLocales(locales, current.defaultLocale);
  if (issues.length) throw badRequest(issues[0]!, { code: 'invalid_locales', issues });

  const removed = current.locales.map(l => l.code).filter(code => !locales.some(l => l.code === code));
  const repos = forProject(req.project!._id);
  await withTransaction(async session => {
    await collections().projects.updateOne({ _id: req.project!._id }, { $set: { locales, defaultLocale: current.defaultLocale, updatedAt: new Date() } }, { session });
    if (removed.length) {
      const unset = Object.fromEntries(removed.map(code => [`translations.${code}`, '' as const]));
      await repos.entries.updateMany({}, { $unset: unset }, { session });
      await repos.published.updateMany({}, { $unset: unset }, { session });
      await rebuildProjectSearch(repos, session);   // without those translations' texts
    }
    await recordAudit({ projectId: req.project!._id, actorId: req.user!.id, action: 'locales.updated', details: { locales: locales.map(l => l.code), removed } }, session);
  });
  res.json(projectDto((await collections().projects.findOne({ _id: req.project!._id }))!));
});

// ── Schemas ──────────────────────────────────────────────────────────────────

project.use('/content-types', contentTypesRouter);
project.use('/global-fields', globalFieldsRouter);
project.use('/reusable-blocks', reusableBlocksRouter);
project.use('/block-groups', blockGroupsRouter);
project.use('/taxonomies', taxonomiesRouter);

// GET /api/projects/:projectId/sections — the team's sections as the block types a
// library blocks field gets (the builder's preview; saves fill them in on the server)
project.get('/sections', requireAnyPermission('entries.read', 'content_types.manage', 'global_fields.manage'), async (req: Request, res: Response) => {
  res.json(await teamSectionBlocks(req.project!.teamId));
});

// ── TypeScript types ─────────────────────────────────────────────────────────

// GET /api/projects/:projectId/types — the Delivery API's types, as a file to download
project.get('/types', requireAnyPermission('entries.read', 'content_types.manage', 'global_fields.manage'), async (req: Request, res: Response) => {
  res.set('Content-Disposition', `attachment; filename="${req.project!.slug}-types.ts"`).type('text/plain').send(await projectTypes(req.project!));
});

// ── Blueprints ───────────────────────────────────────────────────────────────

// GET /api/projects/:projectId/blueprints — built-in blueprints and the team library
project.get('/blueprints', requireAnyPermission('content_types.manage', 'global_fields.manage'), async (req: Request, res: Response) => {
  res.json(await blueprintsFor(req.project!));
});

// POST /api/projects/:projectId/blueprints/:id — copies one into the project
project.post('/blueprints/:id', async (req: Request<{ id: string }>, res: Response) => {
  const { kind } = await findBlueprint(req.project!, req.params.id);
  const needs: Permission[] = kind === 'content_type' ? ['content_types.manage', 'templates.manage'] : ['global_fields.manage'];
  if (!needs.every(p => req.access!.permissions.has(p))) throw forbidden();
  res.status(201).json(await installBlueprint(req.project!, req.params.id, req.user!.id));
});

const libraryBody = z.object({ kind: z.enum(['content_type', 'global_field']), uid: z.string().min(1) });

// POST /api/projects/:projectId/library — saves a content type or global field to the
// team's library (team admins), replacing an earlier copy with the same uid
project.post('/library', async (req: Request, res: Response) => {
  if (!req.access!.isTeamAdmin) throw forbidden('Only team admins can add to the team library');
  const { kind, uid } = parseBody(libraryBody, req.body);
  const [item] = await libraryDto([await saveToLibrary(req.project!, kind, uid, req.user!.id)]);
  res.json(item);
});

// ── Entries ──────────────────────────────────────────────────────────────────

project.use('/workflow', workflowStagesRouter);   // the project's own workflow stages
project.use('/entries', entriesRouter);
project.use('/trash', trashRouter);   // entries in the Trash
project.use('/scheduled', scheduledRouter);   // scheduled publishing
project.use('/releases', releasesRouter);     // content releases
project.use('/spreadsheets', spreadsheetsRouter);   // reading files for table fields
project.use('/diagrams', diagramsRouter);   // rendering diagram fields

// ── Documents ────────────────────────────────────────────────────────────────

project.use('/templates', templatesRouter);
project.use('/', exportsRouter);   // /entries/:id/exports and /exports/:id

// ── Delivery ─────────────────────────────────────────────────────────────────

project.use('/environments', environmentsRouter);
project.use('/tokens', tokensRouter);
project.use('/webhooks', webhooksRouter);
project.use('/notification-channels', notificationChannelsRouter);

// ── Assets ───────────────────────────────────────────────────────────────────

project.use('/assets', assetsRouter);
project.use('/asset-folders', assetFoldersRouter);

// ── Audit log ────────────────────────────────────────────────────────────────

// GET /api/projects/:projectId/audit — filtered & cursor-paginated project audit log.
// Returns the array directly (backward compatible) and sets X-Has-More / X-Next-Before.
project.get('/audit', requirePermission('audit.read'), async (req: Request, res: Response) => {
  const query = auditQuerySchema.parse(req.query);
  const { items, hasMore, nextBefore } = await queryAuditLog({ projectId: req.project!._id }, query);
  res.set('X-Has-More', String(hasMore));
  if (nextBefore) res.set('X-Next-Before', nextBefore);
  res.json(items);
});

// GET /api/projects/:projectId/audit/export?format=csv|json — downloads filtered audit log
project.get('/audit/export', requirePermission('audit.read'), async (req: Request, res: Response) => {
  const query = auditExportQuerySchema.parse(req.query);
  const exported = await exportAuditLog(
    { projectId: req.project!._id },
    query,
    query.format,
    `${req.project!.slug}-audit-log`,
  );
  res.set({
    'Content-Type': exported.contentType,
    'Content-Disposition': `attachment; filename="${exported.filename.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(exported.filename)}`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
    'X-Audit-Count': String(exported.count),
  }).send(exported.body);
});

export default router;