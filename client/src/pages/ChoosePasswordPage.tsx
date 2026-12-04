import { useNavigate } from 'react-router-dom';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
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
    <Box sx={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', bgcolor: 'background.default', p: 2 }}>
      <Paper variant="outlined" sx={{ p: 5, width: '100%', maxWidth: 460 }}>
        <Typography variant="h5" component="h1">Choose a new password</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1, mb: 3 }}>
          {user?.email} was given a temporary password. Choose one of your own to continue.
        </Typography>
        <ChangePasswordForm currentLabel="Temporary password" submitLabel="Save and continue" onChanged={() => navigate('/', { replace: true })} />
        <Button sx={{ mt: 2 }} onClick={() => void signOut()}>Sign out</Button>
      </Paper>
    </Box>
  );
}
