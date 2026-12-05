import bcrypt from 'bcryptjs';
import { ObjectId } from 'mongodb';
import request from 'supertest';
import type { OrgRole, ProjectRole, TeamRole } from '@opencms/shared';
import { createApp } from '../src/app';
import { collections } from '../src/db/mongo';
import { signToken } from '../src/services/authTokens';
import { createSession } from '../src/services/sessions';
import { createDefaultEnvironments } from '../src/services/environments';

export const app = createApp();
export const api = () => request(app);

export const PASSWORD = 'Correct-Horse-1';
let passwordHash: string | undefined;

// Fixtures are written straight to the database; assertions go through the HTTP API.
export async function createUser(overrides: Partial<{ email: string; name: string; orgRole: OrgRole; isActive: boolean }> = {}) {
  passwordHash ??= await bcrypt.hash(PASSWORD, 4); // low cost keeps the suite fast
  const now = new Date();
  const user = {
    _id: new ObjectId(),
    email: `user-${new ObjectId().toHexString()}@example.com`,
    name: 'Test User',
    orgRole: 'member' as OrgRole,
    isActive: true,
    passwordHash,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
  await collections().users.insertOne(user);
  return user;
}

// A new signed-in session for the user, as signing in makes (services/sessions.ts).
export async function cookieFor(user: { _id: ObjectId }) {
  const session = await createSession(user._id, { userAgent: 'vitest', ip: '127.0.0.1' });
  return `token=${signToken(user._id, session._id)}`;
}

export async function createTeam(members: [{ _id: ObjectId }, TeamRole][] = []) {
  const now = new Date();
  const team = { _id: new ObjectId(), name: 'Team', slug: `team-${new ObjectId().toHexString()}`, description: '', createdBy: new ObjectId(), createdAt: now, updatedAt: now };
  await collections().teams.insertOne(team);
  for (const [u, teamRole] of members) await addTeamMember(team._id, u, teamRole);
  return team;
}

export async function addTeamMember(teamId: ObjectId, user: { _id: ObjectId }, teamRole: TeamRole = 'member') {
  await collections().teamMembers.insertOne({ _id: new ObjectId(), teamId, userId: user._id, teamRole, createdAt: new Date() });
}

// Members are added to the team as well, as the API requires.
export async function createProject(teamId: ObjectId, members: [{ _id: ObjectId }, ProjectRole][] = []) {
  const now = new Date();
  const project = {
    _id: new ObjectId(), teamId, name: 'Project', slug: `p-${new ObjectId().toHexString()}`, description: '',
    roleOverrides: {}, permissionsVersion: 0, membershipVersion: 0, createdBy: new ObjectId(), createdAt: now, updatedAt: now,
  };
  await collections().projects.insertOne(project);
  await createDefaultEnvironments(project._id);
  for (const [u, role] of members) {
    if (!(await collections().teamMembers.findOne({ teamId, userId: u._id }))) await addTeamMember(teamId, u);
    await collections().projectMembers.insertOne({
      _id: new ObjectId(), projectId: project._id, userId: u._id, role, addedBy: new ObjectId(), createdAt: now, updatedAt: now,
    });
  }
  return project;
}
