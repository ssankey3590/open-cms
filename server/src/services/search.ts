// Full-text search of entries (shared/search.ts, docs/design.md §4 "Finding entries"). Every
// save stores the texts of an entry's text fields in `search`; content type, global field and
// section changes (and removing a language) rebuild them, so a search never finds a field the
// content type no longer has, or misses one it gained.
import type { ClientSession, Filter } from 'mongodb';
import { resolveSchema, searchParts, type FieldDef, type SearchPart, type TaxonomyMap } from '@opencms/shared';
import type { ProjectRepos } from '../db/projectScope';
import type { EntryDoc } from '../db/schema';
import { loadGlobalFieldMap } from './schemas';
import { loadTaxonomyMap } from './taxonomies';

export const searchOf = (schema: FieldDef[], entry: Pick<EntryDoc, 'fields' | 'translations'>, taxonomies: TaxonomyMap = {}): SearchPart[] =>
  searchParts(schema, entry.fields, entry.translations, taxonomies);

// The update that stores `parts` (removed when there are none).
export const setSearch = (parts: SearchPart[]) =>
  parts.length ? { $set: { search: parts } } : { $unset: { search: '' as const } };

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Entries whose title or text fields contain `q` (as typed: no patterns, any case).
export function searchFilter(q: string): Filter<EntryDoc> {
  const pattern = { $regex: escapeRegex(q.normalize('NFC')), $options: 'i' };
  return { $or: [{ title: pattern }, { 'search.text': pattern }] };
}

// Every entry of a content type (the Trash too), against its schema (resolved).
export async function rebuildSearch(repos: ProjectRepos, contentTypeUid: string, schema: FieldDef[], session?: ClientSession): Promise<void> {
  const taxonomies = await loadTaxonomyMap(repos, session);
  const entries = await repos.entries.find({ contentTypeUid }, { projection: { fields: 1, translations: 1, search: 1 }, session }).toArray();
  for (const e of entries) {
    const parts = searchOf(schema, e, taxonomies);
    if (JSON.stringify(parts) === JSON.stringify(e.search ?? [])) continue;
    await repos.entries.updateOne({ _id: e._id }, setSearch(parts), { session });
  }
}

// Every content type's entries in the project.
export async function rebuildProjectSearch(repos: ProjectRepos, session?: ClientSession): Promise<void> {
  const [contentTypes, globalFields] = await Promise.all([
    repos.contentTypes.find({}, { projection: { uid: 1, schema: 1 }, session }).toArray(),
    loadGlobalFieldMap(repos, session),
  ]);
  for (const ct of contentTypes) await rebuildSearch(repos, ct.uid, resolveSchema(ct.schema, globalFields), session);
}
