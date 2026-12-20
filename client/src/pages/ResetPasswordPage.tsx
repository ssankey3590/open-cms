import { useState, type SubmitEvent } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import { PASSWORD_RULES, isStrongPassword } from '@opencms/shared';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Link from '@mui/material/Link';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { BrandMark } from '../components/BrandMark';
import { api, errorMessage } from '../utils/api';

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    setError('');
    if (!token) {
      setError('This reset link is missing its token. Request a new password reset.');
      return;
    }
    if (!isStrongPassword(password)) {
      setError(PASSWORD_RULES);
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      await api('/auth/reset-password', 'POST', { token, password });
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Box
      sx={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        bgcolor: 'background.default',
        p: 2,
      }}
    >
      <Paper variant="outlined" sx={{ p: { xs: 3.5, sm: 5 }, width: '100%', maxWidth: 420, borderRadius: 3.5 }}>
        <Stack spacing={1.5} sx={{ mb: 3, alignItems: 'flex-start' }}>
          <BrandMark size={40} />
          <Box>
            <Typography variant="h5" component="h1">Choose a new password</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
              {PASSWORD_RULES}
            </Typography>
          </Box>
        </Stack>

        {done ? (
          <Stack spacing={2}>
            <Alert severity="success" role="status">
              Your password has been updated. All previous sessions have been signed out.
            </Alert>
            <Button component={RouterLink} to="/login" variant="contained">Sign in</Button>
          </Stack>
        ) : (
          <Stack component="form" onSubmit={handleSubmit} spacing={2.25}>
            <TextField
              label="New password"
              type="password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              required
              autoComplete="new-password"
            />
            <TextField
              label="Confirm password"
              type="password"
              value={confirm}
              onChange={e => setConfirm(e.target.value)}
              required
              autoComplete="new-password"
            />
            {error && <Alert severity="error">{error}</Alert>}
            <Button type="submit" variant="contained" size="large" disabled={busy || !password || !confirm}>
              {busy ? 'Updating…' : 'Update password'}
            </Button>
            <Link component={RouterLink} to="/login" variant="body2" sx={{ alignSelf: 'center' }}>
              Back to sign in
            </Link>
          </Stack>
        )}
      </Paper>
    </Box>
  );
}
