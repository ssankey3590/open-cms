import { useEffect, useState } from 'react';
import type { FieldDef } from '@opencms/shared';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import IconButton from '@mui/material/IconButton';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemButton from '@mui/material/ListItemButton';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import CloseIcon from '@mui/icons-material/Close';
import { useReferences, type EntryRef } from './referenceContext';
import { errorMessage } from '../../utils/api';

// Picks the entries a reference field links to: chips for what's linked, a search box
// to add more (one entry, or a list when `multiple`).
export function ReferenceInput({ field, value, onChange, disabled, id, invalid }: {
  field: Extract<FieldDef, { type: 'reference' }>;
  value: unknown;
  onChange: (v: unknown) => void;
  disabled?: boolean;
  id: string;
  invalid: boolean;
}) {
  const source = useReferences();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<EntryRef[]>([]);
  const [error, setError] = useState('');

  const ids = field.multiple
    ? (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [])
    : typeof value === 'string' && value ? [value] : [];
  const set = (next: string[]) => onChange(field.multiple ? next : next[0] ?? '');

  useEffect(() => {
    if (!open || !source) return;
    let cancelled = false;
    const t = setTimeout(() => {
      source.search(field.refTo, query)
        .then(r => { if (!cancelled) { setResults(r); setError(''); } })
        .catch(e => { if (!cancelled) setError(errorMessage(e)); });
    }, 250);
    return () => { cancelled = true; clearTimeout(t); };
  }, [open, query, source, field.refTo]);

  if (!source) {
    return <Typography variant="body2" color="text.secondary">Links to {field.refTo.join(', ')}. Entries are picked when editing an entry.</Typography>;
  }

  const pick = (r: EntryRef) => {
    source.remember([r]);
    set(field.multiple ? [...ids, r.id] : [r.id]);
    setQuery('');
    setOpen(false);
  };
  const move = (i: number, d: -1 | 1) => {
    const copy = [...ids];
    [copy[i], copy[i + d]] = [copy[i + d]!, copy[i]!];
    set(copy);
  };
  const canAdd = !disabled && (field.multiple || ids.length === 0);
  const choices = results.filter(r => !ids.includes(r.id));

  return (
    <Stack spacing={1}>
      {ids.length > 0 && (
        <Stack component="ul" spacing={0.5} aria-label={`${field.displayName}: linked entries`} sx={{ listStyle: 'none', m: 0, p: 0 }}>
          {ids.map((entryId, i) => {
            const known = source.titles[entryId];
            const label = known ? known.title || 'Untitled' : 'Missing entry';
            return (
              <Stack component="li" key={`${i}:${entryId}`} direction="row" spacing={1}
                sx={{ alignItems: 'center', border: 1, borderColor: 'divider', borderRadius: 1, pl: 1.5, pr: 0.5, py: 0.25 }}>
                <Typography variant="body2" color={known ? 'text.primary' : 'error'} sx={{ flex: 1 }}>{label}</Typography>
                {known && <Chip size="small" label={known.contentTypeUid} />}
                {!disabled && field.multiple && (
                  <>
                    <IconButton size="small" aria-label={`Move ${label} up`} title="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUpwardIcon fontSize="small" /></IconButton>
                    <IconButton size="small" aria-label={`Move ${label} down`} title="Move down" disabled={i === ids.length - 1} onClick={() => move(i, 1)}><ArrowDownwardIcon fontSize="small" /></IconButton>
                  </>
                )}
                {!disabled && <IconButton size="small" color="error" aria-label={`Remove ${label}`} title="Remove" onClick={() => set(ids.filter((_, j) => j !== i))}><CloseIcon fontSize="small" /></IconButton>}
              </Stack>
            );
          })}
        </Stack>
      )}
      {canAdd && (
        <Box sx={{ position: 'relative' }}>
          <TextField
            id={id}
            fullWidth
            value={query}
            placeholder={`Search ${field.refTo.join(' / ')}…`}
            error={invalid}
            slotProps={{ htmlInput: { 'aria-expanded': open } }}
            onFocus={() => setOpen(true)}
            onChange={e => { setQuery(e.target.value); setOpen(true); }}
            onKeyDown={e => { if (e.key === 'Escape') setOpen(false); }}
          />
          {open && (
            <Paper elevation={4} sx={{ position: 'absolute', zIndex: 10, mt: 0.5, width: '100%' }}>
              <List dense role="listbox" aria-label={`Entries for ${field.displayName}`}>
                {error && <ListItem><Typography variant="body2" color="error">{error}</Typography></ListItem>}
                {!error && choices.length === 0 && <ListItem><Typography variant="body2" color="text.secondary">No matching entries</Typography></ListItem>}
                {choices.map(r => (
                  <ListItem key={r.id} disablePadding role="option" aria-selected={false}>
                    <ListItemButton component="button" sx={{ justifyContent: 'space-between', gap: 1.5, textAlign: 'left' }}
                      onMouseDown={e => e.preventDefault()} onClick={() => pick(r)}>
                      <Typography component="span" variant="body2">{r.title || 'Untitled'}</Typography>
                      <Typography component="span" variant="caption" color="text.secondary">{r.contentTypeUid}</Typography>
                    </ListItemButton>
                  </ListItem>
                ))}
                <ListItem disablePadding>
                  <ListItemButton component="button" sx={{ width: '100%', py: 0.5 }} onClick={() => setOpen(false)}>
                    <Typography component="span" variant="caption" color="text.secondary">Close</Typography>
                  </ListItemButton>
                </ListItem>
              </List>
            </Paper>
          )}
        </Box>
      )}
    </Stack>
  );
}
