import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { bulkSummary, bulkVerb, scheduleTimeProblem, type BulkAction, type BulkResult, type WorkflowStage } from '@opencms/shared';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Link from '@mui/material/Link';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemText from '@mui/material/ListItemText';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import { CheckboxField, Dialog, ErrorText, Loading, Muted } from '../../components/ui';
import type { Environment } from '../../types/api';
import { api, errorMessage } from '../../utils/api';
import { plural } from '../../utils/plural';
import { fromLocalInput, localTimeZone, toLocalInput } from '../../utils/scheduleTime';
import { useApi } from '../../utils/useApi';

// What the selection toolbars offer; each is one of the API's bulk actions.
export type BulkChoice = 'publish' | 'unpublish' | 'submit' | 'approve' | 'return_to_draft' | 'move' | 'trash' | 'restore' | 'delete_forever';

const CHOICES: Record<BulkChoice, { action: BulkAction; to?: WorkflowStage; title: string; button: string; note: string; danger?: boolean }> = {
  publish: { action: 'publish', title: 'Publish', button: 'Publish', note: 'Each entry is published as it’s saved, if it’s complete.' },
  unpublish: { action: 'unpublish', title: 'Unpublish', button: 'Unpublish', note: 'Websites stop getting these entries from the chosen environments.', danger: true },
  submit: { action: 'workflow', to: 'in_review', title: 'Submit for review', button: 'Submit', note: 'Each entry needs its required fields filled in.' },
  approve: { action: 'workflow', to: 'approved', title: 'Approve', button: 'Approve', note: 'Entries in review are approved; others are skipped.' },
  return_to_draft: { action: 'workflow', to: 'draft', title: 'Return to draft', button: 'Return to draft', note: 'Entries in review or approved go back to draft.' },
  // The stage is picked in the dialog.
  move: { action: 'workflow', title: 'Move to a stage', button: 'Move', note: 'Each entry moves if the stage is its next one (or draft) and you may move it there.' },
  trash: { action: 'trash', title: 'Move to the Trash', button: 'Move to the Trash', note: 'They leave every environment at once and can be restored from the Trash for 30 days.', danger: true },
  restore: { action: 'restore', title: 'Restore', button: 'Restore', note: 'They come back as drafts with their history, not published again.' },
  delete_forever: { action: 'delete_forever', title: 'Delete forever', button: 'Delete forever', note: 'They’re deleted for good, with their history. This can’t be undone.', danger: true },
};

// The next whole hour, an hour or more from now.
function nextHour(): Date {
  const at = new Date(Date.now() + 60 * 60 * 1000);
  at.setMinutes(0, 0, 0);
  return at.getTime() > Date.now() + 30 * 60 * 1000 ? at : new Date(at.getTime() + 60 * 60 * 1000);
}

