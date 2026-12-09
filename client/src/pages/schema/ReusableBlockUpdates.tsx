import { useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { Card, CheckboxField, Dialog, ErrorText, Loading, Muted } from '../../components/ui';
import type { BreakingChangesDetails, ReusableBlock, ReusableBlockUpdates as Updates } from '../../types/api';
import { ApiError, api, errorCode, errorMessage } from '../../utils/api';
import { useApi } from '../../utils/useApi';
import { TemplateFieldsOption } from './TemplateFieldsOption';

// The content types using a reusable block, and updating those on an older version to the
// latest: what it would change in each (breaking changes marked), then the ones picked,
// confirming changes that could affect their entries.
export function ReusableBlockUpdates({ path, block, canApply, onApplied }: {
  path: string;                 // the reusable block's API path
  block: ReusableBlock;         // with usedBy
  canApply: boolean;            // content_types.manage
  onApplied: () => void;
}) {
  const updates = useApi<Updates>(`${path}/updates`);
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [breaking, setBreaking] = useState<BreakingChangesDetails | null>(null);
  const [removeFromTemplates, setRemoveFromTemplates] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  const outdated = updates.data?.contentTypes ?? [];
  const updatable = outdated.filter(ct => !ct.problem);
  // All that can be updated, until someone picks.
  const chosen = picked ?? new Set(updatable.map(ct => ct.uid));
  const toggle = (uid: string, on: boolean) => {
    const next = new Set(chosen);
    if (on) next.add(uid); else next.delete(uid);
    setPicked(next);
  };

  async function apply(acknowledgeBreakingChanges = false) {
    setBusy(true);
    setError('');
    try {
      // Offered (and ticked) only when removed fields with data are still in templates.
      const fromTemplates = acknowledgeBreakingChanges && removeFromTemplates && !!breaking?.templateFields?.some(f => f.entriesWithValue > 0);
      const result = await api<{ updated: { title: string; version: number }[] }>(`${path}/apply`, 'POST', {
        contentTypes: [...chosen], ...(acknowledgeBreakingChanges && { acknowledgeBreakingChanges: true }), ...(fromTemplates && { removeFromTemplates: true }),
      });
      setBreaking(null);
      setPicked(null);
      setDone(`Updated ${result.updated.map(u => `${u.title} (now v${u.version})`).join(', ')} to version ${block.version}.`);
      updates.reload();
      onApplied();
    } catch (err) {
      if (errorCode(err) === 'breaking_changes') {
        setBreaking((err as ApiError).details as BreakingChangesDetails);
        setRemoveFromTemplates(false);
      } else setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const users = block.usedBy ?? [];
  return (
    <Card title="Content types using it">
      {users.length === 0 && <Muted>No content type uses this block yet. Add it to a modular blocks field in the content type builder.</Muted>}
      {users.length > 0 && (
        <List dense disablePadding>
          {users.map(u => (
            <ListItem key={u.uid} divider disableGutters sx={{ justifyContent: 'space-between', gap: 2 }}>
              <Typography variant="body2" component="span" sx={{ fontWeight: 500 }}>{u.title}</Typography>
              <Typography variant="body2" component="span" color="text.secondary">
                {u.uses.map(x => `${x.label} · version ${x.version}`).join('; ')}
              </Typography>
            </ListItem>
          ))}
        </List>
      )}

      {updates.loading && <Loading />}
      <ErrorText>{updates.error}</ErrorText>
      {outdated.length > 0 && (
        <Box sx={{ mt: 2, pt: 2, borderTop: 1, borderColor: 'divider' }}>
          <Typography component="h3" variant="subtitle2" sx={{ mb: 1 }}>Update to version {block.version}</Typography>
          <Stack spacing={2}>
            {outdated.map(ct => (
              <Box key={ct.uid}>
                <CheckboxField
                  label={`${ct.title}${ct.entryCount ? ` (${ct.entryCount} entr${ct.entryCount === 1 ? 'y' : 'ies'})` : ''}`}
                  checked={!ct.problem && chosen.has(ct.uid)}
                  disabled={!canApply || !!ct.problem}
                  onChange={e => toggle(ct.uid, e.target.checked)}
                />
                {ct.problem && <ErrorText>{`Can’t be updated: ${ct.problem}`}</ErrorText>}
                {ct.changes.length === 0 && !ct.problem && <Muted>Nothing changes in its fields.</Muted>}
                <Box component="ul" sx={{ pl: 2.5, my: 0.5, '& > li + li': { mt: 0.25 } }}>
                  {ct.changes.map((c, i) => (
                    <Typography component="li" variant="body2" key={i}>
                      <strong>{c.path}</strong>: {c.message}
                      {c.breaking && <Chip component="span" size="small" color="warning" label="May affect entries" sx={{ ml: 1 }} />}
                    </Typography>
                  ))}
                </Box>
              </Box>
            ))}
          </Stack>
          {canApply
            ? <Button variant="contained" sx={{ mt: 2 }} disabled={busy || chosen.size === 0} onClick={() => void apply()}>{busy ? 'Updating…' : 'Update selected'}</Button>
            : <Muted>Only people who may manage content types update them.</Muted>}
        </Box>
      )}
      {updates.data && outdated.length === 0 && users.length > 0 && <Muted>Every content type using it has the latest version.</Muted>}
      {done && <Typography role="status" variant="body2" color="success.main" sx={{ mt: 1.5 }}>{done}</Typography>}
      <ErrorText>{error}</ErrorText>

      <Dialog
        open={breaking !== null}
        title="Confirm changes"
        onClose={() => setBreaking(null)}
        actions={
          <>
            <Button variant="outlined" onClick={() => setBreaking(null)}>Cancel</Button>
            <Button variant="contained" disabled={busy} onClick={() => void apply(true)}>Update anyway</Button>
          </>
        }
      >
        <Typography sx={{ mb: 1.5 }}>These changes could hide existing data or make existing entries invalid:</Typography>
        <Box component="ul" sx={{ pl: 2.5, my: 0, '& > li + li': { mt: 0.5 } }}>
          {breaking?.changes.map((c, i) => <li key={i}><strong>{c.path}</strong>: {c.message}</li>)}
        </Box>
        {breaking?.templateFields && (
          <TemplateFieldsOption fields={breaking.templateFields} checked={removeFromTemplates} onChange={setRemoveFromTemplates} />
        )}
      </Dialog>
    </Card>
  );
}
