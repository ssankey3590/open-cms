import { useState, type SubmitEvent } from 'react';
import { ENVIRONMENT_UID_PATTERN, WEBHOOK_EVENTS, WEBHOOK_EVENT_LABELS, type WebhookEvent } from '@opencms/shared';
import Alert from '@mui/material/Alert';
import AlertTitle from '@mui/material/AlertTitle';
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
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import CloseIcon from '@mui/icons-material/Close';
import { Card, CheckboxField, Dialog, ErrorText, Loading, Muted } from '../../components/ui';
import type { DeliveryToken, Environment, ProjectAccess, Webhook, WebhookDelivery } from '../../types/api';
import { api, errorMessage } from '../../utils/api';
import { reloadAfterEnvironmentDeleted, webhookCaption } from '../../utils/delivery';
import { useApi } from '../../utils/useApi';
import { NotificationChannelsCard } from './NotificationChannelsCard';

// A command or secret shown in full, on its own line.
const codeBlock = { display: 'block', wordBreak: 'break-all', fontFamily: 'monospace', bgcolor: 'action.hover', color: 'text.primary', px: 1, py: 0.5, borderRadius: 1 } as const;
// A form below a card's list.
const formBelow = { flexWrap: 'wrap', alignItems: 'center', mt: 2, pt: 2, borderTop: 1, borderColor: 'divider' } as const;

// Headless delivery: environments, delivery tokens for the Delivery API, and webhooks.
export function DeliveryTab({ projectId, access }: { projectId: string; access: ProjectAccess }) {
  const can = (p: string) => access.permissions.includes(p as never);
  const environments = useApi<Environment[]>(`/projects/${projectId}/environments`);
  const tokens = useApi<DeliveryToken[]>(can('tokens.manage') ? `/projects/${projectId}/tokens` : null);
  const hooks = useApi<Webhook[]>(can('webhooks.manage') ? `/projects/${projectId}/webhooks` : null);
  const onDeleted = () => reloadAfterEnvironmentDeleted({
    environments,
    ...(can('tokens.manage') && { tokens }),
    ...(can('webhooks.manage') && { webhooks: hooks }),
  });
  return (
    <Stack spacing={3}>
      <EnvironmentsCard projectId={projectId} environments={environments} canManage={can('environments.manage')} onDeleted={onDeleted} />
      {can('tokens.manage') && <TokensCard projectId={projectId} environments={environments.data ?? []} tokens={tokens} />}
      {can('webhooks.manage') && <WebhooksCard projectId={projectId} environments={environments.data ?? []} hooks={hooks} />}
      {(can('webhooks.manage') || can('settings.manage')) && <NotificationChannelsCard projectId={projectId} />}
      {(can('entries.read') || can('content_types.manage') || can('global_fields.manage')) && <TypesCard projectId={projectId} />}
    </Stack>
  );
}

// TypeScript types for the Delivery API's responses, generated from the content model.
function TypesCard({ projectId }: { projectId: string }) {
  return (
    <Card title="TypeScript types">
      <Muted>
        Types for every content type’s entries, as the Delivery API returns them, for websites and apps written in
        TypeScript. Download them again whenever the content model changes, or fetch them in your build with a delivery token:
      </Muted>
      <Box component="code" sx={{ ...codeBlock, mt: 1, fontSize: 'caption.fontSize' }}>
        {`curl -H "Authorization: Bearer $OPENCMS_TOKEN" ${window.location.origin}/v1/delivery/types -o src/opencms.ts`}
      </Box>
      <Button variant="outlined" href={`/api/projects/${projectId}/types`} download sx={{ mt: 2 }}>
        Download types
      </Button>
    </Card>
  );
}

const when = (iso?: string) => (iso ? new Date(iso).toLocaleString() : '—');

