import { ObjectId, type Filter } from 'mongodb';
import {
  ENTRY_SPREADSHEET_LIMITS,
  collectReferences,
  entriesToTable,
  localizedValues,
  spreadsheetColumns,
  spreadsheetFilename,
  stageLabel,
  tableToSpreadsheet,
  unknownColumns,
  type SpreadsheetFormat,
} from '@opencms/shared';
import type { ProjectRepos } from '../db/projectScope';
import type { EntryDoc, ProjectDoc } from '../db/schema';
import { badRequest } from '../http/errors';
import { notTrashed, type ContentTypeContext } from './entries';
import { chainFor } from './locales';
import { publishedStatus } from './publishing';
import { loadTaxonomyMap } from './taxonomies';

export interface EntrySpreadsheetOptions {
  entryIds?: ObjectId[];   // these entries (all of the content type); default: every entry of it
  filter?: Filter<EntryDoc>;   // without entryIds: only the entries that match (the entries list's filters)
  columns?: string[];      // column keys (spreadsheetColumns); default: every field's
  format: SpreadsheetFormat;
  locale?: string;         // default: the project's default locale
}

// Entries of one content type as an .xlsx or .csv file: a row per entry, newest change
// first, as the entries list shows them. Nothing is stored.
export async function entrySpreadsheet(repos: ProjectRepos, project: ProjectDoc, ctx: ContentTypeContext, opts: EntrySpreadsheetOptions) {
  const { columns: all } = spreadsheetColumns(ctx.resolved);
  const columns = opts.columns ?? all.filter(c => !c.key.startsWith('$')).map(c => c.key);
  const unknown = unknownColumns(ctx.resolved, columns);
  if (unknown.length) {
    throw badRequest(`${ctx.doc.title} entries have no column ${unknown.map(k => `"${k}"`).join(', ')}`, {
      code: 'unknown_columns', columns: unknown, available: all.map(c => c.key),
    });
  }
  const chain = chainFor(project, opts.locale);

  const max = ENTRY_SPREADSHEET_LIMITS.maxEntries;
  if (opts.entryIds) {
    const ids = [...new Map(opts.entryIds.map(id => [id.toHexString(), id])).values()];
    const found = await repos.entries.find({ _id: { $in: ids }, ...notTrashed }, { projection: { contentTypeUid: 1 } }).toArray();
    if (found.length < ids.length) throw badRequest(`${ids.length - found.length} of the entries weren’t found`, { code: 'entries_not_found' });
    if (found.some(e => e.contentTypeUid !== ctx.doc.uid)) {
      throw badRequest(`Export entries of one content type at a time: these aren’t all ${ctx.doc.title} entries`, { code: 'mixed_content_types' });
    }
  } else if (await repos.entries.countDocuments({ ...opts.filter, contentTypeUid: ctx.doc.uid, ...notTrashed }) > max) {
    throw badRequest(`There are more than ${max} ${ctx.doc.title} entries to export: narrow them down with filters, or pick the ones to export`, { code: 'too_many_entries' });
  }

  const entries = await repos.entries
    .find(opts.entryIds ? { contentTypeUid: ctx.doc.uid, _id: { $in: opts.entryIds }, ...notTrashed } : { ...opts.filter, contentTypeUid: ctx.doc.uid, ...notTrashed })
    .sort({ updatedAt: -1, _id: -1 })
    .limit(max)
    .toArray();
  const values = entries.map(e => localizedValues(ctx.resolved, e.fields, e.translations, chain));

  const refIds = [...new Set(values.flatMap(v => collectReferences(ctx.resolved, v).map(r => r.id)))];
  const [linked, published, taxonomies] = await Promise.all([
    refIds.length
      ? repos.entries.find({ _id: { $in: refIds.map(id => new ObjectId(id)) }, ...notTrashed }, { projection: { title: 1 } }).toArray()
      : Promise.resolve([]),
    publishedStatus(repos, entries.map(e => e._id)),
    loadTaxonomyMap(repos),
  ]);
  const refs = Object.fromEntries(linked.map(d => [d._id.toHexString(), d.title || 'Untitled']));

  const table = entriesToTable(ctx.resolved, entries.map((e, i) => ({
    id: e._id.toHexString(),
    fields: values[i]!,
    workflowStage: e.workflowStage,
    stageName: stageLabel(e.workflowStage, project.workflowStages),
    publishedIn: (published.get(e._id.toHexString()) ?? []).map(p => p.environment),
    updatedAt: e.updatedAt,
  })), columns, refs, taxonomies);

  return {
    data: Buffer.from(tableToSpreadsheet(table, opts.format, ctx.doc.title)),
    filename: spreadsheetFilename(ctx.doc.title, opts.format),
    rows: entries.length,
  };
}