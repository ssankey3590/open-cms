import { CAPTION_MAX_LENGTH } from '@opencms/shared';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';

// A picture's caption (captions.ts in shared): one line of text, printed under the picture
// in documents. `name` is the box's accessible name (several pictures can be on a page);
// a read-only form shows the caption as text.
export function CaptionField({ name, value, onChange, disabled }: {
  name: string;
  value: string;
  onChange: (caption: string) => void;
  disabled?: boolean;
}) {
  if (disabled) {
    return value ? <Typography variant="body2" color="text.secondary" sx={{ fontStyle: 'italic' }}>{value}</Typography> : null;
  }
  return (
    <TextField
      size="small"
      fullWidth
      label="Caption"
      value={value}
      onChange={e => onChange(e.target.value.replace(/[\r\n]+/g, ' '))}
      slotProps={{ htmlInput: { maxLength: CAPTION_MAX_LENGTH, 'aria-label': name } }}
    />
  );
}
