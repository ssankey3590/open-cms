import { useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import type { ImportColumn, ImportProblem } from '@opencms/shared';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Link from '@mui/material/Link';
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
import { CheckboxField, Dialog, ErrorText, Loading, Muted } from '../../components/ui';
import { ApiError, errorMessage, uploadFile } from '../../utils/api';

type ContentTypeRef = { uid: string; title: string };

interface ImportPreview {
  columns: (ImportColumn & { label: string | null })[];
  rows: { row: number; action: 'create' | 'update'; id?: string; title: string; problems: ImportProblem[] }[];
  counts: { rows: number; create: number; update: number; problems: number };
}

interface ImportResult {
  created: number;
  updated: number;
  skipped: number;
  rows: { row: number; action: 'create' | 'update'; ok: boolean; id?: string; title: string; error?: { message: string } }[];
}

const IGNORED: Record<string, string> = { unknown: 'not a field of this content type', read_only: 'set by the app', duplicate: 'a second column for the same field' };
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const problemText = (p: ImportProblem) => p.column ? `${p.column}: ${p.message}` : p.message;

// The entries list's "Import…": a spreadsheet in the export's columns makes a draft per row
// (or, with updating on, saves the entry of a row's Entry ID). The server reads the file and
// previews what each row will do before anything is saved.
export function ImportEntriesDialog({ projectId, contentTypes, initialType, onClose, onDone }: {
  projectId: string;
  contentTypes: ContentTypeRef[];
  initialType: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [type, setType] = useState(initialType || contentTypes[0]?.uid || '');
  const [file, setFile] = useState<File | null>(null);
  const [update, setUpdate] = useState(false);
  const [skip, setSkip] = useState(false);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const contentType = contentTypes.find(ct => ct.uid === type);

  // A new file, content type or choice previews again; only the latest preview counts.
  const latest = useRef(0);
  function previewWith(next: { file: File | null; type: string; update: boolean }) {
    setFile(next.file);
    setType(next.type);
    setUpdate(next.update);
    setPreview(null);
    setError('');
    setSkip(false);
    if (!next.file || !next.type) return;
    const ask = ++latest.current;
    setBusy(true);
    const q = new URLSearchParams({ contentType: next.type, ...(next.update && { update: 'true' }) });
    uploadFile<ImportPreview>(`/projects/${projectId}/entries/import/preview?${q}`, next.file)
      .then(p => { if (ask === latest.current) setPreview(p); })
      .catch(err => { if (ask === latest.current) setError(err instanceof ApiError ? err.message : errorMessage(err)); })
      .finally(() => { if (ask === latest.current) setBusy(false); });
  }

  async function handleImport() {
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      setResult(await uploadFile<ImportResult>(`/projects/${projectId}/entries/import?${new URLSearchParams({
        contentType: type, ...(update && { update: 'true' }), ...(skip && { skipProblems: 'true' }),
      })}`, file));
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const counts = preview?.counts;
  const importable = counts ? counts.rows - counts.problems : 0;
  const ignored = preview?.columns.filter(c => c.ignored) ?? [];

  if (result) {
    const failed = result.rows.filter(r => !r.ok);
    return (
      <Dialog open title="Import from a spreadsheet" onClose={onClose} actions={<Button variant="contained" onClick={onClose}>Done</Button>}>
        <Stack spacing={2}>
          <Alert severity={failed.length ? 'warning' : 'success'}>
            {plural(result.created, 'entry made', 'entries made')}, {result.updated} updated
            {result.skipped > 0 && `, ${result.skipped} skipped`}.
          </Alert>
          {failed.length > 0 && (
            <Stack component="ul" spacing={0.5} sx={{ m: 0, pl: 3 }}>
              {failed.map(r => <li key={r.row}><Typography variant="body2">Row {r.row}{r.title && ` (${r.title})`}: {r.error?.message}</Typography></li>)}
            </Stack>
          )}
        </Stack>
      </Dialog>
    );
  }

  return (
    <Dialog
      open
      title="Import from a spreadsheet"
      onClose={onClose}
      maxWidth="md"
      actions={
        <>
          <Button variant="outlined" onClick={onClose}>Cancel</Button>
          <Button
            variant="contained"
            onClick={() => void handleImport()}
            disabled={busy || !counts || importable === 0 || (counts.problems > 0 && !skip)}
          >
            {counts ? `Import ${plural(importable, 'row', 'rows')}` : 'Import'}
          </Button>
        </>
      }
    >
      <Stack spacing={2.5}>
        <Muted>
          Use the columns the spreadsheet export writes: each row makes a draft. Export the entries first for a file to start from.
        </Muted>
        <TextField select label="Content type" value={type} onChange={e => previewWith({ file, type: e.target.value, update })} sx={{ maxWidth: 360 }}>
          {contentTypes.map(ct => <MenuItem key={ct.uid} value={ct.uid}>{ct.title}</MenuItem>)}
        </TextField>
        <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
          <Button variant="outlined" onClick={() => input.current?.click()}>Choose file…</Button>
          <Typography variant="body2" color="text.secondary">{file ? file.name : 'An Excel workbook (.xlsx) or CSV file'}</Typography>
          <input
            ref={input}
            type="file"
            hidden
            aria-label="Spreadsheet"
            accept=".xlsx,.csv,.tsv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={e => { previewWith({ file: e.target.files?.[0] ?? null, type, update }); e.target.value = ''; }}
          />
        </Stack>
        <CheckboxField
          label="Update existing entries: rows with an Entry ID save that entry"
          checked={update}
          onChange={e => previewWith({ file, type, update: e.target.checked })}
        />

        {busy && !preview && file && <Loading />}
        <ErrorText>{error}</ErrorText>

        {preview && counts && (
          <>
            <Typography variant="body2">
              {plural(counts.rows, 'row', 'rows')}: {plural(counts.create, 'new entry', 'new entries')}
              {counts.update > 0 && `, ${plural(counts.update, 'update', 'updates')}`}
              {counts.problems > 0 && `, ${counts.problems} with problems`}.
            </Typography>
            {ignored.length > 0 && (
              <Muted>Left out: {ignored.map(c => `“${c.heading}” (${IGNORED[c.ignored!]})`).join(', ')}.</Muted>
            )}
            <TableContainer sx={{ maxHeight: 360 }}>
              <Table size="small" stickyHeader aria-label="Rows">
                <TableHead>
                  <TableRow>
                    <TableCell>Row</TableCell>
                    <TableCell>Will</TableCell>
                    <TableCell>Title</TableCell>
                    <TableCell>Problems</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {preview.rows.map(r => (
                    <TableRow key={r.row}>
                      <TableCell>{r.row}</TableCell>
                      <TableCell><Chip size="small" label={r.action === 'create' ? 'Create' : 'Update'} color={r.action === 'create' ? 'default' : 'info'} /></TableCell>
                      <TableCell>
                        {r.id
                          ? <Link component={RouterLink} to={`/projects/${projectId}/entries/${r.id}`} target="_blank">{r.title || 'Untitled'}</Link>
                          : r.title || 'Untitled'}
                      </TableCell>
                      <TableCell sx={{ color: r.problems.length ? 'error.main' : 'text.secondary' }}>
                        {r.problems.length ? r.problems.map(problemText).join('; ') : 'None'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
            {counts.problems > 0 && (
              <CheckboxField
                label={`Skip the ${plural(counts.problems, 'row', 'rows')} with problems and import the rest`}
                checked={skip}
                onChange={e => setSkip(e.target.checked)}
              />
            )}
          </>
        )}
        {contentType && !file && <Muted>Nothing is saved until you import, after looking at what each row will do.</Muted>}
      </Stack>
    </Dialog>
  );
}
