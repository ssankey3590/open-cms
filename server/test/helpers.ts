import bcrypt from 'bcryptjs';
import { ObjectId } from 'mongodb';
import request, { type Test } from 'supertest';
import { CSRF_COOKIE, CSRF_HEADER, csrfTokenIn, type OrgRole, type ProjectRole, type TeamRole } from '@opencms/shared';
import { createApp } from '../src/app';
import { collections } from '../src/db/mongo';
import { csrfToken } from '../src/http/csrf';
import { signToken } from '../src/services/authTokens';
import { createSession } from '../src/services/sessions';
import { createDefaultEnvironments } from '../src/services/environments';

export const app = createApp();

// Requests as the app's pages send them (client/src/utils/api.ts): a change repeats the
// csrf_token cookie it carries in X-CSRF-Token (http/csrf.ts), read when it's sent, so the
// cookie can be set at any point. csrf.test.ts uses supertest itself for requests another
// site makes the browser send, without the header.
export const api = () => {
  const agent = request(app);
  for (const method of ['post', 'put', 'patch', 'delete', 'del'] as const) {
    const open = agent[method].bind(agent);
    agent[method] = (url: string) => sendsCsrfToken(open(url));
  }
  return agent;
};

function sendsCsrfToken(test: Test): Test {
  const end = test.end.bind(test);
  test.end = callback => {
    const cookies = test.get('Cookie') as string | string[] | undefined;
    const token = csrfTokenIn([cookies ?? []].flat().join('; '));
    if (token) test.set(CSRF_HEADER, token);
    return end(callback);
  };
  return test;
}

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

// A new signed-in session for the user, with the cookies signing in sets: the sign-in cookie
// (services/sessions.ts) and the CSRF token (http/csrf.ts).
export async function cookieFor(user: { _id: ObjectId }) {
  const session = await createSession(user._id, { userAgent: 'vitest', ip: '127.0.0.1' });
  return `token=${signToken(user._id, session._id)}; ${CSRF_COOKIE}=${csrfToken(session._id)}`;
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
