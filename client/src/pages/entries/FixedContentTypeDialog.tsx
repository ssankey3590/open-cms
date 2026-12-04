// Turns a flexible document's current shape into a fixed content type (fixedShapeOf, the
// same function the server uses): its fixed fields, then one group and form step per page.
// Optionally copies the entry into it; the entry itself stays as it is.
import { useMemo, useState } from 'react';
import { fixedShapeOf, type EntryValues, type FieldDef, type FormLayout } from '@opencms/shared';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { CheckboxField, Dialog, ErrorText, Muted } from '../../components/ui';

export interface FixedContentTypeRequest {
  title: string;
  copyEntry: boolean;
}

export function FixedContentTypeDialog({ schema, formLayout, values, defaultTitle, onClose, onCreate }: {
  schema: FieldDef[];
  formLayout: FormLayout | undefined;
  values: EntryValues;
  defaultTitle: string;
  onClose: () => void;
  onCreate: (request: FixedContentTypeRequest) => Promise<void>;
}) {
  const [title, setTitle] = useState(defaultTitle);
  const [copyEntry, setCopyEntry] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const shape = useMemo(() => fixedShapeOf(schema, formLayout, values), [schema, formLayout, values]);

  async function create() {
    setSaving(true);
    setError('');
    try {
      await onCreate({ title: title.trim(), copyEntry });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The content type couldn’t be made');
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      title="Make a content type from this entry"
      onClose={onClose}
      actions={
        <>
          <Button variant="outlined" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="contained" onClick={() => void create()} disabled={saving || !title.trim()}>{saving ? 'Making…' : 'Make content type'}</Button>
        </>
      }
    >
      <Stack spacing={2}>
        <Muted>
          A content type with a fixed structure, shaped like this document now: its fields, then one group of fields for each page,
          each page a step of the form. Use it when this kind of document has settled. This entry stays as it is.
        </Muted>
        <TextField label="Content type name" value={title} onChange={e => setTitle(e.target.value)} required autoFocus slotProps={{ htmlInput: { maxLength: 120 } }} />
        <CheckboxField label="Also copy this entry into it, as a new draft" checked={copyEntry} onChange={e => setCopyEntry(e.target.checked)} />
        <div>
          <Typography variant="body2" sx={{ fontWeight: 500 }}>Form steps</Typography>
          <Typography component="ol" variant="body2" sx={{ mt: 0.5, mb: 0, pl: 2.5 }} aria-label="Form steps of the new content type">
            {shape.formLayout.steps.map((s, i) => <li key={i}>{s.title}</li>)}
          </Typography>
        </div>
        {shape.skipped.length > 0 && (
          <Typography variant="body2" color="warning.main">
            Left out, because their section was removed: {shape.skipped.join(', ')}.
          </Typography>
        )}
        <ErrorText>{error}</ErrorText>
      </Stack>
    </Dialog>
  );
}