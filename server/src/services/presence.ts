// Who has an entry open (docs/design.md §4 "Edit presence"). Each open editor tab sends a
// heartbeat; its record lasts PRESENCE_LIMITS.timeoutMs past the latest one. People are
// listed once (all their tabs together: editing if any tab is), editing first, then by
// when they opened the entry. Only people who may change the entry show as editing.
import type { ObjectId } from 'mongodb';
import { PRESENCE_LIMITS, type PresencePerson, type PresenceState } from '@opencms/shared';
import type { ProjectRepos } from '../db/projectScope';
import type { EntryDoc, EntryPresenceDoc } from '../db/schema';
import { userNames } from './entries';

export interface WhoIsHere {
  people: PresencePerson[];
  editing: number;   // people other than the caller who are editing
}

export async function whoIsHere(repos: ProjectRepos, entry: EntryDoc, viewer: ObjectId): Promise<WhoIsHere> {
  const docs = await repos.presence.find({ entryId: entry._id, expiresAt: { $gt: new Date() } }).toArray();
  const byPerson = new Map<string, EntryPresenceDoc[]>();
  for (const d of docs) byPerson.set(d.userId.toHexString(), [...(byPerson.get(d.userId.toHexString()) ?? []), d]);
  const names = await userNames(docs.map(d => d.userId));
  const people = [...byPerson.entries()].map(([id, tabs]): PresencePerson => ({
    id,
    name: names.get(id) ?? null,
    state: tabs.some(t => t.state === 'editing') ? 'editing' : 'viewing',
    since: new Date(Math.min(...tabs.map(t => t.since.getTime()))).toISOString(),
    seenAt: new Date(Math.max(...tabs.map(t => t.seenAt.getTime()))).toISOString(),
    you: viewer.equals(tabs[0]!.userId),
  }));
  people.sort((a, b) => (a.state === b.state ? a.since.localeCompare(b.since) || (a.name ?? '').localeCompare(b.name ?? '') : a.state === 'editing' ? -1 : 1));
  return { people, editing: people.filter(p => !p.you && p.state === 'editing').length };
}

// The heartbeat of one tab. `canEdit`: whether the caller may change the entry.
export async function heartbeat(
  repos: ProjectRepos, entry: EntryDoc, userId: ObjectId, beat: { tab: string; editing: boolean }, canEdit: boolean,
): Promise<WhoIsHere> {
  const now = new Date();
  const state: PresenceState = beat.editing && canEdit ? 'editing' : 'viewing';
  await repos.presence.updateOne(
    { entryId: entry._id, userId, tab: beat.tab },
    { $set: { state, seenAt: now, expiresAt: new Date(now.getTime() + PRESENCE_LIMITS.timeoutMs) }, $setOnInsert: { since: now } },
    { upsert: true },
  );
  return whoIsHere(repos, entry, userId);
}

// The tab was closed.
export async function leave(repos: ProjectRepos, entry: EntryDoc, userId: ObjectId, tab: string): Promise<void> {
  await repos.presence.deleteOne({ entryId: entry._id, userId, tab });
}
