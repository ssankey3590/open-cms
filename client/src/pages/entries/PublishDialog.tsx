import { useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import Typography from '@mui/material/Typography';
import { CheckboxField, Dialog, ErrorText, Loading, Muted } from '../../components/ui';
import type { Environment, PublishedIn } from '../../types/api';
import { errorMessage } from '../../utils/api';
import { useApi } from '../../utils/useApi';

// Choose environments to publish the entry's saved version to, or to take it off.
export function PublishDialog({ open, projectId, version, published, canPublish, canUnpublish, onPublish, onUnpublish, onClose }: {
  open: boolean;
  projectId: string;
  version: number;                 // the entry's current version
  published: PublishedIn[];
  canPublish: boolean;
  canUnpublish: boolean;
  onPublish: (environments: string[]) => Promise<void>;
  onUnpublish: (environments: string[]) => Promise<void>;
  onClose: () => void;
}) {
  const environments = useApi<Environment[]>(open ? `/projects/${projectId}/environments` : null);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const liveIn = (uid: string) => published.find(p => p.environment === uid);
  const toggle = (uid: string, on: boolean) => setSelected(s => (on ? [...s, uid] : s.filter(x => x !== uid)));
  const close = () => { setSelected([]); setError(''); onClose(); };

  async function run(fn: (envs: string[]) => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await fn(selected);
      close();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const anyLive = selected.some(liveIn);
  return (
    <Dialog
      open={open}
      title="Publish"
      onClose={close}
      actions={
        <>
          <Button variant="outlined" onClick={close}>Cancel</Button>
          {canUnpublish && <Button variant="outlined" color="error" disabled={busy || !anyLive} onClick={() => void run(onUnpublish)}>Unpublish</Button>}
          {canPublish && <Button variant="contained" disabled={busy || selected.length === 0} onClick={() => void run(onPublish)}>Publish version {version}</Button>}
        </>
      }
    >
      <Muted>Publishing copies the saved entry to an environment, where apps reading the Delivery API see it. Later edits stay unpublished until you publish again.</Muted>
      {environments.loading && <Loading />}
      <ErrorText>{environments.error}</ErrorText>
      <List disablePadding sx={{ mt: 1.5 }}>
        {environments.data?.map(env => {
          const live = liveIn(env.uid);
          return (
            <ListItem key={env.uid} disableGutters sx={{ justifyContent: 'space-between', gap: 1.5, py: 0 }}>
              <CheckboxField label={env.name} checked={selected.includes(env.uid)} onChange={e => toggle(env.uid, e.target.checked)} />
              {live
                ? <Chip size="small" color={live.version === version ? 'success' : 'warning'} label={`Live: version ${live.version}${live.version === version ? ' (current)' : ''}`} />
                : <Typography variant="caption" color="text.secondary">Not published</Typography>}
            </ListItem>
          );
        })}
      </List>
      <Box sx={{ mt: 1.5 }}><ErrorText>{error}</ErrorText></Box>
    </Dialog>
  );
}