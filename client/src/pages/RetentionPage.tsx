import { useState } from 'react';
import {
  RETENTION_DESCRIPTIONS, RETENTION_KINDS, RETENTION_LABELS, RETENTION_LIMITS, retentionProblem,
  type RetentionKind, type RetentionSettings,
} from '@opencms/shared';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { AppShell } from '../components/AppShell';
import { Card, CheckboxField, ErrorText, Loading, Muted } from '../components/ui';
import { api, errorMessage } from '../utils/api';
import { useApi } from '../utils/useApi';

interface RetentionOverview {
  settings: RetentionSettings;
  defaults: RetentionSettings;
  historyKeptVersions: number;
  lastRun: { at: string; removed: Record<RetentionKind, number> } | null;
}

type Draft = Record<RetentionKind, { forever: boolean; days: string }>;

const draftOf = (s: RetentionSettings): Draft =>
  Object.fromEntries(RETENTION_KINDS.map(k => [k, { forever: s[k] === null, days: s[k] === null ? '' : String(s[k]) }])) as Draft;

const settingsOf = (d: Draft) =>
  Object.fromEntries(RETENTION_KINDS.map(k => [k, d[k].forever ? null : Number(d[k].days.trim() || NaN)]));

const period = (days: number | null) => (days === null ? 'forever' : `${days} day${days === 1 ? '' : 's'}`);

// Org admins: how long the daily clean-up keeps each kind of record (services/retention.ts).
export function RetentionPage() {
  const overview = useApi<RetentionOverview>('/settings/retention');
  // The form: the saved settings until changed here.
  const [edited, setEdited] = useState<Draft | null>(null);
  const draft = edited ?? (overview.data ? draftOf(overview.data.settings) : null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  function change(kind: RetentionKind, value: Partial<Draft[RetentionKind]>) {
    setSaved(false);
    if (draft) setEdited({ ...draft, [kind]: { ...draft[kind], ...value } });
  }

  async function save() {
    if (!draft) return;
    const settings = settingsOf(draft);
    const problem = retentionProblem(settings);
    setError(problem ?? '');
    if (problem) return;
    setSaving(true);
    try {
      overview.setData(await api<RetentionOverview>('/settings/retention', 'PUT', settings));
      setEdited(null);
      setSaved(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const lastRun = overview.data?.lastRun;
  return (
    <AppShell breadcrumbs={[{ label: 'Teams', to: '/' }]}>
      <Typography variant="h4" component="h1" sx={{ mb: 3 }}>Data retention</Typography>
      {overview.error && <ErrorText>{overview.error}</ErrorText>}
      {!draft || !overview.data ? <Loading /> : (
        <Stack spacing={3}>
          <Card title="How long records are kept">
            <Muted>
              A clean-up runs once a day and deletes records older than their period. Periods are whole days
              from {RETENTION_LIMITS.minDays} to {RETENTION_LIMITS.maxDays}.
            </Muted>
            <Stack spacing={2.5} sx={{ mt: 2 }}>
              {RETENTION_KINDS.map(kind => (
                <Box key={kind} sx={{ display: 'flex', gap: 2, alignItems: 'center', flexWrap: 'wrap' }}>
                  <Box sx={{ flex: '1 1 18rem' }}>
                    <Typography variant="subtitle2" component="h3">{RETENTION_LABELS[kind]}</Typography>
                    <Muted>{RETENTION_DESCRIPTIONS[kind]} Default: {period(overview.data!.defaults[kind])}.</Muted>
                  </Box>
                  <TextField
                    size="small"
                    type="number"
                    label="Days"
                    value={draft[kind].days}
                    disabled={draft[kind].forever}
                    onChange={e => change(kind, { days: e.target.value })}
                    slotProps={{ htmlInput: { min: RETENTION_LIMITS.minDays, max: RETENTION_LIMITS.maxDays, 'aria-label': `${RETENTION_LABELS[kind]}: days kept` } }}
                    sx={{ width: '7rem' }}
                  />
                  <CheckboxField
                    label="Keep forever"
                    inputLabel={`Keep ${RETENTION_LABELS[kind].toLowerCase()} forever`}
                    checked={draft[kind].forever}
                    onChange={e => change(kind, { forever: e.target.checked, days: e.target.checked ? '' : draft[kind].days || String(overview.data!.defaults[kind] ?? 365) })}
                  />
                </Box>
              ))}
            </Stack>
            <Stack direction="row" spacing={2} sx={{ mt: 3, alignItems: 'center' }}>
              <Button variant="contained" onClick={() => void save()} disabled={saving}>Save</Button>
              {saved && <Typography role="status" variant="body2" color="success.main">Saved.</Typography>}
            </Stack>
            <Box sx={{ mt: 1 }}><ErrorText>{error}</ErrorText></Box>
          </Card>
          <Card title="Last clean-up">
            {lastRun ? (
              <>
                <Muted>Ran {new Date(lastRun.at).toLocaleString()}.</Muted>
                <Box component="ul" sx={{ m: 0, mt: 1, pl: 3 }}>
                  {RETENTION_KINDS.map(k => (
                    <Typography component="li" variant="body2" key={k}>{RETENTION_LABELS[k]}: {lastRun.removed[k]} removed</Typography>
                  ))}
                </Box>
              </>
            ) : <Muted>The clean-up hasn’t run yet. It runs once a day.</Muted>}
          </Card>
        </Stack>
      )}
    </AppShell>
  );
}
