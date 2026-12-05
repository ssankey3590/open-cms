import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { describeUserAgent } from '@opencms/shared';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import Typography from '@mui/material/Typography';
import { Card, ErrorText, Loading, Muted } from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import type { Session } from '../types/api';
import { api, errorMessage } from '../utils/api';
import { useApi } from '../utils/useApi';

const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

// Settings: every browser you're signed in on, with sign-out for each and for all the others.
export function SessionsCard() {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const sessions = useApi<Session[]>('/account/sessions');
  const [error, setError] = useState('');
  const others = sessions.data?.filter(s => !s.current).length ?? 0;

  async function run(action: () => Promise<unknown>) {
    setError('');
    try {
      await action();
      sessions.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function signOut(s: Session) {
    if (!s.current) return run(() => api(`/account/sessions/${s.id}`, 'DELETE'));
    await logout();
    navigate('/login');
  }

  function signOutOthers() {
    if (!confirm('Sign out of all your other sessions? You stay signed in here.')) return;
    void run(() => api('/account/sessions?others=true', 'DELETE'));
  }

  return (
    <Card
      title="Where you're signed in"
      actions={others > 0 && <Button variant="outlined" color="error" onClick={signOutOthers}>Sign out of all other sessions</Button>}
    >
      <Muted>
        Each browser you sign in on stays signed in for 7 days unless you sign out. If you don’t recognize one, sign it out
        and change your password. Changing your password signs out every other session.
      </Muted>
      <ErrorText>{error || sessions.error}</ErrorText>
      {sessions.loading && !sessions.data && <Loading />}
      <List disablePadding sx={{ mt: 1 }} aria-label="Sessions">
        {sessions.data?.map(s => {
          const device = describeUserAgent(s.userAgent).label;
          return (
            <ListItem
              key={s.id}
              divider
              disableGutters
              secondaryAction={<Button variant="outlined" aria-label={`Sign out ${s.current ? 'this device' : device}`} onClick={() => void signOut(s)}>Sign out</Button>}
            >
              <Box sx={{ pr: 12 }}>
                <Typography component="span" sx={{ fontWeight: 500 }}>{device}</Typography>
                {s.current && <Chip size="small" color="primary" label="This device" sx={{ ml: 1 }} />}
                <Typography variant="caption" color="text.secondary" component="p">
                  {s.ip && `${s.ip} · `}signed in {when(s.createdAt)} · last active {when(s.lastSeenAt)}
                </Typography>
              </Box>
            </ListItem>
          );
        })}
      </List>
    </Card>
  );
}
