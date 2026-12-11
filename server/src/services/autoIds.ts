// Auto IDs on the server (shared/autoIds.ts, docs/design.md §4 "Auto IDs"). Entry saves number
// items themselves (services/entrySaves.ts); this holds what else changes IDs: Recount IDs on
// request, and content type saves that add an Auto ID or change its settings.
import type { ClientSession, ObjectId } from 'mongodb';
import { idListsOf, recountEntryIds, rewriteEntryIds, type FieldDef, type RecountOrder } from '@opencms/shared';
import type { ProjectRepos } from '../db/projectScope';
import type { EntryDoc } from '../db/schema';
import { badRequest } from '../http/errors';
import { recordEntryVersion, type ContentTypeContext } from './entries';
import { saveEntryAs, type Actor } from './entrySaves';
import { searchOf, setSearch } from './search';

// Numbers one list's items again ('gaps': closing the gaps, keeping their order; 'order': by
// their place in the list) and saves the entry like an edit (rights, version, back to draft),
// with the counter starting over. 400 when `field` isn't a list with Auto IDs.
export async function recountIdsAs(repos: ProjectRepos, ctx: ContentTypeContext, current: EntryDoc, actor: Actor,
  body: { field: string; mode: RecountOrder; version: number }): Promise<EntryDoc> {
  const r = recountEntryIds(ctx.resolved, current.fields, body.field, body.mode);
  if (!r) throw badRequest(`"${body.field}" isn't a list with Auto IDs`, { code: 'not_an_id_list' });
  return saveEntryAs(repos, ctx, current, actor, r.values, {
    version: body.version, idCounters: { ...current.idCounters, [body.field]: r.counter }, reason: 'ids_recounted',
  });
}

const listsSignature = (schema: FieldDef[]) => JSON.stringify(idListsOf(schema).map(l => [l.key, l.list]));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// After a content type save (in its transaction): when its lists' Auto ID settings changed (an
// Auto ID, Parent ID or Child IDs field added, the prefix, digits or start number changed),
// every entry's lists with the new settings (rewriteEntryIds), the Trash too, with a new
// version and an "ids_assigned" snapshot; its history snapshots (so restoring an older version
// still validates) and its published copies too. Returns how many entries changed.
export async function rewriteIdsOfEntries(
  repos: ProjectRepos, contentTypeUid: string, contentTypeVersion: number, before: FieldDef[], after: FieldDef[], actorId: ObjectId, session: ClientSession,
): Promise<number> {
  if (listsSignature(before) === listsSignature(after)) return 0;
  const now = new Date();
  let count = 0;
  for (const entry of await repos.entries.find({ contentTypeUid }, { session }).toArray()) {
    for (const snapshot of await repos.entryVersions.find({ entryId: entry._id }, { session }).toArray()) {
      const { values } = rewriteEntryIds(before, after, snapshot.fields);
      if (!same(values, snapshot.fields)) await repos.entryVersions.updateOne({ _id: snapshot._id }, { $set: { fields: values } }, { session });
    }
    const { values: fields, counters } = rewriteEntryIds(before, after, entry.fields, entry.idCounters);
    if (same(fields, entry.fields) && same(counters, entry.idCounters ?? {})) continue;

    const version = entry.version + 1;
    const next: EntryDoc = { ...entry, fields, idCounters: counters, version, contentTypeVersion, updatedBy: actorId, updatedAt: now };
    const search = setSearch(searchOf(after, next));
    await repos.entries.updateOne({ _id: entry._id, version: entry.version }, {
      $set: { fields, idCounters: counters, contentTypeVersion, updatedBy: actorId, updatedAt: now, ...search.$set },
      ...(search.$unset && { $unset: search.$unset }),
      $inc: { version: 1 },
    }, { session });
    await recordEntryVersion(repos, next, 'ids_assigned', actorId, session);

    for (const copy of await repos.published.find({ entryId: entry._id }, { session }).toArray()) {
      const { values } = rewriteEntryIds(before, after, copy.fields);
      if (same(values, copy.fields) && copy.entryVersion !== entry.version) continue;
      await repos.published.updateOne({ _id: copy._id }, {
        $set: { fields: values, ...(copy.entryVersion === entry.version && { entryVersion: version }) },
      }, { session });
    }
    count++;
  }
  return count;
}
