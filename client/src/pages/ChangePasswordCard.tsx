import { useState } from 'react';
import Alert from '@mui/material/Alert';
import { ChangePasswordForm } from '../components/ChangePasswordForm';
import { Card, Muted } from '../components/ui';

// Settings: change your own password. Your other sessions are signed out.
export function ChangePasswordCard({ onChanged }: { onChanged?: () => void }) {
  const [done, setDone] = useState('');

  return (
    <Card title="Change password">
      <Muted>Changing it signs you out everywhere else. Your access tokens keep working.</Muted>
      {done && <Alert severity="success" sx={{ my: 2 }} onClose={() => setDone('')}>{done}</Alert>}
      <ChangePasswordForm
        submitLabel="Change password"
        onChanged={ended => {
          setDone(ended ? `Password changed. ${ended === 1 ? 'Your other session was' : `Your ${ended} other sessions were`} signed out.` : 'Password changed.');
          onChanged?.();
        }}
      />
    </Card>
  );
}
