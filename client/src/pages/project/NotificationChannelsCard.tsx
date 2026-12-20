import { useState, type SubmitEvent } from 'react';
import {
  NOTIFICATION_CHANNEL_LABELS,
  NOTIFICATION_CHANNEL_TYPES,
  OUTBOUND_EVENT_LABELS,
  OUTBOUND_NOTIFICATION_EVENTS,
  type NotificationChannelType,
  type OutboundNotificationEvent,
} from '@opencms/shared';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import FormControl from '@mui/material/FormControl';
import FormGroup from '@mui/material/FormGroup';
import FormLabel from '@mui/material/FormLabel';
import IconButton from '@mui/material/IconButton';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import CloseIcon from '@mui/icons-material/Close';
import { Card, CheckboxField, ErrorText, Loading, Muted } from '../../components/ui';
import type { NotificationChannel } from '../../types/api';
import { api, errorMessage } from '../../utils/api';
import { useApi } from '../../utils/useApi';

export function NotificationChannelsCard({ projectId }: { projectId: string }) {
  const channels = useApi<NotificationChannel[]>(`/projects/${projectId}/notification-channels`);
  const [name, setName] = useState('');
  const [type, setType] = useState<NotificationChannelType>('slack');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [events, setEvents] = useState<OutboundNotificationEvent[]>(['review_requested', 'entry.published']);
  const [error, setError] = useState('');
  const [testResult, setTestResult] = useState<{ id: string; ok: boolean; message: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const toggleEvent = (ev: OutboundNotificationEvent, on: boolean) => {
    setEvents(prev => (on ? [...new Set([...prev, ev])] : prev.filter(e => e !== ev)));
  };

  async function create(e: SubmitEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await api(`/projects/${projectId}/notification-channels`, 'POST', { name, type, webhookUrl, events });
      setName('');
      setWebhookUrl('');
      channels.reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function toggleEnabled(ch: NotificationChannel) {
    setError('');
    try {
      await api(`/projects/${projectId}/notification-channels/${ch.id}`, 'PATCH', { enabled: !ch.enabled });
      channels.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function sendTest(ch: NotificationChannel) {
    setError('');
    setTestResult(null);
    try {
      const res = await api<{ ok: boolean; status?: number; error?: string }>(`/projects/${projectId}/notification-channels/${ch.id}/test`, 'POST');
      setTestResult({
        id: ch.id,
        ok: res.ok,
        message: res.ok ? `Test delivered to “${ch.name}” (HTTP ${res.status ?? 200}).` : `Test failed: ${res.error ?? `HTTP ${res.status}`}`,
      });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function remove(ch: NotificationChannel) {
    if (!confirm(`Delete notification channel “${ch.name}”?`)) return;
    setError('');
    try {
      await api(`/projects/${projectId}/notification-channels/${ch.id}`, 'DELETE');
      channels.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Card title="Outbound notification channels">
      <Muted>Send workflow and publishing notifications to Slack or Microsoft Teams via incoming webhooks.</Muted>
      {channels.loading && <Loading />}
      <ErrorText>{channels.error}</ErrorText>
      {testResult && (
        <Alert severity={testResult.ok ? 'success' : 'error'} sx={{ mt: 2 }} onClose={() => setTestResult(null)}>
          {testResult.message}
        </Alert>
      )}
      {channels.data?.length === 0 && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>No notification channels configured yet.</Typography>
      )}
      <List disablePadding sx={{ mt: 1 }}>
        {channels.data?.map(ch => (
          <ListItem key={ch.id} divider disableGutters sx={{ justifyContent: 'space-between', gap: 2 }}>
            <Box sx={{ minWidth: 0 }}>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                <Typography component="span" variant="body2" sx={{ fontWeight: 500 }}>{ch.name}</Typography>
                <Chip size="small" label={NOTIFICATION_CHANNEL_LABELS[ch.type]} />
                {!ch.enabled && <Chip size="small" label="Paused" />}
              </Stack>
              <Typography variant="caption" color="text.secondary" component="p" sx={{ wordBreak: 'break-all' }}>
                {ch.webhookUrl}
              </Typography>
              <Typography variant="caption" color="text.secondary" component="p">
                Events: {ch.events.map(e => OUTBOUND_EVENT_LABELS[e] ?? e).join(', ')}
              </Typography>
            </Box>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexShrink: 0 }}>
              <Button size="small" variant="outlined" onClick={() => void sendTest(ch)}>Test</Button>
              <Button size="small" variant="outlined" onClick={() => void toggleEnabled(ch)}>
                {ch.enabled ? 'Pause' : 'Resume'}
              </Button>
              <IconButton size="small" color="error" aria-label={`Delete channel ${ch.name}`} title="Delete" onClick={() => void remove(ch)}>
                <CloseIcon fontSize="small" />
              </IconButton>
            </Stack>
          </ListItem>
        ))}
      </List>
      <Stack component="form" onSubmit={e => void create(e)} spacing={2} sx={{ mt: 2, pt: 2, borderTop: 1, borderColor: 'divider' }}>
        <Stack direction="row" spacing={2} useFlexGap sx={{ flexWrap: 'wrap' }}>
          <TextField label="Channel name" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Editorial Slack" required />
          <TextField select label="Platform" value={type} onChange={e => setType(e.target.value as NotificationChannelType)} sx={{ minWidth: 160 }}>
            {NOTIFICATION_CHANNEL_TYPES.map(t => (
              <MenuItem key={t} value={t}>{NOTIFICATION_CHANNEL_LABELS[t]}</MenuItem>
            ))}
          </TextField>
          <TextField
            label="Incoming webhook URL"
            type="url"
            value={webhookUrl}
            onChange={e => setWebhookUrl(e.target.value)}
            placeholder="https://hooks.slack.com/services/…"
            required
            sx={{ flex: 1, minWidth: 260 }}
          />
        </Stack>
        <FormControl component="fieldset">
          <FormLabel component="legend" sx={{ typography: 'body2', fontWeight: 500, mb: 0.5 }}>Notify on events</FormLabel>
          <FormGroup row>
            {OUTBOUND_NOTIFICATION_EVENTS.map(ev => (
              <CheckboxField
                key={ev}
                label={OUTBOUND_EVENT_LABELS[ev]}
                checked={events.includes(ev)}
                onChange={e => toggleEvent(ev, e.target.checked)}
              />
            ))}
          </FormGroup>
        </FormControl>
        <Box>
          <Button type="submit" variant="contained" disabled={busy || !name.trim() || !webhookUrl.trim() || events.length === 0}>
            Add channel
          </Button>
        </Box>
        <ErrorText>{error}</ErrorText>
      </Stack>
    </Card>
  );
}
