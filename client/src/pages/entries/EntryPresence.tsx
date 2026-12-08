import Alert from '@mui/material/Alert';
import Avatar from '@mui/material/Avatar';
import AvatarGroup from '@mui/material/AvatarGroup';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { presenceSummary, type PresencePerson } from '@opencms/shared';

const initials = (name: string | null) =>
  (name ?? '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('') || '?';

// Faces of the others with the entry open (editing ones filled in) and a line saying who.
export function PresenceList({ people }: { people: PresencePerson[] }) {
  const summary = presenceSummary(people);
  return (
    <Stack direction="row" spacing={1} role="status" aria-label="Who else has this entry open" sx={{ alignItems: 'center', minHeight: 28 }}>
      {summary && (
        <>
          <AvatarGroup max={5} sx={{ '& .MuiAvatar-root': { width: 28, height: 28, fontSize: 12 } }}>
            {people.map(p => (
              <Tooltip key={p.id} title={`${p.name ?? 'Someone'} · ${p.state}`}>
                <Avatar
                  alt={p.name ?? 'Someone'}
                  sx={p.state === 'editing' ? { bgcolor: 'warning.main', color: 'warning.contrastText' } : { bgcolor: 'action.selected', color: 'text.primary' }}
                >
                  {initials(p.name)}
                </Avatar>
              </Tooltip>
            ))}
          </AvatarGroup>
          <Typography variant="body2" color="text.secondary">{summary}</Typography>
        </>
      )}
    </Stack>
  );
}

// The warning about other people editing; while it's `blocking` the form waits for "Edit anyway".
export function EditWarning({ warning, onEditAnyway }: { warning: { message: string; blocking: boolean }; onEditAnyway: () => void }) {
  return (
    <Alert
      severity="warning"
      action={warning.blocking ? <Button variant="outlined" color="inherit" onClick={onEditAnyway}>Edit anyway</Button> : undefined}
      sx={{ alignItems: 'center' }}
    >
      {warning.message}
    </Alert>
  );
}
