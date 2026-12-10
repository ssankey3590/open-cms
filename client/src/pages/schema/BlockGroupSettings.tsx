import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { detachBlockGroup, linkBlockGroup, type BlocksField } from '@opencms/shared';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import FormControlLabel from '@mui/material/FormControlLabel';
import Link from '@mui/material/Link';
import MenuItem from '@mui/material/MenuItem';
import Radio from '@mui/material/Radio';
import RadioGroup from '@mui/material/RadioGroup';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { Dialog, ErrorText, Muted } from '../../components/ui';
import type { BlockGroup } from '../../types/api';
import { api, errorMessage } from '../../utils/api';

// A content type's modular blocks field and the project's block groups (shared/blockGroups.ts):
// use one (its options first, the field's own kept), save the field's options as a new one
// (for this content type only, or for every content type), move to the group's latest
// version, or detach (its options become the field's own). Changes the draft; the content
// type's Save saves them.
export function BlockGroupSettings({ field, groups, projectId, contentType, canEdit, canManageGroups, onChange, onCreated }: {
  field: BlocksField;
  groups: BlockGroup[];             // the project's, with those of other content types left out
  projectId: string;
  contentType: { uid: string; title: string };
  canEdit: boolean;                 // content_types.manage
  canManageGroups: boolean;         // reusable_blocks.manage
  onChange: (f: BlocksField) => void;
  onCreated: () => void;            // reload the groups
}) {
  const [chosen, setChosen] = useState('');
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState('');
  const [scope, setScope] = useState<'content-type' | 'project'>('content-type');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const current = field.group && groups.find(g => g.uid === field.group!.uid);
  const pick = chosen && groups.some(g => g.uid === chosen) ? chosen : groups[0]?.uid ?? '';
  const scopeLabel = (g: BlockGroup) => (g.contentType ? `only ${contentType.title}` : 'every content type');

  async function saveAsGroup() {
    setBusy(true);
    setError('');
    try {
      const created = await api<BlockGroup>(`/projects/${projectId}/block-groups`, 'POST', {
        title, blocks: field.blocks, contentType: scope === 'content-type' ? contentType.uid : null,
      });
      onChange(linkBlockGroup(field, created));
      onCreated();
      setSaving(false);
      setTitle('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Stack spacing={1.5} component="section" aria-label="Block group" sx={{ mt: 2, pt: 2, borderTop: 1, borderColor: 'divider' }}>
      <Typography component="h3" variant="subtitle2">Block group</Typography>
      {field.group ? (
        <>
          <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Typography variant="body2">
              Uses <Link component={RouterLink} to={`/projects/${projectId}/block-groups/${field.group.uid}`}>{current?.title ?? field.group.uid}</Link>, version {field.group.version}
            </Typography>
            {current && <Chip size="small" variant="outlined" label={`For ${scopeLabel(current)}`} />}
            {current && current.version > field.group.version && <Chip size="small" color="warning" label={`Version ${current.version} is out`} />}
          </Stack>
          <Muted>Options marked “From group” follow the group and change there. Options you add here are this field’s own.</Muted>
          {canEdit && (
            <Stack direction="row" spacing={1}>
              {current && current.version > field.group.version && (
                <Button variant="outlined" onClick={() => onChange(linkBlockGroup(field, current))}>Use version {current.version}</Button>
              )}
              <Button variant="outlined" onClick={() => onChange(detachBlockGroup(field))}>Detach from group</Button>
            </Stack>
          )}
        </>
      ) : (
        <>
          <Muted>A block group is a set of block options saved once. Fields that use it offer its options and get its changes when you update them.</Muted>
          {canEdit && (
            <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
              {groups.length > 0 && (
                <>
                  <TextField select value={pick} onChange={e => setChosen(e.target.value)} slotProps={{ htmlInput: { 'aria-label': 'Block group to use' } }} sx={{ minWidth: 200 }}>
                    {groups.map(g => <MenuItem key={g.uid} value={g.uid}>{g.title} ({g.blocks.map(b => b.displayName).join(', ')})</MenuItem>)}
                  </TextField>
                  <Button variant="outlined" onClick={() => { const g = groups.find(x => x.uid === pick); if (g) onChange(linkBlockGroup(field, g)); }}>Use a block group</Button>
                </>
              )}
              {canManageGroups && <Button variant="outlined" onClick={() => setSaving(true)}>Save as block group…</Button>}
            </Stack>
          )}
        </>
      )}

      <Dialog
        open={saving}
        title="Save as block group"
        onClose={() => setSaving(false)}
        actions={
          <>
            <Button variant="outlined" onClick={() => setSaving(false)}>Cancel</Button>
            <Button variant="contained" disabled={busy || !title.trim()} onClick={() => void saveAsGroup()}>Save group</Button>
          </>
        }
      >
        <Stack spacing={2}>
          <Typography variant="body2">
            Saves this field’s options ({field.blocks.map(b => b.displayName).join(', ')}) as a block group, and makes the field use it.
          </Typography>
          <TextField label="Group name" value={title} onChange={e => setTitle(e.target.value)} required autoFocus />
          <RadioGroup aria-label="Who can use it" value={scope} onChange={e => setScope(e.target.value as 'content-type' | 'project')}>
            <FormControlLabel value="content-type" control={<Radio />} label={`Only ${contentType.title} (its other steps and fields)`} />
            <FormControlLabel value="project" control={<Radio />} label="Every content type in the project" />
          </RadioGroup>
          <ErrorText>{error}</ErrorText>
        </Stack>
      </Dialog>
    </Stack>
  );
}
