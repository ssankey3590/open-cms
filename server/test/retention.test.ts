import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ObjectId } from 'mongodb';
import { HISTORY_KEPT_VERSIONS, RETENTION_DEFAULTS } from '@opencms/shared';
import { collections } from '../src/db/mongo';
import type { ExportDoc, JobDoc } from '../src/db/schema';
import { runDueJobs } from '../src/services/jobs';
import { MAINTENANCE_JOB, runMaintenance, scheduleMaintenance } from '../src/services/retention';
import { memoryStore, setStore } from '../src/services/storage';
import { api, cookieFor, createProject, createTeam, createUser } from './helpers';

const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(Date.now() - days * DAY);

let store: ReturnType<typeof memoryStore>;
beforeEach(() => { store = memoryStore(); setStore(store); });
afterEach(() => setStore(null));

async function admin() {
  const user = await createUser({ name: 'Ada Admin', orgRole: 'org_admin' });
  const cookie = await cookieFor(user);
  return {
    user,
    get: (path: string) => api().get(`/api${path}`).set('Cookie', cookie),
    put: (path: string, body: object) => api().put(`/api${path}`).set('Cookie', cookie).send(body),
  };
}

// A project with one entry, for the records that belong to entries.
async function projectWithEntry() {
  const owner = await createUser({ name: 'Olive Owner' });
  const project = await createProject((await createTeam())._id, [[owner, 'owner']]);
  const cookie = await cookieFor(owner);
  const base = `/api/projects/${project._id}`;
  await api().post(`${base}/content-types`).set('Cookie', cookie)
    .send({ title: 'Brief', schema: [{ uid: 'title', displayName: 'Title', type: 'text', required: true }] }).expect(201);
  const res = await api().post(`${base}/entries`).set('Cookie', cookie).send({ contentType: 'brief', fields: { title: 'Kickoff' } }).expect(201);
  return { owner, project, cookie, base, entryId: new ObjectId(res.body.id as string) };
}

async function insertJob(status: JobDoc['status'], daysAgo: number) {
  const at = ago(daysAgo);
  const { insertedId } = await collections().jobs.insertOne({
    _id: new ObjectId(), type: 'export', payload: {}, status, attempts: 1, maxAttempts: 3, runAt: at, createdAt: at, updatedAt: at,
  });
  return insertedId;
}

describe('the retention settings', () => {
  it('are the defaults until an org admin changes them, and only org admins see or change them', async () => {
    const ada = await admin();
    const res = await ada.get('/settings/retention').expect(200);
    expect(res.body).toEqual({ settings: RETENTION_DEFAULTS, defaults: RETENTION_DEFAULTS, historyKeptVersions: HISTORY_KEPT_VERSIONS, lastRun: null });

    const member = await createUser();
    const cookie = await cookieFor(member);
    await api().get('/api/settings/retention').set('Cookie', cookie).expect(403);
    await api().put('/api/settings/retention').set('Cookie', cookie).send({ jobs: 3 }).expect(403);
    await api().get('/api/settings/retention').expect(401);
  });

  it('change only the periods given, and the change is audited', async () => {
    const ada = await admin();
    const res = await ada.put('/settings/retention', { jobs: 14, auditLog: 365 }).expect(200);
    expect(res.body.settings).toEqual({ ...RETENTION_DEFAULTS, jobs: 14, auditLog: 365 });
    await ada.put('/settings/retention', { auditLog: null }).expect(200);
    expect((await ada.get('/settings/retention')).body.settings).toEqual({ ...RETENTION_DEFAULTS, jobs: 14 });

    const audit = await collections().auditLog.find({ action: 'retention.changed' }).sort({ createdAt: 1 }).toArray();
    expect(audit.map(a => a.details)).toEqual([
      { from: { jobs: 7, auditLog: null }, to: { jobs: 14, auditLog: 365 } },
      { from: { auditLog: 365 }, to: { auditLog: null } },
    ]);
    expect(audit[0]!.actorId.equals(ada.user._id)).toBe(true);
  });

  it('refuse periods that make no sense', async () => {
    const ada = await admin();
    const res = await ada.put('/settings/retention', { jobs: 0 }).expect(400);
    expect(res.body.error).toBe('Finished jobs: give a whole number of days from 1 to 3650, or keep forever');
    await ada.put('/settings/retention', { sessions: 3 }).expect(400);
    expect(await collections().auditLog.countDocuments({ action: 'retention.changed' })).toBe(0);
  });
});

