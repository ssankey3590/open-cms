import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { CheckboxField, Muted } from '../../components/ui';
import type { TemplateFieldUse } from '../../types/api';

// In the Confirm changes dialog: removed fields that document templates still print, which
// would keep showing their hidden values. Offered when one of them holds data.
export function TemplateFieldsOption({ fields, checked, onChange }: {
  fields: TemplateFieldUse[];
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  if (!fields.some(f => f.entriesWithValue > 0)) return null;
  return (
    <Box sx={{ mt: 1.5 }}>
      <CheckboxField
        label="Also remove these fields from the document templates"
        checked={checked}
        onChange={e => onChange(e.target.checked)}
      />
      <Box component="ul" sx={{ m: 0, pl: 3 }}>
        {fields.map(f => (
          <li key={`${f.contentType?.uid ?? ''}:${f.field.join('.')}`}>
            <strong>{f.path}</strong> in {f.templates.map(t => `"${t.name}"`).join(', ')}{' '}
            <Typography component="span" variant="body2" color="text.secondary">
              ({f.entriesWithValue === 0 ? 'no entries have a value' : `${f.entriesWithValue} entr${f.entriesWithValue === 1 ? 'y has' : 'ies have'} a value`})
            </Typography>
          </li>
        ))}
      </Box>
      <Muted>Otherwise the templates keep printing the hidden values, and they can't be edited in the document.</Muted>
    </Box>
  );
}
