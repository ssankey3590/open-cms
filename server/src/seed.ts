// Development data only: two users, a demo team and a demo project. Idempotent.
// Never run on the servers.
import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { ObjectId } from 'mongodb';
import { resolveSchema, type FieldDef, type FormLayout, type OrgRole, type ProjectRole, type TeamRole } from '@opencms/shared';
import { closeDb, collections, connectDb } from './db/mongo';
import { runMigrations } from './db/migrations';
import { installBlueprint } from './services/blueprints';
import { createDefaultEnvironments } from './services/environments';
import { seedTeamSections } from './services/sections';

const PASSWORD = 'password123';

async function upsertUser(email: string, name: string, orgRole: OrgRole, passwordHash: string) {
  const now = new Date();
  const res = await collections().users.findOneAndUpdate(
    { email },
    { $setOnInsert: { _id: new ObjectId(), email, name, orgRole, passwordHash, isActive: true, createdAt: now, updatedAt: now } },
    { upsert: true, returnDocument: 'after' },
  );
  return res!._id;
}

async function seed() {
  const db = await connectDb();
  await runMigrations(db);
  const c = collections();
  const now = new Date();
  const hash = await bcrypt.hash(PASSWORD, 12);

  const adminId = await upsertUser('admin@opencms.dev', 'Demo Admin', 'org_admin', hash);
  const userId = await upsertUser('user@opencms.dev', 'Demo User', 'member', hash);

  const team = await c.teams.findOneAndUpdate(
    { slug: 'demo' },
    { $setOnInsert: { _id: new ObjectId(), name: 'Demo Team', slug: 'demo', description: 'Seeded for local development', createdBy: adminId, createdAt: now, updatedAt: now } },
    { upsert: true, returnDocument: 'after' },
  );
  const teamId = team!._id;
  await seedTeamSections(teamId, adminId);

  for (const [uid, teamRole] of [[adminId, 'team_owner'], [userId, 'member']] as [ObjectId, TeamRole][]) {
    await c.teamMembers.updateOne(
      { teamId, userId: uid },
      { $setOnInsert: { _id: new ObjectId(), teamId, userId: uid, teamRole, createdAt: now } },
      { upsert: true },
    );
  }

  const project = await c.projects.findOneAndUpdate(
    { teamId, slug: 'demo-project' },
    {
      $setOnInsert: {
        _id: new ObjectId(), teamId, name: 'Demo Project', slug: 'demo-project', description: 'Seeded for local development',
        roleOverrides: {}, permissionsVersion: 0, membershipVersion: 0, createdBy: adminId, createdAt: now, updatedAt: now,
      },
    },
    { upsert: true, returnDocument: 'after' },
  );
  const projectId = project!._id;

  for (const [uid, role] of [[adminId, 'owner'], [userId, 'editor']] as [ObjectId, ProjectRole][]) {
    await c.projectMembers.updateOne(
      { projectId, userId: uid },
      { $setOnInsert: { _id: new ObjectId(), projectId, userId: uid, role, addedBy: adminId, createdAt: now, updatedAt: now } },
      { upsert: true },
    );
  }

  await createDefaultEnvironments(projectId);
  await seedMeetingNotes(projectId, adminId);
  if (!(await c.contentTypes.findOne({ projectId, uid: 'boss' }))) await installBlueprint((await c.projects.findOne({ _id: projectId }))!, 'boss', adminId);

  console.log('Seeded (password for both users: ' + PASSWORD + '):');
  console.log('  admin@opencms.dev — org admin, Demo Team admin, Demo Project owner');
  console.log('  user@opencms.dev  — member, Demo Project editor');
}

// A content type to try entries with: two form steps, required fields, a repeating group.
const MEETING_NOTES: FieldDef[] = [
  { uid: 'title', displayName: 'Title', type: 'text', required: true },
  { uid: 'date', displayName: 'Date', type: 'date', required: true },
  { uid: 'attendees', displayName: 'Attendees', type: 'text', multiple: true },
  { uid: 'summary', displayName: 'Summary', type: 'multiline', required: true },
  { uid: 'actions', displayName: 'Action items', type: 'group', multiple: true, fields: [
    { uid: 'task', displayName: 'Task', type: 'text', required: true },
    { uid: 'owner', displayName: 'Owner', type: 'text' },
    { uid: 'due', displayName: 'Due', type: 'date' },
  ] },
];
const MEETING_NOTES_LAYOUT: FormLayout = {
  steps: [
    { title: 'Meeting', fields: ['title', 'date', 'attendees'] },
    { title: 'Notes', fields: ['summary', 'actions'] },
  ],
};

async function seedMeetingNotes(projectId: ObjectId, adminId: ObjectId) {
  const c = collections();
  const now = new Date();
  const res = await c.contentTypes.updateOne(
    { projectId, uid: 'meeting_notes' },
    {
      $setOnInsert: {
        _id: new ObjectId(), projectId, uid: 'meeting_notes', title: 'Meeting notes', description: 'Seeded for local development',
        titleField: 'title', schema: MEETING_NOTES, formLayout: MEETING_NOTES_LAYOUT, version: 1,
        createdBy: adminId, updatedBy: adminId, createdAt: now, updatedAt: now,
      },
    },
    { upsert: true },
  );
  if (!res.upsertedId) return;
  await c.contentTypeVersions.insertOne({
    _id: new ObjectId(), projectId, contentTypeUid: 'meeting_notes', version: 1, title: 'Meeting notes', titleField: 'title',
    schema: MEETING_NOTES, resolvedSchema: resolveSchema(MEETING_NOTES, {}), formLayout: MEETING_NOTES_LAYOUT,
    reason: 'created', createdBy: adminId, createdAt: now,
  });
}

seed()
  .catch(err => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(closeDb);
