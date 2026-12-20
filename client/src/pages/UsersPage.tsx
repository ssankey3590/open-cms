import { useState, type SubmitEvent } from 'react';
import { ORG_ROLES, PASSWORD_RULES, isStrongPassword, type OrgRole } from '@opencms/shared';
import { AppShell } from '../components/AppShell';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { Card, ErrorText, Loading } from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import type { AdminUser } from '../types/api';
import { api, errorMessage } from '../utils/api';
import { useSubmitting } from '../utils/useSubmitting';
import { useApi } from '../utils/useApi';
import { ResetPasswordDialog } from './ResetPasswordDialog';

const ORG_ROLE_LABELS: Record<OrgRole, string> = { org_admin: 'Org admin', member: 'Member' };

export function UsersPage() {
  const { user: me } = useAuth();
  const users = useApi<AdminUser[]>('/users');
  const [error, setError] = useState('');
  const [resetting, setResetting] = useState<AdminUser | null>(null);

  async function call(path: string, method: 'PATCH' | 'DELETE', body?: Partial<AdminUser>) {
    setError('');
    try {
      await api(path, method, body);
      users.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }
  const update = (id: string, body: Partial<AdminUser>) => call(`/users/${id}`, 'PATCH', body);

  function signOutEverywhere(u: AdminUser) {
    if (!confirm(`Sign ${u.name} out of every browser? Their access tokens keep working.`)) return;
    void call(`/users/${u.id}/sessions`, 'DELETE');
  }

  function resetMfa(u: AdminUser) {
    if (!confirm(`Reset two-factor authentication for ${u.name}? They will be able to sign in with only their password until they enroll again.`)) return;
    void call(`/users/${u.id}/mfa`, 'DELETE');
  }

  return (
    <AppShell>
      <Typography variant="h4" component="h1" sx={{ mb: 3 }}>Users</Typography>
      <Stack spacing={3}>
        <Card title="People in the organization">
          {users.loading && <Loading />}
          <ErrorText>{users.error || error}</ErrorText>
          <Table>
            <TableBody>
              {users.data?.map(u => {
                const isMe = u.id === me?.id;
                return (
                  <TableRow key={u.id} sx={u.isActive ? undefined : { opacity: 0.6 }}>
                    <TableCell sx={{ px: 0 }}>
                      <Typography variant="body2" sx={{ fontWeight: 500 }}>
                        {u.name} {isMe && <Box component="span" sx={{ color: 'text.disabled' }}>(you)</Box>}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">{u.email}</Typography>
                    </TableCell>
                    <TableCell>
                      <Stack direction="row" spacing={1}>
                        {!u.isActive && <Chip size="small" color="warning" label="Deactivated" />}
                        {u.mfaEnabled && (
                          <Tooltip title="Two-factor authentication is enabled on this account.">
                            <Chip size="small" color="success" variant="outlined" label="MFA" />
                          </Tooltip>
                        )}
                        {u.mustChangePassword && (
                          <Tooltip title="Has to choose a new password at the next sign-in.">
                            <Chip size="small" variant="outlined" label="Temporary password" />
                          </Tooltip>
                        )}
                        {u.signInLockedUntil && (
                          <Tooltip title={`Too many wrong passwords. Sign-in opens again at ${new Date(u.signInLockedUntil).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`}>
                            <Chip size="small" color="error" variant="outlined" label="Sign-in locked" />
                          </Tooltip>
                        )}
                      </Stack>
                    </TableCell>
                    <TableCell align="right" sx={{ px: 0 }}>
                      <Stack direction="row" spacing={1} sx={{ justifyContent: 'flex-end', alignItems: 'center' }}>
                        {u.signInLockedUntil && (
                          <Button variant="outlined" onClick={() => call(`/users/${u.id}/sign-in-lock`, 'DELETE')} aria-label={`Unlock sign-in for ${u.name}`}>
                            Unlock
                          </Button>
                        )}
                        {u.isActive && !isMe && (
                          <Button
                            variant="outlined"
                            aria-label={`Sign out ${u.name} everywhere`}
                            onClick={() => signOutEverywhere(u)}
                          >
                            Sign out everywhere
                          </Button>
                        )}
                        {u.mfaEnabled && !isMe && (
                          <Button variant="outlined" aria-label={`Reset MFA for ${u.name}`} onClick={() => resetMfa(u)}>
                            Reset MFA
                          </Button>
                        )}
                        {!isMe && (
                          <Button variant="outlined" aria-label={`Reset the password of ${u.name}`} onClick={() => setResetting(u)}>
                            Reset password…
                          </Button>
                        )}
                        <TextField
                          select
                          value={u.orgRole}
                          disabled={isMe}
                          onChange={e => update(u.id, { orgRole: e.target.value as OrgRole })}
                          sx={{ minWidth: 140, textAlign: 'left' }}
                          slotProps={{ htmlInput: { 'aria-label': `Org role for ${u.name}` } }}
                        >
                          {ORG_ROLES.map(r => <MenuItem key={r} value={r}>{ORG_ROLE_LABELS[r]}</MenuItem>)}
                        </TextField>
                        <Button variant="outlined" color={u.isActive ? 'error' : 'primary'} disabled={isMe} onClick={() => update(u.id, { isActive: !u.isActive })}>
                          {u.isActive ? 'Deactivate' : 'Reactivate'}
                        </Button>
                      </Stack>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>
        <CreateUser onCreated={users.reload} />
      </Stack>
      {resetting && (
        <ResetPasswordDialog
          user={resetting}
          onClose={() => setResetting(null)}
          onReset={() => { setResetting(null); users.reload(); }}
        />
      )}
    </AppShell>
  );
}

function CreateUser({ onCreated }: { onCreated: () => void }) {
  const [form, setForm] = useState({ name: '', email: '', password: '', orgRole: 'member' as OrgRole });
  const [error, setError] = useState('');
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm(f => ({ ...f, [k]: e.target.value }));
  const pwOk = isStrongPassword(form.password);
  const [busy, submit] = useSubmitting();

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    await submit(async () => {
      setError('');
      try {
        await api('/users', 'POST', form);
        setForm({ name: '', email: '', password: '', orgRole: 'member' });
        onCreated();
      } catch (err) {
        setError(errorMessage(err));
      }
    });
  }

  return (
    <Card title="Add a user">
      <Box component="form" onSubmit={handleSubmit} sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
        <TextField label="Name" value={form.name} onChange={set('name')} required />
        <TextField label="Email" type="email" value={form.email} onChange={set('email')} required />
        <TextField label="Temporary password" type="password" value={form.password} onChange={set('password')} autoComplete="new-password" required />
        <TextField select label="Org role" value={form.orgRole} onChange={set('orgRole')}>
          {ORG_ROLES.map(r => <MenuItem key={r} value={r}>{ORG_ROLE_LABELS[r]}</MenuItem>)}
        </TextField>
        <Stack direction="row" spacing={2} sx={{ gridColumn: { sm: 'span 2' }, alignItems: 'center', justifyContent: 'space-between' }}>
          <Typography variant="caption" color={form.password && !pwOk ? 'warning.main' : 'text.secondary'}>{PASSWORD_RULES}</Typography>
          <Button type="submit" variant="contained" disabled={busy || !pwOk}>Create user</Button>
        </Stack>
        <ErrorText>{error}</ErrorText>
      </Box>
    </Card>
  );
}
