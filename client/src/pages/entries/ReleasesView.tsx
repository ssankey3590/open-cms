import { useState, type SubmitEvent } from 'react';
import { RELEASE_LIMITS, releaseNameProblem } from '@opencms/shared';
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
import { Card, Dialog, ErrorText, Loading, Muted } from '../../components/ui';
import type { Environment, ProjectAccess, Release, ReleaseList } from '../../types/api';
import { api, errorMessage } from '../../utils/api';
import { formatWhen } from '../../utils/scheduleTime';
import { useApi } from '../../utils/useApi';
import { ReleaseDetails } from './ReleaseDetails';
import { RELEASE_STATUS_COLORS, RELEASE_STATUS_LABELS } from './releaseStatus';

// The project's content releases, opened from the Entries tab (?view=releases): sets of
// entries that go out to one environment together. `release=<id>` in the URL opens one.
export function ReleasesView({ projectId, access, releaseId, onOpenRelease, onBack }: {
  projectId: string;
  access: ProjectAccess;
  releaseId: string | null;
  onOpenRelease: (id: string | null) => void;
  onBack: () => void;
}) {
  if (releaseId) return <ReleaseDetails projectId={projectId} releaseId={releaseId} onBack={() => onOpenRelease(null)} />;
  return <ReleasesList projectId={projectId} access={access} onOpenRelease={onOpenRelease} onBack={onBack} />;
}

function ReleasesList({ projectId, access, onOpenRelease, onBack }: {
  projectId: string;
  access: ProjectAccess;
  onOpenRelease: (id: string | null) => void;
  onBack: () => void;
}) {
  const releases = useApi<ReleaseList>(`/projects/${projectId}/releases`);
  const [creating, setCreating] = useState(false);
  const canManage = access.permissions.includes('releases.manage');
  const items = releases.data?.releases ?? [];

  return (
    <Card
      title="Releases"
      actions={
        <Stack direction="row" spacing={1}>
          {canManage && <Button variant="contained" onClick={() => setCreating(true)}>New release</Button>}
          <Button variant="outlined" onClick={onBack}>Back to entries</Button>
        </Stack>
      }
    >
      <Muted>
        A release publishes or takes off several entries at once, to one environment: every entry is checked first, and if
        any can’t go, nothing goes. Entries are added from the entries list or the entry editor.
      </Muted>
      {releases.loading && !releases.data && <Loading />}
      <ErrorText>{releases.error}</ErrorText>
      {releases.data && items.length === 0 && <Muted>There are no releases yet.</Muted>}

      {items.length > 0 && (
        <TableContainer sx={{ mt: 2 }}>
          <Table size="small" aria-label="Releases">
            <TableHead>
              <TableRow>
                <TableCell>Name</TableCell>
                <TableCell>Environment</TableCell>
                <TableCell>Status</TableCell>
                <TableCell>Entries</TableCell>
                <TableCell>Scheduled for</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {items.map(r => (
                <TableRow key={r.id}>
                  <TableCell sx={{ fontWeight: 500 }}>
                    <Link component="button" type="button" underline="hover" onClick={() => onOpenRelease(r.id)}>{r.name}</Link>
                  </TableCell>
                  <TableCell sx={{ color: 'text.secondary' }}>{r.environment}</TableCell>
                  <TableCell><Chip size="small" color={RELEASE_STATUS_COLORS[r.status]} label={RELEASE_STATUS_LABELS[r.status]} /></TableCell>
                  <TableCell sx={{ color: 'text.secondary' }}>{r.summary}</TableCell>
                  <TableCell sx={{ color: 'text.secondary' }}>{r.at ? formatWhen(r.at) : '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      {creating && (
        <NewReleaseDialog
          projectId={projectId}
          onClose={() => setCreating(false)}
          onCreated={created => { setCreating(false); onOpenRelease(created.id); }}
        />
      )}
    </Card>
  );
}

// Makes a release: a name, the environment it goes out to, and what it's for. It starts
// out empty; entries are added next.
function NewReleaseDialog({ projectId, onClose, onCreated }: {
  projectId: string;
  onClose: () => void;
  onCreated: (release: Release) => void;
}) {
  const environments = useApi<Environment[]>(`/projects/${projectId}/environments`);
  const [name, setName] = useState('');
  const [environment, setEnvironment] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const nameProblem = releaseNameProblem(name);
  const picked = environment || environments.data?.[0]?.uid || '';

  async function create(e: SubmitEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      onCreated(await api<Release>(`/projects/${projectId}/releases`, 'POST', {
        name: name.trim(),
        environment: picked,
        ...(description.trim() && { description: description.trim() }),
      }));
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      title="New release"
      onClose={onClose}
      actions={
        <>
          <Button variant="outlined" onClick={onClose}>Cancel</Button>
          <Button variant="contained" type="submit" form="new-release" disabled={busy || !!nameProblem || !picked}>Create</Button>
        </>
      }
    >
      <Stack component="form" id="new-release" onSubmit={create} spacing={2} sx={{ pt: 1 }}>
        <TextField
          label="Name" value={name} onChange={e => setName(e.target.value)} required autoFocus
          error={!!nameProblem} helperText={nameProblem}
          slotProps={{ htmlInput: { maxLength: RELEASE_LIMITS.nameMax } }}
        />
        {environments.loading && <Loading />}
        <ErrorText>{environments.error}</ErrorText>
        <TextField select label="Environment" value={picked} onChange={e => setEnvironment(e.target.value)} fullWidth>
          {(environments.data ?? []).map(env => <MenuItem key={env.uid} value={env.uid}>{env.name}</MenuItem>)}
        </TextField>
        <TextField
          label="Description" value={description} onChange={e => setDescription(e.target.value)} multiline minRows={2}
          slotProps={{ htmlInput: { maxLength: RELEASE_LIMITS.descriptionMax } }}
        />
        <ErrorText>{error}</ErrorText>
      </Stack>
    </Dialog>
  );
}
