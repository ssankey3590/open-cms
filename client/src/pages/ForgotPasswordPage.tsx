import { useState, type SubmitEvent } from 'react';
import { Link as RouterLink } from 'react-router-dom';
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

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await api('/auth/forgot-password', 'POST', { email });
      setSubmitted(true);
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
            <Typography variant="h5" component="h1">Reset password</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
              Enter your email address and we’ll send you a password reset link if an account exists.
            </Typography>
          </Box>
        </Stack>

        {submitted ? (
          <Stack spacing={2}>
            <Alert severity="success" role="status">
              If an active account matches that email and email delivery is configured, a reset link has been sent.
            </Alert>
            <Button component={RouterLink} to="/login" variant="contained">Back to sign in</Button>
          </Stack>
        ) : (
          <Stack component="form" onSubmit={handleSubmit} spacing={2.25}>
            <TextField
              label="Email"
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              required
              autoComplete="email"
            />
            {error && <Alert severity="error">{error}</Alert>}
            <Button type="submit" variant="contained" size="large" disabled={busy || !email.trim()}>
              {busy ? 'Sending…' : 'Send reset link'}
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
