import type { ObjectId } from 'mongodb';
import {
  DEFAULT_ROLE_PERMISSIONS, isTeamAdmin as isTeamAdminRole, isTeamOwner as isTeamOwnerRole,
  permissionsForContentType, roleContentTypes, rolePermissions,
  type CustomStage, type MemberRole, type Permission, type StageRole, type TeamRole,
} from '@opencms/shared';
import { collections } from '../db/mongo';
import type { ProjectDoc } from '../db/schema';

type AccessUser = { id: ObjectId; orgRole: string };

export interface ProjectAccess {
  role: MemberRole | null;      // explicit project membership role; null when access is inherited from Org/Team
  isTeamAdmin: boolean;         // team admin or owner of the project's team, or an org admin
  isTeamOwner: boolean;         // team owner of the project's team, or an org admin
  isOrgAdmin: boolean;          // org admin (highest level in Org > Team > Project)
  permissions: Set<Permission>;
  contentTypes: string[] | null;  // the role's entry permissions apply only to these; null: all
  stages: CustomStage[];          // the project's own workflow stages, in order (shared/workflow.ts)
  workflowVersion: number;        // project.workflowVersion when access was read
}

// Hierarchy precedence: Org > Team > Project.
// - Org admins act as team owners of every team and hold full project owner permissions
//   (ALL_PERMISSIONS) on every project, even when not an explicit team or project member.
// - Team owners hold full project owner permissions on every project in their team.
// - Team admins hold full project admin permissions (all entry, schema, asset, delivery,
//   release, settings, member and audit CRUD) on every project in their team; owner-only
//   permissions (roles.manage, project.delete) remain with project owners, team owners and org admins.
// Project-level overrides or lower/restricted memberships never downgrade Org or Team authority.
export const TEAM_OWNER_PROJECT_PERMISSIONS: readonly Permission[] = DEFAULT_ROLE_PERMISSIONS.owner;
export const TEAM_ADMIN_PROJECT_PERMISSIONS: readonly Permission[] = DEFAULT_ROLE_PERMISSIONS.admin;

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
  const isOrgAdmin = user.orgRole === 'org_admin';
  const isTeamOwner = isTeamOwnerRole(teamRole);
  const isTeamAdmin = isTeamAdminRole(teamRole);
  if (!member && !isTeamAdmin) return null;

  const permissions = member ? rolePermissions(member.role, project) : new Set<Permission>();
  if (isTeamOwner) {
    TEAM_OWNER_PROJECT_PERMISSIONS.forEach(p => permissions.add(p));
  } else if (isTeamAdmin) {
    TEAM_ADMIN_PROJECT_PERMISSIONS.forEach(p => permissions.add(p));
  }

  // Org and Team authority supersedes project-level content type restrictions.
  const contentTypes = isTeamAdmin ? null : (member ? roleContentTypes(member.role, project) : null);
  return {
    role: member?.role ?? null, isTeamAdmin, isTeamOwner, isOrgAdmin, permissions, contentTypes,
    stages: project.workflowStages ?? [], workflowVersion: project.workflowVersion ?? 0,
  };
}

// The role(s) the project's own stages go by for an entry of this content type.
// Org admins and team owners act as project owners; team admins hold at least the admin role;
// regular members are limited to their project role when its content type scope allows it.
export function stageRole(
  access: Pick<ProjectAccess, 'role' | 'contentTypes' | 'isTeamOwner' | 'isTeamAdmin'>,
  contentType: string,
): StageRole {
  if (access.isTeamOwner || access.role === 'owner') return 'owner';
  if (access.isTeamAdmin) {
    return access.role && access.role !== 'admin' ? ['admin', access.role] : 'admin';
  }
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
