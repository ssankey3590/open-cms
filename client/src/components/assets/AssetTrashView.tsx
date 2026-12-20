import { useState } from 'react';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined';
import RestoreFromTrashOutlinedIcon from '@mui/icons-material/RestoreFromTrashOutlined';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import Typography from '@mui/material/Typography';
import type { AssetTrashList } from '../../types/api';
import { api, errorMessage, formatBytes } from '../../utils/api';
import { useApi } from '../../utils/useApi';
import { EmptyState, ErrorText, Loading, Muted } from '../ui';

// Asset Trash: soft-deleted files kept for TRASH_RETENTION_DAYS before automatic purge.
export function AssetTrashView({ projectId, onChanged }: { projectId: string; onChanged: () => void }) {
  const trash = useApi<AssetTrashList>(`/projects/${projectId}/assets/trash`);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  async function act(id: string, fn: () => Promise<unknown>) {
    setBusyId(id);
    setError('');
    try {
      await fn();
      trash.reload();
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Stack spacing={2}>
      <Stack direction="row" spacing={2} sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <Muted>
          Deleted files stay in the Trash for {trash.data?.retentionDays ?? 30} days before being purged automatically.
        </Muted>
        {trash.data?.canEmpty && trash.data.total > 0 && (
          <Button
            variant="outlined"
            color="error"
            disabled={busyId !== null}
            onClick={() => {
              if (confirm(`Permanently delete all ${trash.data!.total} trashed file${trash.data!.total === 1 ? '' : 's'}? This can’t be undone.`)) {
                void act('empty', () => api(`/projects/${projectId}/assets/trash`, 'DELETE'));
              }
            }}
          >
            Empty trash
          </Button>
        )}
      </Stack>

      <ErrorText>{error || trash.error}</ErrorText>
      {trash.loading && !trash.data && <Loading />}
      {trash.data?.total === 0 && (
        <EmptyState icon={<DeleteOutlineIcon fontSize="small" />}>The Asset Trash is empty.</EmptyState>
      )}

      {trash.data && trash.data.items.length > 0 && (
        <TableContainer>
          <Table size="small" aria-label="Trashed files">
            <TableHead>
              <TableRow>
                <TableCell>File</TableCell>
                <TableCell>Kind</TableCell>
                <TableCell>Size</TableCell>
                <TableCell>Deleted by</TableCell>
                <TableCell>Purges</TableCell>
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {trash.data.items.map(item => (
                <TableRow key={item.id}>
                  <TableCell>
                    <Typography variant="body2" sx={{ fontWeight: 500 }}>{item.title}</Typography>
                    <Typography variant="caption" color="text.secondary">{item.filename}</Typography>
                  </TableCell>
                  <TableCell><Chip size="small" label={item.kind} /></TableCell>
                  <TableCell>{formatBytes(item.size)}</TableCell>
                  <TableCell>{item.deletedBy.name ?? 'Unknown'}</TableCell>
                  <TableCell>{new Date(item.purgeAt).toLocaleDateString()}</TableCell>
                  <TableCell align="right">
                    <Box sx={{ display: 'inline-flex', gap: 1 }}>
                      {item.canRestore && (
                        <Button
                          size="small"
                          variant="outlined"
                          startIcon={<RestoreFromTrashOutlinedIcon fontSize="small" />}
                          disabled={busyId !== null}
                          onClick={() => void act(item.id, () => api(`/projects/${projectId}/assets/${item.id}/restore`, 'POST'))}
                        >
                          Restore
                        </Button>
                      )}
                      {item.canDeleteForever && (
                        <Button
                          size="small"
                          variant="outlined"
                          color="error"
                          disabled={busyId !== null}
                          onClick={() => {
                            if (confirm(`Delete "${item.title}" forever? This can’t be undone.`)) {
                              void act(item.id, () => api(`/projects/${projectId}/assets/trash/${item.id}`, 'DELETE'));
                            }
                          }}
                        >
                          Delete forever
                        </Button>
                      )}
                    </Box>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Stack>
  );
}
