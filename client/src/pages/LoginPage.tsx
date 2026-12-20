import { useState, type SubmitEvent } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import HelpOutlineIcon from '@mui/icons-material/HelpOutlineOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import Link from '@mui/material/Link';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { BrandMark } from '../components/BrandMark';
import { useAuth } from '../contexts/AuthContext';

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);

    try {
      await login(email, password);
      navigate('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setSubmitting(false);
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
        backgroundImage: 'radial-gradient(ellipse 70% 55% at 50% 0%, var(--mui-palette-action-selected), transparent)',
        p: 2,
      }}
    >
      <Paper
        variant="outlined"
        sx={{
          p: { xs: 3.5, sm: 5 },
          width: '100%',
          maxWidth: 420,
          borderRadius: 3.5,
          boxShadow: '0 10px 30px rgba(15, 23, 42, 0.07)',
        }}
      >
        <Stack spacing={1.5} sx={{ mb: 3.5, alignItems: 'flex-start' }}>
          <BrandMark size={40} />
          <Box>
            <Typography variant="h5" component="h1">OpenCMS</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>Sign in to your workspace</Typography>
          </Box>
        </Stack>

        <Stack component="form" onSubmit={handleSubmit} spacing={2.25}>
          <TextField
            label="Email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoComplete="email"
            size="medium"
          />
          <TextField
            label="Password"
            type={showPassword ? 'text' : 'password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            autoComplete="current-password"
            size="medium"
            slotProps={{
              input: {
                endAdornment: (
                  <InputAdornment position="end">
                    <IconButton
                      edge="end"
                      size="small"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowPassword(s => !s)}
                    >
                      {showPassword ? <VisibilityOffOutlinedIcon fontSize="small" /> : <VisibilityOutlinedIcon fontSize="small" />}
                    </IconButton>
                  </InputAdornment>
                ),
              },
            }}
          />

          {error && <Alert severity="error">{error}</Alert>}

          <Button type="submit" variant="contained" size="large" disabled={submitting} sx={{ mt: 0.5 }}>
            {submitting ? 'Signing in...' : 'Sign in'}
          </Button>
          <Link component={RouterLink} to="/forgot-password" variant="body2" sx={{ alignSelf: 'center' }}>
            Forgot password?
          </Link>
        </Stack>
      </Paper>

      <Link
        href="/help"
        target="_blank"
        rel="noopener"
        color="text.secondary"
        variant="body2"
        sx={{ mt: 2.5, display: 'inline-flex', alignItems: 'center', gap: 0.75 }}
      >
        <HelpOutlineIcon sx={{ fontSize: 16 }} aria-hidden="true" />
        OpenCMS Help
      </Link>
    </Box>
  );
}
