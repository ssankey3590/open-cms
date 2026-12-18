// Importing entries from a spreadsheet (docs/design.md §4 "Importing entries"). The file is
// read like a table field's import (services/spreadsheets.ts), its rows turned into values by
// shared/entryImport.ts, and each row checked as the save it would be: a new draft
// (createEntryAs) or, for a row with an Entry ID when updating is on, a save of that entry
// with the row's values over its own (saveEntryAs). The preview runs every check without
// saving; the import saves each row on its own, like a bulk action, after the same checks.
import { ObjectId } from 'mongodb';
import {
  ENTRY_IMPORT_LIMITS, columnSpecs, errorColumnPath, importColumns, importRows, mergeImported, referenceTitles, specColumnPath, uniqueKeyField,
  type ImportColumn, type ImportProblem, type ReferenceCandidate, type TableValue,
} from '@opencms/shared';
import type { ProjectRepos } from '../db/projectScope';
import type { EntryDoc } from '../db/schema';
import { HttpError, badRequest, errorCode, readableReason } from '../http/errors';
import { entryPermissions } from './access';
import { checkReferences, entryActions, entryTitle, notTrashed, referenceIds, validateFields, type ContentTypeContext } from './entries';
import { createEntryAs, saveEntryAs, type Actor } from './entrySaves';
import { readSpreadsheet } from './spreadsheets';
import { checkTaxonomyTerms, loadTaxonomyMap, taxonomyTermKeys } from './taxonomies';
import { takenErrors, uniqueKeysOf } from './uniqueValues';

export interface ImportOptions {
  update: boolean;   // rows with an Entry ID update that entry
}

interface PlannedRow {
  row: number;
  action: 'create' | 'update';
  title: string;
  values: Record<string, unknown>;   // what to save: the row's values (over the entry's, for an update)
  current: EntryDoc | null;
  problems: ImportProblem[];
}

export interface ImportPlan {
  contentType: { uid: string; title: string };
  update: boolean;
  columns: (ImportColumn & { label: string | null })[];
  rows: PlannedRow[];
}

// The first visible sheet with something in it, as a table: its first row is the headings.
export function spreadsheetTable(data: Buffer, filename: string): TableValue {
  const sheet = readSpreadsheet(data, filename).find(s => !s.hidden && s.rows.length > 0);
  if (!sheet) throw badRequest('There’s nothing to import in this file', { code: 'empty_spreadsheet' });
  const [header = [], ...rows] = sheet.rows;
  return { header, rows };
}

const invalidErrors = (err: unknown): Record<string, string> | null => {
  if (!(err instanceof HttpError)) return null;
  const d = err.details as { code?: string; errors?: Record<string, string> } | undefined;
  return d?.code === 'invalid_entry' && d.errors ? d.errors : null;
};

