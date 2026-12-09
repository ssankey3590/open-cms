// Comments on entries (docs/design.md §4 "Comments"). Everyone who can read an entry reads
// and writes its comments, edits or deletes their own, and resolves or reopens threads.
// Mentions are found in the text (shared/comments.ts) among the project's members; each
// newly mentioned person gets a `mentioned` notification. Comments go with their entry when
// it's deleted for good (services/trash.ts) and with their project (forProject).
import { ObjectId } from 'mongodb';
import { COMMENT_LIMITS, commentProblem, findMentions, type Mentionable } from '@opencms/shared';
import { collections } from '../db/mongo';
import type { ProjectRepos } from '../db/projectScope';
import type { EntryCommentDoc, EntryDoc } from '../db/schema';
import { HttpError, badRequest, notFound } from '../http/errors';
import { loadContentTypeContext, person, userNames } from './entries';
import { Notifier } from './notifications';

// The project's members who can be mentioned (active accounts), by name.
export async function mentionable(repos: ProjectRepos): Promise<Mentionable[]> {
  const members = await repos.members.find({}, { projection: { userId: 1 } }).toArray();
  const users = await collections().users
    .find({ _id: { $in: members.map(m => m.userId) }, isActive: true }, { projection: { name: 1, email: 1 } })
    .toArray();
  return users
    .map(u => ({ id: u._id.toHexString(), name: u.name, email: u.email }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function checkBody(body: string): string {
  const problem = commentProblem(body);
  if (problem) throw badRequest(problem, { code: 'invalid_comment' });
  return body.trim();
}

async function mentionsIn(repos: ProjectRepos, body: string, writer: ObjectId): Promise<ObjectId[]> {
  return findMentions(body, await mentionable(repos)).filter(id => id !== writer.toHexString()).map(id => new ObjectId(id));
}

async function notifyMentioned(entry: EntryDoc, people: ObjectId[], actorId: ObjectId) {
  if (!people.length) return;
  const notifier = new Notifier();
  for (const userId of people) notifier.add({ userId, type: 'mentioned', projectId: entry.projectId, entryIds: [entry._id], title: entry.title, actorId });
  await notifier.flush();
}

async function fieldNames(repos: ProjectRepos, entry: EntryDoc): Promise<Map<string, string>> {
  const ctx = await loadContentTypeContext(repos, entry.contentTypeUid);
  return new Map((ctx?.resolved ?? []).map(f => [f.uid, f.displayName]));
}

async function loadComment(repos: ProjectRepos, entry: EntryDoc, id: ObjectId): Promise<EntryCommentDoc> {
  const comment = await repos.comments.findOne({ _id: id, entryId: entry._id });
  if (!comment) throw notFound('Comment not found');
  return comment;
}

function mustBeMine(comment: EntryCommentDoc, userId: ObjectId) {
  if (!comment.createdBy.equals(userId) || comment.deletedAt) {
    throw new HttpError(403, 'Only the person who wrote a comment can change or delete it', { code: 'not_your_comment' });
  }
}

// The entry's threads, oldest first, each with its comments in order.
export async function commentThreads(repos: ProjectRepos, entry: EntryDoc, viewer: ObjectId, opts: { open?: boolean; threadId?: ObjectId } = {}) {
  const docs = await repos.comments
    .find({ entryId: entry._id, ...(opts.threadId && { threadId: opts.threadId }) })
    .sort({ createdAt: 1, _id: 1 })
    .toArray();
  const names = await userNames(docs.flatMap(c => [c.createdBy, ...c.mentions, ...(c.resolvedBy ? [c.resolvedBy] : [])]));
  const fields = await fieldNames(repos, entry);
  const byThread = new Map<string, EntryCommentDoc[]>();
  for (const c of docs) {
    const key = c.threadId.toHexString();
    byThread.set(key, [...(byThread.get(key) ?? []), c]);
  }
  const threads = [...byThread.values()]
    .filter(list => list[0]!._id.equals(list[0]!.threadId))
    .map(([first, ...replies]) => ({
      id: first!._id.toHexString(),
      field: first!.field ?? null,
      fieldName: first!.field ? fields.get(first!.field) ?? first!.field : null,
      resolved: !!first!.resolvedAt,
      resolvedAt: first!.resolvedAt ?? null,
      resolvedBy: first!.resolvedBy ? person(first!.resolvedBy, names) : null,
      comments: [first!, ...replies].map(c => ({
        id: c._id.toHexString(),
        body: c.body,
        author: person(c.createdBy, names),
        createdAt: c.createdAt,
        editedAt: c.editedAt ?? null,
        deleted: !!c.deletedAt,
        mentions: c.mentions.map(id => person(id, names)),
        mine: c.createdBy.equals(viewer) && !c.deletedAt,
      })),
    }));
  const shown = opts.open ? threads.filter(t => !t.resolved) : threads;
  return { threads: shown, open: threads.filter(t => !t.resolved).length, total: threads.length };
}

async function threadDto(repos: ProjectRepos, entry: EntryDoc, viewer: ObjectId, threadId: ObjectId) {
  const [thread] = (await commentThreads(repos, entry, viewer, { threadId })).threads;
  return thread;
}

export interface NewComment {
  body: string;
  field?: string | undefined;
  replyTo?: ObjectId | undefined;
}

// A new thread, or a reply in the thread of `replyTo` (any comment of it). Returns the thread.
export async function addComment(repos: ProjectRepos, entry: EntryDoc, userId: ObjectId, input: NewComment) {
  const body = checkBody(input.body);
  let threadId: ObjectId;
  const _id = new ObjectId();
  if (input.replyTo) {
    threadId = (await loadComment(repos, entry, input.replyTo)).threadId;
  } else {
    threadId = _id;
    if (input.field !== undefined && !(await fieldNames(repos, entry)).has(input.field)) {
      throw badRequest(`“${entry.title}” has no field “${input.field}”`, { code: 'unknown_field' });
    }
  }
  if (await repos.comments.countDocuments({ entryId: entry._id }) >= COMMENT_LIMITS.maxPerEntry) {
    throw new HttpError(409, `An entry can have at most ${COMMENT_LIMITS.maxPerEntry} comments`, { code: 'too_many_comments' });
  }
  const mentions = await mentionsIn(repos, body, userId);
  await repos.comments.insertOne({
    _id, entryId: entry._id, threadId, body, mentions, createdBy: userId, createdAt: new Date(),
    ...(!input.replyTo && input.field !== undefined && { field: input.field }),
  });
  await notifyMentioned(entry, mentions, userId);
  return threadDto(repos, entry, userId, threadId);
}

// Only its author; people mentioned for the first time are told. Returns the thread.
export async function editComment(repos: ProjectRepos, entry: EntryDoc, userId: ObjectId, id: ObjectId, text: string) {
  const comment = await loadComment(repos, entry, id);
  mustBeMine(comment, userId);
  const body = checkBody(text);
  const mentions = await mentionsIn(repos, body, userId);
  await repos.comments.updateOne({ _id: id }, { $set: { body, mentions, editedAt: new Date() } });
  await notifyMentioned(entry, mentions.filter(m => !comment.mentions.some(old => old.equals(m))), userId);
  return threadDto(repos, entry, userId, comment.threadId);
}

// Only its author. A thread's first comment stays (as "deleted") while the thread has
// replies; a thread whose deleted first comment loses its last reply goes too.
export async function deleteComment(repos: ProjectRepos, entry: EntryDoc, userId: ObjectId, id: ObjectId) {
  const comment = await loadComment(repos, entry, id);
  mustBeMine(comment, userId);
  const isFirst = comment._id.equals(comment.threadId);
  const replies = await repos.comments.countDocuments({ threadId: comment.threadId, _id: { $ne: comment.threadId } });
  if (isFirst && replies > 0) {
    await repos.comments.updateOne({ _id: id }, { $set: { body: '', mentions: [], deletedAt: new Date() } });
    return;
  }
  await repos.comments.deleteOne({ _id: id });
  if (!isFirst && replies === 1) await repos.comments.deleteOne({ _id: comment.threadId, deletedAt: { $exists: true } });
}

// Resolves (or reopens) the thread of any of its comments. Returns the thread.
export async function resolveThread(repos: ProjectRepos, entry: EntryDoc, userId: ObjectId, id: ObjectId, resolved: boolean) {
  const { threadId } = await loadComment(repos, entry, id);
  await repos.comments.updateOne(
    { _id: threadId },
    resolved ? { $set: { resolvedAt: new Date(), resolvedBy: userId } } : { $unset: { resolvedAt: '', resolvedBy: '' } },
  );
  return threadDto(repos, entry, userId, threadId);
}
