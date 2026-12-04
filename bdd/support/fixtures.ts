// Givens that are written straight to the database, as the server's own test helpers do
// (server/test/helpers.ts), but with the names a feature uses. Everything a scenario
// then does or checks goes through the HTTP API.
import bcrypt from 'bcryptjs';
import { ObjectId } from 'mongodb';
import { toUid, type OrgRole, type ProjectRole, type TeamRole } from '@opencms/shared';
import { collections } from '../../server/src/db/mongo';
import { createDefaultEnvironments } from '../../server/src/services/environments';

export const PASSWORD = 'Correct-Horse-1';
let passwordHash: string | undefined;

export interface UserFixture { _id: ObjectId; name: string; email: string; orgRole: OrgRole }
export interface TeamFixture { _id: ObjectId; name: string; slug: string }
export interface ProjectFixture { _id: ObjectId; name: string; slug: string; teamId: ObjectId }

// "Ada Lovelace" → ada.lovelace@example.com
export function emailFor(name: string): string {
  return `${name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '')}@example.com`;
}

export function slugFor(name: string): string {
  return toUid(name).replace(/_/g, '-') || 'item';
}

export async function insertUser(name: string, opts: { orgRole?: OrgRole; isActive?: boolean; email?: string } = {}): Promise<UserFixture> {
  passwordHash ??= await bcrypt.hash(PASSWORD, 4);   // low cost keeps the suite fast
  const now = new Date();
  const user = {
    _id: new ObjectId(), email: opts.email ?? emailFor(name), name, orgRole: opts.orgRole ?? 'member',
    isActive: opts.isActive ?? true, passwordHash, createdAt: now, updatedAt: now,
  };
  await collections().users.insertOne(user);
  return user;
}

export async function insertTeam(name: string): Promise<TeamFixture> {
  const now = new Date();
  const team = { _id: new ObjectId(), name, slug: slugFor(name), description: '', createdBy: new ObjectId(), createdAt: now, updatedAt: now };
  await collections().teams.insertOne(team);
  return team;
}

export async function addTeamMember(teamId: ObjectId, userId: ObjectId, teamRole: TeamRole): Promise<void> {
  const members = collections().teamMembers;
  if (await members.findOne({ teamId, userId })) await members.updateOne({ teamId, userId }, { $set: { teamRole } });
  else await members.insertOne({ _id: new ObjectId(), teamId, userId, teamRole, createdAt: new Date() });
}

export async function insertProject(name: string, teamId: ObjectId): Promise<ProjectFixture> {
  const now = new Date();
  const project = {
    _id: new ObjectId(), teamId, name, slug: slugFor(name), description: '',
    roleOverrides: {}, permissionsVersion: 0, membershipVersion: 0, createdBy: new ObjectId(), createdAt: now, updatedAt: now,
  };
  await collections().projects.insertOne(project);
  await createDefaultEnvironments(project._id);
  return project;
}

// Project members must be team members too, as the API requires.
export async function addProjectMember(project: ProjectFixture, userId: ObjectId, role: ProjectRole | string): Promise<void> {
  if (!(await collections().teamMembers.findOne({ teamId: project.teamId, userId }))) await addTeamMember(project.teamId, userId, 'member');
  const now = new Date();
  await collections().projectMembers.updateOne(
    { projectId: project._id, userId },
    { $set: { role: role as ProjectRole, updatedAt: now }, $setOnInsert: { _id: new ObjectId(), addedBy: new ObjectId(), createdAt: now } },
    { upsert: true },
  );
}
