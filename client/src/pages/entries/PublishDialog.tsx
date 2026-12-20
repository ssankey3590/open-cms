import { useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { scheduleTimeProblem, type Locale, type PublishCheckItem, type PublishRefStatus, type ScheduleAction } from '@opencms/shared';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Link from '@mui/material/Link';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Typography from '@mui/material/Typography';
import { CheckboxField, Dialog, ErrorText, Loading, Muted } from '../../components/ui';
import type { Environment, PublishCheckResponse, PublishedIn, ScheduledAction } from '../../types/api';
import { api, errorMessage } from '../../utils/api';
import { formatWhen, fromLocalInput, localTimeZone, scheduledActionLabel, toLocalInput } from '../../utils/scheduleTime';
import { useApi } from '../../utils/useApi';

type When = 'now' | 'later';

const STATUS_PRIORITY: Record<PublishRefStatus, number> = {
  missing: 4,
  trashed: 3,
  unpublished: 2,
  outdated: 1,
  published: 0,
};

function mergeCheckItems(responses: PublishCheckResponse[]): PublishCheckItem[] {
  const byId = new Map<string, PublishCheckItem>();
  for (const res of responses) {
    for (const item of res.items) {
      const prev = byId.get(item.id);
      if (!prev || STATUS_PRIORITY[item.status] > STATUS_PRIORITY[prev.status]) {
        byId.set(item.id, item);
      }
    }
  }
  return [...byId.values()].filter(i => i.status !== 'published');
}

function statusChip(item: PublishCheckItem) {
  switch (item.status) {
    case 'unpublished': return <Chip size="small" color="warning" label="Not published" />;
    case 'outdated': return <Chip size="small" color="info" label={`Outdated (v${item.publishedVersion} live, v${item.version} draft)`} />;
    case 'trashed': return <Chip size="small" color="error" label="In Trash" />;
    case 'missing': return <Chip size="small" color="error" label="Missing" />;
    default: return null;
  }
}

// The next whole hour, an hour or more from now: the Later picker's starting point.
function nextHour(): Date {
  const at = new Date(Date.now() + 60 * 60 * 1000);
  at.setMinutes(0, 0, 0);
  return at.getTime() > Date.now() + 30 * 60 * 1000 ? at : new Date(at.getTime() + 60 * 60 * 1000);
}

// Choose environments to publish the entry's saved version to, or to take it off: now, or
// later at a time picked in this computer's time zone (sent as UTC). Checks outgoing
// references when publishing now so unpublished or outdated links can be published together.
export function PublishDialog({ open, projectId, entryId, version, published, locales, defaultLocale, canPublish, canUnpublish, scheduled, onPublish, onUnpublish, onSchedule, onCancelScheduled, onClose }: {
  open: boolean;
  projectId: string;
  entryId: string;
  version: number;                 // the entry's current version
  published: PublishedIn[];
  locales: Locale[];
  defaultLocale: string;
  canPublish: boolean;
  canUnpublish: boolean;
  scheduled: ScheduledAction[];    // the entry's upcoming scheduled actions
  onPublish: (environments: string[], referenceIds?: string[], locales?: string[]) => Promise<void>;
  onUnpublish: (environments: string[], locales?: string[]) => Promise<void>;
  onSchedule: (action: ScheduleAction, environments: string[], at: Date) => Promise<void>;
  onCancelScheduled: (s: ScheduledAction) => Promise<void>;
  onClose: () => void;
}) {
  const environments = useApi<Environment[]>(open ? `/projects/${projectId}/environments` : null);
  const [selected, setSelected] = useState<string[]>([]);
  const [localeMode, setLocaleMode] = useState<'all' | 'selected'>('all');
  const [selectedLocales, setSelectedLocales] = useState<string[]>([]);
  const [when, setWhen] = useState<When>('now');
  const [laterValue, setLaterValue] = useState(() => toLocalInput(nextHour()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [checkResult, setCheckResult] = useState<{ key: string; items: PublishCheckItem[] }>({ key: '', items: [] });
  const [selectedRefs, setSelectedRefs] = useState<string[]>([]);

  const activeKey = open && when === 'now' && canPublish && selected.length > 0 ? `${projectId}:${entryId}:${selected.join(',')}` : '';

  useEffect(() => {
    if (!activeKey) return;
    let cancelled = false;
    const envs = selected;
    Promise.all(
      envs.map(env => api<PublishCheckResponse>(`/projects/${projectId}/entries/${entryId}/publish-check?environment=${encodeURIComponent(env)}`)),
    )
      .then(results => {
        if (cancelled) return;
        const merged = mergeCheckItems(results);
        setCheckResult({ key: activeKey, items: merged });
        setSelectedRefs(prev => prev.filter(id => merged.some(i => i.id === id && i.canPublish && i.ready)));
      })
      .catch(() => {
        if (!cancelled) setCheckResult({ key: activeKey, items: [] });
      });
    return () => { cancelled = true; };
  }, [activeKey, projectId, entryId, selected]);

  const checkingRefs = !!activeKey && checkResult.key !== activeKey;
  const refItems = activeKey && checkResult.key === activeKey ? checkResult.items : [];

  const liveIn = (uid: string) => published.find(p => p.environment === uid);
  const toggle = (uid: string, on: boolean) => setSelected(s => (on ? [...s, uid] : s.filter(x => x !== uid)));
  const toggleLocale = (code: string, on: boolean) => setSelectedLocales(s => (on ? [...s, code] : s.filter(x => x !== code)));
  const toggleRef = (id: string, on: boolean) => setSelectedRefs(s => (on ? [...s, id] : s.filter(x => x !== id)));
  const close = () => {
    setSelected([]);
    setLocaleMode('all');
    setSelectedLocales([]);
    setSelectedRefs([]);
    setCheckResult({ key: '', items: [] });
    setError('');
    setWhen('now');
    setLaterValue(toLocalInput(nextHour()));
    onClose();
  };

  const later = fromLocalInput(laterValue);
  const timeProblem = when === 'later' ? (later ? scheduleTimeProblem(later) : 'Pick a date and time') : null;

  const publishableRefs = refItems.filter(i => (i.status === 'unpublished' || i.status === 'outdated') && i.canPublish && i.ready);
  const allPublishablePicked = publishableRefs.length > 0 && publishableRefs.every(i => selectedRefs.includes(i.id));

  async function run(fn: () => Promise<void>, closeAfter = true) {
    setBusy(true);
    setError('');
    try {
      await fn();
      if (closeAfter) close();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const multiLocale = locales.length > 1;
  const targetLocales = multiLocale && localeMode === 'selected' ? selectedLocales : undefined;
  const missingLocales = multiLocale && localeMode === 'selected' && selectedLocales.length === 0;
  const anyLive = selected.some(liveIn);
  const none = selected.length === 0;
  const actions = when === 'now'
    ? (
      <>
        {canUnpublish && <Button variant="outlined" color="error" disabled={busy || !anyLive || missingLocales} onClick={() => void run(() => onUnpublish(selected, targetLocales))}>Unpublish</Button>}
        {canPublish && (
          <Button variant="contained" disabled={busy || none || missingLocales} onClick={() => void run(() => onPublish(selected, selectedRefs.length ? selectedRefs : undefined, targetLocales))}>
            {selectedRefs.length > 0
              ? `Publish version ${version} + ${selectedRefs.length} ${selectedRefs.length === 1 ? 'reference' : 'references'}`
              : `Publish version ${version}`}
          </Button>
        )}
      </>
    )
    : (
      <>
        {canUnpublish && <Button variant="outlined" color="error" disabled={busy || none || !!timeProblem} onClick={() => void run(() => onSchedule('unpublish', selected, later!))}>Schedule unpublish</Button>}
        {canPublish && <Button variant="contained" disabled={busy || none || !!timeProblem} onClick={() => void run(() => onSchedule('publish', selected, later!))}>Schedule publish</Button>}
      </>
    );

  return (
    <Dialog
      open={open}
      title="Publish"
      onClose={close}
      actions={<><Button variant="outlined" onClick={close}>Cancel</Button>{actions}</>}
    >
      <Muted>Publishing copies the saved entry to an environment, where apps reading the Delivery API see it. Later edits stay unpublished until you publish again.</Muted>
      <ToggleButtonGroup size="small" exclusive value={when} aria-label="When" onChange={(_, v: When | null) => v && setWhen(v)} sx={{ mt: 1.5 }}>
        <ToggleButton value="now">Now</ToggleButton>
        <ToggleButton value="later">Later</ToggleButton>
      </ToggleButtonGroup>
      {when === 'later' && (
        <Box sx={{ mt: 1.5 }}>
          <TextField
            type="datetime-local" label="Date and time" size="small" value={laterValue}
            onChange={e => setLaterValue(e.target.value)}
            error={!!timeProblem}
            helperText={timeProblem ?? `Your time zone: ${localTimeZone()}. The entry is published as it's saved then.`}
            slotProps={{ inputLabel: { shrink: true } }}
          />
        </Box>
      )}
      {environments.loading && <Loading />}
      <ErrorText>{environments.error}</ErrorText>
      <List disablePadding sx={{ mt: 1.5 }}>
        {environments.data?.map(env => {
          const live = liveIn(env.uid);
          return (
            <ListItem key={env.uid} disableGutters sx={{ justifyContent: 'space-between', gap: 1.5, py: 0 }}>
              <CheckboxField label={env.name} checked={selected.includes(env.uid)} onChange={e => toggle(env.uid, e.target.checked)} />
              {live
                ? (
                  <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
                    <Chip size="small" color={live.version === version ? 'success' : 'warning'} label={`Live: version ${live.version}${live.version === version ? ' (current)' : ''}`} />
                    {live.locales && live.locales.length < locales.length && (
                      <Chip size="small" variant="outlined" label={live.locales.join(', ')} />
                    )}
                  </Stack>
                )
                : <Typography variant="caption" color="text.secondary">Not published</Typography>}
            </ListItem>
          );
        })}
      </List>

      {when === 'now' && multiLocale && (
        <Box sx={{ mt: 2 }}>
          <Typography variant="subtitle2" component="h3" sx={{ mb: 0.75 }}>Languages</Typography>
          <ToggleButtonGroup
            size="small"
            exclusive
            value={localeMode}
            aria-label="Languages to publish"
            onChange={(_, v: 'all' | 'selected' | null) => {
              if (!v) return;
              setLocaleMode(v);
              if (v === 'selected' && selectedLocales.length === 0) setSelectedLocales([defaultLocale]);
            }}
          >
            <ToggleButton value="all">All languages</ToggleButton>
            <ToggleButton value="selected">Selected languages</ToggleButton>
          </ToggleButtonGroup>
          {localeMode === 'selected' && (
            <List disablePadding dense sx={{ mt: 1 }}>
              {locales.map(l => (
                <ListItem key={l.code} disableGutters sx={{ py: 0 }}>
                  <CheckboxField
                    label={`${l.name} (${l.code})${l.code === defaultLocale ? ' — default' : ''}`}
                    checked={selectedLocales.includes(l.code)}
                    onChange={e => toggleLocale(l.code, e.target.checked)}
                  />
                </ListItem>
              ))}
            </List>
          )}
        </Box>
      )}

      {when === 'now' && checkingRefs && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>
          Checking referenced entries…
        </Typography>
      )}
      {when === 'now' && !checkingRefs && refItems.length > 0 && (
        <Box sx={{ mt: 2 }}>
          <Alert severity="warning" sx={{ mb: 1 }}>
            {refItems.length} referenced {refItems.length === 1 ? 'entry is' : 'entries are'} unpublished or outdated in the selected environment{selected.length > 1 ? 's' : ''}.
          </Alert>
          {publishableRefs.length > 1 && (
            <CheckboxField
              label={`Also publish all ${publishableRefs.length} eligible referenced entries`}
              checked={allPublishablePicked}
              onChange={e => setSelectedRefs(e.target.checked ? publishableRefs.map(i => i.id) : [])}
            />
          )}
          <List disablePadding dense aria-label="Referenced entries to publish">
            {refItems.map(item => {
              const eligible = (item.status === 'unpublished' || item.status === 'outdated') && item.canPublish && item.ready;
              return (
                <ListItem key={item.id} disableGutters divider sx={{ display: 'block', py: 0.75 }}>
                  <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
                    {eligible ? (
                      <CheckboxField
                        label={item.title || 'Untitled'}
                        checked={selectedRefs.includes(item.id)}
                        onChange={e => toggleRef(item.id, e.target.checked)}
                      />
                    ) : (
                      <Typography variant="body2" sx={{ fontWeight: 500 }}>
                        {item.status !== 'missing' ? (
                          <Link component={RouterLink} to={`/projects/${projectId}/entries/${item.id}`} underline="hover" onClick={close}>
                            {item.title || 'Untitled'}
                          </Link>
                        ) : item.title}
                      </Typography>
                    )}
                    <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
                      {item.contentType.title && <Chip size="small" variant="outlined" label={item.contentType.title} />}
                      {statusChip(item)}
                    </Stack>
                  </Stack>
                  {item.problem && (
                    <Typography variant="caption" color="error" sx={{ display: 'block', mt: 0.25 }}>
                      {item.problem}
                    </Typography>
                  )}
                </ListItem>
              );
            })}
          </List>
        </Box>
      )}

      {scheduled.length > 0 && (
        <Box sx={{ mt: 2 }}>
          <Typography variant="subtitle2" component="h3">Scheduled</Typography>
          <List disablePadding aria-label="Scheduled for this entry">
            {scheduled.map(s => (
              <ListItem key={s.id} disableGutters sx={{ justifyContent: 'space-between', gap: 1.5, py: 0.25 }}>
                <Typography variant="body2">
                  {scheduledActionLabel(s.action, s.environment)} · {formatWhen(s.at)}
                  <Typography component="span" variant="caption" color="text.secondary"> · by {s.scheduledBy.name ?? 'a former member'}</Typography>
                </Typography>
                {s.canCancel && (
                  <Button size="small" color="error" disabled={busy} onClick={() => void run(() => onCancelScheduled(s), false)}
                    aria-label={`Cancel: ${scheduledActionLabel(s.action, s.environment)}, ${formatWhen(s.at)}`}>
                    Cancel
                  </Button>
                )}
              </ListItem>
            ))}
          </List>
        </Box>
      )}
      <Box sx={{ mt: 1.5 }}><ErrorText>{error}</ErrorText></Box>
    </Dialog>
  );
}
