import { useState, type SubmitEvent } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { Card, Dialog, ErrorText, Loading, Muted } from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import type { MfaSetupResponse, MfaStatus } from '../types/api';
import { api, errorMessage } from '../utils/api';
import { useApi } from '../utils/useApi';
import { useSubmitting } from '../utils/useSubmitting';

export function MfaCard() {
  const { setMfaEnabled } = useAuth();
  const status = useApi<MfaStatus>('/account/mfa');
  const [setup, setSetup] = useState<MfaSetupResponse | null>(null);
  const [code, setCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [action, setAction] = useState<'regen' | 'disable' | null>(null);
  const [password, setPassword] = useState('');
  const [actionCode, setActionCode] = useState('');
  const [error, setError] = useState('');
  const [busy, submit] = useSubmitting();

  async function startSetup() {
    await submit(async () => {
      setError('');
      try {
        const res = await api<MfaSetupResponse>('/account/mfa/setup', 'POST');
        setSetup(res);
        setCode('');
        setRecoveryCodes(null);
      } catch (err) {
        setError(errorMessage(err));
      }
    });
  }

  async function confirmSetup(e: SubmitEvent) {
    e.preventDefault();
    await submit(async () => {
      setError('');
      try {
        const res = await api<{ enabled: boolean; recoveryCodes: string[] }>('/account/mfa/confirm', 'POST', { code });
        setSetup(null);
        setCode('');
        setRecoveryCodes(res.recoveryCodes);
        setMfaEnabled(true);
        status.reload();
      } catch (err) {
        setError(errorMessage(err));
      }
    });
  }

  async function runAction(e: SubmitEvent) {
    e.preventDefault();
    if (!action) return;
    await submit(async () => {
      setError('');
      try {
        if (action === 'regen') {
          const res = await api<{ recoveryCodes: string[] }>('/account/mfa/recovery-codes', 'POST', { password, code: actionCode });
          setRecoveryCodes(res.recoveryCodes);
        } else {
          await api('/account/mfa', 'DELETE', { password, code: actionCode });
          setMfaEnabled(false);
          setRecoveryCodes(null);
        }
        setAction(null);
        setPassword('');
        setActionCode('');
        status.reload();
      } catch (err) {
        setError(errorMessage(err));
      }
    });
  }

  return (
    <Card title="Two-factor authentication">
      {status.loading && <Loading />}
      <ErrorText>{status.error || error}</ErrorText>

      {status.data && (
        <Stack spacing={2}>
          <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
            <Chip
              size="small"
              color={status.data.enabled ? 'success' : 'default'}
              label={status.data.enabled ? 'Enabled' : 'Not enabled'}
            />
            {status.data.enabled && (
              <Muted>{status.data.recoveryCodesRemaining} recovery codes remaining</Muted>
            )}
          </Stack>

          {!status.data.enabled && !setup && (
            <>
              <Muted>Protect your account with a 6-digit code from an authenticator app such as Microsoft Authenticator, 1Password, or Google Authenticator.</Muted>
              <Box>
                <Button variant="contained" disabled={busy} onClick={() => void startSetup()}>
                  Set up two-factor authentication
                </Button>
              </Box>
            </>
          )}

          {setup && (
            <Stack component="form" onSubmit={confirmSetup} spacing={2}>
              <Muted>Add this setup key to your authenticator app, then enter the 6-digit code it generates.</Muted>
              <Box sx={{ p: 2, borderRadius: 1.5, bgcolor: 'action.hover', fontFamily: 'monospace', wordBreak: 'break-all' }}>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>Setup key</Typography>
                <Typography variant="body2" sx={{ fontFamily: 'monospace', fontWeight: 600 }}>{setup.secret}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>OTPAuth URI</Typography>
                <Typography variant="caption" sx={{ fontFamily: 'monospace', wordBreak: 'break-all' }}>{setup.otpauthUri}</Typography>
              </Box>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ alignItems: { sm: 'center' } }}>
                <TextField
                  label="6-digit code"
                  value={code}
                  onChange={e => setCode(e.target.value)}
                  required
                  placeholder="123456"
                  autoComplete="one-time-code"
                />
                <Button type="submit" variant="contained" disabled={busy}>Confirm and enable</Button>
                <Button type="button" variant="text" onClick={() => { setSetup(null); setCode(''); setError(''); }}>Cancel</Button>
              </Stack>
            </Stack>
          )}

          {recoveryCodes && (
            <Alert severity="warning">
              <Typography variant="subtitle2" sx={{ mb: 1 }}>Save these recovery codes in a safe place</Typography>
              <Typography variant="body2" sx={{ mb: 1 }}>Each code works once if you lose access to your authenticator app. They are not shown again.</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(120px, 1fr))', gap: 0.75, fontFamily: 'monospace', mb: 1.5 }}>
                {recoveryCodes.map(rc => <Box key={rc}>{rc}</Box>)}
              </Box>
              <Button size="small" variant="outlined" onClick={() => void navigator.clipboard?.writeText(recoveryCodes.join('\n'))}>
                Copy codes
              </Button>
            </Alert>
          )}

          {status.data.enabled && (
            <Stack direction="row" spacing={1.5}>
              <Button variant="outlined" onClick={() => { setAction('regen'); setPassword(''); setActionCode(''); setError(''); }}>
                Regenerate recovery codes
              </Button>
              <Button variant="outlined" color="error" onClick={() => { setAction('disable'); setPassword(''); setActionCode(''); setError(''); }}>
                Disable two-factor authentication
              </Button>
            </Stack>
          )}
        </Stack>
      )}

      {action && (
        <Dialog
          open
          title={action === 'regen' ? 'Regenerate recovery codes' : 'Disable two-factor authentication'}
          onClose={() => setAction(null)}
          actions={(
            <>
              <Button type="button" onClick={() => setAction(null)}>Cancel</Button>
              <Button type="submit" form="mfa-action-form" variant="contained" color={action === 'disable' ? 'error' : 'primary'} disabled={busy}>
                {action === 'regen' ? 'Regenerate' : 'Disable'}
              </Button>
            </>
          )}
        >
          <Stack id="mfa-action-form" component="form" onSubmit={runAction} spacing={2} sx={{ pt: 1 }}>
            <Muted>
              {action === 'regen'
                ? 'Existing recovery codes will stop working. Enter your password and a current 6-digit code.'
                : 'Enter your password and a 6-digit code (or recovery code) to turn off two-factor authentication.'}
            </Muted>
            <TextField label="Current password" type="password" value={password} onChange={e => setPassword(e.target.value)} required autoComplete="current-password" />
            <TextField label="Verification code" value={actionCode} onChange={e => setActionCode(e.target.value)} required autoComplete="one-time-code" />
            <ErrorText>{error}</ErrorText>
          </Stack>
        </Dialog>
      )}
    </Card>
  );
}
