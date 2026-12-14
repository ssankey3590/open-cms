// The entry editor's Recount IDs dialog (shared/autoIds.ts): numbers a list's items
// again, closing the gaps between their numbers or by their place in the list.
import { RECOUNT_ORDERS, type RecountOrder } from '@opencms/shared';
import { useState } from 'react';
import FormControl from '@mui/material/FormControl';
import FormControlLabel from '@mui/material/FormControlLabel';
import FormLabel from '@mui/material/FormLabel';
import Radio from '@mui/material/Radio';
import RadioGroup from '@mui/material/RadioGroup';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import { Dialog, Muted } from '../../components/ui';

const CHOICES: Record<RecountOrder, string> = {
  gaps: 'Close the gaps (keep their order)',
  order: 'Number by place in the list',
};

export function RecountIdsDialog({ open, name, onClose, onConfirm }: {
  open: boolean;
  name: string;                     // the list's display name
  onClose: () => void;
  onConfirm: (mode: RecountOrder) => void;
}) {
  const [mode, setMode] = useState<RecountOrder>('gaps');
  return (
    <Dialog
      open={open}
      title="Recount IDs"
      onClose={onClose}
      actions={
        <>
          <Button variant="outlined" onClick={onClose}>Cancel</Button>
          <Button variant="contained" onClick={() => { onConfirm(mode); setMode('gaps'); }}>Recount</Button>
        </>
      }
    >
      <FormControl>
        <FormLabel id="recount-ids-mode" sx={{ typography: 'body2', fontWeight: 500, mb: 0.5 }}>
          How should “{name}” number its items again?
        </FormLabel>
        <RadioGroup aria-labelledby="recount-ids-mode" value={mode} onChange={e => setMode(e.target.value as RecountOrder)}>
          {RECOUNT_ORDERS.map(o => (
            <FormControlLabel key={o} value={o} control={<Radio />} label={CHOICES[o]} />
          ))}
        </RadioGroup>
      </FormControl>
      <Box sx={{ mt: 2 }}>
        <Muted>Parent and Child IDs are updated too. The numbering starts over: the next new item continues after the last one.</Muted>
      </Box>
    </Dialog>
  );
}
