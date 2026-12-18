// Saving a content type's schema: what the content type PUT does, and what updating
// content types to a reusable block's new version does (routes/reusableBlocks.ts), so the
// two check, move values and record exactly the same.
import type { ClientSession, ObjectId } from 'mongodb';
import {
  blockGroupUpgrades, blockGroupVersionKey, checkMoves, moveChanges, resolveSchema, reusableBlockMoves, reusableBlockUpgrades, searchSignature, uniqueSignature, versionKey, withMovesMade,
  type FieldDef, type FieldMove, type FormLayout, type GlobalFieldMap, type SchemaChange,
} from '@opencms/shared';
import type { ProjectRepos } from '../db/projectScope';
import type { ContentTypeDoc, ContentTypeVersionDoc } from '../db/schema';
import { HttpError, badRequest, stale } from '../http/errors';
import { recordAudit, target } from './audit';
import { rewriteIdsOfEntries } from './autoIds';
import { notTrashed } from './entries';
import { moveEntryValues } from './fieldMoves';
import { diffContentType, snapshotContentType } from './schemas';
import { rebuildSearch } from './search';
import { recomputeUniqueKeys } from './uniqueValues';

// What a save sets (the schema already checked with checkContentTypeSchema).
export interface ContentTypeChanges {
  title: string;
  description: string;
  titleField: string;
  urlPattern?: string | null;   // undefined: keep current; null: clear
  singleton?: boolean;
  schema: FieldDef[];
  formLayout: FormLayout;
}

export interface ContentTypeSavePlan {
  current: ContentTypeDoc;
  next: ContentTypeChanges;
  moves: FieldMove[];
  before: FieldDef[];       // resolved schemas (global fields as groups)
  after: FieldDef[];
  changes: SchemaChange[];
  globalFields: GlobalFieldMap;
}

export const staleContentType = () => stale('This content type was changed by someone else. Reload and try again.');

// The moves a save makes and what it changes. Its fields move as `moves` says (the
// builder's), and so do those of reusable blocks and block groups it moves to a later
// version, as the versions in between moved them. Compared as if the moves had been made in the old
// schema: a moved field isn't "removed". 400 invalid_moves when they can't be made.
export async function planContentTypeSave(
  repos: ProjectRepos, current: ContentTypeDoc, next: ContentTypeChanges, moves: FieldMove[], globalFields: GlobalFieldMap, session?: ClientSession,
): Promise<ContentTypeSavePlan> {
  const [before, after] = [resolveSchema(current.schema, globalFields), resolveSchema(next.schema, globalFields)];
  const all = [
    ...moves,
    ...await reusableBlockMovesOf(repos, current.schema, next.schema, before, session),
    ...await blockGroupMovesOf(repos, current.schema, next.schema, before, session),
  ];
  const problems = checkMoves(all, before, after, { before: current.schema, after: next.schema });
  if (problems.length) throw badRequest(`Some moves can't be made: ${problems.join('; ')}`, { code: 'invalid_moves', problems });
  const changes = [...diffContentType(withMovesMade(current.schema, all), next.schema, globalFields), ...moveChanges(all, before, after)];
  return { current, next, moves: all, before, after, changes, globalFields };
}

async function reusableBlockMovesOf(repos: ProjectRepos, from: FieldDef[], to: FieldDef[], before: FieldDef[], session?: ClientSession): Promise<FieldMove[]> {
  const upgrades = reusableBlockUpgrades(from, to).filter(u => u.to > u.from);
  if (upgrades.length === 0) return [];
  const versions = await repos.reusableBlockVersions.find(
    { $or: upgrades.map(u => ({ blockUid: u.uid, version: { $gt: u.from, $lte: u.to } })) },
    { projection: { blockUid: 1, version: 1, moves: 1 }, session },
  ).toArray();
  const moves = new Map(versions.map(v => [versionKey({ uid: v.blockUid, version: v.version }), v.moves]));
  return reusableBlockMoves(upgrades, (uid, version) => moves.get(versionKey({ uid, version })) ?? [], before);
}

