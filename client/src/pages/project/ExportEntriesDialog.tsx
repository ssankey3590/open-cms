import { useState } from 'react';
import {
  ENTRY_SPREADSHEET_LIMITS,
  SPREADSHEET_TYPES,
  nodeColumns,
  stageLabel,
  type Locale,
  type SpreadsheetColumn,
  type SpreadsheetColumnNode,
  type SpreadsheetFormat,
  type WorkflowStage,
} from '@opencms/shared';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import FormControl from '@mui/material/FormControl';
import FormControlLabel from '@mui/material/FormControlLabel';
import FormLabel from '@mui/material/FormLabel';
import MenuItem from '@mui/material/MenuItem';
import Radio from '@mui/material/Radio';
import RadioGroup from '@mui/material/RadioGroup';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { Dialog, ErrorText, Loading, Muted } from '../../components/ui';
import { apiFile, errorMessage } from '../../utils/api';
import { saveFile } from '../../utils/download';
import { useApi } from '../../utils/useApi';
import type { EntryList } from '../../types/api';

interface ColumnsResponse {
  contentType: { uid: string; title: string };
  tree: SpreadsheetColumnNode[];
  columns: SpreadsheetColumn[];
}

// "In review, mine, titles with “plan”"
function filterText(f: EntryFilters): string {
  return [
    f.stage && (f.stageName ?? stageLabel(f.stage)),
    f.mine && 'only mine',
    f.q && `titles with “${f.q}”`,
  ].filter(Boolean).join(', ');
}

const KIND: Partial<Record<SpreadsheetColumnNode['type'], string>> = { group: 'group', blocks: 'modular blocks', block: 'block type' };
const isDetail = (key: string) => key.startsWith('$');

type ContentTypeRef = { uid: string; title: string };

// The entries list's filters, for exporting every entry that matches them.
export interface EntryFilters {
  stage?: WorkflowStage;
  stageName?: string;   // a project's own stage's
  mine?: boolean;
  q?: string;
}

// What to export: the entries picked in the entries list (all of one content type), or
// every entry of a content type that matches the list's filters ("Export all…").
export type ExportSelection =
  | { kind: 'picked'; contentType: ContentTypeRef; entryIds: string[] }
  | { kind: 'all'; contentTypes: ContentTypeRef[]; contentType: string; filters: EntryFilters };

