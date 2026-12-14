// Moves between the sections of a long modular blocks list (blockSections in shared):
// previous / next, a list of every section by name with its block count, and where
// you are. Sections holding a block with a problem are marked, so errors in a section
// that isn't shown can still be found.
import type { BlockSection } from '@opencms/shared';
import Button from '@mui/material/Button';
import LinearProgress from '@mui/material/LinearProgress';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';

interface Props {
  label: string;               // the blocks field's name
  sections: BlockSection[];
  current: number;
  problems: number[];          // sections with a problem
  pending: boolean;            // the chosen section is still being loaded
  onGo: (section: number) => void;
  compact?: boolean;           // just previous / next and the position (below the list)
}

const blockCount = (s: BlockSection) => `${s.end - s.start} block${s.end - s.start === 1 ? '' : 's'}`;

export function BlockSectionsNav({ label, sections, current, problems, pending, onGo, compact }: Props) {
  const position = `Section ${current + 1} of ${sections.length}`;
  return (
    <Stack component="nav" aria-label={`${label} sections${compact ? ' (bottom)' : ''}`} spacing={0.5}>
      <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <Button size="small" variant="outlined" startIcon={<ChevronLeftIcon />} disabled={current === 0} onClick={() => onGo(current - 1)}
          aria-label={`Previous section of ${label}`}>Previous</Button>
        {compact ? (
          <Typography variant="body2" color="text.secondary" aria-live="polite">{position}</Typography>
        ) : (
          <TextField select size="small" label="Section" value={current} onChange={e => onGo(Number(e.target.value))}
            sx={{ minWidth: 220, maxWidth: 420, flex: 1 }}
            // Named after the field like previous / next: the visible label's aria-labelledby would win over it.
            slotProps={{ select: { SelectDisplayProps: { 'aria-label': `Section of ${label}`, 'aria-labelledby': undefined } } }}>
            {sections.map((s, n) => (
              <MenuItem key={`${n}:${s.start}`} value={n}>
                {n + 1}. {s.label} ({blockCount(s)}){problems.includes(n) ? ' — has problems' : ''}
              </MenuItem>
            ))}
          </TextField>
        )}
        <Button size="small" variant="outlined" endIcon={<ChevronRightIcon />} disabled={current >= sections.length - 1} onClick={() => onGo(current + 1)}
          aria-label={`Next section of ${label}`}>Next</Button>
        {!compact && <Typography variant="body2" color="text.secondary" aria-live="polite">{position}</Typography>}
      </Stack>
      {!compact && problems.length > 0 && (
        <Typography variant="caption" color="error">
          {problems.length === 1 ? 'Section' : 'Sections'} {problems.map(n => n + 1).join(', ')} {problems.length === 1 ? 'has' : 'have'} problems to fix.
        </Typography>
      )}
      {pending && <LinearProgress aria-label="Loading section" />}
    </Stack>
  );
}
