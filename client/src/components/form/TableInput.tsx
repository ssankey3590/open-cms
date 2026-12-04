import { useState, type ClipboardEvent } from 'react';
import {
  SPREADSHEET_TYPES, TABLE_LIMITS, conformTable, isTableValue, matchesColumns, parseDelimited, spreadsheetFilename, tableFromGrid, tableToSpreadsheet,
  type FieldDef, type SpreadsheetFormat, type TableValue,
} from '@opencms/shared';
import { ApiError, errorMessage, uploadFile } from '../../utils/api';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { styled } from '@mui/material/styles';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import CloseIcon from '@mui/icons-material/Close';
import DragIndicatorIcon from '@mui/icons-material/DragIndicator';
import { saveFile } from '../../utils/download';
import { placeAfter } from '../../utils/reorder';
import { dragRowSx, useDragReorder } from '../../utils/useDragReorder';
import { CheckboxField, Dialog, ErrorText, Muted } from '../ui';
import { useAssets } from './assetContext';

type TableField = Extract<FieldDef, { type: 'table' }>;

// A cell's input. A native input with one shared style rather than a TextField, which
// builds a FormControl, an outline and a legend for every cell: a table can have
// thousands of cells, and opening the step that shows it had to build all of them.
// Looks like the app's small outlined text fields.
const CellInput = styled('input')(({ theme }) => {
  const vars = theme.vars ?? theme;
  return {
    ...theme.typography.body1,
    lineHeight: '1.4375em',   // as MUI's inputs
    boxSizing: 'border-box',
    width: '100%',
    minWidth: 0,
    padding: '8.5px 14px',
    color: vars.palette.text.primary,
    background: 'transparent',
    border: '1px solid',
    borderColor: theme.vars ? `rgba(${theme.vars.palette.common.onBackgroundChannel} / 0.23)` : theme.alpha(theme.palette.text.primary, 0.23),
    borderRadius: theme.shape.borderRadius,
    outline: 'none',
    '&:hover:not(:disabled)': { borderColor: vars.palette.text.primary },
    '&:focus': { borderColor: vars.palette.primary.main, boxShadow: `inset 0 0 0 1px ${vars.palette.primary.main}` },
    '&[aria-invalid="true"]': { borderColor: vars.palette.error.main },
    '&[aria-invalid="true"]:focus': { boxShadow: `inset 0 0 0 1px ${vars.palette.error.main}` },
    '&:disabled': { color: vars.palette.text.disabled },
  };
});

