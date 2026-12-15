import { useState, type SubmitEvent } from 'react';
import { MAX_PERSONAL_TOKENS } from '@opencms/shared';
import Alert from '@mui/material/Alert';
import AlertTitle from '@mui/material/AlertTitle';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { AppShell } from '../components/AppShell';
import { Card, ErrorText, Loading, Muted } from '../components/ui';
import type { PersonalToken } from '../types/api';
import { api, errorMessage } from '../utils/api';
import { useSubmitting } from '../utils/useSubmitting';
import { useApi } from '../utils/useApi';

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString() : 'never');

// Personal access tokens: let scripts and assistants (Claude) use the app as you.
export function AccessTokensPage() {
  const tokens = useApi<PersonalToken[]>('/account/tokens');
  const [name, setName] = useState('');
  const [days, setDays] = useState('90');
  const [created, setCreated] = useState<(PersonalToken & { token: string }) | null>(null);
  const [error, setError] = useState('');
  const [busy, submit] = useSubmitting();

  async function create(e: SubmitEvent) {
    e.preventDefault();
    await submit(async () => {
      setError('');
      try {
        setCreated(await api<PersonalToken & { token: string }>('/account/tokens', 'POST', { name, expiresInDays: days ? Number(days) : null }));
        setName('');
        tokens.reload();
      } catch (err) {
        setError(errorMessage(err));
      }
    });
  }

  async function revoke(t: PersonalToken) {
    if (!confirm(`Revoke "${t.name}"? Anything using it stops working straight away.`)) return;
    setError('');
    try {
      await api(`/account/tokens/${t.id}`, 'DELETE');
      tokens.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <AppShell breadcrumbs={[{ label: 'Teams', to: '/' }]}>
      <Typography variant="h4" component="h1" sx={{ mb: 3 }}>Access tokens</Typography>
      <Stack spacing={3}>
        <Card title="Personal access tokens">
          <Muted>
            A personal access token lets a script or an assistant such as Claude use OpenCMS as you, through the API:
            it can do everything you can, in every project you’re in. Treat it like your password, and revoke it when it’s
            no longer needed.
          </Muted>
          {created && (
            <Alert severity="warning" role="status" sx={{ mt: 2 }}>
              <AlertTitle>Copy the token for “{created.name}” now. It won’t be shown again.</AlertTitle>
              <Box component="code" aria-label="New personal access token" sx={{ display: 'block', wordBreak: 'break-all', bgcolor: 'background.paper', color: 'text.primary', px: 1, py: 0.5, borderRadius: 1 }}>
                {created.token}
              </Box>
              <Typography variant="body2" sx={{ mt: 1 }}>Give Claude the address of this app and the token; the help explains the setup.</Typography>
              <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
                <Button variant="outlined" color="inherit" onClick={() => void navigator.clipboard?.writeText(created.token)}>Copy token</Button>
                <Button variant="outlined" color="inherit" onClick={() => setCreated(null)}>Done</Button>
              </Stack>
            </Alert>
          )}
          <ErrorText>{error || tokens.error}</ErrorText>
          {tokens.loading && !tokens.data && <Loading />}
          {tokens.data?.length === 0 && <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>You have no tokens.</Typography>}
          <List disablePadding sx={{ mt: 1 }}>
            {tokens.data?.map(t => (
              <ListItem
                key={t.id}
                divider
                disableGutters
                secondaryAction={<Button variant="outlined" color="error" aria-label={`Revoke ${t.name}`} onClick={() => void revoke(t)}>Revoke</Button>}
              >
                <Box>
                  <Typography component="span" sx={{ fontWeight: 500 }}>{t.name}</Typography>
                  <Typography component="code" variant="caption" color="text.secondary" sx={{ ml: 1, fontFamily: 'monospace' }}>{t.display}</Typography>
                  <Typography variant="caption" color="text.secondary" component="p">
                    Created {when(t.createdAt)} · last used {when(t.lastUsedAt)} · {t.expiresAt ? `expires ${when(t.expiresAt)}` : 'doesn’t expire'}
                  </Typography>
                </Box>
              </ListItem>
            ))}
          </List>
          {(tokens.data?.length ?? 0) < MAX_PERSONAL_TOKENS && (
            <Stack component="form" onSubmit={e => void create(e)} direction="row" spacing={2} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center', mt: 2 }}>
              <TextField label="Token name" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Claude Desktop" required slotProps={{ htmlInput: { maxLength: 100 } }} />
              <TextField select label="Expires" value={days} onChange={e => setDays(e.target.value)} sx={{ minWidth: 160 }}
                slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
                <MenuItem value="30">In 30 days</MenuItem>
                <MenuItem value="90">In 90 days</MenuItem>
                <MenuItem value="365">In a year</MenuItem>
                <MenuItem value="">Never</MenuItem>
              </TextField>
              <Button type="submit" variant="contained" disabled={busy || !name.trim()}>Create token</Button>
            </Stack>
          )}
        </Card>
      </Stack>
    </AppShell>
  );
}
