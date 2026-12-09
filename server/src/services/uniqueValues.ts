// Unique fields (shared/uniqueFields.ts, docs/design.md §4 "Validation"): every save of an
// entry stores the keys its unique fields' values reserve in `uniqueKeys`, which a unique
// index covers (migration 016), so two saves can't take one value even at the same moment.
// A save is checked first, for a readable error naming the entry that has the value; the
// index catches the race the check can't see.
import { MongoServerError, type ClientSession, type ObjectId } from 'mongodb';
import { uniqueFields, uniqueKeyField, uniqueKeys, type FieldDef } from '@opencms/shared';
import type { ProjectRepos } from '../db/projectScope';
import type { EntryDoc } from '../db/schema';
import { HttpError, badRequest } from '../http/errors';
import { notTrashed, type ContentTypeContext } from './entries';

export const uniqueKeysOf = (ctx: ContentTypeContext, fields: Record<string, unknown>) => uniqueKeys(ctx.resolved, fields);

// The update that stores `keys` (removed when there are none: an empty list isn't indexable).
export const setUniqueKeys = (keys: string[]) =>
  keys.length ? { $set: { uniqueKeys: keys } } : { $unset: { uniqueKeys: '' as const } };

const isUniqueClash = (err: unknown) =>
  err instanceof MongoServerError && err.code === 11000 && !!err.keyPattern && 'uniqueKeys' in err.keyPattern;

// The live entries of the content type (other than `exceptId`) holding any of `keys`.
function holders(repos: ProjectRepos, contentTypeUid: string, keys: string[], exceptId: ObjectId) {
  return repos.entries.find(
    { contentTypeUid, uniqueKeys: { $in: keys }, _id: { $ne: exceptId }, ...notTrashed },
    { projection: { title: 1, uniqueKeys: 1 } },
  ).toArray();
}

// `Already used by "<title>"` for each of `keys`' fields whose value another live entry holds.
export async function takenErrors(repos: ProjectRepos, ctx: ContentTypeContext, keys: string[], exceptId: ObjectId): Promise<Record<string, string>> {
  const errors: Record<string, string> = {};
  if (keys.length === 0) return errors;
  for (const other of await holders(repos, ctx.doc.uid, keys, exceptId)) {
    for (const key of keys) {
      if (other.uniqueKeys?.includes(key)) errors[uniqueKeyField(key)] ??= `Already used by "${other.title}"`;
    }
  }
  return errors;
}

// 400 invalid_entry with `Already used by "<title>"` for each value another entry holds.
async function refuseTaken(repos: ProjectRepos, ctx: ContentTypeContext, keys: string[], exceptId: ObjectId, raced = false) {
  if (keys.length === 0) return;
  const errors = await takenErrors(repos, ctx, keys, exceptId);
  // Taken by a save that hasn't committed yet: which one isn't known.
  if (raced && Object.keys(errors).length === 0) for (const key of keys) errors[uniqueKeyField(key)] = 'Already used by another entry';
  if (Object.keys(errors).length) throw badRequest('Some fields are invalid', { code: 'invalid_entry', errors });
}

// Runs `save` (which writes `keys` for entry `entryId`) after checking no other live entry
// holds them, turning the index's duplicate key error into the same readable refusal.
export async function savingUniqueKeys<T>(repos: ProjectRepos, ctx: ContentTypeContext, keys: string[], entryId: ObjectId, save: () => Promise<T>): Promise<T> {
  await refuseTaken(repos, ctx, keys, entryId);
  try {
    return await save();
  } catch (err) {
    if (isUniqueClash(err)) await refuseTaken(repos, ctx, keys, entryId, true);
    throw err;
  }
}

// Restoring from the Trash: its keys come back, unless another entry took a value meanwhile
// (409 unique_conflict, naming the field, its value and that entry).
export async function restoringUniqueKeys<T>(repos: ProjectRepos, entry: EntryDoc, schema: FieldDef[], restore: () => Promise<T>): Promise<T> {
  const keys = entry.trashedUniqueKeys ?? [];
  const refuse = async () => {
    const [other] = await holders(repos, entry.contentTypeUid, keys, entry._id);
    const key = keys.find(k => other?.uniqueKeys?.includes(k));
    if (!other || !key) return;
    const uid = uniqueKeyField(key);
    const name = uniqueFields(schema).find(f => f.uid === uid)?.displayName ?? uid;
    throw new HttpError(409, `Its ${name} "${String(entry.fields[uid])}" is now used by "${other.title}". Change one of them first.`, {
      code: 'unique_conflict', field: uid, entry: { id: other._id.toHexString(), title: other.title },
    });
  };
  if (keys.length) await refuse();
  try {
    return await restore();
  } catch (err) {
    if (isUniqueClash(err)) await refuse();
    throw err;
  }
}

const sameKeys = (a: string[] | undefined, b: string[]) => (a ?? []).join('\n') === b.join('\n');
const MAX_DUPLICATES = 20;

// After a content type save that changes its unique fields (or moves fields): every entry's
// keys from `schema` (resolved), in the save's transaction, live entries' in `uniqueKeys` and
// the Trash's in `trashedUniqueKeys`. 409 duplicate_values, undoing the save, when live entries
// share a value of a unique field.
export async function recomputeUniqueKeys(repos: ProjectRepos, contentTypeUid: string, schema: FieldDef[], session: ClientSession) {
  const entries = await repos.entries.find(
    { contentTypeUid },
    { projection: { title: 1, fields: 1, uniqueKeys: 1, trashedUniqueKeys: 1, deletedAt: 1 }, sort: { createdAt: 1, _id: 1 }, session },
  ).toArray();

  const holdersByKey = new Map<string, string[]>();
  const changed: { id: ObjectId; field: 'uniqueKeys' | 'trashedUniqueKeys'; keys: string[] }[] = [];
  for (const e of entries) {
    const keys = uniqueKeys(schema, e.fields);
    const field = e.deletedAt ? 'trashedUniqueKeys' : 'uniqueKeys';
    if (!e.deletedAt) for (const k of keys) holdersByKey.set(k, [...holdersByKey.get(k) ?? [], e.title]);
    if (!sameKeys(e[field], keys)) changed.push({ id: e._id, field, keys });
  }

  const duplicates = [...holdersByKey].filter(([, titles]) => titles.length > 1).slice(0, MAX_DUPLICATES).map(([key, titles]) => {
    const field = uniqueKeyField(key);
    return { field, value: key.slice(field.length + 1), entries: titles };
  });
  if (duplicates.length) {
    const names = new Map(uniqueFields(schema).map(f => [f.uid, f.displayName]));
    const message = [...new Set(duplicates.map(d => d.field))].map(field =>
      `${names.get(field) ?? field} can’t be unique yet: some entries share a value. Change them first: ${
        duplicates.filter(d => d.field === field).map(d => `"${d.value}" (${d.entries.join(', ')})`).join(', ')}.`).join(' ');
    throw new HttpError(409, message, { code: 'duplicate_values', duplicates });
  }

  if (changed.length === 0) return;
  // Cleared first, so no entry's new keys meet another's old ones in the index (fields that swap uids).
  await repos.entries.updateMany({ _id: { $in: changed.map(c => c.id) } }, { $unset: { uniqueKeys: '', trashedUniqueKeys: '' } }, { session });
  for (const c of changed) {
    if (c.keys.length) await repos.entries.updateOne({ _id: c.id }, { $set: { [c.field]: c.keys } }, { session });
  }
}