// A table field: a grid of cells with its column names on top. Editors add rows, and
// add, rename and remove columns unless the field fixes them. Cells copied from a
// spreadsheet can be pasted into any cell, and a spreadsheet can be imported.
export function TableInput({ field, path, value, onChange, errors, disabled }: {
  field: TableField;
  path: string;
  value: unknown;
  onChange: (v: TableValue | null) => void;
  errors: Record<string, string>;
  disabled?: boolean;
}) {
  const [importing, setImporting] = useState(false);
  const columns = field.options?.columns;
  const maxRows = field.options?.maxRows ?? TABLE_LIMITS.maxRows;
  const stored = isTableValue(value) ? value : null;
  // Fixed columns: a table from before they changed shows fitted to them (saved on the next edit).
  const table: TableValue | null = columns
    ? (stored && matchesColumns(stored, columns) ? stored : conformTable(stored ?? { header: columns, rows: [] }, columns))
    : stored;
  const name = field.displayName;

  const set = (t: TableValue) => onChange(t);
  const setCell = (r: number, c: number, v: string) => set({ ...table!, rows: table!.rows.map((row, i) => (i === r ? row.map((x, j) => (j === c ? v : x)) : row)) });
  const blankRow = (t: TableValue) => t.header.map(() => '');
  const moveRow = (r: number, d: -1 | 1) => {
    const rows = [...table!.rows];
    [rows[r], rows[r + d]] = [rows[r + d]!, rows[r]!];
    set({ ...table!, rows });
  };
  // Rows are dragged by the grip next to their number (dragging in a cell selects its text).
  const drag = useDragReorder(([r], after) => set({ ...table!, rows: placeAfter(table!.rows, r!, after).list }), !disabled);
  const addColumn = () => set({ header: [...table!.header, `Column ${table!.header.length + 1}`], rows: table!.rows.map(r => [...r, '']) });
  const removeColumn = (c: number) => {
    const next = { header: table!.header.filter((_, i) => i !== c), rows: table!.rows.map(r => r.filter((_, i) => i !== c)) };
    onChange(next.header.length ? next : null);
  };

  // Several cells pasted (tab-separated, as spreadsheets copy them) fill the grid from
  // this cell on, adding rows (and columns, when they aren't fixed) as needed.
  const paste = (e: ClipboardEvent, r: number, c: number) => {
    const text = e.clipboardData.getData('text/plain');
    if (!/[\t\n]/.test(text.replace(/\r?\n$/, ''))) return;
    e.preventDefault();
    const grid = parseDelimited(text.replace(/\r?\n$/, ''), '\t');
    const width = columns ? table!.header.length : Math.min(TABLE_LIMITS.maxColumns, Math.max(table!.header.length, c + Math.max(...grid.map(g => g.length))));
    const header = Array.from({ length: width }, (_, i) => table!.header[i] ?? `Column ${i + 1}`);
    const rows = table!.rows.map(row => header.map((_, i) => row[i] ?? ''));
    grid.slice(0, maxRows - r).forEach((cells, gi) => {
      const row = (rows[r + gi] ??= header.map(() => ''));
      cells.forEach((cell, ci) => { if (c + ci < width) row[c + ci] = cell; });
    });
    set({ header, rows });
  };

  const cellErrors = Object.entries(errors).filter(([k]) => k.startsWith(`${path}.`));

  return (
    <Stack spacing={1} role="group" aria-label={name}>
      {table ? (
        <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: 1 }}>
          <Table>
            <TableHead sx={{ bgcolor: 'action.hover' }}>
              <TableRow>
                <TableCell padding="none" sx={{ width: disabled ? 32 : 56 }} aria-label="Row" />
                {table.header.map((h, c) => (
                  <TableCell key={c} sx={{ minWidth: 144, p: 0.5, fontWeight: 500 }}>
                    {columns ? <Box component="span" sx={{ px: 1 }}>{h}</Box> : (
                      <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
                        <CellInput value={h} disabled={disabled} aria-label={`${name}: column ${c + 1} name`} maxLength={TABLE_LIMITS.maxHeaderLength} sx={{ fontWeight: 500 }}
                          onChange={e => set({ ...table, header: table.header.map((x, j) => (j === c ? e.target.value : x)) })} />
                        {!disabled && (
                          <IconButton size="small" color="error" aria-label={`${name}: remove column ${h || c + 1}`} title="Remove column" onClick={() => removeColumn(c)}>
                            <CloseIcon fontSize="small" />
                          </IconButton>
                        )}
                      </Stack>
                    )}
                  </TableCell>
                ))}
                {!disabled && <TableCell sx={{ width: 112 }} aria-label="Row actions" />}
              </TableRow>
            </TableHead>
            <TableBody>
              {table.rows.map((row, r) => (
                <TableRow key={r} data-drag-row {...drag.targetProps([r])}
                  sx={{ ...dragRowSx(drag.dropSide([r]), drag.isDragged([r]), 1), '&:last-child td': { borderBottom: 0 } }}>
                  <TableCell align="right" sx={{ px: 1, color: 'text.disabled', typography: 'caption', whiteSpace: 'nowrap' }}>
                    {!disabled && (
                      <Box component="span" {...drag.handleProps([r])} aria-hidden title="Drag to move the row"
                        sx={{ display: 'inline-flex', verticalAlign: 'middle', mr: 0.5, cursor: 'grab' }}>
                        <DragIndicatorIcon fontSize="small" />
                      </Box>
                    )}
                    {r + 1}
                  </TableCell>
                  {row.map((cell, c) => (
                    <TableCell key={c} sx={{ p: 0.5 }}>
                      <CellInput value={cell} disabled={disabled} aria-invalid={errors[`${path}.rows.${r}.${c}`] ? true : undefined}
                        aria-label={`${name} row ${r + 1}: ${table.header[c] || `column ${c + 1}`}`} maxLength={TABLE_LIMITS.maxCellLength}
                        onChange={e => setCell(r, c, e.target.value)} onPaste={e => paste(e, r, c)} />
                    </TableCell>
                  ))}
                  {!disabled && (
                    <TableCell sx={{ p: 0.5, whiteSpace: 'nowrap' }}>
                      <IconButton size="small" aria-label={`${name}: move row ${r + 1} up`} title="Move up" disabled={r === 0} onClick={() => moveRow(r, -1)}><ArrowUpwardIcon fontSize="small" /></IconButton>
                      <IconButton size="small" aria-label={`${name}: move row ${r + 1} down`} title="Move down" disabled={r === table.rows.length - 1} onClick={() => moveRow(r, 1)}><ArrowDownwardIcon fontSize="small" /></IconButton>
                      <IconButton size="small" color="error" aria-label={`${name}: remove row ${r + 1}`} title="Remove row" onClick={() => set({ ...table, rows: table.rows.filter((_, i) => i !== r) })}><CloseIcon fontSize="small" /></IconButton>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {table.rows.length === 0 && <Typography variant="body2" color="text.secondary" sx={{ px: 1.5, py: 1 }}>No rows yet.</Typography>}
        </TableContainer>
      ) : (
        <Muted>No table yet.</Muted>
      )}
      {(!disabled || table) && (
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
          {!disabled && (table ? (
            <>
              <Button variant="outlined" disabled={table.rows.length >= maxRows} onClick={() => set({ ...table, rows: [...table.rows, blankRow(table)] })}>+ Add row</Button>
              {!columns && <Button variant="outlined" disabled={table.header.length >= TABLE_LIMITS.maxColumns} onClick={addColumn}>+ Add column</Button>}
            </>
          ) : (
            <Button variant="outlined" onClick={() => set({ header: ['Column 1', 'Column 2'], rows: [['', '']] })}>Start a table</Button>
          ))}
          {!disabled && <Button variant="outlined" onClick={() => setImporting(true)}>Import spreadsheet…</Button>}
          {table && <ExportButton table={table} name={name} />}
          {!disabled && stored && <Button variant="outlined" onClick={() => onChange(null)}>Clear table</Button>}
        </Stack>
      )}
      {!disabled && <Typography variant="caption" color="text.secondary">Tip: copy cells in Excel or Google Sheets and paste them into a cell to fill the table from there.</Typography>}
      {cellErrors.length > 0 && <ErrorText>{cellErrors[0]![1]}</ErrorText>}
      <ImportDialog open={importing} field={field} table={table} onClose={() => setImporting(false)} onImport={t => { onChange(t); setImporting(false); }} />
    </Stack>
  );
}

// Saves the table as it shows (unsaved edits included) as an Excel workbook or a CSV
// file, made in the browser. Offered in read-only forms too.
function ExportButton({ table, name }: { table: TableValue; name: string }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const save = (format: SpreadsheetFormat) => {
    setAnchor(null);
    saveFile(tableToSpreadsheet(table, format, name), spreadsheetFilename(name, format), SPREADSHEET_TYPES[format]);
  };
  return (
    <>
      <Button variant="outlined" aria-haspopup="menu" aria-expanded={anchor ? true : undefined} onClick={e => setAnchor(e.currentTarget)}>Export spreadsheet…</Button>
      <Menu anchorEl={anchor} open={anchor !== null} onClose={() => setAnchor(null)}>
        <MenuItem onClick={() => save('xlsx')}>Excel workbook (.xlsx)</MenuItem>
        <MenuItem onClick={() => save('csv')}>CSV file (.csv)</MenuItem>
      </Menu>
    </>
  );
}

interface Sheet { name: string; rows: string[][]; hidden?: boolean; truncated?: boolean }

// Reads a spreadsheet (a file the server reads, or pasted cells) and replaces the table
// with it, or adds its rows to the end.
function ImportDialog({ open, field, table, onClose, onImport }: {
  open: boolean;
  field: TableField;
  table: TableValue | null;
  onClose: () => void;
  onImport: (t: TableValue) => void;
}) {
  const source = useAssets();   // the entry editor's project; without it (builder preview) only pasting works
  const [sheets, setSheets] = useState<Sheet[] | null>(null);
  const [sheet, setSheet] = useState(0);
  const [pasted, setPasted] = useState('');
  const [headerRow, setHeaderRow] = useState(true);
  const [append, setAppend] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const columns = field.options?.columns;

  const reset = () => { setSheets(null); setSheet(0); setPasted(''); setHeaderRow(true); setAppend(false); setError(''); };
  const close = () => { reset(); onClose(); };

  async function readFile(file: File) {
    setBusy(true);
    setError('');
    try {
      const res = await uploadFile<{ sheets: Sheet[] }>(`/projects/${source!.projectId}/spreadsheets/read`, file);
      setSheets(res.sheets);
      setSheet(Math.max(0, res.sheets.findIndex(s => !s.hidden && s.rows.length > 0)));
      setPasted('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : errorMessage(err));
      setSheets(null);
    } finally {
      setBusy(false);
    }
  }

  const grid = sheets ? sheets[sheet]?.rows ?? [] : pasted.trim() ? parseDelimited(pasted) : [];
  const appendTo = append && table && table.rows.length ? table : null;
  const room = (field.options?.maxRows ?? TABLE_LIMITS.maxRows) - (appendTo?.rows.length ?? 0);
  const { table: read, truncated } = tableFromGrid(grid, { headerRow, columns: columns ?? (appendTo && headerRow ? appendTo.header : undefined), maxRows: room });
  const result: TableValue | null = read && (appendTo ? { header: appendTo.header, rows: [...appendTo.rows, ...conformTable(read, appendTo.header).rows] } : read);

  return (
    <Dialog open={open} title="Import a spreadsheet" onClose={close} actions={
      <>
        <Button variant="outlined" onClick={close}>Cancel</Button>
        <Button variant="contained" disabled={!result || busy} onClick={() => { onImport(result!); reset(); }}>Import</Button>
      </>
    }>
      <Stack spacing={2}>
        {source && (
          <Box>
            <Button component="label" variant="outlined" disabled={busy}>
              Choose an Excel or CSV file
              <input type="file" hidden aria-label="Excel or CSV file" accept=".xlsx,.xlsm,.csv,.tsv,.txt" disabled={busy}
                onChange={e => { const f = e.target.files?.[0]; if (f) void readFile(f); }} />
            </Button>
          </Box>
        )}
        {sheets && sheets.length > 1 && (
          <TextField select label="Sheet" value={sheet} onChange={e => setSheet(Number(e.target.value))} sx={{ minWidth: 200 }}>
            {sheets.map((s, i) => <MenuItem key={i} value={i}>{s.name}{s.hidden ? ' (hidden)' : ''}{s.rows.length ? '' : ' (empty)'}</MenuItem>)}
          </TextField>
        )}
        {!sheets && (
          <TextField label={source ? 'Or paste cells copied from a spreadsheet' : 'Paste cells copied from a spreadsheet'} multiline minRows={5}
            value={pasted} onChange={e => setPasted(e.target.value)} placeholder={'Name\tAmount\nRent\t1200'} slotProps={{ inputLabel: { shrink: true } }} />
        )}
        {busy && <Muted>Reading the file…</Muted>}
        <ErrorText>{error}</ErrorText>
        <Box>
          <CheckboxField label="The first row has the column names" checked={headerRow} onChange={e => setHeaderRow(e.target.checked)} />
          {table && table.rows.length > 0 && (
            <CheckboxField label="Add the rows after the ones already in the table (instead of replacing them)" checked={append} onChange={e => setAppend(e.target.checked)} />
          )}
        </Box>
        {columns && <Muted>This table’s columns are fixed ({columns.join(', ')}): columns are matched by name, or taken in order when no names match.</Muted>}
        {read && (
          <Stack spacing={0.5}>
            <Typography variant="body2">
              {read.rows.length} {read.rows.length === 1 ? 'row' : 'rows'} × {read.header.length} {read.header.length === 1 ? 'column' : 'columns'}: {read.header.filter(Boolean).join(', ')}
            </Typography>
            {(truncated.rows > 0 || truncated.columns > 0 || sheets?.[sheet]?.truncated) && (
              <Typography variant="body2" color="warning.main">
                Some of it doesn’t fit and is left out
                {truncated.rows > 0 && `: ${truncated.rows} rows`}{truncated.columns > 0 && `${truncated.rows > 0 ? ' and' : ':'} ${truncated.columns} columns`}.
              </Typography>
            )}
          </Stack>
        )}
        {grid.length > 0 && !read && <Muted>There’s nothing in it to import.</Muted>}
      </Stack>
    </Dialog>
  );
}
