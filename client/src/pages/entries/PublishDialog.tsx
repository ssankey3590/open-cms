import { useState } from 'react';
import { scheduleTimeProblem, type ScheduleAction } from '@opencms/shared';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import TextField from '@mui/material/TextField';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Typography from '@mui/material/Typography';
import { CheckboxField, Dialog, ErrorText, Loading, Muted } from '../../components/ui';
import type { Environment, PublishedIn, ScheduledAction } from '../../types/api';
import { errorMessage } from '../../utils/api';
import { formatWhen, fromLocalInput, localTimeZone, scheduledActionLabel, toLocalInput } from '../../utils/scheduleTime';
import { useApi } from '../../utils/useApi';

type When = 'now' | 'later';

// The next whole hour, an hour or more from now: the Later picker's starting point.
function nextHour(): Date {
  const at = new Date(Date.now() + 60 * 60 * 1000);
  at.setMinutes(0, 0, 0);
  return at.getTime() > Date.now() + 30 * 60 * 1000 ? at : new Date(at.getTime() + 60 * 60 * 1000);
}

// Choose environments to publish the entry's saved version to, or to take it off: now, or
// later at a time picked in this computer's time zone (sent as UTC). Lists what's already
// scheduled for the entry, with Cancel.
export function PublishDialog({ open, projectId, version, published, canPublish, canUnpublish, scheduled, onPublish, onUnpublish, onSchedule, onCancelScheduled, onClose }: {
  open: boolean;
  projectId: string;
  version: number;                 // the entry's current version
  published: PublishedIn[];
  canPublish: boolean;
  canUnpublish: boolean;
  scheduled: ScheduledAction[];    // the entry's upcoming scheduled actions
  onPublish: (environments: string[]) => Promise<void>;
  onUnpublish: (environments: string[]) => Promise<void>;
  onSchedule: (action: ScheduleAction, environments: string[], at: Date) => Promise<void>;
  onCancelScheduled: (s: ScheduledAction) => Promise<void>;
  onClose: () => void;
}) {
  const environments = useApi<Environment[]>(open ? `/projects/${projectId}/environments` : null);
  const [selected, setSelected] = useState<string[]>([]);
  const [when, setWhen] = useState<When>('now');
  const [laterValue, setLaterValue] = useState(() => toLocalInput(nextHour()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const liveIn = (uid: string) => published.find(p => p.environment === uid);
  const toggle = (uid: string, on: boolean) => setSelected(s => (on ? [...s, uid] : s.filter(x => x !== uid)));
  const close = () => { setSelected([]); setError(''); setWhen('now'); setLaterValue(toLocalInput(nextHour())); onClose(); };

  const later = fromLocalInput(laterValue);
  const timeProblem = when === 'later' ? (later ? scheduleTimeProblem(later) : 'Pick a date and time') : null;

  async function run(fn: () => Promise<void>, closeAfter = true) {
    setBusy(true);
    setError('');
    try {
      await fn();
      if (closeAfter) close();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const anyLive = selected.some(liveIn);
  const none = selected.length === 0;
  const actions = when === 'now'
    ? (
      <>
        {canUnpublish && <Button variant="outlined" color="error" disabled={busy || !anyLive} onClick={() => void run(() => onUnpublish(selected))}>Unpublish</Button>}
        {canPublish && <Button variant="contained" disabled={busy || none} onClick={() => void run(() => onPublish(selected))}>Publish version {version}</Button>}
      </>
    )
    : (
      <>
        {canUnpublish && <Button variant="outlined" color="error" disabled={busy || none || !!timeProblem} onClick={() => void run(() => onSchedule('unpublish', selected, later!))}>Schedule unpublish</Button>}
        {canPublish && <Button variant="contained" disabled={busy || none || !!timeProblem} onClick={() => void run(() => onSchedule('publish', selected, later!))}>Schedule publish</Button>}
      </>
    );

  return (
    <Dialog
      open={open}
      title="Publish"
      onClose={close}
      actions={<><Button variant="outlined" onClick={close}>Cancel</Button>{actions}</>}
    >
      <Muted>Publishing copies the saved entry to an environment, where apps reading the Delivery API see it. Later edits stay unpublished until you publish again.</Muted>
      <ToggleButtonGroup size="small" exclusive value={when} aria-label="When" onChange={(_, v: When | null) => v && setWhen(v)} sx={{ mt: 1.5 }}>
        <ToggleButton value="now">Now</ToggleButton>
        <ToggleButton value="later">Later</ToggleButton>
      </ToggleButtonGroup>
      {when === 'later' && (
        <Box sx={{ mt: 1.5 }}>
          <TextField
            type="datetime-local" label="Date and time" size="small" value={laterValue}
            onChange={e => setLaterValue(e.target.value)}
            error={!!timeProblem}
            helperText={timeProblem ?? `Your time zone: ${localTimeZone()}. The entry is published as it's saved then.`}
            slotProps={{ inputLabel: { shrink: true } }}
          />
        </Box>
      )}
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

      {scheduled.length > 0 && (
        <Box sx={{ mt: 2 }}>
          <Typography variant="subtitle2" component="h3">Scheduled</Typography>
          <List disablePadding aria-label="Scheduled for this entry">
            {scheduled.map(s => (
              <ListItem key={s.id} disableGutters sx={{ justifyContent: 'space-between', gap: 1.5, py: 0.25 }}>
                <Typography variant="body2">
                  {scheduledActionLabel(s.action, s.environment)} · {formatWhen(s.at)}
                  <Typography component="span" variant="caption" color="text.secondary"> · by {s.scheduledBy.name ?? 'a former member'}</Typography>
                </Typography>
                {s.canCancel && (
                  <Button size="small" color="error" disabled={busy} onClick={() => void run(() => onCancelScheduled(s), false)}
                    aria-label={`Cancel: ${scheduledActionLabel(s.action, s.environment)}, ${formatWhen(s.at)}`}>
                    Cancel
                  </Button>
                )}
              </ListItem>
            ))}
          </List>
        </Box>
      )}
      <Box sx={{ mt: 1.5 }}><ErrorText>{error}</ErrorText></Box>
    </Dialog>
  );
}