describe('the daily clean-up', () => {
  it('deletes finished jobs past their period but never queued or running ones', async () => {
    const oldDone = await insertJob('done', 8);
    const oldFailed = await insertJob('failed', 8);
    const recent = await insertJob('done', 6);
    const waiting = await insertJob('queued', 30);
    const running = await insertJob('running', 30);

    const removed = await runMaintenance();
    expect(removed.jobs).toBe(2);
    const left = (await collections().jobs.find({ type: 'export' }).toArray()).map(j => j._id.toHexString()).sort();
    expect(left).toEqual([recent, waiting, running].map(id => id.toHexString()).sort());
    expect(left).not.toContain(oldDone.toHexString());
    expect(left).not.toContain(oldFailed.toHexString());
  });

  it('deletes finished webhook deliveries and scheduled actions past their periods', async () => {
    const { webhookDeliveries, scheduledActions } = collections();
    const projectId = new ObjectId();
    const delivery = (status: 'pending' | 'succeeded' | 'failed', daysAgo: number) => ({
      _id: new ObjectId(), projectId, webhookId: new ObjectId(), event: 'ping' as const, payload: {}, status, attempts: 1, createdAt: ago(daysAgo),
    });
    await webhookDeliveries.insertMany([delivery('succeeded', 31), delivery('failed', 31), delivery('succeeded', 29), delivery('pending', 31)]);
    const action = (status: 'scheduled' | 'done' | 'failed' | 'cancelled', daysAgo: number) => ({
      _id: new ObjectId(), projectId, entryId: new ObjectId(), contentTypeUid: 'brief', title: 'Kickoff', action: 'publish' as const,
      environment: 'production', at: ago(daysAgo), status, scheduledBy: new ObjectId(), createdAt: ago(daysAgo + 1),
      ...(status !== 'scheduled' && { finishedAt: ago(daysAgo) }),
    });
    await scheduledActions.insertMany([action('done', 91), action('failed', 91), action('cancelled', 91), action('done', 89), action('scheduled', 120)]);

    const removed = await runMaintenance();
    expect(removed).toMatchObject({ webhookDeliveries: 2, scheduledActions: 3 });
    expect((await webhookDeliveries.find().toArray()).map(d => d.status).sort()).toEqual(['pending', 'succeeded']);
    expect((await scheduledActions.find().toArray()).map(a => a.status).sort()).toEqual(['done', 'scheduled']);
  });

  it('keeps exports, the audit log and entry history forever by default', async () => {
    const { base, cookie, entryId, project } = await projectWithEntry();
    await collections().exports.insertOne(exportDoc(project._id, entryId, 400));
    store.files.set('projects/x/exports/old.pdf', Buffer.from('%PDF'));
    await collections().auditLog.insertOne({ _id: new ObjectId(), actorId: new ObjectId(), action: 'old.thing', createdAt: ago(4000) });
    await collections().entryVersions.updateMany({}, { $set: { createdAt: ago(4000), updatedAt: ago(4000) } });

    const removed = await runMaintenance();
    expect(removed).toMatchObject({ exports: 0, auditLog: 0, entryHistory: 0 });
    expect(store.files.size).toBe(1);
    expect((await api().get(`${base}/entries/${entryId}/exports`).set('Cookie', cookie)).body[0].status).toBe('done');
    expect(await collections().auditLog.countDocuments({ action: 'old.thing' })).toBe(1);
    expect(await collections().entryVersions.countDocuments({ entryId })).toBe(1);
  });

  it('removes the files of exports past their period, which then show as expired', async () => {
    const ada = await admin();
    await ada.put('/settings/retention', { exports: 30 }).expect(200);
    const { base, cookie, entryId, project } = await projectWithEntry();
    const old = exportDoc(project._id, entryId, 31);
    const recent = exportDoc(project._id, entryId, 29);
    await collections().exports.insertMany([old, recent]);
    store.files.set(old.objectKey!, Buffer.from('%PDF old'));
    store.files.set(recent.objectKey!, Buffer.from('%PDF recent'));

    expect((await runMaintenance()).exports).toBe(1);
    expect([...store.files.keys()]).toEqual([recent.objectKey]);
    const list = (await api().get(`${base}/entries/${entryId}/exports`).set('Cookie', cookie).expect(200)).body as { id: string; status: string }[];
    expect(list.map(e => [e.id, e.status])).toEqual([[recent._id.toHexString(), 'done'], [old._id.toHexString(), 'expired']]);
    await api().get(`${base}/exports/${old._id}/download`).set('Cookie', cookie).expect(404);
    await api().get(`${base}/exports/${recent._id}/download`).set('Cookie', cookie).expect(200);
  });

  it('deletes audit records past the audit log period', async () => {
    const ada = await admin();
    await ada.put('/settings/retention', { auditLog: 365 }).expect(200);
    const { auditLog } = collections();
    await auditLog.insertMany([
      { _id: new ObjectId(), actorId: new ObjectId(), action: 'old.thing', createdAt: ago(366) },
      { _id: new ObjectId(), actorId: new ObjectId(), action: 'recent.thing', createdAt: ago(364) },
    ]);
    expect((await runMaintenance()).auditLog).toBe(1);
    expect(await auditLog.countDocuments({ action: 'old.thing' })).toBe(0);
    expect(await auditLog.countDocuments({ action: 'recent.thing' })).toBe(1);
  });

  it('deletes old history but always keeps each entry\'s latest versions', async () => {
    const ada = await admin();
    await ada.put('/settings/retention', { entryHistory: 180 }).expect(200);
    const { entryId, project } = await projectWithEntry();
    const { entryVersions } = collections();
    const first = (await entryVersions.findOne({ entryId }))!;
    // 30 versions in all: the 25 oldest are past the period, the 5 newest aren't.
    const more = Array.from({ length: 29 }, (_, i) => ({
      ...first, _id: new ObjectId(), version: i + 2, reason: 'updated' as const,
      createdAt: ago(i < 24 ? 400 - i : 29 - i), updatedAt: ago(i < 24 ? 400 - i : 29 - i),
    }));
    await entryVersions.updateOne({ _id: first._id }, { $set: { createdAt: ago(500), updatedAt: ago(500) } });
    await entryVersions.insertMany(more);
    // Another entry's only, old version stays: it's that entry's latest.
    await entryVersions.insertOne({ ...first, _id: new ObjectId(), entryId: new ObjectId(), projectId: project._id, createdAt: ago(900), updatedAt: ago(900) });

    expect((await runMaintenance()).entryHistory).toBe(30 - HISTORY_KEPT_VERSIONS);
    const kept = (await entryVersions.find({ entryId }).sort({ version: 1 }).toArray()).map(v => v.version);
    expect(kept).toEqual(Array.from({ length: HISTORY_KEPT_VERSIONS }, (_, i) => i + 11));
    expect(await entryVersions.countDocuments()).toBe(HISTORY_KEPT_VERSIONS + 1);
  });

  it('runs as a daily job that queues its next run and records what it removed', async () => {
    await scheduleMaintenance();
    await scheduleMaintenance();   // never two queued
    const { jobs } = collections();
    expect(await jobs.countDocuments({ type: MAINTENANCE_JOB, status: 'queued' })).toBe(1);
    await jobs.updateMany({ type: MAINTENANCE_JOB }, { $set: { runAt: ago(0.001) } });
    await insertJob('done', 10);

    await runDueJobs();
    const next = await jobs.find({ type: MAINTENANCE_JOB, status: 'queued' }).toArray();
    expect(next).toHaveLength(1);
    expect(Math.abs(next[0]!.runAt.getTime() - (Date.now() + DAY))).toBeLessThan(60_000);

    const ada = await admin();
    const { lastRun } = (await ada.get('/settings/retention').expect(200)).body;
    expect(lastRun.removed).toMatchObject({ jobs: 1 });
    expect(Date.now() - new Date(lastRun.at).getTime()).toBeLessThan(60_000);
  });
});

function exportDoc(projectId: ObjectId, entryId: ObjectId, daysAgo: number): ExportDoc {
  const _id = new ObjectId();
  return {
    _id, projectId, entryId, entryTitle: 'Kickoff', entryVersion: 1, templateId: null, templateName: 'Default', format: 'pdf',
    status: 'done', objectKey: `projects/${projectId}/exports/${_id}.pdf`, filename: 'Kickoff.pdf', size: 8,
    createdBy: new ObjectId(), createdAt: ago(daysAgo), completedAt: ago(daysAgo),
  };
}
