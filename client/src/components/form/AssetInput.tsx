import { useState } from 'react';
import { assetIdOf, assetValue, captionOf, type FieldDef } from '@opencms/shared';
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
import { CAPTIONED_PICTURE_WIDTH, CaptionField } from './CaptionField';

interface Chosen { id: string; caption: string }

// Picks the file(s) an asset field holds: previews of what's chosen, and a dialog with
// the project's assets (where files can be uploaded too). Each image in an image field has
// a caption box under it; the value is then { assetId, caption } (the id alone without one).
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

  const items: Chosen[] = (field.multiple ? (Array.isArray(value) ? value : []) : [value])
    .flatMap(v => { const id = assetIdOf(v); return id ? [{ id, caption: captionOf(v) }] : []; });
  const set = (next: Chosen[]) => {
    const values = next.map(c => assetValue(c.id, c.caption));
    onChange(field.multiple ? values : values[0] ?? '');
  };
  const canAdd = !disabled && (field.multiple || items.length === 0);
  const width = imagesOnly ? CAPTIONED_PICTURE_WIDTH : 160;

  return (
    <Stack spacing={1}>
      {items.length > 0 && (
        <Stack component="ul" direction="row" spacing={1.5} useFlexGap aria-label={`${field.displayName}: chosen files`} sx={{ flexWrap: 'wrap', listStyle: 'none', m: 0, p: 0 }}>
          {items.map((item, i) => {
            const a = source.known[item.id];
            const label = a ? a.title : 'Missing file';
            return (
              <Paper component="li" variant="outlined" key={`${i}:${item.id}`} sx={{ width, overflow: 'hidden' }}>
                <Box sx={{ height: 96 }}>
                  {a
                    ? <AssetThumb asset={a} size={width} />
                    : <Typography variant="body2" color="error" sx={{ display: 'flex', height: '100%', alignItems: 'center', justifyContent: 'center' }}>Missing file</Typography>}
                </Box>
                <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center', justifyContent: 'space-between', pl: 1, pr: 0.5, py: 0.5 }}>
                  <Typography variant="caption" noWrap sx={{ minWidth: 0 }}>{label}</Typography>
                  {!disabled && <IconButton size="small" color="error" aria-label={`Remove ${label}`} title="Remove" onClick={() => set(items.filter((_, j) => j !== i))}><CloseIcon fontSize="small" /></IconButton>}
                </Stack>
                {imagesOnly && (
                  <Box sx={{ px: 1, pb: 1 }}>
                    <CaptionField
                      name={field.multiple ? `${field.displayName} ${i + 1}: caption` : `${field.displayName}: caption`}
                      value={item.caption}
                      disabled={disabled}
                      onChange={caption => set(items.map((c, j) => (j === i ? { ...c, caption } : c)))}
                    />
                  </Box>
                )}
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
            onPick={a => { source.remember(a); set([...(field.multiple ? items : []), { id: a.id, caption: '' }]); setPicking(false); }}
          />
        )}
      </Dialog>
    </Stack>
  );
}
