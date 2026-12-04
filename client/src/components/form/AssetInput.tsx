import { useState } from 'react';
import type { FieldDef } from '@opencms/shared';
import { AssetLibrary, AssetThumb } from '../assets/AssetLibrary';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import CloseIcon from '@mui/icons-material/Close';
import { Dialog } from '../ui';
import { useAssets } from './assetContext';

// Picks the file(s) an asset field holds: previews of what's chosen, and a dialog with
// the project's assets (where files can be uploaded too).
export function AssetInput({ field, value, onChange, disabled }: {
  field: Extract<FieldDef, { type: 'asset' }>;
  value: unknown;
  onChange: (v: unknown) => void;
  disabled?: boolean;
}) {
  const source = useAssets();
  const [picking, setPicking] = useState(false);
  const imagesOnly = field.options?.kind === 'image';

  if (!source) {
    return <Typography variant="body2" color="text.secondary">{imagesOnly ? 'An image' : 'A file'} from the project’s assets. Files are chosen when editing an entry.</Typography>;
  }

  const ids = field.multiple
    ? (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [])
    : typeof value === 'string' && value ? [value] : [];
  const set = (next: string[]) => onChange(field.multiple ? next : next[0] ?? '');
  const canAdd = !disabled && (field.multiple || ids.length === 0);

  return (
    <Stack spacing={1}>
      {ids.length > 0 && (
        <Stack component="ul" direction="row" spacing={1.5} useFlexGap aria-label={`${field.displayName}: chosen files`} sx={{ flexWrap: 'wrap', listStyle: 'none', m: 0, p: 0 }}>
          {ids.map((id, i) => {
            const a = source.known[id];
            const label = a ? a.title : 'Missing file';
            return (
              <Paper component="li" variant="outlined" key={`${i}:${id}`} sx={{ width: 160, overflow: 'hidden' }}>
                <Box sx={{ height: 96 }}>
                  {a
                    ? <AssetThumb asset={a} size={160} />
                    : <Typography variant="body2" color="error" sx={{ display: 'flex', height: '100%', alignItems: 'center', justifyContent: 'center' }}>Missing file</Typography>}
                </Box>
                <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center', justifyContent: 'space-between', pl: 1, pr: 0.5, py: 0.5 }}>
                  <Typography variant="caption" noWrap sx={{ minWidth: 0 }}>{label}</Typography>
                  {!disabled && <IconButton size="small" color="error" aria-label={`Remove ${label}`} title="Remove" onClick={() => set(ids.filter((_, j) => j !== i))}><CloseIcon fontSize="small" /></IconButton>}
                </Stack>
              </Paper>
            );
          })}
        </Stack>
      )}
      {canAdd && (
        <Box><Button variant="outlined" onClick={() => setPicking(true)}>{imagesOnly ? 'Choose image' : 'Choose file'}</Button></Box>
      )}
      <Dialog open={picking} title={imagesOnly ? 'Choose an image' : 'Choose a file'} onClose={() => setPicking(false)}
        actions={<Button variant="outlined" onClick={() => setPicking(false)}>Cancel</Button>}>
        {picking && (
          <AssetLibrary
            projectId={source.projectId}
            kind={imagesOnly ? 'image' : undefined}
            canUpload={source.canUpload}
            pickUploaded
            onPick={a => { source.remember(a); set(field.multiple ? [...ids, a.id] : [a.id]); setPicking(false); }}
          />
        )}
      </Dialog>
    </Stack>
  );
}