export async function planImport(repos: ProjectRepos, ctx: ContentTypeContext, actor: Actor, table: TableValue, opts: ImportOptions): Promise<ImportPlan> {
  const columns = importColumns(ctx.resolved, table.header);
  if (!columns.some(c => c.key && c.key !== '$id')) {
    throw badRequest(`None of the file’s columns are ${ctx.doc.title} fields: use the headings the export writes`, {
      code: 'no_columns', headings: table.header,
    });
  }
  const specs = columnSpecs(ctx.resolved).specs;
  const labels = new Map(specs.map(s => [s.key, s.label]));
  if (table.rows.length > ENTRY_IMPORT_LIMITS.maxRows) {
    throw badRequest(`A file can make or update at most ${ENTRY_IMPORT_LIMITS.maxRows} entries at a time`, { code: 'too_many_rows' });
  }

  // Entries reference cells name by title, of the content types those fields link to.
  const titles = referenceTitles(ctx.resolved, table);
  const refTo = [...new Set(specs.flatMap(s => s.field.type === 'reference' ? s.field.refTo : []))];
  const candidates: ReferenceCandidate[] = titles.length
    ? (await repos.entries.find({ contentTypeUid: { $in: refTo }, title: { $in: titles }, ...notTrashed },
      { projection: { title: 1, contentTypeUid: 1 }, collation: { locale: 'en', strength: 2 } }).toArray()).map(e => ({ id: e._id.toHexString(), title: e.title, contentTypeUid: e.contentTypeUid }))
    : [];
  const taxonomies = await loadTaxonomyMap(repos);
  const read = importRows(ctx.resolved, table, candidates, taxonomies);

  // The entries rows update.
  const ids = [...new Set(read.flatMap(r => r.id ? [r.id] : []))].map(id => new ObjectId(id));
  const existing = new Map((ids.length ? await repos.entries.find({ _id: { $in: ids }, contentTypeUid: ctx.doc.uid, ...notTrashed }).toArray() : [])
    .map(e => [e._id.toHexString(), e]));

  // A field's column heading, for naming the cell an error is in.
  const headingOf = new Map<string, string>();
  for (const c of columns) {
    const spec = c.key ? specs.find(s => s.key === c.key) : undefined;
    if (spec && !headingOf.has(specColumnPath(spec))) headingOf.set(specColumnPath(spec), c.heading);
  }
  const idHeading = columns.find(c => c.key === '$id')?.heading ?? null;
  const fieldProblems = (errors: Record<string, string>): ImportProblem[] => Object.entries(errors).map(([path, message]) => {
    const heading = headingOf.get(errorColumnPath(path));
    return heading ? { column: heading, message } : { column: null, message: `${path}: ${message}` };
  });

  const canCreate = entryPermissions(actor.access, ctx.doc.uid).has('entries.create');
  const singletonTaken = ctx.doc.singleton
    ? (await repos.entries.countDocuments({ contentTypeUid: ctx.doc.uid, ...notTrashed })) > 0
    : false;
  let singletonCreated = false;
  const uniqueRows = new Map<string, number>();   // unique key → the first row holding it
  const rows: PlannedRow[] = [];
  for (const r of read) {
    const problems = [...r.problems];
    const current = r.id ? existing.get(r.id) ?? null : null;
    const action = r.id ? 'update' : 'create';
    if (r.id) {
      if (!current) problems.push({ column: idHeading, message: `No ${ctx.doc.title} entry has this ID` });
      else if (!opts.update) problems.push({ column: idHeading, message: 'This row updates an entry: turn on updating existing entries, or clear the ID' });
      else if (!entryActions(current, actor.access, actor.userId).canEdit) problems.push({ column: idHeading, message: 'You can’t edit this entry' });
    } else if (!canCreate) {
      problems.push({ column: null, message: `Your role can’t create ${ctx.doc.title} entries` });
    } else if (ctx.doc.singleton) {
      if (singletonTaken || singletonCreated) {
        problems.push({ column: null, message: `${ctx.doc.title} is a singleton and can only have one entry` });
      } else {
        singletonCreated = true;
      }
    }
    const values = current ? mergeImported(current.fields, r.values) : r.values;
    // As it will be saved; until the values are checked, as the row (and the entry) give it.
    let title = r.id && !current ? '' : entryTitle(values, ctx);

    if (r.problems.length === 0 && (current || !r.id)) {
      try {
        const parsed = validateFields(ctx, values, true, current?.fields);
        title = entryTitle(parsed, ctx);
        await checkReferences(repos, ctx, parsed, { kept: referenceIds(ctx, current?.fields) });
        await checkTaxonomyTerms(repos, ctx.resolved, parsed, { kept: taxonomyTermKeys(ctx.resolved, current?.fields) });
        const keys = uniqueKeysOf(ctx, parsed);
        problems.push(...fieldProblems(await takenErrors(repos, ctx, keys, current?._id ?? new ObjectId())));
        for (const key of keys) {
          const first = uniqueRows.get(key);
          if (first === undefined) uniqueRows.set(key, r.row);
          else problems.push(...fieldProblems({ [uniqueKeyField(key)]: `Already used by row ${first}` }));
        }
      } catch (err) {
        const errors = invalidErrors(err);
        if (!errors) throw err;
        problems.push(...fieldProblems(errors));
      }
    }
    rows.push({ row: r.row, action, title, values, current, problems });
  }

  return {
    contentType: { uid: ctx.doc.uid, title: ctx.doc.title },
    update: opts.update,
    columns: columns.map(c => ({ ...c, label: c.key ? labels.get(c.key) ?? (c.key === '$id' ? 'Entry ID' : null) : null })),
    rows,
  };
}

export function planDto(plan: ImportPlan) {
  const rows = plan.rows.map(r => ({ row: r.row, action: r.action, ...(r.current && { id: r.current._id.toHexString() }), title: r.title, problems: r.problems }));
  return {
    contentType: plan.contentType,
    update: plan.update,
    columns: plan.columns,
    rows,
    counts: {
      rows: rows.length,
      create: rows.filter(r => r.action === 'create').length,
      update: rows.filter(r => r.action === 'update').length,
      problems: rows.filter(r => r.problems.length > 0).length,
    },
  };
}

export interface ImportResultRow {
  row: number; action: 'create' | 'update'; ok: boolean; id?: string; title: string; error?: { code: string; message: string };
}

// Saves each row without problems, one after another, each on its own (as a bulk action
// does): a row that fails then (someone saved the entry meanwhile) is reported, the rest
// still saved. Rows with problems are never saved: without `skipProblems`, nothing is.
export async function runImport(repos: ProjectRepos, projectId: ObjectId, ctx: ContentTypeContext, actor: Actor, plan: ImportPlan, skipProblems: boolean) {
  const withProblems = plan.rows.filter(r => r.problems.length > 0);
  if (withProblems.length && !skipProblems) {
    throw badRequest(`${withProblems.length} of the rows have problems: fix them, or skip those rows`, { code: 'import_problems', ...planDto(plan) });
  }
  const results: ImportResultRow[] = [];
  for (const r of plan.rows) {
    if (r.problems.length) {
      results.push({ row: r.row, action: r.action, ok: false, title: r.title, error: { code: 'import_problems', message: r.problems.map(p => p.column ? `${p.column}: ${p.message}` : p.message).join('; ') } });
      continue;
    }
    try {
      const entry = r.current
        ? await saveEntryAs(repos, ctx, r.current, actor, r.values, { version: r.current.version })
        : await createEntryAs(repos, projectId, ctx, actor, r.values, { imported: true });
      results.push({ row: r.row, action: r.action, ok: true, id: entry._id.toHexString(), title: entry.title });
    } catch (err) {
      if (!(err instanceof HttpError)) throw err;
      results.push({ row: r.row, action: r.action, ok: false, title: r.title, error: { code: errorCode(err), message: readableReason(err) } });
    }
  }
  return {
    created: results.filter(r => r.ok && r.action === 'create').length,
    updated: results.filter(r => r.ok && r.action === 'update').length,
    skipped: results.filter(r => !r.ok).length,
    rows: results,
  };
}