// Asks to confirm one thing done to the selected entries (and where and when, for publishing),
// then shows what happened: "12 published, 2 skipped", with each skipped entry's reason.
export function BulkActionDialog({ projectId, choice, stages = [], entryIds, onClose, onDone }: {
  projectId: string;
  choice: BulkChoice;
  stages?: { stage: WorkflowStage; name: string }[];   // move: every stage, in order
  entryIds: string[];
  onClose: () => void;
  onDone: () => void;      // something was done: reload the list
}) {
  const spec = CHOICES[choice];
  const publishing = spec.action === 'publish' || spec.action === 'unpublish';
  const environments = useApi<Environment[]>(publishing ? `/projects/${projectId}/environments` : null);
  const [selected, setSelected] = useState<string[]>([]);
  const [when, setWhen] = useState<'now' | 'later'>('now');
  const [laterValue, setLaterValue] = useState(() => toLocalInput(nextHour()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [results, setResults] = useState<BulkResult[] | null>(null);
  const [moveTo, setMoveTo] = useState<WorkflowStage | ''>('');
  const to = spec.to ?? (moveTo || undefined);
  const stageName = stages.find(s => s.stage === to)?.name;

  const later = when === 'later' ? fromLocalInput(laterValue) : null;
  const timeProblem = when === 'later' ? (later ? scheduleTimeProblem(later) : 'Pick a date and time') : null;
  const count = plural(entryIds.length, 'entry', 'entries');

  async function run() {
    setBusy(true);
    setError('');
    try {
      const res = await api<{ results: BulkResult[] }>(`/projects/${projectId}/entries/bulk`, 'POST', {
        action: spec.action,
        entryIds,
        ...(to && { to }),
        ...(publishing && { environments: selected }),
        ...(later && { at: later.toISOString() }),
      });
      setResults(res.results);
      if (res.results.some(r => r.ok)) onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (results) {
    const verb = bulkVerb(spec.action, { to, scheduled: !!later, stageName });
    const skipped = results.filter(r => !r.ok);
    // Entries that can still be opened: not deleted, not (just) in the Trash.
    const opens = (r: BulkResult) => r.title !== '' && spec.action !== 'delete_forever' && (spec.action === 'trash' ? !r.ok : spec.action !== 'restore' || r.ok);
    return (
      <Dialog open title={spec.title} onClose={onClose} actions={<Button variant="contained" onClick={onClose}>Done</Button>}>
        <Alert severity={skipped.length ? 'warning' : 'success'}>{bulkSummary(results, verb)}</Alert>
        {skipped.length > 0 && (
          <List dense aria-label="Skipped entries" sx={{ mt: 1 }}>
            {skipped.map(r => (
              <ListItem key={r.id} disableGutters>
                <ListItemText
                  primary={opens(r)
                    ? <Link component={RouterLink} to={`/projects/${projectId}/entries/${r.id}`}>{r.title || 'Untitled'}</Link>
                    : (r.title || 'An entry that no longer exists')}
                  secondary={r.error?.message}
                />
              </ListItem>
            ))}
          </List>
        )}
      </Dialog>
    );
  }

  const ready = !busy && (!publishing || (selected.length > 0 && !timeProblem)) && (spec.action !== 'workflow' || !!to);
  return (
    <Dialog
      open
      title={`${spec.title}: ${count}`}
      onClose={onClose}
      actions={(
        <>
          <Button variant="outlined" onClick={onClose}>Cancel</Button>
          <Button variant="contained" color={spec.danger ? 'error' : 'primary'} disabled={!ready} onClick={() => void run()}>
            {later ? `Schedule ${spec.button.toLowerCase()}` : spec.button} {count}
          </Button>
        </>
      )}
    >
      <Muted>{spec.note} Entries you can’t do this to are skipped, and the results say why.</Muted>
      {choice === 'move' && (
        <TextField select label="Stage" size="small" value={moveTo} onChange={e => setMoveTo(e.target.value as WorkflowStage)} sx={{ mt: 1.5, minWidth: 220 }}>
          {stages.map(s => <MenuItem key={s.stage} value={s.stage}>{s.name}</MenuItem>)}
        </TextField>
      )}
      {publishing && (
        <>
          <ToggleButtonGroup size="small" exclusive value={when} aria-label="When" onChange={(_, v: 'now' | 'later' | null) => v && setWhen(v)} sx={{ mt: 1.5 }}>
            <ToggleButton value="now">Now</ToggleButton>
            <ToggleButton value="later">Later</ToggleButton>
          </ToggleButtonGroup>
          {when === 'later' && (
            <Box sx={{ mt: 1.5 }}>
              <TextField
                type="datetime-local" label="Date and time" size="small" value={laterValue}
                onChange={e => setLaterValue(e.target.value)}
                error={!!timeProblem}
                helperText={timeProblem ?? `Your time zone: ${localTimeZone()}.`}
                slotProps={{ inputLabel: { shrink: true } }}
              />
            </Box>
          )}
          {environments.loading && <Loading />}
          <ErrorText>{environments.error}</ErrorText>
          <List disablePadding sx={{ mt: 1.5 }} aria-label="Environments">
            {environments.data?.map(env => (
              <ListItem key={env.uid} disableGutters sx={{ py: 0 }}>
                <CheckboxField
                  label={env.name}
                  checked={selected.includes(env.uid)}
                  onChange={e => setSelected(s => (e.target.checked ? [...s, env.uid] : s.filter(x => x !== env.uid)))}
                />
              </ListItem>
            ))}
          </List>
        </>
      )}
      <Box sx={{ mt: 1.5 }}><ErrorText>{error}</ErrorText></Box>
    </Dialog>
  );
}
