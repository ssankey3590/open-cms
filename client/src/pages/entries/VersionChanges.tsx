import { useState } from 'react';
import { changeSummary, type ChangeKind } from '@opencms/shared';
import Chip from '@mui/material/Chip';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import type { Theme } from '@mui/material/styles';
import { ErrorText, Loading, Muted } from '../../components/ui';
import type { EntryVersion, VersionComparison } from '../../types/api';
import { useApi } from '../../utils/useApi';

const KIND_LABEL: Record<ChangeKind, string> = { changed: 'Changed', added: 'Added', removed: 'Removed' };
const KIND_COLOR: Record<ChangeKind, 'warning' | 'success' | 'error'> = { changed: 'warning', added: 'success', removed: 'error' };

// A cell's tint: what went (before) and what came (after).
const tint = (color: 'error' | 'success') => ({ bgcolor: (theme: Theme) => theme.alpha((theme.vars ?? theme).palette[color].main, 0.1) });
const valueCell = { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', verticalAlign: 'top', width: '38%' } as const;

// The history's "Changes": one version of the entry side by side with the entry as it is now,
// or with another version, showing only the fields that differ.
export function VersionChanges({ base, version, versions }: { base: string; version: number; versions: EntryVersion[] }) {
  const [other, setOther] = useState<'now' | number>('now');
  const to = other === 'now' ? '' : `&to=${other}`;
  const comparison = useApi<VersionComparison>(`${base}/versions/compare?from=${version}${to}`);
  const shown = comparison.data?.from.version === version ? comparison.data : null;   // not the previous one while loading
  const choices = versions.filter(v => v.version !== version && v.reason !== 'workflow');
  const otherName = other === 'now' ? 'Now' : `Version ${other}`;

  return (
    <Stack spacing={2}>
      <TextField
        select size="small" label="Compare with" value={other} sx={{ maxWidth: 320 }}
        onChange={e => setOther(e.target.value === 'now' ? 'now' : Number(e.target.value))}
      >
        <MenuItem value="now">The entry as it is now</MenuItem>
        {choices.map(v => (
          <MenuItem key={v.version} value={v.version}>Version {v.version} · {new Date(v.updatedAt).toLocaleString()}</MenuItem>
        ))}
      </TextField>
      {comparison.loading && <Loading />}
      <ErrorText>{comparison.error}</ErrorText>
      {shown && (shown.changes.length === 0 ? (
        <Muted>No changes: version {version} and {other === 'now' ? 'the entry as it is now' : `version ${other}`} have the same values.</Muted>
      ) : (
        <>
          <Typography variant="body2" color="text.secondary">{changeSummary(shown.changes)}</Typography>
          <Table size="small" aria-label="Changes">
            <TableHead>
              <TableRow>
                <TableCell>Field</TableCell>
                <TableCell>Version {version}</TableCell>
                <TableCell>{otherName}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {shown.changes.map(c => (
                <TableRow key={c.path}>
                  <TableCell sx={{ verticalAlign: 'top' }}>
                    <Typography variant="body2" sx={{ fontWeight: 500 }}>{c.label}</Typography>
                    <Chip size="small" variant="outlined" color={KIND_COLOR[c.kind]} label={KIND_LABEL[c.kind]} sx={{ mt: 0.5 }} />
                    {c.note && <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>{c.note}</Typography>}
                  </TableCell>
                  <TableCell sx={{ ...valueCell, ...(c.kind !== 'added' && tint('error')) }}>
                    {c.before || <Muted>Empty</Muted>}
                  </TableCell>
                  <TableCell sx={{ ...valueCell, ...(c.kind !== 'removed' && tint('success')) }}>
                    {c.after || <Muted>Empty</Muted>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </>
      ))}
    </Stack>
  );
}
