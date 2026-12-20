import { useState, type SubmitEvent } from 'react';
import {
  ORG_ROLES,
  SSO_DEFAULT_SCOPES,
  SSO_PRESET_LABELS,
  SSO_PRESETS,
  TEAM_ROLES,
  type OrgRole,
  type SsoGroupMapping,
  type SsoPreset,
  type TeamRole,
} from '@opencms/shared';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { AppShell } from '../components/AppShell';
import { Card, CheckboxField, Dialog, ErrorText, Loading, Muted } from '../components/ui';
import type { SsoProvider, Team } from '../types/api';
import { api, errorMessage } from '../utils/api';
import { useApi } from '../utils/useApi';
import { useSubmitting } from '../utils/useSubmitting';

interface FormState {
  name: string;
  slug: string;
  preset: SsoPreset;
  issuer: string;
  clientId: string;
  clientSecret: string;
  scopes: string;
  enabled: boolean;
  autoProvision: boolean;
  defaultOrgRole: OrgRole;
  groupClaim: string;
  groupTeamMap: SsoGroupMapping[];
}

const EMPTY_FORM: FormState = {
  name: '',
  slug: '',
  preset: 'entra',
  issuer: '',
  clientId: '',
  clientSecret: '',
  scopes: SSO_DEFAULT_SCOPES,
  enabled: true,
  autoProvision: false,
  defaultOrgRole: 'member',
  groupClaim: 'groups',
  groupTeamMap: [],
};

const TEAM_ROLE_LABELS: Record<TeamRole, string> = {
  member: 'Member',
  team_admin: 'Team admin',
  team_owner: 'Team owner',
};

