import { normalizeFormLayout, type FieldDef, type FormLayout, type LayoutIssue } from '@opencms/shared';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import CloseIcon from '@mui/icons-material/Close';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { ErrorText, Muted } from '../../components/ui';

// Splits a content type's entry form into steps. The layout passed in is already
// normalized (every top-level field is in exactly one step), and so is every change.
export function FormStepsEditor({ schema, layout, issues, canEdit, onChange }: {
  schema: FieldDef[];
  layout: FormLayout;
  issues: LayoutIssue[];
  canEdit: boolean;
  onChange: (layout: FormLayout) => void;
}) {
  const steps = layout.steps;
  const set = (next: FormLayout['steps']) => onChange(normalizeFormLayout({ steps: next }, schema));
  const stepOf = (uid: string) => steps.findIndex(s => s.fields.includes(uid));

  const move = (i: number, d: -1 | 1) => {
    const copy = [...steps];
    [copy[i], copy[i + d]] = [copy[i + d]!, copy[i]!];
    set(copy);
  };
  const assign = (uid: string, to: number) =>
    set(steps.map((s, i) => ({ ...s, fields: i === to ? [...s.fields, uid] : s.fields.filter(f => f !== uid) })));

  return (
    <Stack spacing={2}>
      <Muted>
        {steps.length === 0
          ? 'The entry form is a single page. Add steps to split a long form into parts.'
          : 'Editors fill in the form one step at a time. Within a step, fields keep their order from the field list.'}
      </Muted>
      {issues.filter(i => i.step === null).map((i, n) => <ErrorText key={n}>{i.message}</ErrorText>)}

      {steps.map((s, i) => (
        <Stack key={i} spacing={0.5}>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <TextField
              value={s.title}
              disabled={!canEdit}
              onChange={e => set(steps.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))}
              slotProps={{ htmlInput: { 'aria-label': `Step ${i + 1} title`, maxLength: 80 } }}
              sx={{ flex: 1 }}
            />
            {canEdit && (
              <>
                <IconButton size="small" aria-label={`Move step ${i + 1} up`} title="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                  <ArrowUpwardIcon fontSize="small" />
                </IconButton>
                <IconButton size="small" aria-label={`Move step ${i + 1} down`} title="Move down" disabled={i === steps.length - 1} onClick={() => move(i, 1)}>
                  <ArrowDownwardIcon fontSize="small" />
                </IconButton>
                <IconButton size="small" color="error" aria-label={`Remove step ${i + 1}`} title="Remove" onClick={() => set(steps.filter((_, j) => j !== i))}>
                  <CloseIcon fontSize="small" />
                </IconButton>
              </>
            )}
          </Stack>
          <Typography variant="caption" color="text.secondary">
            {schema.filter(f => s.fields.includes(f.uid)).map(f => f.displayName || f.uid).join(', ') || 'No fields yet'}
          </Typography>
          {issues.filter(x => x.step === i).map((x, n) => <ErrorText key={n}>{x.message}</ErrorText>)}
        </Stack>
      ))}

      {steps.length > 1 && (
        <Stack spacing={1} sx={{ borderTop: 1, borderColor: 'divider', pt: 2 }}>
          <Typography variant="body2" sx={{ fontWeight: 500 }}>Which step each field is in</Typography>
          {schema.map((f, i) => (
            <Stack key={`${i}:${f.uid}`} direction="row" spacing={1.5} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
              <Typography variant="body2">{f.displayName || f.uid}</Typography>
              <TextField
                select
                value={stepOf(f.uid)}
                disabled={!canEdit}
                onChange={e => assign(f.uid, Number(e.target.value))}
                slotProps={{ htmlInput: { 'aria-label': `Step for ${f.displayName || f.uid}` } }}
                sx={{ minWidth: 160 }}
              >
                {steps.map((s, j) => <MenuItem key={j} value={j}>{s.title || `Step ${j + 1}`}</MenuItem>)}
              </TextField>
            </Stack>
          ))}
        </Stack>
      )}

      {canEdit && (
        <Box>
          <Button variant="outlined" onClick={() => set([...steps, { title: `Step ${steps.length + 1}`, fields: [] }])}>+ Add step</Button>
        </Box>
      )}
    </Stack>
  );
}
