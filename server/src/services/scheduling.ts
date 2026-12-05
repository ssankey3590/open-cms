// Scheduled publishing (docs/design.md §8, "Scheduled publishing"): publishing or
// unpublishing an entry at a time chosen in advance. Each action is a `scheduled_actions`
// document and a `scheduled_action` job queued for its time. When it runs it checks again,
// as the person who scheduled it, that it may (their account, membership and rights, the
// entry, the environment) and publishes the entry as saved then through services/publishing.ts
// (same validation and webhooks; the audit record says `scheduled`). Anything that stops it
// is recorded as a readable `error` on a `failed` action instead.
import { ObjectId, type ClientSession } from 'mongodb';
import { canCancelScheduled, canScheduleAction, scheduleTimeProblem, type ScheduleAction } from '@opencms/shared';
import { collections, withTransaction } from '../db/mongo';
import { forProject, type ProjectRepos } from '../db/projectScope';
import type { EntryDoc, ScheduledActionDoc } from '../db/schema';
import { HttpError, badRequest, forbidden, notFound } from '../http/errors';
import { entryPermissions, projectAccessFor, type ProjectAccess } from './access';
import { person, userNames } from './entries';
import { enqueueJob, registerJob } from './jobs';
import { checkEnvironments, publishEntry, unpublishEntry } from './publishing';

const JOB = 'scheduled_action';
export const MAX_UPCOMING_PER_ENTRY = 20;
const UPCOMING_MAX = 500;
const RECENT_MAX = 50;

const notScheduled = () => new HttpError(409, 'That action has already run or been cancelled', { code: 'not_scheduled' });

function queue(s: Pick<ScheduledActionDoc, '_id' | 'projectId' | 'at'>, session?: ClientSession) {
  return enqueueJob(JOB, { projectId: s.projectId.toHexString(), scheduledId: s._id.toHexString() }, session, 3, s.at);
}

function dropJobs(ids: ObjectId[], session?: ClientSession) {
  return collections().jobs.deleteMany({ type: JOB, status: 'queued', 'payload.scheduledId': { $in: ids.map(id => id.toHexString()) } }, { session });
}

// POST /entries/:id/schedule: needs the same rights as doing it now.
export async function scheduleAction(entry: EntryDoc, access: ProjectAccess, userId: ObjectId, input: { action: ScheduleAction; environment: string; at: Date }) {
  const repos = forProject(entry.projectId);
  if (!canScheduleAction(entryPermissions(access, entry.contentTypeUid), input.action, entry.createdBy.equals(userId))) {
    throw forbidden(`You can’t ${input.action} this entry`);
  }
  const problem = scheduleTimeProblem(input.at);
  if (problem) throw badRequest(problem);
  await checkEnvironments(repos, [input.environment]);
  if (await repos.scheduled.countDocuments({ entryId: entry._id, status: 'scheduled' }) >= MAX_UPCOMING_PER_ENTRY) {
    throw badRequest(`An entry can have at most ${MAX_UPCOMING_PER_ENTRY} scheduled actions`);
  }
  const doc: ScheduledActionDoc = {
    _id: new ObjectId(), projectId: entry.projectId, entryId: entry._id, contentTypeUid: entry.contentTypeUid, title: entry.title,
    action: input.action, environment: input.environment, at: input.at, status: 'scheduled', scheduledBy: userId, createdAt: new Date(),
  };
  await withTransaction(async session => {
    await repos.scheduled.insertOne(doc, { session });
    await queue(doc, session);
  });
  return doc;
}

export async function loadScheduled(repos: ProjectRepos, id: ObjectId): Promise<ScheduledActionDoc> {
  const s = await repos.scheduled.findOne({ _id: id });
  if (!s) throw notFound('Scheduled action not found');
  return s;
}

// DELETE /scheduled/:id: the person who scheduled it, or anyone who may do it to any entry.
export async function cancelScheduled(s: ScheduledActionDoc, access: ProjectAccess, userId: ObjectId): Promise<ScheduledActionDoc> {
  if (s.status !== 'scheduled') throw notScheduled();
  if (!canCancelScheduled(entryPermissions(access, s.contentTypeUid), s.action, s.scheduledBy.equals(userId))) {
    throw forbidden('Only the person who scheduled it, or someone who may do it to any entry, can cancel it');
  }
  const next: ScheduledActionDoc = { ...s, status: 'cancelled', finishedAt: new Date(), cancelledBy: userId };
  await withTransaction(async session => {
    const result = await forProject(s.projectId).scheduled.updateOne(
      { _id: s._id, status: 'scheduled' },
      { $set: { status: 'cancelled', finishedAt: next.finishedAt!, cancelledBy: userId } },
      { session },
    );
    if (result.matchedCount === 0) throw notScheduled();
    await dropJobs([s._id], session);
  });
  return next;
}

// Moving an entry to the Trash cancels what's scheduled for it (in the trashing transaction).
export async function cancelForEntry(entry: EntryDoc, actorId: ObjectId, reason: string, session: ClientSession) {
  const repos = forProject(entry.projectId);
  const ids = (await repos.scheduled.find({ entryId: entry._id, status: 'scheduled' }, { projection: { _id: 1 }, session }).toArray()).map(s => s._id);
  if (ids.length === 0) return;
  await repos.scheduled.updateMany(
    { _id: { $in: ids }, status: 'scheduled' },
    { $set: { status: 'cancelled', error: reason, finishedAt: new Date(), cancelledBy: actorId } },
    { session },
  );
  await dropJobs(ids, session);
}

