import { useState } from 'react';
import { DEFAULT_NOTIFICATION_SETTINGS, NOTIFICATION_LABELS, NOTIFICATION_TYPES, type NotificationType } from '@opencms/shared';
import Stack from '@mui/material/Stack';
import { Card, CheckboxField, ErrorText, Muted } from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { errorMessage } from '../utils/api';

// Settings: which notifications the bell shows you. Each change is saved at once.
export function NotificationsCard() {
  const { user, savePreferences } = useAuth();
  const settings = { ...DEFAULT_NOTIFICATION_SETTINGS, ...user?.preferences.notifications };
  const emailNotifications = user?.preferences.emailNotifications !== false;
  const [error, setError] = useState('');

  async function toggle(type: NotificationType, on: boolean) {
    setError('');
    try {
      await savePreferences({ notifications: { ...settings, [type]: on } });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function toggleEmail(on: boolean) {
    setError('');
    try {
      await savePreferences({ emailNotifications: on });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Card title="Notifications">
      <Muted>The bell in the top bar tells you when:</Muted>
      <Stack sx={{ mt: 1 }}>
        {NOTIFICATION_TYPES.map(type => (
          <CheckboxField key={type} label={NOTIFICATION_LABELS[type]} checked={settings[type]} onChange={e => void toggle(type, e.target.checked)} />
        ))}
      </Stack>
      <Stack sx={{ mt: 2, pt: 2, borderTop: 1, borderColor: 'divider' }}>
        <CheckboxField
          label="Also send email notifications (when SMTP is configured)"
          checked={emailNotifications}
          onChange={e => void toggleEmail(e.target.checked)}
        />
      </Stack>
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}
