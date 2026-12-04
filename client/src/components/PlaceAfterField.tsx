import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';

// "Place after": moves an item to just after one of its siblings, or to the start.
// labels: the siblings in order, the item itself included at `index`.
export function PlaceAfterField({ labels, index, onPlace, disabled }: {
  labels: string[];
  index: number;
  onPlace: (after: number) => void;
  disabled?: boolean;
}) {
  if (labels.length < 2) return null;
  return (
    <TextField select label="Place after" value={index - 1} disabled={disabled} onChange={e => onPlace(Number(e.target.value))}
      helperText={disabled ? undefined : 'Or drag it in the list.'}>
      <MenuItem value={-1}>(At the start)</MenuItem>
      {labels.map((label, i) => (i === index ? null : <MenuItem key={i} value={i}>{`${i + 1}. ${label}`}</MenuItem>))}
    </TextField>
  );
}