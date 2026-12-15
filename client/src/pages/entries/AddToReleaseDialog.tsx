import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { RELEASE_LIMITS, releaseNameProblem, type ReleaseAction } from '@opencms/shared';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Link from '@mui/material/Link';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import { Dialog, ErrorText, Loading, Muted } from '../../components/ui';
import type { Environment, Release, ReleaseList } from '../../types/api';
import { api, errorMessage } from '../../utils/api';
import { plural } from '../../utils/plural';
import { releaseAdder } from '../../utils/releaseAdder';
import { useApi } from '../../utils/useApi';
import { RELEASE_STATUS_LABELS } from './releaseStatus';

// The Release picker's other choice: make a new one right here.
const NEW = 'new';

// Adds entries to a release, from the entries list's Actions menu or the entry editor:
// pick an open or scheduled release (or make a new one) and what happens to each entry
// when it goes out. A release runs all its entries at once, later.
export function AddToReleaseDialog({ open, projectId, entryIds, onClose }: {
  open: boolean;
  projectId: string;
  entryIds: string[];
  onClose: () => void;
}) {
  const releases = useApi<ReleaseList>(open ? `/projects/${projectId}/releases` : null);
  const environments = useApi<Environment[]>(open ? `/projects/${projectId}/environments` : null);
  const [choice, setChoice] = useState('');   // a release id, or NEW
  const [name, setName] = useState('');
  const [environment, setEnvironment] = useState('');
  const [action, setAction] = useState<ReleaseAction>('publish');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [added, setAdded] = useState<Release | null>(null);
  // A release made here whose entries didn't go in: picked from then on, so Add only retries the entries.
  const [made, setMade] = useState<Release | null>(null);
  const [adder, setAdder] = useState(() => newAdder());

  function newAdder() {
    return releaseAdder<Release>(projectId, api<Release>, release => {
      setMade(release);
      setChoice(release.id);
      releases.reload();
    });
  }

  const listed = (releases.data?.releases ?? []).filter(r => r.status !== 'released');
  const openReleases = made && !listed.some(r => r.id === made.id) ? [made, ...listed] : listed;
  // Once the list is in: the only open release, or (without any) making one.
  const loaded = releases.data !== undefined && releases.data !== null;
  const picked = choice || (!loaded ? '' : openReleases.length === 0 ? NEW : openReleases.length === 1 ? openReleases[0]!.id : '');
  const making = picked === NEW;
  const nameProblem = making ? releaseNameProblem(name) : null;
  const madeEnvironment = environment || environments.data?.[0]?.uid || '';
  const ready = !busy && (making ? !nameProblem && !!madeEnvironment : !!picked);

  const close = () => {
    setChoice('');
    setName('');
    setEnvironment('');
    setAction('publish');
    setError('');
    setAdded(null);
    setMade(null);
    setAdder(() => newAdder());
    onClose();
  };

  async function add() {
    setBusy(true);
    setError('');
    try {
      const target = openReleases.find(r => r.id === picked);
      if (!making && !target) throw new Error('That release has already gone out.');
      const choice = making ? { make: { name: name.trim(), environment: madeEnvironment } } : { release: target! };
      setAdded(await adder(choice, entryIds, action));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (added) {
    return (
      <Dialog open title="Add to release" onClose={close} actions={<Button variant="contained" onClick={close}>Done</Button>}>
        <Alert severity="success">
          Added {plural(entryIds.length, 'entry', 'entries')} to “{added.name}”.{' '}
          <Link component={RouterLink} to={`/projects/${projectId}?tab=entries&view=releases&release=${added.id}`}>Open the release</Link>
        </Alert>
      </Dialog>
    );
  }

  return (
    <Dialog
      open={open}
      title={`Add to release: ${plural(entryIds.length, 'entry', 'entries')}`}
      onClose={close}
      actions={
        <>
          <Button variant="outlined" onClick={close}>Cancel</Button>
          <Button variant="contained" disabled={!ready} onClick={() => void add()}>Add</Button>
        </>
      }
    >
      <Muted>The entries are published or unpublished together with everything else in the release, when it goes out.</Muted>
      {releases.loading && <Loading />}
      <ErrorText>{releases.error}</ErrorText>
      <TextField
        select
        label="Release"
        value={picked}
        onChange={e => setChoice(e.target.value)}
        fullWidth
        sx={{ mt: 1.5 }}
        slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
      >
        <MenuItem value="" disabled>Pick a release</MenuItem>
        {openReleases.map(r => (
          <MenuItem key={r.id} value={r.id}>{r.name} ({RELEASE_STATUS_LABELS[r.status]})</MenuItem>
        ))}
        <MenuItem value={NEW}>New release…</MenuItem>
      </TextField>
      {making && (
        <Stack spacing={2} sx={{ mt: 1.5 }}>
          <TextField
            label="Name" value={name} onChange={e => setName(e.target.value)} required autoFocus
            error={!!nameProblem} helperText={nameProblem}
            slotProps={{ htmlInput: { maxLength: RELEASE_LIMITS.nameMax } }}
          />
          {environments.loading && <Loading />}
          <ErrorText>{environments.error}</ErrorText>
          <TextField select label="Environment" value={madeEnvironment} onChange={e => setEnvironment(e.target.value)} fullWidth>
            {(environments.data ?? []).map(env => <MenuItem key={env.uid} value={env.uid}>{env.name}</MenuItem>)}
          </TextField>
        </Stack>
      )}
      <TextField select label="Action" value={action} onChange={e => setAction(e.target.value as ReleaseAction)} sx={{ mt: 1.5, minWidth: 180 }}>
        <MenuItem value="publish">Publish</MenuItem>
        <MenuItem value="unpublish">Unpublish</MenuItem>
      </TextField>
      <Box sx={{ mt: 1.5 }}><ErrorText>{error}</ErrorText></Box>
    </Dialog>
  );
}
