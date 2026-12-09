import type { ObjectId } from 'mongodb';
import {
  isTeamAdmin as isTeamAdminRole, permissionsForContentType, roleContentTypes, rolePermissions, type CustomStage, type MemberRole, type Permission, type TeamRole,
} from '@opencms/shared';
import { collections } from '../db/mongo';
import type { ProjectDoc } from '../db/schema';

type AccessUser = { id: ObjectId; orgRole: string };

export interface ProjectAccess {
  role: MemberRole | null;      // project membership role; null for a team admin who isn't a member
  isTeamAdmin: boolean;         // team admin or owner of the project's team, or an org admin
  permissions: Set<Permission>;
  contentTypes: string[] | null;  // the role's entry permissions apply only to these; null: all
  stages: CustomStage[];          // the project's own workflow stages, in order (shared/workflow.ts)
  workflowVersion: number;        // project.workflowVersion when access was read
}

// Team admins oversee every project in their team without being members: they
// appoint owners and can see settings and the audit log, but get no content access.
export const TEAM_ADMIN_PROJECT_PERMISSIONS: readonly Permission[] = ['members.manage', 'settings.manage', 'audit.read'];

// Effective team role: org admins act as owners of every team.
export async function teamRoleFor(user: AccessUser, teamId: ObjectId): Promise<TeamRole | null> {
  if (user.orgRole === 'org_admin') return 'team_owner';
  const m = await collections().teamMembers.findOne({ teamId, userId: user.id });
  return m?.teamRole ?? null;
}

// Returns null when the user has no access at all (callers respond 404, so a
// project's existence isn't revealed to outsiders).
export async function projectAccessFor(user: AccessUser, project: ProjectDoc): Promise<ProjectAccess | null> {
  const [member, teamRole] = await Promise.all([
    collections().projectMembers.findOne({ projectId: project._id, userId: user.id }),
    teamRoleFor(user, project.teamId),
  ]);
  const isTeamAdmin = isTeamAdminRole(teamRole);
  if (!member && !isTeamAdmin) return null;

  const permissions = member ? rolePermissions(member.role, project) : new Set<Permission>();
  if (isTeamAdmin) TEAM_ADMIN_PROJECT_PERMISSIONS.forEach(p => permissions.add(p));

  const contentTypes = member ? roleContentTypes(member.role, project) : null;
  return {
    role: member?.role ?? null, isTeamAdmin, permissions, contentTypes,
    stages: project.workflowStages ?? [], workflowVersion: project.workflowVersion ?? 0,
  };
}

// The role the project's own stages go by for an entry of this content type: none when the
// role's entry permissions don't cover it (it's read only to them), like entryPermissions.
export function stageRole(access: Pick<ProjectAccess, 'role' | 'contentTypes'>, contentType: string): MemberRole | null {
  return access.contentTypes && !access.contentTypes.includes(contentType) ? null : access.role;
}

// The caller's permissions for entries of one content type (see contentTypeScope).
export function entryPermissions(access: ProjectAccess, contentType: string): Set<Permission> {
  return permissionsForContentType(access.permissions, access.contentTypes, contentType);
}

// Assigning, changing or removing the owner role.
export function canManageOwners(access: ProjectAccess): boolean {
  return access.role === 'owner' || access.isTeamAdmin;
}
