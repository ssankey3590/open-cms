import type { SpreadsheetFormat, WorkflowStage } from '@opencms/shared';

// The entries list's filters, for exporting every entry that matches them.
export interface EntryFilters {
  stage?: WorkflowStage;
  stageName?: string;   // a project's own stage's
  mine?: boolean;
  q?: string;
}

type ContentTypeRef = { uid: string; title: string };

// What to export: the entries picked in the entries list (all of one content type), or
// every entry of a content type that matches the list's filters ("Export all…").
export type ExportSelection =
  | { kind: 'picked'; contentType: ContentTypeRef; entryIds: string[] }
  | { kind: 'all'; contentTypes: ContentTypeRef[]; contentType: string; filters: EntryFilters };

// The body of POST /entries/spreadsheet: the picked entries, or the list's filters as the
// API takes them (stage, mine, q; the stage's name is only for showing).
export function spreadsheetRequest(selection: ExportSelection, contentType: string, opts: {
  columns: string[];
  format: SpreadsheetFormat;
  locale?: string | undefined;   // none: the default language
}): Record<string, unknown> {
  const filters = (f: EntryFilters) => ({ ...(f.stage && { stage: f.stage }), ...(f.mine && { mine: f.mine }), ...(f.q && { q: f.q }) });
  return {
    contentType,
    ...(selection.kind === 'picked' ? { entryIds: selection.entryIds } : filters(selection.filters)),
    columns: opts.columns,
    format: opts.format,
    ...(opts.locale && { locale: opts.locale }),
  };
}