function EnvironmentsCard({ projectId, environments, canManage, onDeleted }: { projectId: string; environments: ReturnType<typeof useApi<Environment[]>>; canManage: boolean; onDeleted: () => void }) {
  const [name, setName] = useState('');
  const [uid, setUid] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [editing, setEditing] = useState<{ uid: string; name: string; baseUrl: string } | null>(null);
  const [editError, setEditError] = useState('');
  const [error, setError] = useState('');
  const suggestedUid = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);

  async function create(e: SubmitEvent) {
    e.preventDefault();
    setError('');
    try {
      await api(`/projects/${projectId}/environments`, 'POST', { name, uid: uid || suggestedUid, ...(baseUrl.trim() && { baseUrl: baseUrl.trim() }) });
      setName('');
      setUid('');
      setBaseUrl('');
      environments.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function saveEdit(e: SubmitEvent) {
    e.preventDefault();
    if (!editing) return;
    setEditError('');
    try {
      await api(`/projects/${projectId}/environments/${editing.uid}`, 'PATCH', {
        name: editing.name,
        baseUrl: editing.baseUrl.trim() || null,
      });
      setEditing(null);
      environments.reload();
    } catch (err) {
      setEditError(errorMessage(err));
    }
  }

  async function remove(env: Environment) {
    const what = env.publishedCount ? `This unpublishes ${env.publishedCount} entr${env.publishedCount === 1 ? 'y' : 'ies'} from it and revokes its delivery tokens.` : 'Its delivery tokens are revoked.';
    if (!confirm(`Delete the ${env.name} environment? ${what}`)) return;
    try {
      await api(`/projects/${projectId}/environments/${env.uid}`, 'DELETE');
      onDeleted();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Card title="Environments">
      <Muted>Entries are published to environments. Add a Site URL to enable “Open on site” links and live Frontend preview in the entry editor.</Muted>
      {environments.loading && <Loading />}
      <ErrorText>{environments.error}</ErrorText>
      <List disablePadding sx={{ mt: 1 }}>
        {environments.data?.map(env => (
          <ListItem key={env.uid} divider disableGutters sx={{ justifyContent: 'space-between', gap: 2 }}>
            <Box sx={{ minWidth: 0 }}>
              <Box>
                <Typography component="span" sx={{ fontWeight: 500 }}>{env.name}</Typography>
                <Typography component="code" variant="caption" color="text.secondary" sx={{ ml: 1, fontFamily: 'monospace' }}>{env.uid}</Typography>
              </Box>
              {env.baseUrl && (
                <Typography variant="caption" color="text.secondary" component="p" sx={{ wordBreak: 'break-all' }}>
                  {env.baseUrl}
                </Typography>
              )}
            </Box>
            <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', flexShrink: 0 }}>
              <Typography variant="body2" color="text.secondary">{env.publishedCount} published</Typography>
              {canManage && (
                <>
                  <Button size="small" variant="outlined" onClick={() => { setEditError(''); setEditing({ uid: env.uid, name: env.name, baseUrl: env.baseUrl ?? '' }); }}>
                    Edit
                  </Button>
                  <IconButton size="small" color="error" aria-label={`Delete environment ${env.name}`} title={`Delete environment ${env.name}`} onClick={() => void remove(env)}>
                    <CloseIcon fontSize="small" />
                  </IconButton>
                </>
              )}
            </Stack>
          </ListItem>
        ))}
      </List>
      {canManage && (
        <Stack component="form" onSubmit={e => void create(e)} direction="row" spacing={2} useFlexGap sx={formBelow}>
          <TextField label="New environment" value={name} onChange={e => setName(e.target.value)} placeholder="Name, e.g. QA" required />
          <TextField label="uid (in URLs)" value={uid} onChange={e => setUid(e.target.value)} placeholder={suggestedUid || 'qa'}
            slotProps={{ htmlInput: { pattern: ENVIRONMENT_UID_PATTERN.source } }} />
          <TextField type="url" label="Site URL (optional)" value={baseUrl} onChange={e => setBaseUrl(e.target.value)} placeholder="https://staging.example.com" sx={{ minWidth: 240 }} />
          <Button type="submit" variant="contained" disabled={!name.trim()}>Add</Button>
          <ErrorText>{error}</ErrorText>
        </Stack>
      )}
      <Dialog
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing ? `Edit ${editing.uid}` : ''}
        actions={
          <>
            <Button variant="outlined" onClick={() => setEditing(null)}>Cancel</Button>
            <Button type="submit" form="edit-environment-form" variant="contained" disabled={!editing?.name.trim()}>Save</Button>
          </>
        }
      >
        {editing && (
          <Stack id="edit-environment-form" component="form" onSubmit={e => void saveEdit(e)} spacing={2} sx={{ pt: 1 }}>
            <TextField label="Name" value={editing.name} onChange={e => setEditing({ ...editing, name: e.target.value })} required fullWidth />
            <TextField type="url" label="Site URL (optional)" value={editing.baseUrl} onChange={e => setEditing({ ...editing, baseUrl: e.target.value })} placeholder="https://staging.example.com" helperText="Leave blank to remove the Site URL." fullWidth />
            <ErrorText>{editError}</ErrorText>
          </Stack>
        )}
      </Dialog>
    </Card>
  );
}

function TokensCard({ projectId, environments, tokens }: { projectId: string; environments: Environment[]; tokens: ReturnType<typeof useApi<DeliveryToken[]>> }) {
  const [name, setName] = useState('');
  const [environment, setEnvironment] = useState('');
  const [tokenKind, setTokenKind] = useState<'delivery' | 'preview'>('delivery');
  const [expiresAt, setExpiresAt] = useState('');
  const [created, setCreated] = useState<DeliveryToken | null>(null);
  const [error, setError] = useState('');
  const env = environment || environments.at(-1)?.uid || '';

  async function create(e: SubmitEvent) {
    e.preventDefault();
    setError('');
    try {
      setCreated(await api<DeliveryToken>(`/projects/${projectId}/tokens`, 'POST', {
        name,
        environment: env,
        ...(tokenKind === 'preview' && { preview: true }),
        ...(expiresAt && { expiresAt: new Date(`${expiresAt}T23:59:59`).toISOString() }),
      }));
      setName('');
      setExpiresAt('');
      tokens.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function revoke(t: DeliveryToken) {
    if (!confirm(`Revoke "${t.name}"? Apps using it stop getting content immediately.`)) return;
    try {
      await api(`/projects/${projectId}/tokens/${t.id}`, 'DELETE');
      tokens.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Card title="Delivery & preview tokens">
      <Muted>
        Delivery tokens (<code>gdt_…</code>) read published content at <code>/v1/delivery</code>. Preview tokens (<code>gpt_…</code>) read live unpublished drafts at <code>/v1/preview</code> (REST and GraphQL).
      </Muted>
      {created?.token && (
        <Alert severity="warning" role="status" sx={{ mt: 2 }}>
          <AlertTitle>Copy the {created.preview ? 'preview' : 'delivery'} token for “{created.name}” now. It won’t be shown again.</AlertTitle>
          <Box component="code" aria-label="New delivery token" sx={{ ...codeBlock, bgcolor: 'background.paper' }}>{created.token}</Box>
          <Typography variant="body2" sx={{ mt: 1 }}>Try it:</Typography>
          <Box component="code" sx={{ ...codeBlock, bgcolor: 'background.paper', mt: 0.5, fontSize: 'caption.fontSize' }}>
            {`curl -H "Authorization: Bearer ${created.token}" ${window.location.origin}/v1/${created.preview ? 'preview' : 'delivery'}/content-types`}
          </Box>
          <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
            <Button type="button" variant="outlined" color="inherit" onClick={() => void navigator.clipboard?.writeText(created.token!)}>Copy token</Button>
            <Button type="button" variant="outlined" color="inherit" onClick={() => setCreated(null)}>Done</Button>
          </Stack>
        </Alert>
      )}
      {tokens.loading && <Loading />}
      <ErrorText>{tokens.error}</ErrorText>
      {tokens.data?.length === 0 && <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>No tokens yet.</Typography>}
      <List disablePadding sx={{ mt: 1 }}>
        {tokens.data?.map(t => (
          <ListItem key={t.id} divider disableGutters sx={{ justifyContent: 'space-between', gap: 2 }}>
            <Box>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                <Typography component="span" variant="body2" sx={{ fontWeight: 500 }}>{t.name}</Typography>
                <Chip size="small" label={t.environment} />
                {t.preview && <Chip size="small" color="info" label="Preview (drafts)" />}
                <Typography component="code" variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>{t.display}</Typography>
              </Stack>
              <Typography variant="caption" color="text.secondary" component="p">
                Created {when(t.createdAt)}{t.createdBy.name && ` by ${t.createdBy.name}`} · last used {when(t.lastUsedAt)}{t.expiresAt && ` · expires ${when(t.expiresAt)}`}
              </Typography>
            </Box>
            <Button variant="outlined" color="error" onClick={() => void revoke(t)}>Revoke</Button>
          </ListItem>
        ))}
      </List>
      <Stack component="form" onSubmit={e => void create(e)} direction="row" spacing={2} useFlexGap sx={formBelow}>
        <TextField label="Token name" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Public website" required />
        <TextField select label="Token type" value={tokenKind} onChange={e => setTokenKind(e.target.value as 'delivery' | 'preview')} sx={{ minWidth: 180 }}>
          <MenuItem value="delivery">Delivery (published)</MenuItem>
          <MenuItem value="preview">Preview (drafts)</MenuItem>
        </TextField>
        <TextField select label="Environment" value={env} onChange={e => setEnvironment(e.target.value)} sx={{ minWidth: 160 }}>
          {environments.map(e => <MenuItem key={e.uid} value={e.uid}>{e.name}</MenuItem>)}
        </TextField>
        <TextField type="date" label="Expires (optional)" value={expiresAt} onChange={e => setExpiresAt(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
        <Button type="submit" variant="contained" disabled={!name.trim() || !env}>Create token</Button>
        <ErrorText>{error}</ErrorText>
      </Stack>
    </Card>
  );
}

function WebhooksCard({ projectId, environments, hooks }: { projectId: string; environments: Environment[]; hooks: ReturnType<typeof useApi<Webhook[]>> }) {
  const [secret, setSecret] = useState<{ name: string; secret: string } | null>(null);
  const [error, setError] = useState('');
  const base = `/projects/${projectId}/webhooks`;

  async function act(fn: () => Promise<unknown>) {
    setError('');
    try {
      await fn();
      hooks.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Card title="Webhooks">
      <Muted>OpenCMS POSTs a signed JSON message to these URLs when the chosen events happen. Verify the X-Open-Signature header with the webhook’s secret.</Muted>
      {secret && (
        <Alert severity="warning" role="status" sx={{ mt: 2 }}>
          <AlertTitle>The signing secret for “{secret.name}”. Copy it now; it won’t be shown again.</AlertTitle>
          <Box component="code" aria-label="Webhook secret" sx={{ ...codeBlock, bgcolor: 'background.paper' }}>{secret.secret}</Box>
          <Button type="button" variant="outlined" color="inherit" sx={{ mt: 1 }} onClick={() => setSecret(null)}>Done</Button>
        </Alert>
      )}
      <ErrorText>{error || hooks.error}</ErrorText>
      {hooks.loading && <Loading />}
      {hooks.data?.length === 0 && <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>No webhooks yet.</Typography>}
      <List disablePadding sx={{ mt: 1 }}>
        {hooks.data?.map(h => (
          <WebhookRow
            key={h.id}
            hook={h}
            base={base}
            onToggle={() => act(() => api(`${base}/${h.id}`, 'PUT', { ...h, enabled: !h.enabled }))}
            onTest={() => act(() => api(`${base}/${h.id}/test`, 'POST'))}
            onRotate={() => act(async () => {
              if (!confirm(`Rotate the secret of "${h.name}"? The old one stops working at once.`)) return;
              setSecret({ name: h.name, secret: (await api<{ secret: string }>(`${base}/${h.id}/rotate-secret`, 'POST')).secret });
            })}
            onDelete={() => act(async () => {
              if (confirm(`Delete the webhook "${h.name}"?`)) await api(`${base}/${h.id}`, 'DELETE');
            })}
          />
        ))}
      </List>
      <NewWebhook environments={environments} onCreate={async body => {
        const created = await api<Webhook>(base, 'POST', body);
        setSecret({ name: created.name, secret: created.secret! });
        hooks.reload();
      }} />
    </Card>
  );
}

function WebhookRow({ hook, base, onToggle, onTest, onRotate, onDelete }: {
  hook: Webhook;
  base: string;
  onToggle: () => void;
  onTest: () => void;
  onRotate: () => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const deliveries = useApi<WebhookDelivery[]>(open ? `${base}/${hook.id}/deliveries` : null);
  const color = { succeeded: 'success', failed: 'warning', pending: 'default' } as const;
  return (
    <ListItem divider disableGutters sx={{ display: 'block', py: 1.5 }}>
      <Stack direction="row" spacing={2} sx={{ alignItems: 'flex-start', justifyContent: 'space-between' }}>
        <Box sx={{ minWidth: 0 }}>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <Typography component="span" sx={{ fontWeight: 500 }}>{hook.name}</Typography>
            {!hook.enabled && <Chip size="small" color="warning" label="Disabled" />}
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ wordBreak: 'break-all' }}>{hook.url}</Typography>
          <Typography variant="caption" color="text.secondary" component="p">
            {webhookCaption(hook)}
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', flexShrink: 0, alignItems: 'center' }}>
          <Button variant="outlined" onClick={onTest}>Send test</Button>
          <Button variant="outlined" onClick={() => setOpen(o => !o)}>{open ? 'Hide deliveries' : 'Deliveries'}</Button>
          <Button variant="outlined" onClick={onToggle}>{hook.enabled ? 'Disable' : 'Enable'}</Button>
          <Button variant="outlined" onClick={onRotate}>Rotate secret</Button>
          <IconButton size="small" color="error" aria-label={`Delete webhook ${hook.name}`} title={`Delete webhook ${hook.name}`} onClick={onDelete}>
            <CloseIcon fontSize="small" />
          </IconButton>
        </Stack>
      </Stack>
      {open && (
        <Paper variant="outlined" sx={{ mt: 1, p: 1 }}>
          <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}><Button variant="outlined" size="small" onClick={deliveries.reload}>Refresh</Button></Box>
          {deliveries.data?.length === 0 && <Muted>Nothing sent yet.</Muted>}
          <List dense disablePadding>
            {deliveries.data?.map(d => (
              <ListItem key={d.id} divider disableGutters sx={{ justifyContent: 'space-between', gap: 1.5 }}>
                <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                  <Chip size="small" color={color[d.status]} label={d.status} />
                  <Typography component="code" variant="caption" sx={{ fontFamily: 'monospace' }}>{d.event}</Typography>
                  {d.responseStatus && <Typography component="span" variant="caption">HTTP {d.responseStatus}</Typography>}
                  {d.error && <Typography component="span" variant="caption" color="error">{d.error}</Typography>}
                </Stack>
                <Typography component="span" variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>
                  {d.attempts} attempt{d.attempts === 1 ? '' : 's'} · {when(d.lastAttemptAt ?? d.createdAt)}
                </Typography>
              </ListItem>
            ))}
          </List>
        </Paper>
      )}
    </ListItem>
  );
}

function NewWebhook({ environments, onCreate }: {
  environments: Environment[];
  onCreate: (body: { name: string; url: string; events: WebhookEvent[]; environments: string[] }) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState<WebhookEvent[]>(['entry.published', 'entry.unpublished']);
  const [envs, setEnvs] = useState<string[]>([]);
  const [error, setError] = useState('');
  const toggle = <T,>(list: T[], set: (l: T[]) => void, v: T, on: boolean) => set(on ? [...list, v] : list.filter(x => x !== v));

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    setError('');
    try {
      await onCreate({ name, url, events, environments: envs });
      setName('');
      setUrl('');
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Stack component="form" onSubmit={e => void submit(e)} spacing={2} sx={{ mt: 2, pt: 2, borderTop: 1, borderColor: 'divider' }}>
      <Typography variant="subtitle2" component="p">New webhook</Typography>
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
        <TextField label="Webhook name" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Rebuild website" required />
        <TextField type="url" label="URL" value={url} onChange={e => setUrl(e.target.value)} placeholder="https://example.com/hooks/opencms" required />
      </Box>
      <FormControl component="fieldset">
        <FormLabel component="legend" sx={{ typography: 'subtitle2' }}>Events</FormLabel>
        <FormGroup>
          {WEBHOOK_EVENTS.map(ev => (
            <CheckboxField key={ev} label={WEBHOOK_EVENT_LABELS[ev]} checked={events.includes(ev)} onChange={e => toggle(events, setEvents, ev, e.target.checked)} />
          ))}
        </FormGroup>
      </FormControl>
      <FormControl component="fieldset">
        <FormLabel component="legend" sx={{ typography: 'subtitle2' }}>Only for these environments (none ticked: all)</FormLabel>
        <FormGroup row>
          {environments.map(env => (
            <CheckboxField key={env.uid} label={env.name} checked={envs.includes(env.uid)} onChange={e => toggle(envs, setEnvs, env.uid, e.target.checked)} />
          ))}
        </FormGroup>
      </FormControl>
      <Stack direction="row" spacing={2} sx={{ alignItems: 'center' }}>
        <Button type="submit" variant="contained" disabled={!name.trim() || !url.trim() || events.length === 0}>Add webhook</Button>
        <ErrorText>{error}</ErrorText>
      </Stack>
    </Stack>
  );
}
