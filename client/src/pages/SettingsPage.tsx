import { useState, type ReactNode } from 'react';
import type { ColorScheme } from '@opencms/shared';
import DarkModeIcon from '@mui/icons-material/DarkModeOutlined';
import LightModeIcon from '@mui/icons-material/LightModeOutlined';
import SystemModeIcon from '@mui/icons-material/SettingsBrightnessOutlined';
import FormControl from '@mui/material/FormControl';
import FormControlLabel from '@mui/material/FormControlLabel';
import FormLabel from '@mui/material/FormLabel';
import Radio from '@mui/material/Radio';
import RadioGroup from '@mui/material/RadioGroup';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useColorScheme } from '@mui/material/styles';
import { AppShell } from '../components/AppShell';
import { Card, ErrorText, Muted } from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { errorMessage } from '../utils/api';
import { ChangePasswordCard } from './ChangePasswordCard';
import { MfaCard } from './MfaCard';
import { NotificationsCard } from './NotificationsCard';
import { SessionsCard } from './SessionsCard';

const SCHEMES: { value: ColorScheme; label: string; icon: ReactNode }[] = [
  { value: 'system', label: 'Match my device', icon: <SystemModeIcon fontSize="small" /> },
  { value: 'light', label: 'Light', icon: <LightModeIcon fontSize="small" /> },
  { value: 'dark', label: 'Dark', icon: <DarkModeIcon fontSize="small" /> },
];

// Your own settings, saved with your account so they apply wherever you sign in.
export function SettingsPage() {
  const { user, savePreferences } = useAuth();
  // The theme's mode changes at once; the account's setting once it's saved.
  const { mode, setMode } = useColorScheme();
  const saved = user?.preferences.colorScheme ?? 'system';
  const [error, setError] = useState('');
  // Changing your password signs out your other sessions: the list starts again.
  const [sessionsShown, setSessionsShown] = useState(0);

  // If saving fails, the page goes back to the saved setting.
  async function changeScheme(scheme: ColorScheme) {
    setError('');
    setMode(scheme);
    try {
      await savePreferences({ colorScheme: scheme });
    } catch (err) {
      setMode(saved);
      setError(errorMessage(err));
    }
  }

  return (
    <AppShell breadcrumbs={[{ label: 'Teams', to: '/' }]}>
      <Typography variant="h4" component="h1" sx={{ mb: 3 }}>Settings</Typography>
      <Stack spacing={3}>
        <Card title="Appearance">
          <Muted>Saved with your account, so it applies wherever you sign in.</Muted>
          <FormControl component="fieldset" sx={{ mt: 2 }}>
            <FormLabel component="legend">Color scheme</FormLabel>
            <RadioGroup value={mode ?? saved} onChange={e => void changeScheme(e.target.value as ColorScheme)}>
              {SCHEMES.map(s => (
                <FormControlLabel
                  key={s.value}
                  value={s.value}
                  control={<Radio />}
                  label={<Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>{s.icon}<span>{s.label}</span></Stack>}
                />
              ))}
            </RadioGroup>
          </FormControl>
          <ErrorText>{error}</ErrorText>
        </Card>
        <NotificationsCard />
        <MfaCard />
        <ChangePasswordCard onChanged={() => setSessionsShown(n => n + 1)} />
        <SessionsCard key={sessionsShown} />
      </Stack>
    </AppShell>
  );
}
