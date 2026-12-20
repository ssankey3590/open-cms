// Content releases (docs/design.md §8, "Content releases"): a named set of entries published
// or unpublished together to one environment, now or at a set time. A release goes all at
// once: every entry is checked first through the same rules as publishing it by hand (its
// rights, not in the Trash, full validation), and only if none fails are all of them written,
// with their audit records and the release's own status, in one transaction guarded by the
// release's version. Webhooks go out per entry after the commit. Scheduling queues a
// `release` job (the job queue, as scheduled actions do), which runs as the person who
// scheduled it; if it can't go then, the release goes back to open, says why and tells them.
import { ObjectId, type ClientSession, type UpdateFilter } from 'mongodb';
import {
  RELEASE_LIMITS, canEditRelease, canRunRelease, releaseItemsSummary, releaseNameProblem, releaseProblemsSummary, scheduleTimeProblem,
  type ReleaseAction, type ReleaseItemState,
} from '@opencms/shared';
import { collections, withTransaction } from '../db/mongo';
import { forProject, type ProjectRepos } from '../db/projectScope';
import type { EntryDoc, ReleaseDoc, ReleaseFailure, ReleaseItem } from '../db/schema';
import { HttpError, badRequest, forbidden, notFound, errorCode, readableReason } from '../http/errors';
import { projectAccessFor, type ProjectAccess } from './access';
import { recordAudit, target } from './audit';
import { entryActions, notTrashed, person, userNames } from './entries';
import { enqueueJob, registerJob } from './jobs';
import { notify } from './notifications';
import {
  announcePublish, announceUnpublish, checkEnvironments, preparePublish, prepareUnpublish, writePublish, writeUnpublish,
  type PreparedPublish, type PreparedUnpublish,
} from './publishing';
import { emitEvent } from './webhooks';

const JOB = 'release';
const LIST_MAX = 200;

const alreadyReleased = () => new HttpError(409, 'This release has already gone out', { code: 'already_released' });
const changedMeanwhile = () => new HttpError(409, 'The release was changed by someone else. Reload to see the latest version.', { code: 'release_changed' });

function queue(r: Pick<ReleaseDoc, '_id' | 'projectId'>, at: Date, session?: ClientSession) {
  return enqueueJob(JOB, { projectId: r.projectId.toHexString(), releaseId: r._id.toHexString() }, session, 3, at);
}

function dropJobs(r: Pick<ReleaseDoc, '_id'>, session?: ClientSession) {
  return collections().jobs.deleteMany({ type: JOB, status: 'queued', 'payload.releaseId': r._id.toHexString() }, { session });
}

export async function loadRelease(repos: ProjectRepos, id: ObjectId): Promise<ReleaseDoc> {
  const r = await repos.releases.findOne({ _id: id });
  if (!r) throw notFound('Release not found');
  return r;
}

// A change to a release that hasn't gone out, made only if nobody changed it since it was read.
async function change(r: ReleaseDoc, update: UpdateFilter<ReleaseDoc>, session?: ClientSession): Promise<void> {
  if (r.status === 'released') throw alreadyReleased();
  const result = await forProject(r.projectId).releases.updateOne(
    { _id: r._id, version: r.version, status: { $ne: 'released' } },
    { ...update, $set: { ...update.$set, updatedAt: new Date() }, $inc: { version: 1 } },
    { session },
  );
  if (result.matchedCount === 0) throw (await forProject(r.projectId).releases.findOne({ _id: r._id, status: 'released' }, { session })) ? alreadyReleased() : changedMeanwhile();
}

function checkName(name: string): string {
  const problem = releaseNameProblem(name);
  if (problem) throw badRequest(problem);
  return name.trim();
}

export async function createRelease(repos: ProjectRepos, userId: ObjectId, input: { name: string; environment: string; description?: string | undefined }) {
  const name = checkName(input.name);
  await checkEnvironments(repos, [input.environment]);
  const now = new Date();
  const doc: ReleaseDoc = {
    _id: new ObjectId(), projectId: repos.projectId, name, description: input.description?.trim() ?? '', environment: input.environment,
    items: [], status: 'open', version: 1, createdBy: userId, createdAt: now, updatedAt: now,
  };
  await withTransaction(async session => {
    await repos.releases.insertOne(doc, { session });
    await recordAudit({ projectId: repos.projectId, actorId: userId, action: 'release.created', target: target('release', doc._id), details: { name } }, session);
  });
  return doc;
}

