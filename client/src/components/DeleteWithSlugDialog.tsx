import { useState, type ReactNode, type SubmitEvent } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { Dialog, ErrorText, Loading } from './ui';
import { errorMessage } from '../utils/api';

// Deleting a team or a project takes two confirmations: first what will be deleted
// (`summary`, null while it loads), then typing the slug (the server checks it too).
export function DeleteWithSlugDialog({ kind, name, slug, summary, loading, loadError, onDelete, onClose }: {
  kind: 'team' | 'project';
  name: string;
  slug: string;
  summary: ReactNode | null;
  loading: boolean;
  loadError: string;
  onDelete: (confirm: string) => Promise<void>;
  onClose: () => void;
}) {
  const [step, setStep] = useState<'review' | 'confirm'>('review');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function handleDelete(e: SubmitEvent) {
    e.preventDefault();
    if (typed !== slug) return;
    setBusy(true);
    setError('');
    try {
      await onDelete(typed);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  if (step === 'review') {
    return (
      <Dialog
        open
        title={`Delete ${name}?`}
        onClose={onClose}
        actions={<>
          <Button onClick={onClose}>Cancel</Button>
          <Button color="error" variant="contained" disabled={!summary} onClick={() => setStep('confirm')}>Continue</Button>
        </>}
      >
        {loading && <Loading />}
        <ErrorText>{loadError}</ErrorText>
        {summary && (
          <>
            <Alert severity="error" sx={{ mb: 2 }}>
              This permanently deletes the {kind} and everything in it. It can't be undone.
            </Alert>
            {summary}
          </>
        )}
      </Dialog>
    );
  }

  return (
    <Dialog
      open
      title={`Confirm ${kind} deletion`}
      onClose={onClose}
      actions={<>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" form="delete-with-slug-form" color="error" variant="contained" disabled={typed !== slug || busy}>
          Delete {kind} permanently
        </Button>
      </>}
    >
      <Box component="form" id="delete-with-slug-form" onSubmit={handleDelete}>
        <Typography variant="body2" sx={{ mb: 2 }}>
          To confirm, type the {kind}'s slug, <strong>{slug}</strong>, below.
        </Typography>
        <TextField
          label={kind === 'team' ? 'Team slug' : 'Project slug'}
          value={typed}
          onChange={e => setTyped(e.target.value)}
          autoFocus
          fullWidth
          autoComplete="off"
          slotProps={{ htmlInput: { spellCheck: false } }}
        />
        <ErrorText>{error}</ErrorText>
      </Box>
    </Dialog>
  );
}

// The "Deleting this … also deletes:" list.
export function DeletionList({ intro, items, footnote }: { intro: string; items: ReactNode[]; footnote?: ReactNode }) {
  return (
    <>
      <Typography variant="body2" sx={{ mb: 1 }}>{intro}</Typography>
      <Box component="ul" aria-label="What will be deleted" sx={{ mt: 0, pl: 3, typography: 'body2' }}>
        {items.map((item, i) => <li key={i}>{item}</li>)}
      </Box>
      {footnote && <Typography variant="body2" color="text.secondary">{footnote}</Typography>}
    </>
  );
}