// The same for block groups: their versions' moves start at an option's uid, made under each blocks field moved past them.
async function blockGroupMovesOf(repos: ProjectRepos, from: FieldDef[], to: FieldDef[], before: FieldDef[], session?: ClientSession): Promise<FieldMove[]> {
  const upgrades = blockGroupUpgrades(from, to).filter(u => u.to > u.from);
  if (upgrades.length === 0) return [];
  const versions = await repos.blockGroupVersions.find(
    { $or: upgrades.map(u => ({ groupUid: u.uid, version: { $gt: u.from, $lte: u.to } })) },
    { projection: { groupUid: 1, version: 1, moves: 1 }, session },
  ).toArray();
  const moves = new Map(versions.map(v => [blockGroupVersionKey({ uid: v.groupUid, version: v.version }), v.moves]));
  return reusableBlockMoves(upgrades, (uid, version) => moves.get(blockGroupVersionKey({ uid, version })) ?? [], before);
}

// How much a breaking change could affect, for the confirmation.
export async function contentTypeReach(repos: ProjectRepos, uid: string, session?: ClientSession) {
  const entryCount = await repos.entries.countDocuments({ contentTypeUid: uid }, { session });
  const publishedCount = await repos.published.countDocuments({ contentTypeUid: uid }, { session });
  return { entryCount, publishedCount };
}

// Makes the save in the caller's transaction: the new version and its snapshot, the moved
// values in every entry, the unique keys and the search when they change, the audit record.
// 409 stale_version if the content type changed since `plan.current` was read.
export async function saveContentType(
  repos: ProjectRepos, plan: ContentTypeSavePlan, actorId: ObjectId, reason: ContentTypeVersionDoc['reason'], session: ClientSession, details: object = {},
) {
  const { current, next, moves, before, after, changes, globalFields } = plan;
  const { uid } = current;
  const singleton = next.singleton !== undefined ? next.singleton : current.singleton === true;
  if (singleton && !current.singleton) {
    const liveCount = await repos.entries.countDocuments({ contentTypeUid: uid, ...notTrashed }, { session });
    if (liveCount > 1) {
      throw new HttpError(409, `This content type has ${liveCount} entries. Keep at most one before making it a singleton.`, {
        code: 'singleton_has_multiple_entries',
        entryCount: liveCount,
      });
    }
  }
  const version = current.version + 1;
  const $set: Record<string, unknown> = {
    title: next.title,
    description: next.description,
    titleField: next.titleField,
    schema: next.schema,
    formLayout: next.formLayout,
    ...(singleton && { singleton: true }),
    updatedBy: actorId,
    updatedAt: new Date(),
  };
  const $unset: Record<string, ''> = {};
  if (next.urlPattern === null) $unset.urlPattern = '';
  else if (next.urlPattern !== undefined) $set.urlPattern = next.urlPattern;
  if (!singleton && current.singleton) $unset.singleton = '';
  const result = await repos.contentTypes.updateOne(
    { uid, version: current.version },
    { $set, ...(Object.keys($unset).length && { $unset }), $inc: { version: 1 } },
    { session },
  );
  if (result.matchedCount === 0) throw staleContentType();

  await snapshotContentType(repos, { uid, version, ...next }, globalFields, reason, actorId, session);
  const entriesMoved = await moveEntryValues(repos, uid, version, moves, before, after, actorId, session);
  // Lists that gained an Auto ID number their items; new ID settings rewrite the IDs.
  const entriesNumbered = await rewriteIdsOfEntries(repos, uid, version, before, after, actorId, session);
  // The keys entries' unique values reserve (409 duplicate_values while entries share one).
  if (moves.length || uniqueSignature(before) !== uniqueSignature(after)) await recomputeUniqueKeys(repos, uid, after, session);
  // What the search looks in (text fields added, removed, renamed or moved).
  if (moves.length || searchSignature(before) !== searchSignature(after)) await rebuildSearch(repos, uid, after, session);
  await recordAudit({
    projectId: repos.projectId, actorId, action: 'content_type.updated', target: target('content_type', uid),
    details: {
      version, changes: changes.map(c => `${c.path}: ${c.message}`), ...(moves.length && { moves, entriesMoved }), ...(entriesNumbered && { entriesNumbered }), ...details,
    },
  }, session);
}