export async function updateRelease(r: ReleaseDoc, input: { name?: string | undefined; environment?: string | undefined; description?: string | undefined }) {
  const set: Partial<ReleaseDoc> = {};
  if (input.name !== undefined) set.name = checkName(input.name);
  if (input.description !== undefined) set.description = input.description.trim();
  if (input.environment !== undefined) {
    await checkEnvironments(forProject(r.projectId), [input.environment]);
    set.environment = input.environment;
  }
  await change(r, { $set: set });
}

export async function deleteRelease(r: ReleaseDoc, userId: ObjectId) {
  await withTransaction(async session => {
    await forProject(r.projectId).releases.deleteOne({ _id: r._id }, { session });
    await dropJobs(r, session);
    await recordAudit({ projectId: r.projectId, actorId: userId, action: 'release.deleted', target: target('release', r._id), details: { name: r.name } }, session);
  });
}

// Adds entries (live ones only), or changes the action of those already in it.
export async function addItems(r: ReleaseDoc, userId: ObjectId, entryIds: ObjectId[], action: ReleaseAction) {
  if (r.status === 'released') throw alreadyReleased();
  const ids = [...new Map(entryIds.map(id => [id.toHexString(), id])).values()];
  const entries = await forProject(r.projectId).entries.find({ _id: { $in: ids }, ...notTrashed }, { projection: { title: 1, contentTypeUid: 1 } }).toArray();
  if (entries.length !== ids.length) throw badRequest('Some of those entries don’t exist or are in the Trash');
  const items = r.items.map(i => (ids.some(id => id.equals(i.entryId)) ? { ...i, action } : i));
  const now = new Date();
  for (const e of entries) {
    if (!items.some(i => i.entryId.equals(e._id))) items.push({ entryId: e._id, contentTypeUid: e.contentTypeUid, title: e.title, action, addedBy: userId, addedAt: now });
  }
  if (items.length > RELEASE_LIMITS.maxItems) throw badRequest(`A release can hold at most ${RELEASE_LIMITS.maxItems} entries`);
  await change(r, { $set: { items } });
}

export async function removeItem(r: ReleaseDoc, entryId: ObjectId) {
  if (!r.items.some(i => i.entryId.equals(entryId))) throw notFound('That entry isn’t in the release');
  await change(r, { $set: { items: r.items.filter(i => !i.entryId.equals(entryId)) } });
}

export async function scheduleRelease(r: ReleaseDoc, userId: ObjectId, at: Date) {
  if (r.status === 'released') throw alreadyReleased();
  if (!r.items.length) throw badRequest('Add entries to the release first');
  const problem = scheduleTimeProblem(at);
  if (problem) throw badRequest(problem);
  await withTransaction(async session => {
    await change(r, { $set: { status: 'scheduled', at, scheduledBy: userId } }, session);
    await dropJobs(r, session);
    await queue(r, at, session);
  });
}

export async function unscheduleRelease(r: ReleaseDoc) {
  if (r.status !== 'scheduled') throw new HttpError(409, 'The release isn’t scheduled', { code: 'not_scheduled' });
  await withTransaction(async session => {
    await change(r, { $set: { status: 'open' }, $unset: { at: '', scheduledBy: '' } }, session);
    await dropJobs(r, session);
  });
}

type Attempt = { ok: true } | { ok: false; failure: ReleaseFailure };

