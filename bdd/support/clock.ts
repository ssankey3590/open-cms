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
// is that much nearer, so the Trash's purges and scheduled publishing come due as they
// would. Run the jobs afterwards ("the job worker runs").
export async function passTime(ms: number): Promise<void> {
  const { entries, jobs, scheduledActions } = collections();
  for (const e of await entries.find({ deletedAt: { $exists: true } }).toArray()) {
    await entries.updateOne({ _id: e._id }, { $set: { deletedAt: new Date(e.deletedAt!.getTime() - ms) } });
  }
  for (const j of await jobs.find({ status: 'queued' }).toArray()) {
    await jobs.updateOne({ _id: j._id }, { $set: { runAt: new Date(j.runAt.getTime() - ms) } });
  }
  for (const s of await scheduledActions.find({ status: 'scheduled' }).toArray()) {
    await scheduledActions.updateOne({ _id: s._id }, { $set: { at: new Date(s.at.getTime() - ms) } });
  }
}