// GET /scheduled[?entry=]: { upcoming (soonest first), recent (newest first) }.
export async function scheduledList(repos: ProjectRepos, access: ProjectAccess, userId: ObjectId, entryId?: ObjectId) {
  const scope = entryId ? { entryId } : {};
  const [upcoming, recent, contentTypes] = await Promise.all([
    repos.scheduled.find({ ...scope, status: 'scheduled' }).sort({ at: 1, _id: 1 }).limit(UPCOMING_MAX).toArray(),
    repos.scheduled.find({ ...scope, status: { $ne: 'scheduled' } }).sort({ finishedAt: -1, _id: -1 }).limit(RECENT_MAX).toArray(),
    repos.contentTypes.find({}, { projection: { uid: 1, title: 1 } }).toArray(),
  ]);
  const titles = new Map(contentTypes.map(ct => [ct.uid, ct.title]));
  const all = [...upcoming, ...recent];
  const names = await userNames(all.flatMap(s => [s.scheduledBy, ...(s.cancelledBy ? [s.cancelledBy] : [])]));
  const dto = (s: ScheduledActionDoc) => scheduledDto(s, access, userId, names, titles);
  return { upcoming: upcoming.map(dto), recent: recent.map(dto) };
}

export async function oneScheduledDto(s: ScheduledActionDoc, access: ProjectAccess, userId: ObjectId) {
  const ct = await forProject(s.projectId).contentTypes.findOne({ uid: s.contentTypeUid }, { projection: { title: 1 } });
  const names = await userNames([s.scheduledBy, ...(s.cancelledBy ? [s.cancelledBy] : [])]);
  return scheduledDto(s, access, userId, names, new Map(ct ? [[s.contentTypeUid, ct.title]] : []));
}

function scheduledDto(s: ScheduledActionDoc, access: ProjectAccess, userId: ObjectId, names: Map<string, string>, titles: Map<string, string>) {
  return {
    id: s._id.toHexString(),
    action: s.action,
    environment: s.environment,
    at: s.at,
    status: s.status,
    ...(s.error && { error: s.error }),
    entry: { id: s.entryId.toHexString(), title: s.title, contentType: { uid: s.contentTypeUid, title: titles.get(s.contentTypeUid) ?? s.contentTypeUid } },
    scheduledBy: person(s.scheduledBy, names),
    createdAt: s.createdAt,
    ...(s.finishedAt && { finishedAt: s.finishedAt }),
    ...(s.cancelledBy && { cancelledBy: person(s.cancelledBy, names) }),
    canCancel: s.status === 'scheduled' && canCancelScheduled(entryPermissions(access, s.contentTypeUid), s.action, s.scheduledBy.equals(userId)),
  };
}

// "Fill in the required fields and fix the errors first (price: Required)"
function reasonFrom(err: HttpError): string {
  const errors = (err.details as { errors?: Record<string, string> } | undefined)?.errors;
  const fields = errors ? Object.entries(errors).map(([path, message]) => `${path}: ${message}`).join('; ') : '';
  return fields ? `${err.message} (${fields})` : err.message;
}

// Does the action as the person who scheduled it. Returns why it couldn't, or null.
async function run(s: ScheduledActionDoc): Promise<string | null> {
  const { users, projects } = collections();
  const repos = forProject(s.projectId);
  const user = await users.findOne({ _id: s.scheduledBy });
  if (!user) return 'The person who scheduled it no longer has an account';
  if (!user.isActive) return `${user.name}’s account has been deactivated`;
  const project = await projects.findOne({ _id: s.projectId });
  if (!project) return 'The project no longer exists';
  const access = await projectAccessFor({ id: user._id, orgRole: user.orgRole }, project);
  if (!access?.role) return `${user.name} is no longer in the project`;
  const entry = await repos.entries.findOne({ _id: s.entryId });
  if (!entry) return 'The entry no longer exists';
  if (entry.deletedAt) return 'The entry is in the Trash';
  if (!canScheduleAction(entryPermissions(access, entry.contentTypeUid), s.action, entry.createdBy.equals(user._id))) {
    return `${user.name} may no longer ${s.action} this entry`;
  }
  if (!(await repos.environments.findOne({ uid: s.environment }))) return `The environment “${s.environment}” no longer exists`;
  try {
    if (s.action === 'publish') await publishEntry(s.projectId, entry, [s.environment], user._id, { scheduled: true });
    else await unpublishEntry(s.projectId, entry, [s.environment], user._id, { scheduled: true });
  } catch (err) {
    if (err instanceof HttpError) return reasonFrom(err);
    throw err;   // unexpected: the job is retried
  }
  return null;
}

function finish(s: ScheduledActionDoc, error: string | null) {
  return forProject(s.projectId).scheduled.updateOne(
    { _id: s._id, status: 'scheduled' },
    { $set: { status: error ? 'failed' : 'done', finishedAt: new Date(), ...(error && { error }) } },
  );
}

async function loadDue(payload: Record<string, unknown>) {
  return forProject(new ObjectId(String(payload.projectId))).scheduled.findOne({ _id: new ObjectId(String(payload.scheduledId)), status: 'scheduled' });
}

registerJob(JOB, {
  async run(payload) {
    const s = await loadDue(payload);
    if (!s) return;   // cancelled meanwhile
    // Not due yet (its job ran early): wait for its own time.
    if (s.at.getTime() > Date.now()) {
      await queue(s);
      return;
    }
    await finish(s, await run(s));
  },
  async failed(payload, error) {
    const s = await loadDue(payload);
    if (s) await finish(s, `Something went wrong: ${error}`);
  },
});