// Checks every entry as `userId`; writes all of them only if none fails.
async function attempt(r: ReleaseDoc, access: ProjectAccess, userId: ObjectId, opts: { scheduled?: boolean } = {}): Promise<Attempt> {
  if (r.status === 'released') throw alreadyReleased();
  if (!r.items.length) throw badRequest('Add entries to the release first');
  const repos = forProject(r.projectId);
  if (!(await repos.environments.findOne({ uid: r.environment }))) throw badRequest(`The environment “${r.environment}” no longer exists`);

  const found = await repos.entries.find({ _id: { $in: r.items.map(i => i.entryId) } }).toArray();
  const byId = new Map(found.map(e => [e._id.toHexString(), e]));
  const publishes: PreparedPublish[] = [];
  const unpublishes: PreparedUnpublish[] = [];
  const problems: ReleaseFailure['problems'] = [];
  for (const item of r.items) {
    const entry = byId.get(item.entryId.toHexString());
    try {
      if (!entry) throw new HttpError(404, 'The entry no longer exists', { code: 'missing' });
      if (entry.deletedAt) throw new HttpError(409, 'The entry is in the Trash', { code: 'trashed' });
      const can = entryActions(entry, access, userId);
      if (item.action === 'publish') {
        if (!can.canPublish) throw forbidden('You can’t publish this entry');
        publishes.push(await preparePublish(r.projectId, entry, [r.environment], userId));
      } else {
        if (!can.canUnpublish) throw forbidden('You can’t unpublish this entry');
        unpublishes.push(await prepareUnpublish(r.projectId, entry, [r.environment]));
      }
    } catch (err) {
      if (!(err instanceof HttpError)) throw err;
      problems.push({ entryId: item.entryId, title: entry?.title ?? item.title, code: errorCode(err), message: readableReason(err) });
    }
  }
  if (problems.length) return { ok: false, failure: { at: new Date(), message: releaseProblemsSummary(problems.length), problems } };

  const how = { release: r.name, ...(opts.scheduled && { scheduled: true }) };
  const now = new Date();
  await withTransaction(async session => {
    await change(r, { $set: { status: 'released', releasedAt: now, releasedBy: userId }, $unset: { failure: '', at: '' } }, session);
    for (const p of publishes) await writePublish(p, userId, how, session);
    for (const p of unpublishes) await writeUnpublish(p, userId, how, session);
    await recordAudit({
      projectId: r.projectId, actorId: userId, action: 'release.released', target: target('release', r._id),
      details: { name: r.name, environment: r.environment, entries: r.items.length, ...(opts.scheduled && { scheduled: true }) },
    }, session);
    await dropJobs(r, session);
  });
  for (const p of publishes) await announcePublish(p);
  for (const p of unpublishes) await announceUnpublish(p);
  await emitEvent(r.projectId, 'release.released', {
    releaseId: r._id.toHexString(),
    name: r.name,
    environment: r.environment,
    entries: r.items.length,
  }, r.environment);
  return { ok: true };
}

const problemDto = (p: ReleaseFailure['problems'][number]) => ({ id: p.entryId.toHexString(), title: p.title, code: p.code, message: p.message });

// POST /releases/:id/release: 409 release_problems (kept on the release) when any entry can't go.
export async function sendOutRelease(r: ReleaseDoc, access: ProjectAccess, userId: ObjectId) {
  const result = await attempt(r, access, userId);
  if (result.ok) return;
  await forProject(r.projectId).releases.updateOne({ _id: r._id, status: { $ne: 'released' } }, { $set: { failure: result.failure } });
  throw new HttpError(409, result.failure.message, { code: 'release_problems', problems: result.failure.problems.map(problemDto) });
}

// GET /releases[?entry=]: newest first.
export async function listReleases(repos: ProjectRepos, entryId?: ObjectId) {
  return repos.releases.find(entryId ? { 'items.entryId': entryId } : {}).sort({ createdAt: -1, _id: -1 }).limit(LIST_MAX).toArray();
}

