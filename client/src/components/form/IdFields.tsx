// The Auto ID fields' form controls (shared/autoIds.ts): an Auto ID shows the number
// the list has given the item, a Parent ID picks another item of the same list, and a
// Child IDs field lists the items whose parent this item is (filled in automatically).
// The numbering itself runs here too (useAssignIds), with the same shared code the
// server uses, so the form shows exactly what a save will store.
import { type FieldDef, type IdList } from '@opencms/shared';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { useIdItem, useIdSource } from './idContext';

interface IdControl {
  field: FieldDef;
  value: unknown;
  onChange: (value: unknown) => void;
  disabled?: boolean;
}

const asString = (v: unknown) => (typeof v === 'string' ? v : '');

// A read-only text field with the ID (the list numbers items; nobody types it).
export function AutoIdInput({ field, value, disabled, id }: IdControl & { id: string }) {
  return (
    <TextField
      id={id}
      disabled={disabled}
      fullWidth
      value={asString(value)}
      placeholder="Numbered on save"
      slotProps={{ htmlInput: { readOnly: true, 'aria-label': field.displayName } }}
    />
  );
}

// Picks the ID of another item of the same list this item belongs under, or none.
export function ParentIdInput({ field, value, onChange, disabled, id, invalid }: IdControl & { id: string; invalid: boolean }) {
  const here = useIdItem();
  const options = here
    ? here.items.flatMap((item, j) => {
        const idOf = item[here.list.field];
        if (j === here.index || typeof idOf !== 'string' || idOf === '') return [];
        const text = here.labelUid && typeof item[here.labelUid] === 'string' ? (item[here.labelUid] as string).trim() : '';
        return [{ value: idOf, label: text ? `${idOf} — ${text}` : idOf }];
      })
    : [];
  return (
    <TextField
      id={id}
      select
      disabled={disabled}
      error={invalid}
      fullWidth
      value={asString(value)}
      onChange={e => onChange(e.target.value === '' ? null : e.target.value)}
      slotProps={{ htmlInput: { 'aria-label': field.displayName }, select: { displayEmpty: true } }}
    >
      <MenuItem value="">None</MenuItem>
      {options.map(o => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
    </TextField>
  );
}

// The IDs of the items whose parent this item is, worked out by the list.
export function ChildIdsInput({ value, disabled, id }: IdControl & { id: string }) {
  const ids = Array.isArray(value) ? value.map(String).filter(Boolean) : [];
  return (
    <TextField
      id={id}
      disabled={disabled}
      fullWidth
      value={ids.join(', ')}
      placeholder="None"
      slotProps={{ htmlInput: { readOnly: true, 'aria-label': 'Child IDs' } }}
    />
  );
}

// What a list with Auto IDs says under its items: how the numbering works, and (in the
// entry editor) the button that numbers them again.
export function IdListFooter({ path, name, list }: { path: string; name: string; list: IdList }) {
  const ids = useIdSource();
  const recount = ids?.onRecount;
  return (
    <Stack spacing={0.5}>
      <Typography variant="caption" color="text.secondary">
        {list.recount === 'on_remove'
          ? 'New items are numbered after the last one; removing an item closes the gap.'
          : 'New items are numbered after the last one; a removed item’s number is never given out again.'}
      </Typography>
      {recount && <Box><Button variant="outlined" size="small" onClick={() => recount(path, name)}>Recount IDs…</Button></Box>}
    </Stack>
  );
}
