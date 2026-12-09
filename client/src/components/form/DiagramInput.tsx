import { useState, type ChangeEvent } from 'react';
import { isDiagramValue, type FieldDef } from '@opencms/shared';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { visuallyHidden } from '../../theme';
import { DRAWIO_FILE_ACCEPT, renderDiagram, useDiagrams } from './diagramContext';
import { DiagramExportButton, DiagramPicture, DrawioEditor } from './drawio';
import { CAPTIONED_PICTURE_WIDTH, CaptionField } from './CaptionField';

// A draw.io diagram: its picture and caption, and buttons to draw it in the draw.io editor
// (full screen), import or export a .drawio file, or remove it. Every new diagram is rendered
// by the server first, which checks it and gives the picture the form and previews show; a
// new drawing keeps the caption.
export function DiagramInput({ field, value, onChange, disabled }: {
  field: Extract<FieldDef, { type: 'diagram' }>;
  value: unknown;
  onChange: (v: unknown) => void;
  disabled?: boolean;
}) {
  const source = useDiagrams();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!source) {
    return <Typography variant="body2" color="text.secondary">A draw.io diagram. Diagrams are drawn when editing an entry.</Typography>;
  }

  const diagram = isDiagramValue(value) ? value : null;
  const image = diagram?.id ? source.known[diagram.id] : undefined;

  // Renders `xml` and makes it the field's value. Returns the problem, if there was one.
  async function apply(xml: string): Promise<string | null> {
    setBusy(true);
    const r = await renderDiagram(source!, xml);
    setBusy(false);
    if ('error' in r) return r.error;
    onChange({ ...r.value, ...(diagram?.caption && { caption: diagram.caption }) });
    return null;
  }

  async function importFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    const problem = await apply(await file.text());
    if (problem) setError(`${file.name}: ${problem}`);
  }

  return (
    <Stack spacing={1}>
      {diagram && (
        // The caption box is as wide as the picture (width 0 keeps it from widening it), and
        // never narrower than an image's.
        <Stack spacing={1} sx={{ width: 'fit-content', maxWidth: '100%', minWidth: `min(${CAPTIONED_PICTURE_WIDTH}px, 100%)` }}>
          <DiagramPicture image={image} alt={`${field.displayName} (diagram)`} />
          <Box sx={{ width: 0, minWidth: '100%' }}>
            <CaptionField name={`${field.displayName}: caption`} value={diagram.caption ?? ''} disabled={disabled}
              onChange={caption => onChange({ ...diagram, caption })} />
          </Box>
        </Stack>
      )}
      {!diagram && disabled && <Typography variant="body2" color="text.secondary">No diagram.</Typography>}
      {!disabled && (
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
          <Button variant="outlined" disabled={busy} onClick={() => { setError(''); setEditing(true); }}>{diagram ? 'Edit diagram' : 'Draw diagram'}</Button>
          <Button variant="outlined" component="label" disabled={busy}>
            Import .drawio file
            <Box component="input" type="file" accept={DRAWIO_FILE_ACCEPT} sx={visuallyHidden} aria-label={`${field.displayName}: draw.io file`} onChange={e => void importFile(e)} />
          </Button>
          {diagram && <DiagramExportButton name={field.displayName} xml={diagram.xml} />}
          {diagram && <Button variant="outlined" color="error" disabled={busy} onClick={() => onChange(null)}>Remove diagram</Button>}
        </Stack>
      )}
      {diagram && disabled && <Box><DiagramExportButton name={field.displayName} xml={diagram.xml} /></Box>}
      {busy && <Typography variant="body2" color="text.secondary" role="status">Drawing the diagram…</Typography>}
      {error && <Typography role="alert" variant="body2" color="error">{error}</Typography>}
      {editing && <DrawioEditor title={field.displayName} xml={diagram?.xml ?? ''} onSave={apply} onClose={() => setEditing(false)} />}
    </Stack>
  );
}
