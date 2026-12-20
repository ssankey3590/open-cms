import { collections } from '../../server/src/db/mongo';

// Moving back in time, for limits counted in memory (the API's requests a minute): the
// count's minute starts at its first request, as Date.now says, so requests made "earlier"
// leave less of their minute, or none.
export async function earlier<T>(ms: number, fn: () => Promise<T>): Promise<T> {
  const now = Date.now;
  Date.now = () => now() - ms;
  try {
    return await fn();
  } finally {
    Date.now = now;
  }
}

// Moving forward in time, for what the database schedules: everything in the Trash was
// deleted `ms` earlier, every queued job falls due `ms` sooner and every scheduled action
// and release is that much nearer, so the Trash's purges and scheduled publishing come due as they
// would. Run the jobs afterwards ("the job worker runs").
export async function passTime(ms: number): Promise<void> {
  const { entries, assets, jobs, scheduledActions, releases } = collections();
  for (const e of await entries.find({ deletedAt: { $exists: true } }).toArray()) {
    await entries.updateOne({ _id: e._id }, { $set: { deletedAt: new Date(e.deletedAt!.getTime() - ms) } });
  }
  for (const a of await assets.find({ deletedAt: { $exists: true } }).toArray()) {
    await assets.updateOne({ _id: a._id }, { $set: { deletedAt: new Date(a.deletedAt!.getTime() - ms) } });
  }
  for (const j of await jobs.find({ status: 'queued' }).toArray()) {
    await jobs.updateOne({ _id: j._id }, { $set: { runAt: new Date(j.runAt.getTime() - ms) } });
  }
  for (const s of await scheduledActions.find({ status: 'scheduled' }).toArray()) {
    await scheduledActions.updateOne({ _id: s._id }, { $set: { at: new Date(s.at.getTime() - ms) } });
  }
  for (const r of await releases.find({ status: 'scheduled' }).toArray()) {
    await releases.updateOne({ _id: r._id }, { $set: { at: new Date(r.at!.getTime() - ms) } });
  }
  await ageRecords(ms);
}

// What the daily clean-up looks at (services/retention.ts) happened `ms` earlier: finished
// jobs, webhook deliveries, finished scheduled actions, exports, audit records, history and
// notifications.
async function ageRecords(ms: number): Promise<void> {
  const c = collections();
  const age = async (coll: { updateMany: (f: object, u: object[]) => Promise<unknown> }, field: string, filter: object = {}) => {
    await coll.updateMany({ ...filter, [field]: { $exists: true } }, [{ $set: { [field]: { $subtract: [`$${field}`, ms] } } }]);
  };
  await age(c.jobs, 'updatedAt', { status: { $in: ['done', 'failed'] } });
  await age(c.webhookDeliveries, 'createdAt');
  await age(c.scheduledActions, 'finishedAt');
  await age(c.exports, 'createdAt');
  await age(c.auditLog, 'createdAt');
  await age(c.entryVersions, 'createdAt');
  await age(c.entryVersions, 'updatedAt');
  await age(c.notifications, 'createdAt');
}
