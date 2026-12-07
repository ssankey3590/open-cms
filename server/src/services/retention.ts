// Data retention (docs/design.md §10 "Data retention"): the organization's periods and the
// daily clean-up that applies them. The clean-up spans every project, so it reaches the
// collections through collections(), not forProject(); it deletes in batches so one run
// never holds a long lock or a huge filter, and export files go through the FileStore.
import type { Collection, Filter, ObjectId } from 'mongodb';
import {
  HISTORY_KEPT_VERSIONS, RETENTION_DEFAULTS, RETENTION_KINDS, retentionCutoff,
  type RetentionKind, type RetentionSettings,
} from '@opencms/shared';
import { collections } from '../db/mongo';
import { recordAudit } from './audit';
import { enqueueJob, registerJob } from './jobs';
import { getStore } from './storage';

export const MAINTENANCE_JOB = 'maintenance';
const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH = 500;

export async function retentionSettings(): Promise<RetentionSettings> {
  const doc = await collections().orgSettings.findOne({ _id: 'org' });
  return { ...RETENTION_DEFAULTS, ...doc?.retention };
}

// GET /settings/retention: the periods, the defaults and the last clean-up.
export async function retentionOverview() {
  const doc = await collections().orgSettings.findOne({ _id: 'org' });
  return {
    settings: { ...RETENTION_DEFAULTS, ...doc?.retention },
    defaults: RETENTION_DEFAULTS,
    historyKeptVersions: HISTORY_KEPT_VERSIONS,
    lastRun: doc?.maintenance ? { at: doc.maintenance.lastRunAt, removed: doc.maintenance.removed } : null,
  };
}

// Applies an org admin's changes (already checked with retentionProblem); kinds left out
// keep their period. Audits what changed, if anything.
export async function changeRetention(changes: Partial<RetentionSettings>, actorId: ObjectId) {
  const current = await retentionSettings();
  const changed = RETENTION_KINDS.filter(k => k in changes && changes[k] !== current[k]);
  if (changed.length) {
    const next = { ...current, ...changes };
    await collections().orgSettings.updateOne(
      { _id: 'org' },
      { $set: { retention: next, retentionUpdatedAt: new Date(), retentionUpdatedBy: actorId } },
      { upsert: true },
    );
    await recordAudit({
      actorId, action: 'retention.changed',
      details: {
        from: Object.fromEntries(changed.map(k => [k, current[k]])),
        to: Object.fromEntries(changed.map(k => [k, next[k]])),
      },
    });
  }
  return retentionOverview();
}

// Deletes every document matching filter, a batch at a time. Returns how many went.
async function deleteInBatches<T extends { _id: ObjectId }>(coll: Collection<T>, filter: Filter<T>): Promise<number> {
  let removed = 0;
  for (;;) {
    const ids = (await coll.find(filter, { projection: { _id: 1 } }).limit(BATCH).toArray()).map(d => d._id);
    if (!ids.length) return removed;
    removed += (await coll.deleteMany({ _id: { $in: ids } } as Filter<T>)).deletedCount;
    if (ids.length < BATCH) return removed;
  }
}

// Exports past their period lose their file and show as expired; the record stays in the
// entry's export history.
async function expireExports(before: Date): Promise<number> {
  const { exports } = collections();
  const store = getStore();
  let expired = 0;
  for (;;) {
    const batch = await exports.find({ objectKey: { $exists: true }, createdAt: { $lt: before } }).limit(BATCH).toArray();
    for (const e of batch) {
      await store.delete(e.objectKey!);
      await exports.updateOne({ _id: e._id }, { $set: { status: 'expired', expiredAt: new Date() }, $unset: { objectKey: '' } });
    }
    expired += batch.length;
    if (batch.length < BATCH) return expired;
  }
}

// History past its period, except each entry's latest HISTORY_KEPT_VERSIONS versions.
async function pruneHistory(before: Date): Promise<number> {
  const { entryVersions } = collections();
  let removed = 0;
  const entries = entryVersions.aggregate<{ _id: ObjectId }>(
    [{ $match: { updatedAt: { $lt: before } } }, { $group: { _id: '$entryId' } }],
    { allowDiskUse: true },
  );
  for await (const { _id: entryId } of entries) {
    const oldestKept = await entryVersions.find({ entryId }, { projection: { version: 1 } })
      .sort({ version: -1 }).skip(HISTORY_KEPT_VERSIONS - 1).limit(1).next();
    if (!oldestKept) continue;   // no more than the latest versions
    removed += await deleteInBatches(entryVersions, { entryId, version: { $lt: oldestKept.version }, updatedAt: { $lt: before } });
  }
  return removed;
}

// One clean-up: every kind with a period loses its records older than that. Records what
// it removed, which the settings page shows.
export async function runMaintenance(now: Date = new Date()): Promise<Record<RetentionKind, number>> {
  const settings = await retentionSettings();
  const c = collections();
  const cutoff = (k: RetentionKind) => retentionCutoff(settings[k], now);
  const removed = Object.fromEntries(RETENTION_KINDS.map(k => [k, 0])) as Record<RetentionKind, number>;

  let before = cutoff('jobs');
  if (before) removed.jobs = await deleteInBatches(c.jobs, { status: { $in: ['done', 'failed'] }, updatedAt: { $lt: before } });
  before = cutoff('webhookDeliveries');
  if (before) removed.webhookDeliveries = await deleteInBatches(c.webhookDeliveries, { status: { $in: ['succeeded', 'failed'] }, createdAt: { $lt: before } });
  before = cutoff('scheduledActions');
  if (before) removed.scheduledActions = await deleteInBatches(c.scheduledActions, { status: { $ne: 'scheduled' }, finishedAt: { $lt: before } });
  before = cutoff('exports');
  if (before) removed.exports = await expireExports(before);
  before = cutoff('auditLog');
  if (before) removed.auditLog = await deleteInBatches(c.auditLog, { createdAt: { $lt: before } });
  before = cutoff('entryHistory');
  if (before) removed.entryHistory = await pruneHistory(before);
  before = cutoff('notifications');
  if (before) removed.notifications = await deleteInBatches(c.notifications, { createdAt: { $lt: before } });

  await c.orgSettings.updateOne({ _id: 'org' }, { $set: { maintenance: { lastRunAt: now, removed } } }, { upsert: true });
  return removed;
}

// Queues the next clean-up unless one is already waiting (at most one ever is).
export async function scheduleMaintenance(runAt: Date = new Date(Date.now() + DAY_MS)): Promise<void> {
  if (await collections().jobs.countDocuments({ type: MAINTENANCE_JOB, status: 'queued' }, { limit: 1 })) return;
  await enqueueJob(MAINTENANCE_JOB, {}, undefined, 3, runAt);
}

registerJob(MAINTENANCE_JOB, {
  async run() {
    await runMaintenance();
    await scheduleMaintenance();
  },
  // Tomorrow's run still happens when today's fails for good.
  async failed() {
    await scheduleMaintenance();
  },
});
