import { useState, type SubmitEvent } from 'react';
import { PASSWORD_RULES } from '@opencms/shared';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { ErrorText } from './ui';
import { useAuth } from '../contexts/AuthContext';
import { errorMessage } from '../utils/api';
import { newPasswordProblem } from '../utils/passwords';

const EMPTY = { current: '', next: '', confirm: '' };

// Your current password and a new one, typed twice. Used on Settings and on the screen
// that asks for a new password after signing in with a temporary one.
export function ChangePasswordForm({ currentLabel = 'Current password', submitLabel, onChanged }: {
  currentLabel?: string;
  submitLabel: string;
  onChanged: (endedSessions: number) => void;
}) {
  const { changePassword } = useAuth();
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const problem = newPasswordProblem(form);
  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) => setForm(f => ({ ...f, [k]: e.target.value }));

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const ended = await changePassword(form.current, form.next);
      setForm(EMPTY);
      onChanged(ended);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Stack component="form" onSubmit={handleSubmit} spacing={2} sx={{ maxWidth: 420 }}>
      <TextField label={currentLabel} type="password" value={form.current} onChange={set('current')} autoComplete="current-password" required />
      <TextField label="New password" type="password" value={form.next} onChange={set('next')} autoComplete="new-password" required />
      <TextField label="Confirm new password" type="password" value={form.confirm} onChange={set('confirm')} autoComplete="new-password" required />
      <Typography variant="caption" color={problem ? 'warning.main' : 'text.secondary'}>{problem || PASSWORD_RULES}</Typography>
      <ErrorText>{error}</ErrorText>
      <div>
        <Button type="submit" variant="contained" disabled={saving || !!problem || form.confirm !== form.next || !form.current}>
          {submitLabel}
        </Button>
      </div>
    </Stack>
  );
}
