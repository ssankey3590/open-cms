import { useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { Card, CheckboxField, Dialog, ErrorText, Loading, Muted } from '../../components/ui';
import type { BlockGroup, BlockGroupUpdates as Updates, BreakingChangesDetails } from '../../types/api';
import { ApiError, api, errorCode, errorMessage } from '../../utils/api';
import { useApi } from '../../utils/useApi';
import { TemplateFieldsOption } from './TemplateFieldsOption';

// A field of a content type, as the apply request names it.
const fieldKey = (contentType: string, chain: string[]) => `${contentType}:${chain.join('.')}`;

// The blocks fields using a block group (each with its version and options of its own), and
// updating those on an older version to the latest: what it would change in each content
// type (breaking changes marked), then the fields picked, confirming changes that could
// affect their entries. Fields not picked keep their version.
export function BlockGroupUpdates({ path, group, canApply, onApplied }: {
  path: string;                 // the block group's API path
  group: BlockGroup;            // with usedBy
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
  const updatable = outdated.filter(ct => !ct.problem).flatMap(ct => ct.fields.map(f => fieldKey(ct.uid, f.chain)));
  // Every field that can be updated, until someone picks.
  const chosen = picked ?? new Set(updatable);
  const toggle = (key: string, on: boolean) => {
    const next = new Set(chosen);
    if (on) next.add(key); else next.delete(key);
    setPicked(next);
  };
  const chosenFields = outdated.flatMap(ct => ct.fields.filter(f => chosen.has(fieldKey(ct.uid, f.chain))).map(f => ({ contentType: ct.uid, chain: f.chain })));

  async function apply(acknowledgeBreakingChanges = false) {
    setBusy(true);
    setError('');
    try {
      // Offered (and ticked) only when removed fields with data are still in templates.
      const fromTemplates = acknowledgeBreakingChanges && removeFromTemplates && !!breaking?.templateFields?.some(f => f.entriesWithValue > 0);
      const result = await api<{ updated: { title: string; version: number; fields: string[] }[] }>(`${path}/apply`, 'POST', {
        fields: chosenFields, ...(acknowledgeBreakingChanges && { acknowledgeBreakingChanges: true }), ...(fromTemplates && { removeFromTemplates: true }),
      });
      setBreaking(null);
      setPicked(null);
      setDone(`Updated ${result.updated.map(u => `${u.title} › ${u.fields.join(', ')} (content type now v${u.version})`).join('; ')} to version ${group.version}.`);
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

  const users = group.usedBy ?? [];
  return (
    <Card title="Fields using it">
      {users.length === 0 && <Muted>No field uses this group yet. In a content type, select a modular blocks field and choose “Use a block group”.</Muted>}
      {users.length > 0 && (
        <List dense disablePadding aria-label="Fields using this group">
          {users.flatMap(u => u.uses.map(x => (
            <ListItem key={`${u.uid}:${x.chain.join('.')}`} divider disableGutters sx={{ justifyContent: 'space-between', gap: 2 }}>
              <Typography variant="body2" component="span"><strong>{u.title}</strong> › {x.label}</Typography>
              <Typography variant="body2" component="span" color="text.secondary">
                version {x.version}{x.version < group.version ? ' (older)' : ''}{x.localBlocks.length ? ` · own options: ${x.localBlocks.join(', ')}` : ''}
              </Typography>
            </ListItem>
          )))}
        </List>
      )}

      {updates.loading && <Loading />}
      <ErrorText>{updates.error}</ErrorText>
      {outdated.length > 0 && (
        <Box sx={{ mt: 2, pt: 2, borderTop: 1, borderColor: 'divider' }}>
          <Typography component="h3" variant="subtitle2" sx={{ mb: 1 }}>Review and update to version {group.version}</Typography>
          <Stack spacing={2}>
            {outdated.map(ct => (
              <Box key={ct.uid} component="section" aria-label={ct.title}>
                <Typography variant="body2" sx={{ fontWeight: 500 }}>
                  {ct.title}{ct.entryCount ? ` (${ct.entryCount} entr${ct.entryCount === 1 ? 'y' : 'ies'})` : ''}
                </Typography>
                {ct.problem && <ErrorText>{`Can’t be updated: ${ct.problem}`}</ErrorText>}
                {ct.fields.map(f => (
                  <CheckboxField
                    key={f.chain.join('.')}
                    label={`${f.label} (version ${f.version})`}
                    checked={!ct.problem && chosen.has(fieldKey(ct.uid, f.chain))}
                    disabled={!canApply || !!ct.problem}
                    onChange={e => toggle(fieldKey(ct.uid, f.chain), e.target.checked)}
                  />
                ))}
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
            ? <Button variant="contained" sx={{ mt: 2 }} disabled={busy || chosenFields.length === 0} onClick={() => void apply()}>{busy ? 'Updating…' : 'Update selected fields'}</Button>
            : <Muted>Only people who may manage content types update them.</Muted>}
        </Box>
      )}
      {updates.data && outdated.length === 0 && users.length > 0 && <Muted>Every field using it has the latest version.</Muted>}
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
