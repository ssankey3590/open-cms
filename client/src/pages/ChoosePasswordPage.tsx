import { useNavigate } from 'react-router-dom';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { BrandMark } from '../components/BrandMark';
import { ChangePasswordForm } from '../components/ChangePasswordForm';
import { useAuth } from '../contexts/AuthContext';

// Shown instead of every page after signing in with a temporary password an org admin
// gave you: the API refuses everything else until you choose your own.
export function ChoosePasswordPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  async function signOut() {
    await logout();
    navigate('/login');
  }

  return (
    <Box
      sx={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        bgcolor: 'background.default',
        backgroundImage: 'radial-gradient(ellipse 70% 55% at 50% 0%, var(--mui-palette-action-selected), transparent)',
        p: 2,
      }}
    >
      <Paper variant="outlined" sx={{ p: { xs: 3.5, sm: 5 }, width: '100%', maxWidth: 460, borderRadius: 3.5 }}>
        <Stack spacing={1.5} sx={{ mb: 3 }}>
          <BrandMark size={36} />
          <Box>
            <Typography variant="h5" component="h1">Choose a new password</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
              {user?.email} was given a temporary password. Choose one of your own to continue.
            </Typography>
          </Box>
        </Stack>
        <ChangePasswordForm currentLabel="Temporary password" submitLabel="Save and continue" onChanged={() => navigate('/', { replace: true })} />
        <Button sx={{ mt: 2 }} onClick={() => void signOut()}>Sign out</Button>
      </Paper>
    </Box>
  );
}
