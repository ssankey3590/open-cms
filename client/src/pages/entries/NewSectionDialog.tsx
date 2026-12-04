// A new section (kind of page) for the team's flexible documents, made from the Add page
// dialog without leaving the entry (team admins). It starts simple: a page title plus the
// fields picked here. Lists, groups and choices are added later in the section builder.
import { useMemo, useState } from 'react';
import { FIELD_TYPE_INFO, SECTION_LIMITS, toUid, validateSection, type FieldDef } from '@opencms/shared';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import CloseIcon from '@mui/icons-material/Close';
import { Dialog, ErrorText, Muted } from '../../components/ui';
import { uniqueUid } from '../../utils/schemaTree';

export interface NewSection {
  title: string;
  description: string;
  fields: FieldDef[];
}

type Kind = 'text' | 'multiline' | 'rich_text' | 'number' | 'date' | 'boolean' | 'table' | 'diagram' | 'image' | 'file';

const KINDS: { id: Kind; label: string; make: (base: { uid: string; displayName: string }) => FieldDef }[] = [
  { id: 'rich_text', label: FIELD_TYPE_INFO.rich_text.label, make: b => ({ ...b, type: 'rich_text' }) },
  { id: 'text', label: FIELD_TYPE_INFO.text.label, make: b => ({ ...b, type: 'text' }) },
  { id: 'multiline', label: FIELD_TYPE_INFO.multiline.label, make: b => ({ ...b, type: 'multiline' }) },
  { id: 'number', label: FIELD_TYPE_INFO.number.label, make: b => ({ ...b, type: 'number' }) },
  { id: 'date', label: FIELD_TYPE_INFO.date.label, make: b => ({ ...b, type: 'date' }) },
  { id: 'boolean', label: FIELD_TYPE_INFO.boolean.label, make: b => ({ ...b, type: 'boolean' }) },
  { id: 'table', label: FIELD_TYPE_INFO.table.label, make: b => ({ ...b, type: 'table' }) },
  { id: 'diagram', label: FIELD_TYPE_INFO.diagram.label, make: b => ({ ...b, type: 'diagram' }) },
  { id: 'image', label: 'Image', make: b => ({ ...b, type: 'asset', options: { kind: 'image' } }) },
  { id: 'file', label: 'File', make: b => ({ ...b, type: 'asset' }) },
];

const PAGE_TITLE: FieldDef = { uid: 'title', displayName: 'Page title', type: 'text', required: true };

interface Row { name: string; kind: Kind }

// The section's fields: the page title first (it names each page), then the rows.
function sectionFields(rows: Row[]): FieldDef[] {
  const taken = [PAGE_TITLE.uid];
  return [PAGE_TITLE, ...rows.map(r => {
    const uid = uniqueUid(toUid(r.name), taken);
    taken.push(uid);
    return KINDS.find(k => k.id === r.kind)!.make({ uid, displayName: r.name.trim() });
  })];
}

export function NewSectionDialog({ open, onBack, onClose, onCreate }: {
  open: boolean;
  onBack: () => void;
  onClose: () => void;
  onCreate: (section: NewSection) => Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [rows, setRows] = useState<Row[]>([{ name: 'Text', kind: 'rich_text' }]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const fields = useMemo(() => sectionFields(rows), [rows]);
  // The checks the server runs, with issues on the page title (field 0) left out: it's fixed.
  const issues = useMemo(() => validateSection(fields, PAGE_TITLE.uid).issues, [fields]);
  const rowIssue = (i: number) => issues.find(x => x.path[0] === i + 1)?.message;
  const general = issues.find(x => typeof x.path[0] !== 'number' || x.path[0] === 0)?.message;
  const set = (i: number, patch: Partial<Row>) => setRows(rs => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  async function create() {
    setSaving(true);
    setError('');
    try {
      await onCreate({ title: title.trim(), description: description.trim(), fields });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The section couldn’t be created');
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      title="New section"
      onClose={onClose}
      actions={
        <>
          <Button variant="outlined" onClick={onBack} disabled={saving}>Back</Button>
          <Button variant="contained" onClick={() => void create()} disabled={saving || !title.trim() || issues.length > 0}>
            {saving ? 'Creating…' : 'Create and add page'}
          </Button>
        </>
      }
    >
      <Stack spacing={2}>
        <Muted>
          A new kind of page for the flexible documents of all the team’s projects. Each page of it has a title, then these fields.
          You can add lists, groups and choices later, in the section on the team’s page.
        </Muted>
        <TextField label="Section name" value={title} onChange={e => setTitle(e.target.value)} required autoFocus slotProps={{ htmlInput: { maxLength: 120 } }} />
        <TextField label="Description (optional)" value={description} onChange={e => setDescription(e.target.value)}
          slotProps={{ htmlInput: { maxLength: SECTION_LIMITS.maxDescription } }} />

        <Box component="fieldset" sx={{ border: 0, m: 0, p: 0, minWidth: 0 }}>
          <Typography component="legend" variant="body2" sx={{ fontWeight: 500, mb: 1 }}>Fields after the page title</Typography>
          <Stack spacing={1}>
            {rows.map((r, i) => (
              <Box key={i}>
                <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-start' }}>
                  <TextField label={`Field ${i + 1} name`} value={r.name} onChange={e => set(i, { name: e.target.value })} error={!!rowIssue(i)} sx={{ flex: 1 }} />
                  <TextField select label={`Field ${i + 1} type`} value={r.kind} onChange={e => set(i, { kind: e.target.value as Kind })} sx={{ minWidth: 180 }}>
                    {KINDS.map(k => <MenuItem key={k.id} value={k.id}>{k.label}</MenuItem>)}
                  </TextField>
                  <IconButton aria-label={`Remove field ${i + 1}`} title="Remove" color="error" onClick={() => setRows(rs => rs.filter((_, j) => j !== i))} sx={{ mt: 0.5 }}>
                    <CloseIcon fontSize="small" />
                  </IconButton>
                </Stack>
                <ErrorText>{rowIssue(i)}</ErrorText>
              </Box>
            ))}
          </Stack>
          <Button variant="outlined" onClick={() => setRows(rs => [...rs, { name: `Field ${rs.length + 1}`, kind: 'text' }])} sx={{ mt: 1 }}>+ Add field</Button>
        </Box>
        <ErrorText>{general}</ErrorText>
        <ErrorText>{error}</ErrorText>
      </Stack>
    </Dialog>
  );
}