export function SsoSettingsPage() {
  const providers = useApi<SsoProvider[]>('/settings/sso');
  const teams = useApi<Team[]>('/teams');
  const [editing, setEditing] = useState<SsoProvider | 'new' | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [error, setError] = useState('');
  const [busy, submit] = useSubmitting();

  function openNew() {
    setError('');
    setForm(EMPTY_FORM);
    setEditing('new');
  }

  function openEdit(p: SsoProvider) {
    setError('');
    setForm({
      name: p.name,
      slug: p.slug,
      preset: p.preset,
      issuer: p.issuer,
      clientId: p.clientId,
      clientSecret: '',
      scopes: p.scopes,
      enabled: p.enabled,
      autoProvision: p.autoProvision,
      defaultOrgRole: p.defaultOrgRole,
      groupClaim: p.groupClaim,
      groupTeamMap: p.groupTeamMap,
    });
    setEditing(p);
  }

  async function save(e: SubmitEvent) {
    e.preventDefault();
    if (!editing) return;
    await submit(async () => {
      setError('');
      try {
        const payload = {
          name: form.name,
          slug: form.slug,
          preset: form.preset,
          issuer: form.issuer,
          clientId: form.clientId,
          ...(form.clientSecret ? { clientSecret: form.clientSecret } : {}),
          scopes: form.scopes,
          enabled: form.enabled,
          autoProvision: form.autoProvision,
          defaultOrgRole: form.defaultOrgRole,
          groupClaim: form.groupClaim,
          groupTeamMap: form.groupTeamMap.filter(m => m.group.trim() && m.teamId),
        };
        if (editing === 'new') {
          await api('/settings/sso', 'POST', payload);
        } else {
          await api(`/settings/sso/${editing.id}`, 'PUT', payload);
        }
        setEditing(null);
        providers.reload();
      } catch (err) {
        setError(errorMessage(err));
      }
    });
  }

  async function remove(p: SsoProvider) {
    if (!confirm(`Delete SSO provider "${p.name}"? Users will no longer be able to sign in with it.`)) return;
    setError('');
    try {
      await api(`/settings/sso/${p.id}`, 'DELETE');
      providers.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function addMapping() {
    const firstTeamId = teams.data?.[0]?.id ?? '';
    setForm(f => ({ ...f, groupTeamMap: [...f.groupTeamMap, { group: '', teamId: firstTeamId, teamRole: 'member' }] }));
  }

  function updateMapping(index: number, patch: Partial<SsoGroupMapping>) {
    setForm(f => ({
      ...f,
      groupTeamMap: f.groupTeamMap.map((m, i) => (i === index ? { ...m, ...patch } : m)),
    }));
  }

  function removeMapping(index: number) {
    setForm(f => ({ ...f, groupTeamMap: f.groupTeamMap.filter((_, i) => i !== index) }));
  }

  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  return (
    <AppShell>
      <Stack direction="row" spacing={2} sx={{ alignItems: 'center', justifyContent: 'space-between', mb: 3 }}>
        <Typography variant="h4" component="h1">Single sign-on (SSO)</Typography>
        <Button variant="contained" onClick={openNew}>Add SSO provider</Button>
      </Stack>

      <Card title="OIDC identity providers">
        <Muted>Configure Microsoft Entra ID, Okta, Google, or any OpenID Connect provider. Enabled providers appear on the sign-in screen.</Muted>
        {providers.loading && <Loading />}
        <ErrorText>{providers.error || error}</ErrorText>
        {providers.data && providers.data.length === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>No SSO providers configured yet.</Typography>
        )}
        {providers.data && providers.data.length > 0 && (
          <Table sx={{ mt: 2 }}>
            <TableHead>
              <TableRow>
                <TableCell sx={{ px: 0 }}>Provider</TableCell>
                <TableCell>Callback URL</TableCell>
                <TableCell>Status</TableCell>
                <TableCell align="right" sx={{ px: 0 }}>Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {providers.data.map(p => (
                <TableRow key={p.id}>
                  <TableCell sx={{ px: 0 }}>
                    <Typography variant="body2" sx={{ fontWeight: 500 }}>{p.name}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      {SSO_PRESET_LABELS[p.preset]} · {p.issuer}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="caption" sx={{ fontFamily: 'monospace' }}>
                      {origin}/api/auth/sso/{p.slug}/callback
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Stack direction="row" spacing={1}>
                      <Chip size="small" color={p.enabled ? 'success' : 'default'} label={p.enabled ? 'Enabled' : 'Disabled'} />
                      {p.autoProvision && <Chip size="small" variant="outlined" label="Auto-provision" />}
                    </Stack>
                  </TableCell>
                  <TableCell align="right" sx={{ px: 0 }}>
                    <Stack direction="row" spacing={1} sx={{ justifyContent: 'flex-end' }}>
                      <Button size="small" variant="outlined" onClick={() => openEdit(p)}>Edit</Button>
                      <Button size="small" variant="outlined" color="error" onClick={() => void remove(p)}>Delete</Button>
                    </Stack>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>

      {editing && (
        <Dialog
          open
          maxWidth="md"
          title={editing === 'new' ? 'Add SSO provider' : `Edit ${editing.name}`}
          onClose={() => setEditing(null)}
          actions={(
            <>
              <Button type="button" onClick={() => setEditing(null)}>Cancel</Button>
              <Button type="submit" form="sso-provider-form" variant="contained" disabled={busy}>Save provider</Button>
            </>
          )}
        >
          <Stack id="sso-provider-form" component="form" onSubmit={save} spacing={2} sx={{ pt: 1 }}>
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
              <TextField label="Display name" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} required />
              <TextField label="Slug" value={form.slug} onChange={e => setForm(f => ({ ...f, slug: e.target.value.toLowerCase() }))} required helperText="Used in the callback URL" />
              <TextField select label="Provider type" value={form.preset} onChange={e => setForm(f => ({ ...f, preset: e.target.value as SsoPreset }))}>
                {SSO_PRESETS.map(pr => <MenuItem key={pr} value={pr}>{SSO_PRESET_LABELS[pr]}</MenuItem>)}
              </TextField>
              <TextField label="Scopes" value={form.scopes} onChange={e => setForm(f => ({ ...f, scopes: e.target.value }))} required />
            </Box>
            <TextField label="Issuer URL" value={form.issuer} onChange={e => setForm(f => ({ ...f, issuer: e.target.value }))} required placeholder="https://login.microsoftonline.com/<tenant>/v2.0" />
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
              <TextField label="Client ID" value={form.clientId} onChange={e => setForm(f => ({ ...f, clientId: e.target.value }))} required />
              <TextField
                label="Client secret"
                type="password"
                value={form.clientSecret}
                onChange={e => setForm(f => ({ ...f, clientSecret: e.target.value }))}
                placeholder={editing !== 'new' && editing.hasClientSecret ? 'Leave blank to keep existing secret' : ''}
              />
            </Box>
            <Stack direction="row" spacing={2}>
              <CheckboxField label="Enabled" checked={form.enabled} onChange={e => setForm(f => ({ ...f, enabled: e.target.checked }))} />
              <CheckboxField label="Auto-provision new users" checked={form.autoProvision} onChange={e => setForm(f => ({ ...f, autoProvision: e.target.checked }))} />
            </Stack>
            {form.autoProvision && (
              <TextField select label="Default org role for new users" value={form.defaultOrgRole} onChange={e => setForm(f => ({ ...f, defaultOrgRole: e.target.value as OrgRole }))}>
                {ORG_ROLES.map(r => <MenuItem key={r} value={r}>{r === 'org_admin' ? 'Org admin' : 'Member'}</MenuItem>)}
              </TextField>
            )}
            <TextField label="Directory group claim" value={form.groupClaim} onChange={e => setForm(f => ({ ...f, groupClaim: e.target.value }))} helperText="Optional ID token or userinfo claim name (e.g. groups) for team sync" />

            <Stack spacing={1}>
              <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
                <Typography variant="subtitle2">Group-to-team mappings</Typography>
                <Button size="small" type="button" onClick={addMapping} disabled={!teams.data?.length}>Add mapping</Button>
              </Stack>
              {form.groupTeamMap.map((m, idx) => (
                <Stack key={idx} direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ alignItems: 'center' }}>
                  <TextField label="Directory group" size="small" value={m.group} onChange={e => updateMapping(idx, { group: e.target.value })} sx={{ flex: 1 }} />
                  <TextField select label="Team" size="small" value={m.teamId} onChange={e => updateMapping(idx, { teamId: e.target.value })} sx={{ minWidth: 140 }}>
                    {teams.data?.map(t => <MenuItem key={t.id} value={t.id}>{t.name}</MenuItem>)}
                  </TextField>
                  <TextField select label="Team role" size="small" value={m.teamRole} onChange={e => updateMapping(idx, { teamRole: e.target.value as TeamRole })} sx={{ minWidth: 130 }}>
                    {TEAM_ROLES.map(r => <MenuItem key={r} value={r}>{TEAM_ROLE_LABELS[r]}</MenuItem>)}
                  </TextField>
                  <Button size="small" color="error" onClick={() => removeMapping(idx)}>Remove</Button>
                </Stack>
              ))}
            </Stack>

            <ErrorText>{error}</ErrorText>
          </Stack>
        </Dialog>
      )}
    </AppShell>
  );
}
