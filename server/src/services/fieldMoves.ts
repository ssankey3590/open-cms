// Moving the values of fields that a content type save moved (shared/fieldMoves.ts), in
// the save's transaction: every entry of the content type (its fields and translations,
// with a new version so an editor that has it open gets a 409 rather than writing the old
// shape back, and a "Fields moved" snapshot), its history snapshots (so restoring an
// older version keeps the values), and its published copies (the Delivery API serves the
// new schema at once).
import type { ClientSession, ObjectId } from 'mongodb';
import { moveValues, type FieldDef, type FieldMove, type Translations } from '@opencms/shared';
import type { ProjectRepos } from '../db/projectScope';
import { recordEntryVersion, referencedIdsOf } from './entries';

type Fields = Record<string, unknown>;

const moved = (values: Fields, moves: FieldMove[], before: FieldDef[], after: FieldDef[]) => moveValues(values, moves, before, after) as Fields;
const movedTranslations = (t: Translations | undefined, moves: FieldMove[], before: FieldDef[], after: FieldDef[]): Translations | undefined =>
  t && Object.fromEntries(Object.entries(t).map(([locale, values]) => [locale, moved(values, moves, before, after)]));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// Returns how many entries changed.
export async function moveEntryValues(
  repos: ProjectRepos, contentTypeUid: string, contentTypeVersion: number,
  moves: FieldMove[], before: FieldDef[], after: FieldDef[], actorId: ObjectId, session: ClientSession,
): Promise<number> {
  if (moves.length === 0) return 0;
  const now = new Date();
  let count = 0;
  for (const entry of await repos.entries.find({ contentTypeUid }, { session }).toArray()) {
    const fields = moved(entry.fields, moves, before, after);
    const translations = movedTranslations(entry.translations, moves, before, after);
    const changed = !same(fields, entry.fields) || !same(translations, entry.translations);

    // Its history, whether or not the entry itself has the values now.
    for (const snapshot of await repos.entryVersions.find({ entryId: entry._id }, { session }).toArray()) {
      const f = moved(snapshot.fields, moves, before, after);
      const t = movedTranslations(snapshot.translations, moves, before, after);
      if (same(f, snapshot.fields) && same(t, snapshot.translations)) continue;
      await repos.entryVersions.updateOne({ _id: snapshot._id }, { $set: { fields: f, ...(t && { translations: t }) } }, { session });
    }
    if (!changed) continue;

    const version = entry.version + 1;
    const referencedIds = referencedIdsOf(after, fields, translations);
    const next = { ...entry, fields, ...(translations && { translations }), referencedIds, version, contentTypeVersion, updatedBy: actorId, updatedAt: now };
    await repos.entries.updateOne({ _id: entry._id, version: entry.version }, {
      $set: { fields, ...(translations && { translations }), referencedIds, contentTypeVersion, updatedBy: actorId, updatedAt: now },
      $inc: { version: 1 },
    }, { session });
    await recordEntryVersion(repos, next, 'moved', actorId, session);

    // Published copies: their values too, and the version they were published from, if it's this one.
    for (const copy of await repos.published.find({ entryId: entry._id }, { session }).toArray()) {
      const f = moved(copy.fields, moves, before, after);
      const t = movedTranslations(copy.translations, moves, before, after);
      if (same(f, copy.fields) && same(t, copy.translations) && copy.entryVersion !== entry.version) continue;
      await repos.published.updateOne({ _id: copy._id }, {
        $set: { fields: f, ...(t && { translations: t }), ...(copy.entryVersion === entry.version && { entryVersion: version }) },
      }, { session });
    }
    count++;
  }
  return count;
}