export async function releaseDtos(releases: ReleaseDoc[], access: ProjectAccess) {
  if (!releases.length) return [];
  const repos = forProject(releases[0]!.projectId);
  const items = releases.flatMap(r => r.items);
  const [entries, contentTypes, names] = await Promise.all([
    repos.entries.find({ _id: { $in: items.map(i => i.entryId) } }, { projection: { title: 1, deletedAt: 1 } }).toArray(),
    repos.contentTypes.find({}, { projection: { uid: 1, title: 1 } }).toArray(),
    userNames([
      ...items.map(i => i.addedBy),
      ...releases.flatMap(r => [r.createdBy, ...(r.scheduledBy ? [r.scheduledBy] : []), ...(r.releasedBy ? [r.releasedBy] : [])]),
    ]),
  ]);
  const live = new Map<string, Pick<EntryDoc, 'title' | 'deletedAt'>>(entries.map(e => [e._id.toHexString(), e]));
  const ctTitles = new Map(contentTypes.map(ct => [ct.uid, ct.title]));
  const itemDto = (r: ReleaseDoc, i: ReleaseItem) => {
    const entry = live.get(i.entryId.toHexString());
    // A release that has gone out keeps what it did; the state of the entries now is for open ones.
    const state: ReleaseItemState = r.status === 'released' || (entry && !entry.deletedAt) ? 'ok' : entry ? 'trashed' : 'missing';
    return {
      entry: { id: i.entryId.toHexString(), title: entry?.title ?? i.title, contentType: { uid: i.contentTypeUid, title: ctTitles.get(i.contentTypeUid) ?? i.contentTypeUid } },
      action: i.action,
      state,
      addedBy: person(i.addedBy, names),
      addedAt: i.addedAt,
    };
  };
  return releases.map(r => ({
    id: r._id.toHexString(),
    name: r.name,
    description: r.description,
    environment: r.environment,
    status: r.status,
    at: r.at ?? null,
    summary: releaseItemsSummary(r.items),
    items: r.items.map(i => itemDto(r, i)),
    createdBy: person(r.createdBy, names),
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    scheduledBy: r.scheduledBy ? person(r.scheduledBy, names) : null,
    releasedBy: r.releasedBy ? person(r.releasedBy, names) : null,
    releasedAt: r.releasedAt ?? null,
    failure: r.failure ? { at: r.failure.at, message: r.failure.message, problems: r.failure.problems.map(problemDto) } : null,
    canEdit: canEditRelease(access.permissions, r.status),
    canRun: canRunRelease(access.permissions, r.status, r.items.length),
  }));
}

export async function releaseDto(r: ReleaseDoc, access: ProjectAccess) {
  return (await releaseDtos([r], access))[0]!;
}

// The scheduled run, as the person who scheduled it. Returns why it couldn't go, or null.
async function runScheduled(r: ReleaseDoc): Promise<ReleaseFailure | null> {
  const failed = (message: string): ReleaseFailure => ({ at: new Date(), message, problems: [] });
  const { users, projects } = collections();
  const user = r.scheduledBy && await users.findOne({ _id: r.scheduledBy });
  if (!user) return failed('The person who scheduled it no longer has an account');
  if (!user.isActive) return failed(`${user.name}’s account has been deactivated`);
  const project = await projects.findOne({ _id: r.projectId });
  if (!project) return null;
  const access = await projectAccessFor({ id: user._id, orgRole: user.orgRole }, project);
  if (!access?.role) return failed(`${user.name} is no longer in the project`);
  if (!access.permissions.has('releases.manage')) return failed(`${user.name} may no longer manage releases`);
  try {
    const result = await attempt(r, access, user._id, { scheduled: true });
    return result.ok ? null : result.failure;
  } catch (err) {
    if (err instanceof HttpError) return failed(readableReason(err));
    throw err;   // unexpected: the job is retried
  }
}

// It stays open with the reasons, and whoever scheduled it is told.
async function failScheduled(r: ReleaseDoc, failure: ReleaseFailure) {
  const result = await forProject(r.projectId).releases.updateOne(
    { _id: r._id, status: 'scheduled' },
    { $set: { status: 'open', failure, updatedAt: new Date() }, $unset: { at: '', scheduledBy: '' }, $inc: { version: 1 } },
  );
  if (result.modifiedCount && r.scheduledBy) {
    await notify({ userId: r.scheduledBy, type: 'release_failed', projectId: r.projectId, releaseId: r._id, entryIds: [], title: r.name, detail: failure.message });
  }
}

async function loadDue(payload: Record<string, unknown>) {
  return forProject(new ObjectId(String(payload.projectId))).releases.findOne({ _id: new ObjectId(String(payload.releaseId)), status: 'scheduled' });
}

registerJob(JOB, {
  async run(payload) {
    const r = await loadDue(payload);
    if (!r?.at) return;   // cancelled, sent out or deleted meanwhile
    // Not due yet (its job ran early): wait for its own time.
    if (r.at.getTime() > Date.now()) {
      await queue(r, r.at);
      return;
    }
    const failure = await runScheduled(r);
    if (failure) await failScheduled(r, failure);
  },
  async failed(payload, error) {
    const r = await loadDue(payload);
    if (r) await failScheduled(r, { at: new Date(), message: `Something went wrong: ${error}`, problems: [] });
  },
});
