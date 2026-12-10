import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { RELEASE_LIMITS, releaseNameProblem, scheduleTimeProblem } from '@opencms/shared';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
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
import { Card, Dialog, ErrorText, Loading, Muted } from '../../components/ui';
import { visuallyHidden } from '../../theme';
import type { Environment, Release, ReleaseItem, ReleaseProblemsDetails } from '../../types/api';
import { ApiError, api, errorCode, errorMessage } from '../../utils/api';
import { formatWhen, fromLocalInput, localTimeZone, toLocalInput } from '../../utils/scheduleTime';
import { useApi } from '../../utils/useApi';
import { RELEASE_STATUS_COLORS, RELEASE_STATUS_LABELS } from './releaseStatus';

// The next whole hour, an hour or more from now: the Schedule picker's starting point.
function nextHour(): Date {
  const at = new Date(Date.now() + 60 * 60 * 1000);
  at.setMinutes(0, 0, 0);
  return at.getTime() > Date.now() + 30 * 60 * 1000 ? at : new Date(at.getTime() + 60 * 60 * 1000);
}

// One release: its entries, when it goes out, and what to do with it. A release goes all
// at once — every entry is checked first, and if any can't go, nothing goes (the
// problems are shown here, and kept on the release as its failure).
export function ReleaseDetails({ projectId, releaseId, onBack }: { projectId: string; releaseId: string; onBack: () => void }) {
  const release = useApi<Release>(`/projects/${projectId}/releases/${releaseId}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [problems, setProblems] = useState<ReleaseProblemsDetails['problems'] | null>(null);   // why Release now stopped
  const [confirming, setConfirming] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [editing, setEditing] = useState(false);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await fn();
      release.reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function releaseNow() {
    setBusy(true);
    setError('');
    setProblems(null);
    try {
      await api(`/projects/${projectId}/releases/${releaseId}/release`, 'POST');
      setConfirming(false);
      release.reload();
    } catch (err) {
      setError(errorMessage(err));
      if (errorCode(err) === 'release_problems') setProblems(((err as ApiError).details as ReleaseProblemsDetails).problems);
    } finally {
      setBusy(false);
    }
  }

  async function remove(r: Release) {
    if (!confirm(`Delete the release "${r.name}"? Its entries stay as they are; only the release plan goes.`)) return;
    setBusy(true);
    setError('');
    try {
      await api(`/projects/${projectId}/releases/${r.id}`, 'DELETE');
      onBack();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  const back = <Button variant="outlined" onClick={onBack}>Back to releases</Button>;
  const r = release.data;
  if (release.loading && !r) return <Card title="Release" actions={back}><Loading /></Card>;
  if (!r) return <Card title="Release" actions={back}><ErrorText>{release.error || 'Release not found'}</ErrorText></Card>;

  const removeItem = (item: ReleaseItem) =>
    void run(() => api(`/projects/${projectId}/releases/${r.id}/items/${item.entry.id}`, 'DELETE'));

  return (
    <Card
      title={r.name}
      actions={
        <Stack direction="row" spacing={1}>
          {r.canRun && <Button variant="contained" disabled={busy} onClick={() => { setError(''); setProblems(null); setConfirming(true); }}>Release now</Button>}
          {r.canRun && <Button variant="outlined" disabled={busy} onClick={() => setScheduling(true)}>Schedule…</Button>}
          {r.canEdit && r.status === 'scheduled' && (
            <Button variant="outlined" disabled={busy} onClick={() => void run(() => api(`/projects/${projectId}/releases/${r.id}/schedule`, 'DELETE'))}>
              Cancel schedule
            </Button>
          )}
          {r.canEdit && <Button variant="outlined" disabled={busy} onClick={() => setEditing(true)}>Edit</Button>}
          {r.canEdit && <Button variant="outlined" color="error" disabled={busy} onClick={() => void remove(r)}>Delete</Button>}
          {back}
        </Stack>
      }
    >
      <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap', mb: r.description ? 0.5 : 1 }}>
        <Chip size="small" color={RELEASE_STATUS_COLORS[r.status]} label={RELEASE_STATUS_LABELS[r.status]} />
        <Typography variant="body2" color="text.secondary">Goes out to {r.environment}</Typography>
        <Typography variant="body2" color="text.secondary">{r.summary}</Typography>
      </Stack>
      {r.description && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{r.description}</Typography>
      )}
      {r.status === 'scheduled' && r.at && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          Scheduled for {formatWhen(r.at)} by {r.scheduledBy?.name ?? 'a former member'}.
        </Typography>
      )}
      {r.releasedAt && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          Released {formatWhen(r.releasedAt)} by {r.releasedBy?.name ?? 'a former member'}.
        </Typography>
      )}
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        Every entry is checked first: if any can’t go, nothing goes. Entries go out as they’re saved when the release runs.
      </Typography>

      {r.failure && (
        <Box sx={{ mb: 2 }}>
          <Alert severity="error" icon={false}>{r.failure.message} — {formatWhen(r.failure.at)}</Alert>
          <ReleaseProblemsTable projectId={projectId} problems={r.failure.problems} />
        </Box>
      )}
      <ErrorText>{error}</ErrorText>

      {r.items.length === 0 ? (
        <Muted>No entries yet. Add some with “Add to release…” in the entries list or the entry editor.</Muted>
      ) : (
        <TableContainer>
          <Table size="small" aria-label="Release entries">
            <TableHead>
              <TableRow>
                <TableCell>Entry</TableCell>
                <TableCell>Content type</TableCell>
                <TableCell>Action</TableCell>
                <TableCell align="right"><Box component="span" sx={visuallyHidden}>Actions</Box></TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {r.items.map(item => (
                <TableRow key={item.entry.id}>
                  <TableCell>
                    {item.state === 'ok' ? (
                      <Link component={RouterLink} to={`/projects/${projectId}/entries/${item.entry.id}`} sx={{ fontWeight: 500 }}>
                        {item.entry.title || 'Untitled'}
                      </Link>
                    ) : (
                      <Typography component="span" sx={{ fontWeight: 500 }}>{item.entry.title || 'Untitled'}</Typography>
                    )}
                    {item.state === 'trashed' && <Typography variant="body2" color="text.secondary">In the Trash</Typography>}
                    {item.state === 'missing' && <Typography variant="body2" color="text.secondary">Deleted</Typography>}
                  </TableCell>
                  <TableCell sx={{ color: 'text.secondary' }}>{item.entry.contentType.title}</TableCell>
                  <TableCell sx={{ color: 'text.secondary' }}>{item.action === 'publish' ? 'Publish' : 'Unpublish'}</TableCell>
                  <TableCell align="right">
                    {r.canEdit && (
                      <Button size="small" color="error" disabled={busy} onClick={() => removeItem(item)}
                        aria-label={`Remove ${item.entry.title || 'Untitled'}`}>
                        Remove
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      <Dialog
        open={confirming}
        title={`Release now: ${r.name}`}
        onClose={() => setConfirming(false)}
        actions={
          <>
            <Button variant="outlined" onClick={() => setConfirming(false)}>Cancel</Button>
            <Button variant="contained" disabled={busy} onClick={() => void releaseNow()}>Release</Button>
          </>
        }
      >
        <Muted>
          {r.summary || 'The release'} goes out to {r.environment}, each entry as it’s saved now. Every entry is checked first:
          if any can’t go, nothing goes.
        </Muted>
        {problems && <ReleaseProblemsTable projectId={projectId} problems={problems} />}
        <Box sx={{ mt: 1.5 }}><ErrorText>{error}</ErrorText></Box>
      </Dialog>

      {scheduling && (
        <ScheduleReleaseDialog projectId={projectId} release={r} onClose={() => setScheduling(false)} onScheduled={() => { setScheduling(false); release.reload(); }} />
      )}
      {editing && (
        <EditReleaseDialog projectId={projectId} release={r} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); release.reload(); }} />
      )}
    </Card>
  );
}

// Why entries stopped a release: each with the entry's title and reason, linking to it.
function ReleaseProblemsTable({ projectId, problems }: { projectId: string; problems: ReleaseProblemsDetails['problems'] }) {
  return (
    <TableContainer sx={{ mt: 1.5 }}>
      <Table size="small" aria-label="Release problems">
        <TableHead>
          <TableRow>
            <TableCell>Entry</TableCell>
            <TableCell>Problem</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {problems.map(p => (
            <TableRow key={p.id}>
              <TableCell>
                <Link component={RouterLink} to={`/projects/${projectId}/entries/${p.id}`}>{p.title || 'Untitled'}</Link>
              </TableCell>
              <TableCell sx={{ color: 'text.secondary' }}>{p.message}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

// Picks when the release goes out, in this computer's time zone (sent as UTC).
function ScheduleReleaseDialog({ projectId, release, onClose, onScheduled }: {
  projectId: string;
  release: Release;
  onClose: () => void;
  onScheduled: () => void;
}) {
  const [at, setAt] = useState(() => toLocalInput(nextHour()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const picked = fromLocalInput(at);
  const problem = picked ? scheduleTimeProblem(picked) : 'Pick a date and time';

  async function schedule() {
    setBusy(true);
    setError('');
    try {
      await api(`/projects/${projectId}/releases/${release.id}/schedule`, 'POST', { at: picked!.toISOString() });
      onScheduled();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      title={`Schedule: ${release.name}`}
      onClose={onClose}
      actions={
        <>
          <Button variant="outlined" onClick={onClose}>Cancel</Button>
          <Button variant="contained" disabled={busy || !!problem} onClick={() => void schedule()}>Schedule</Button>
        </>
      }
    >
      <Muted>The release goes out on its own at the time picked, each entry as it’s saved then. Your time zone: {localTimeZone()}.</Muted>
      <TextField
        type="datetime-local" label="Date and time" value={at} onChange={e => setAt(e.target.value)}
        error={!!problem} helperText={problem} sx={{ mt: 1.5 }} slotProps={{ inputLabel: { shrink: true } }}
      />
      <Box sx={{ mt: 1.5 }}><ErrorText>{error}</ErrorText></Box>
    </Dialog>
  );
}

// Renames the release, moves it to another environment, or changes its description.
function EditReleaseDialog({ projectId, release, onClose, onSaved }: {
  projectId: string;
  release: Release;
  onClose: () => void;
  onSaved: () => void;
}) {
  const environments = useApi<Environment[]>(`/projects/${projectId}/environments`);
  const [name, setName] = useState(release.name);
  const [environment, setEnvironment] = useState(release.environment);
  const [description, setDescription] = useState(release.description);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const nameProblem = releaseNameProblem(name);

  async function save() {
    setBusy(true);
    setError('');
    try {
      await api(`/projects/${projectId}/releases/${release.id}`, 'PATCH', {
        name: name.trim(),
        environment,
        description: description.trim(),
      });
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      title={`Edit release: ${release.name}`}
      onClose={onClose}
      actions={
        <>
          <Button variant="outlined" onClick={onClose}>Cancel</Button>
          <Button variant="contained" disabled={busy || !!nameProblem || !environment} onClick={() => void save()}>Save</Button>
        </>
      }
    >
      <Stack spacing={2} sx={{ pt: 1 }}>
        <TextField
          label="Name" value={name} onChange={e => setName(e.target.value)}
          error={!!nameProblem} helperText={nameProblem}
          slotProps={{ htmlInput: { maxLength: RELEASE_LIMITS.nameMax } }}
        />
        {environments.loading && <Loading />}
        <ErrorText>{environments.error}</ErrorText>
        <TextField select label="Environment" value={environment} onChange={e => setEnvironment(e.target.value)} fullWidth>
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
