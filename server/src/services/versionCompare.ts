import { ObjectId } from 'mongodb';
import { collectAssets, collectReferences, compareValues, type EntryValues } from '@opencms/shared';
import type { ProjectRepos } from '../db/projectScope';
import type { EntryDoc, EntryVersionDoc } from '../db/schema';
import { notFound } from '../http/errors';
import { entryVersionSummary, loadContentTypeContext, notTrashed, userNames } from './entries';
import { loadTaxonomyMap } from './taxonomies';

// Two versions of an entry compared (GET /entries/:id/versions/compare): `from` a saved
// version, `to` another one or, without it, the entry as it is now. Changes use the content
// type's current schema for names and order; linked entries show by title, files by name.
export async function compareVersions(repos: ProjectRepos, entry: EntryDoc, from: number, to?: number) {
  const load = async (version: number) => {
    const v = await repos.entryVersions.findOne({ entryId: entry._id, version });
    if (!v) throw notFound(`Version ${version} not found`);
    return v;
  };
  const [a, b] = await Promise.all([load(from), to === undefined ? null : load(to)]);
  const ctx = await loadContentTypeContext(repos, entry.contentTypeUid);
  const schema = ctx?.resolved ?? [];
  const before = a.fields as EntryValues;
  const after = (b ?? entry).fields as EntryValues;

  const both = [before, after];
  const refIds = [...new Set(both.flatMap(v => collectReferences(schema, v).map(r => r.id)))];
  const assetIds = [...new Set(both.flatMap(v => collectAssets(schema, v).map(r => r.id)))];
  const [linked, files, names, taxonomies] = await Promise.all([
    refIds.length ? repos.entries.find({ _id: { $in: refIds.map(id => new ObjectId(id)) }, ...notTrashed }, { projection: { title: 1 } }).toArray() : [],
    assetIds.length ? repos.assets.find({ _id: { $in: assetIds.map(id => new ObjectId(id)) } }, { projection: { filename: 1 } }).toArray() : [],
    userNames([a.createdBy, ...(b ? [b.createdBy] : [])]),
    loadTaxonomyMap(repos),
  ]);

  const summary = (v: EntryVersionDoc) => entryVersionSummary(v, names);
  return {
    from: summary(a),
    to: b ? summary(b) : { version: entry.version, title: entry.title, workflowStage: entry.workflowStage, updatedAt: entry.updatedAt, current: true },
    changes: compareValues(schema, before, after, {
      refs: Object.fromEntries(linked.map(d => [d._id.toHexString(), d.title || 'Untitled'])),
      assets: Object.fromEntries(files.map(d => [d._id.toHexString(), d.filename])),
      taxonomies,
    }),
  };
}