// Exports entries as a spreadsheet, with the columns chosen here: every field's at first,
// the entry's own details (id, stage …) only when ticked. The server writes the file.
export function ExportEntriesDialog({ projectId, selection, locales, defaultLocale, onClose }: {
  projectId: string;
  selection: ExportSelection;
  locales: Locale[];
  defaultLocale: string;
  onClose: () => void;
}) {
  const [typeUid, setTypeUid] = useState(selection.kind === 'picked'
    ? selection.contentType.uid
    : selection.contentType || (selection.contentTypes[0]?.uid ?? ''));
  const contentType = selection.kind === 'picked'
    ? selection.contentType
    : selection.contentTypes.find(ct => ct.uid === typeUid) ?? { uid: typeUid, title: typeUid };
  const filters = selection.kind === 'all' ? selection.filters : {};
  const filtered = Boolean(filters.stage || filters.mine || filters.q);

  const loaded = useApi<ColumnsResponse>(typeUid
    ? `/projects/${projectId}/entries/spreadsheet-columns?contentType=${encodeURIComponent(typeUid)}`
    : null);
  // While another content type's columns load, the last one's aren't shown.
  const info = { ...loaded, data: loaded.data?.contentType.uid === typeUid ? loaded.data : null };
  // How many entries "all" is: the entries list's count with the same filters.
  const countQuery = new URLSearchParams({
    contentType: typeUid,
    ...(filters.stage && { stage: filters.stage }),
    ...(filters.mine && { mine: 'true' }),
    ...(filters.q && { q: filters.q }),
    limit: '1',
  });
  const counted = useApi<EntryList>(selection.kind === 'all' && typeUid ? `/projects/${projectId}/entries?${countQuery}` : null);
  const count = selection.kind === 'picked' ? selection.entryIds.length : counted.loading ? null : counted.data?.total ?? null;
  const tooMany = count !== null && count > ENTRY_SPREADSHEET_LIMITS.maxEntries;

  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [format, setFormat] = useState<SpreadsheetFormat>('xlsx');
  const [locale, setLocale] = useState(defaultLocale);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const all = info.data?.columns ?? [];
  const fieldKeys = all.filter(c => !isDetail(c.key)).map(c => c.key);
  const chosen = picked ?? new Set(fieldKeys);
  const columns = all.map(c => c.key).filter(k => chosen.has(k));

  const toggle = (keys: string[], on: boolean) => {
    const next = new Set(chosen);
    for (const k of keys) {
      if (on) next.add(k);
      else next.delete(k);
    }
    setPicked(next);
  };

  async function handleExport() {
    setBusy(true);
    setError('');
    try {
      const file = await apiFile(`/projects/${projectId}/entries/spreadsheet`, {
        contentType: contentType.uid,
        ...(selection.kind === 'picked' ? { entryIds: selection.entryIds } : filters),
        columns,
        format,
        ...(locale !== defaultLocale && { locale }),
      }, `${contentType.title}.${format}`);
      saveFile(file.data, file.filename, SPREADSHEET_TYPES[format]);
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  const node = (n: SpreadsheetColumnNode, depth: number) => {
    const keys = nodeColumns(n);
    const on = keys.filter(k => chosen.has(k)).length;
    return (
      <Box key={n.key} sx={{ pl: depth * 3 }}>
        <FormControlLabel
          label={n.children ? <>{n.name} <Typography component="span" variant="body2" color="text.secondary">({KIND[n.type]})</Typography></> : n.name}
          control={(
            <Checkbox
              size="small"
              checked={on === keys.length}
              indeterminate={on > 0 && on < keys.length}
              onChange={e => toggle(keys, e.target.checked)}
              slotProps={{ input: { 'aria-label': n.label } }}
            />
          )}
        />
        {n.children?.map(c => node(c, depth + 1))}
      </Box>
    );
  };

  const entries = (n: number) => `${n} ${contentType.title} ${n === 1 ? 'entry' : 'entries'}`;
  return (
    <Dialog
      open
      title="Export to a spreadsheet"
      onClose={onClose}
      actions={
        <>
          <Button variant="outlined" onClick={onClose}>Cancel</Button>
          <Button
            variant="contained"
            onClick={() => void handleExport()}
            disabled={busy || !info.data || columns.length === 0 || !count || tooMany}
          >
            Export
          </Button>
        </>
      }
    >
      <Stack spacing={2.5}>
        {selection.kind === 'all' && !selection.contentType && (
          <TextField
            select
            label="Content type"
            value={typeUid}
            onChange={e => { setTypeUid(e.target.value); setPicked(null); }}
            helperText="A spreadsheet holds entries of one content type."
            sx={{ maxWidth: 360 }}
          >
            {selection.contentTypes.map(ct => <MenuItem key={ct.uid} value={ct.uid}>{ct.title}</MenuItem>)}
          </TextField>
        )}
        {selection.kind === 'picked' && <Muted>{entries(selection.entryIds.length)}, a row each.</Muted>}
        {selection.kind === 'all' && count !== null && (
          count === 0
            ? <Muted>No {contentType.title} entries{filtered && ' match the filters'}.</Muted>
            : tooMany
              ? (
                <ErrorText>
                  There are {count} {contentType.title} entries{filtered && ' that match the filters'}, more than the{' '}
                  {ENTRY_SPREADSHEET_LIMITS.maxEntries} a spreadsheet can hold. Narrow them down with the filters, or tick the ones to export.
                </ErrorText>
              )
              : <Muted>All {entries(count)}{filtered && ` that match the filters (${filterText(filters)})`}, a row each.</Muted>
        )}
        <ErrorText>{counted.error}</ErrorText>

        <FormControl component="fieldset">
          <FormLabel component="legend">File format</FormLabel>
          <RadioGroup row value={format} onChange={e => setFormat(e.target.value as SpreadsheetFormat)}>
            <FormControlLabel value="xlsx" control={<Radio />} label="Excel workbook (.xlsx)" />
            <FormControlLabel value="csv" control={<Radio />} label="CSV file (.csv)" />
          </RadioGroup>
        </FormControl>

        {locales.length > 1 && (
          <TextField select label="Language" value={locale} onChange={e => setLocale(e.target.value)} sx={{ maxWidth: 280 }}>
            {locales.map(l => <MenuItem key={l.code} value={l.code}>{l.name}</MenuItem>)}
          </TextField>
        )}

        <Box role="group" aria-labelledby="export-columns">
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
            <FormLabel id="export-columns">Columns</FormLabel>
            <Stack direction="row" spacing={1}>
              <Button size="small" onClick={() => toggle(all.map(c => c.key), true)} disabled={!info.data}>Select all</Button>
              <Button size="small" onClick={() => setPicked(new Set())} disabled={!info.data}>Select none</Button>
            </Stack>
          </Stack>
          {info.loading && !info.data && <Loading />}
          <ErrorText>{info.error}</ErrorText>
          {info.data && (
            <>
              <Typography variant="subtitle2" sx={{ mt: 1 }}>Fields</Typography>
              {info.data.tree.length === 0 && <Muted>None of this content type’s fields can be shown in a spreadsheet.</Muted>}
              {info.data.tree.map(n => node(n, 0))}
              <Typography variant="subtitle2" sx={{ mt: 1.5 }}>Entry details</Typography>
              {all.filter(c => isDetail(c.key)).map(c => (
                <Box key={c.key}>
                  <FormControlLabel
                    label={c.label}
                    control={<Checkbox size="small" checked={chosen.has(c.key)} onChange={e => toggle([c.key], e.target.checked)} />}
                  />
                </Box>
              ))}
            </>
          )}
        </Box>

        <Muted>
          Files and images, tables and diagrams don’t fit in a cell, so they aren’t listed. A field with several
          values, or inside a list of groups or blocks, puts each value or item on a line of its own.
        </Muted>
        <ErrorText>{error}</ErrorText>
      </Stack>
    </Dialog>
  );
}