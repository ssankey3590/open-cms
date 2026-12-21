import type { NextFunction, Request, Response } from 'express';
import { isTeamAdmin, isTeamOwner, type Permission } from '@opencms/shared';
import { collections } from '../db/mongo';
import { forbidden, notFound } from '../http/errors';
import { parseId } from '../http/validate';
import { projectAccessFor, teamRoleFor } from '../services/access';

// For routes under /teams/:teamId. Non-members get a 404, not a 403.
export async function loadTeam(req: Request<{ teamId?: string }>, _res: Response, next: NextFunction) {
  const team = await collections().teams.findOne({ _id: parseId(req.params.teamId, 'Team') });
  if (!team) throw notFound('Team not found');

  const teamRole = await teamRoleFor(req.user!, team._id);
  if (!teamRole) throw notFound('Team not found');

  req.team = team;
  req.teamRole = teamRole;
  next();
}

// Team admins and owners (and org admins, who act as owners).
export function requireTeamAdmin(req: Request, _res: Response, next: NextFunction) {
  if (!isTeamAdmin(req.teamRole)) throw forbidden();
  next();
}

// Team owners (and org admins): deleting the team.
export function requireTeamOwner(req: Request, _res: Response, next: NextFunction) {
  if (!isTeamOwner(req.teamRole)) throw forbidden();
  next();
}

// For routes under /projects/:projectId. Resolves the caller's effective permissions.
export async function loadProject(req: Request<{ projectId?: string }>, _res: Response, next: NextFunction) {
  const project = await collections().projects.findOne({ _id: parseId(req.params.projectId, 'Project') });
  if (!project) throw notFound('Project not found');

  const access = await projectAccessFor(req.user!, project);
  if (!access) throw notFound('Project not found');

  req.project = project;
  req.access = access;
  next();
}

// Any one of the permissions is enough (e.g. reading schemas).
export function requireAnyPermission(...permissions: Permission[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!permissions.some(p => req.access?.permissions.has(p))) throw forbidden();
    next();
  };
}

export function requirePermission(...permissions: Permission[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!permissions.every(p => req.access?.permissions.has(p))) throw forbidden();
    next();
  };
}
