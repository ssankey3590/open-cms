import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Link from '@mui/material/Link';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import Typography from '@mui/material/Typography';
import { Card, ErrorText, Loading, Muted } from '../../components/ui';
import { visuallyHidden } from '../../theme';
import type { ScheduledAction, ScheduledList } from '../../types/api';
import { api, errorMessage } from '../../utils/api';
import { SCHEDULED_STATUS_LABELS, formatWhen, localTimeZone, scheduledActionLabel } from '../../utils/scheduleTime';
import { useApi } from '../../utils/useApi';

const STATUS_COLOR = { scheduled: 'info', done: 'success', failed: 'error', cancelled: 'default' } as const;

// The project's scheduled publishing, opened from the Entries tab: what's coming up, soonest
// first, with Cancel for those allowed, and what ran or was cancelled lately (with why a
// failed one wasn't done).
export function ScheduledView({ projectId, onBack }: { projectId: string; onBack: () => void }) {
  const list = useApi<ScheduledList>(`/projects/${projectId}/scheduled`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function cancel(s: ScheduledAction) {
    setBusy(true);
    setError('');
    try {
      await api(`/projects/${projectId}/scheduled/${s.id}`, 'DELETE');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
      list.reload();
    }
  }

  const entryLink = (s: ScheduledAction) => (
    <Link component={RouterLink} to={`/projects/${projectId}/entries/${s.entry.id}`}>{s.entry.title || 'Untitled'}</Link>
  );

  return (
    <Card title="Scheduled" actions={<Button variant="outlined" onClick={onBack}>Back to entries</Button>}>
      <Muted>
        Entries published or unpublished at a time chosen in the Publish dialog. Each runs as the person who scheduled it, with
        the entry as it's saved then. Times are in your time zone ({localTimeZone()}).
      </Muted>
      <ErrorText>{error || list.error}</ErrorText>
      {list.loading && !list.data && <Loading />}

      {list.data && (
        <>
          <Typography variant="h6" component="h3" sx={{ mt: 2 }}>Upcoming</Typography>
          {list.data.upcoming.length === 0 ? <Muted>Nothing is scheduled.</Muted> : (
            <TableContainer>
              <Table size="small" aria-label="Upcoming scheduled actions">
                <TableHead>
                  <TableRow>
                    <TableCell>When</TableCell>
                    <TableCell>Entry</TableCell>
                    <TableCell>Action</TableCell>
                    <TableCell>Scheduled by</TableCell>
                    <TableCell align="right"><Box component="span" sx={visuallyHidden}>Actions</Box></TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {list.data.upcoming.map(s => (
                    <TableRow key={s.id}>
                      <TableCell sx={{ fontWeight: 500 }}>{formatWhen(s.at)}</TableCell>
                      <TableCell>{entryLink(s)}</TableCell>
                      <TableCell>{scheduledActionLabel(s.action, s.environment)}</TableCell>
                      <TableCell sx={{ color: 'text.secondary' }}>{s.scheduledBy.name ?? 'A former member'}</TableCell>
                      <TableCell align="right">
                        {s.canCancel && (
                          <Button size="small" color="error" disabled={busy} onClick={() => void cancel(s)}
                            aria-label={`Cancel: ${scheduledActionLabel(s.action, s.environment)}, ${s.entry.title || 'Untitled'}`}>
                            Cancel
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}

          {list.data.recent.length > 0 && (
            <>
              <Typography variant="h6" component="h3" sx={{ mt: 3 }}>Recent</Typography>
              <TableContainer>
                <Table size="small" aria-label="Recent scheduled actions">
                  <TableHead>
                    <TableRow>
                      <TableCell>Scheduled for</TableCell>
                      <TableCell>Entry</TableCell>
                      <TableCell>Action</TableCell>
                      <TableCell>Result</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {list.data.recent.map(s => (
                      <TableRow key={s.id}>
                        <TableCell sx={{ color: 'text.secondary' }}>{formatWhen(s.at)}</TableCell>
                        <TableCell>{entryLink(s)}</TableCell>
                        <TableCell>{scheduledActionLabel(s.action, s.environment)}</TableCell>
                        <TableCell>
                          <Chip size="small" color={STATUS_COLOR[s.status]} label={SCHEDULED_STATUS_LABELS[s.status]} />
                          {(s.error || s.cancelledBy) && (
                            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                              {s.error ?? `By ${s.cancelledBy?.name ?? 'a former member'}`}
                            </Typography>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </>
          )}
        </>
      )}
    </Card>
  );
}
