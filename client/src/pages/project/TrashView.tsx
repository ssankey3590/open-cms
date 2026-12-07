import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { BULK_LIMIT } from '@opencms/shared';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import Link from '@mui/material/Link';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import { Card, ErrorText, Loading, Muted } from '../../components/ui';
import { visuallyHidden } from '../../theme';
import type { TrashItem, TrashList } from '../../types/api';
import { api, errorMessage } from '../../utils/api';
import { plural } from '../../utils/plural';
import { useApi } from '../../utils/useApi';
import { BulkActionDialog } from './BulkActionDialog';

// The project's Trash, opened from the Entries tab: deleted entries until they're purged,
// with Restore, Delete forever and Empty trash for those allowed (the server decides and
// says so per entry). Ticking entries restores or deletes them forever all at once.
export function TrashView({ projectId, onBack }: { projectId: string; onBack: () => void }) {
  const trash = useApi<TrashList>(`/projects/${projectId}/trash`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [restored, setRestored] = useState<TrashItem | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<'restore' | 'delete_forever' | null>(null);
  const items = trash.data?.items ?? [];
  const pickedItems = items.filter(i => picked.has(i.id));
  const pick = (list: TrashItem[], on: boolean) => setPicked(prev => {
    const next = new Set(prev);
    for (const i of list) {
      if (on) next.add(i.id);
      else next.delete(i.id);
    }
    return next;
  });
  const days = trash.data?.retentionDays ?? 30;

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
      trash.reload();
    }
  }

  const restore = (item: TrashItem) => run(async () => {
    await api(`/projects/${projectId}/entries/${item.id}/restore`, 'POST');
    setRestored(item);
  });
  const deleteForever = (item: TrashItem) => {
    if (!confirm(`Delete "${item.title || 'Untitled'}" forever, with its history? This can't be undone.`)) return;
    void run(() => api(`/projects/${projectId}/trash/${item.id}`, 'DELETE'));
  };
  const empty = () => {
    if (!confirm(`Delete all ${plural(items.length, 'entry', 'entries')} in the Trash forever, with their history? This can't be undone.`)) return;
    setRestored(null);
    void run(() => api(`/projects/${projectId}/trash`, 'DELETE'));
  };

  return (
    <Card
      title="Trash"
      actions={
        <Stack direction="row" spacing={1}>
          {trash.data?.canEmpty && items.length > 0 && <Button variant="outlined" color="error" disabled={busy} onClick={empty}>Empty trash</Button>}
          <Button variant="outlined" onClick={onBack}>Back to entries</Button>
        </Stack>
      }
    >
      <Muted>
        Deleted entries stay here for {days} days, then they're deleted for good. A restored entry comes back as a draft with
        its history; it isn't published again until someone publishes it.
      </Muted>
      {restored && (
        <Alert severity="success" onClose={() => setRestored(null)} sx={{ mt: 2 }}>
          Restored{' '}
          <Link component={RouterLink} to={`/projects/${projectId}/entries/${restored.id}`}>{restored.title || 'Untitled'}</Link>
          {' '}as a draft.
        </Alert>
      )}
      <ErrorText>{error || trash.error}</ErrorText>
      {trash.loading && !trash.data && <Loading />}
      {trash.data && items.length === 0 && <Muted>The Trash is empty.</Muted>}

      {pickedItems.length > 0 && (
        <Alert
          severity="info"
          icon={false}
          sx={{ mt: 2, alignItems: 'center' }}
          action={(
            <Stack direction="row" spacing={1}>
              <Button color="inherit" size="small" onClick={() => setPicked(new Set())}>Clear selection</Button>
              {pickedItems.some(i => i.canRestore) && (
                <Button variant="outlined" size="small" disabled={pickedItems.length > BULK_LIMIT} onClick={() => setBulk('restore')}>Restore…</Button>
              )}
              {pickedItems.some(i => i.canDeleteForever) && (
                <Button variant="outlined" color="error" size="small" disabled={pickedItems.length > BULK_LIMIT} onClick={() => setBulk('delete_forever')}>
                  Delete forever…
                </Button>
              )}
            </Stack>
          )}
        >
          {pickedItems.length} selected
          {pickedItems.length > BULK_LIMIT && ` Actions take at most ${BULK_LIMIT} entries at a time.`}
        </Alert>
      )}
      {bulk && (
        <BulkActionDialog
          projectId={projectId}
          choice={bulk}
          entryIds={pickedItems.map(i => i.id)}
          onClose={() => setBulk(null)}
          onDone={() => { setPicked(new Set()); setRestored(null); trash.reload(); }}
        />
      )}

      {items.length > 0 && (
        <TableContainer sx={{ mt: 2 }}>
          <Table size="small" aria-label="Entries in the Trash">
            <TableHead>
              <TableRow>
                <TableCell padding="checkbox">
                  <Checkbox
                    size="small"
                    checked={pickedItems.length === items.length}
                    indeterminate={pickedItems.length > 0 && pickedItems.length < items.length}
                    onChange={e => pick(items, e.target.checked)}
                    slotProps={{ input: { 'aria-label': 'Select every entry in the Trash' } }}
                  />
                </TableCell>
                <TableCell>Title</TableCell>
                <TableCell>Content type</TableCell>
                <TableCell>Deleted</TableCell>
                <TableCell>Deleted for good on</TableCell>
                <TableCell align="right"><Box component="span" sx={visuallyHidden}>Actions</Box></TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {items.map(item => (
                <TableRow key={item.id} selected={picked.has(item.id)}>
                  <TableCell padding="checkbox">
                    <Checkbox
                      size="small"
                      checked={picked.has(item.id)}
                      onChange={e => pick([item], e.target.checked)}
                      slotProps={{ input: { 'aria-label': `Select ${item.title || 'Untitled'}` } }}
                    />
                  </TableCell>
                  <TableCell sx={{ fontWeight: 500 }}>{item.title || 'Untitled'}</TableCell>
                  <TableCell sx={{ color: 'text.secondary' }}>{item.contentType.title}</TableCell>
                  <TableCell sx={{ color: 'text.secondary' }}>
                    {new Date(item.deletedAt).toLocaleString()}{item.deletedBy.name && ` by ${item.deletedBy.name}`}
                  </TableCell>
                  <TableCell sx={{ color: 'text.secondary' }}>{new Date(item.purgeAt).toLocaleDateString()}</TableCell>
                  <TableCell align="right">
                    <Stack direction="row" spacing={1} sx={{ justifyContent: 'flex-end' }}>
                      {item.canRestore && (
                        <Button size="small" variant="outlined" disabled={busy} onClick={() => void restore(item)} aria-label={`Restore ${item.title || 'Untitled'}`}>
                          Restore
                        </Button>
                      )}
                      {item.canDeleteForever && (
                        <Button size="small" color="error" disabled={busy} onClick={() => deleteForever(item)} aria-label={`Delete ${item.title || 'Untitled'} forever`}>
                          Delete forever
                        </Button>
                      )}
                    </Stack>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {trash.data && trash.data.total > items.length && (
        <Muted>Showing the {items.length} most recently deleted of {trash.data.total}.</Muted>
      )}
    </Card>
  );
}
