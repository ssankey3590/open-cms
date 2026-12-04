import { useState, type SubmitEvent } from 'react';
import { PASSWORD_RULES, isStrongPassword } from '@opencms/shared';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { Dialog, ErrorText, Muted } from '../components/ui';
import type { AdminUser } from '../types/api';
import { api, errorMessage } from '../utils/api';

// Users: an org admin gives someone a temporary password (POST /users/:id/password).
export function ResetPasswordDialog({ user, onClose, onReset }: { user: AdminUser; onClose: () => void; onReset: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const ok = isStrongPassword(password);

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      await api(`/users/${user.id}/password`, 'POST', { password });
      onReset();
    } catch (err) {
      setError(errorMessage(err));
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      title={`Reset the password of ${user.name}`}
      onClose={onClose}
      actions={(
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="reset-password" variant="contained" disabled={!ok || saving}>Reset password</Button>
        </>
      )}
    >
      <Stack component="form" id="reset-password" onSubmit={handleSubmit} spacing={2}>
        <Muted>
          {user.name} is signed out everywhere and has to choose a new password the next time they sign in.
          Give them the temporary password yourself.
        </Muted>
        <TextField label="Temporary password" type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" required autoFocus />
        <Typography variant="caption" color={password && !ok ? 'warning.main' : 'text.secondary'}>{PASSWORD_RULES}</Typography>
        <ErrorText>{error}</ErrorText>
      </Stack>
    </Dialog>
  );
}
