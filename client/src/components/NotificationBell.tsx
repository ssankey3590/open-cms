import { useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { NOTIFICATION_POLL_MS } from '@opencms/shared';
import NotificationsIcon from '@mui/icons-material/NotificationsOutlined';
import Badge from '@mui/material/Badge';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Divider from '@mui/material/Divider';
import IconButton from '@mui/material/IconButton';
import List from '@mui/material/List';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemText from '@mui/material/ListItemText';
import Popover from '@mui/material/Popover';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import type { AppNotification } from '../types/api';
import { api, errorMessage } from '../utils/api';
import { notificationLink } from '../utils/notificationLink';
import { ErrorText, Loading, Muted } from './ui';

const countUnread = async () => (await api<{ unread: number }>('/notifications/count')).unread;

// The top bar's bell: the unread count (asked for every minute) and, when opened, the
// newest notifications, each linking to what it's about.
export function NotificationBell() {
  const [unread, setUnread] = useState(0);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [items, setItems] = useState<AppNotification[] | null>(null);
  const [error, setError] = useState('');

  // A failed count isn't worth a message: the next poll tries again.
  const refreshCount = () => countUnread().then(setUnread, () => {});

  useEffect(() => {
    let cancelled = false;
    const poll = () => countUnread().then(n => { if (!cancelled) setUnread(n); }, () => {});
    void poll();
    const timer = setInterval(() => void poll(), NOTIFICATION_POLL_MS);
    return () => { cancelled = true; clearInterval(timer); };
  }, []);

  async function open(el: HTMLElement) {
    setAnchor(el);
    setError('');
    setItems(null);
    try {
      setItems(await api<AppNotification[]>('/notifications'));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function markRead(body: { ids: string[] } | { all: true }) {
    try {
      await api('/notifications/read', 'POST', body);
      const ids = 'ids' in body ? new Set(body.ids) : null;
      setItems(list => list && list.map(n => (!ids || ids.has(n.id) ? { ...n, read: true } : n)));
      await refreshCount();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const label = unread ? `Notifications, ${unread} unread` : 'Notifications';
  return (
    <>
      <IconButton color="inherit" aria-label={label} title="Notifications" aria-haspopup="true" onClick={e => void open(e.currentTarget)}>
        <Badge badgeContent={unread} color="error" max={99}>
          <NotificationsIcon fontSize="small" />
        </Badge>
      </IconButton>
      <Popover
        open={!!anchor}
        anchorEl={anchor}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{
          paper: {
            role: 'dialog',
            'aria-label': 'Notifications',
            sx: { width: 400, maxWidth: 'calc(100vw - 16px)', borderRadius: 2.5, border: 1, borderColor: 'divider', mt: 0.75 },
          },
        }}
      >
        <Stack direction="row" sx={{ alignItems: 'center', px: 2, py: 1.25 }}>
          <Typography variant="subtitle1" component="h2" sx={{ flexGrow: 1 }}>Notifications</Typography>
          <Button size="small" disabled={!items?.some(n => !n.read)} onClick={() => void markRead({ all: true })}>Mark all as read</Button>
        </Stack>
        <Divider />
        <Box sx={{ maxHeight: 420, overflowY: 'auto' }}>
          {error && <Box sx={{ p: 2 }}><ErrorText>{error}</ErrorText></Box>}
          {!items && !error && <Box sx={{ px: 2, py: 1.5 }}><Loading /></Box>}
          {items?.length === 0 && <Box sx={{ p: 2.5 }}><Muted>Nothing new. You’ll see here when something needs you.</Muted></Box>}
          {items && items.length > 0 && (
            <List dense disablePadding sx={{ py: 0.5 }}>
              {items.map(n => (
                <ListItemButton
                  key={n.id}
                  component={RouterLink}
                  to={notificationLink(n)}
                  onClick={() => { if (!n.read) void markRead({ ids: [n.id] }); setAnchor(null); }}
                  sx={{
                    mx: 0.75,
                    my: 0.25,
                    px: 1.5,
                    py: 1,
                    alignItems: 'flex-start',
                    gap: 1.25,
                    bgcolor: n.read ? undefined : 'action.selected',
                  }}
                >
                  <Box
                    component="span"
                    aria-hidden="true"
                    sx={{
                      width: 8,
                      height: 8,
                      borderRadius: '50%',
                      mt: 0.9,
                      flexShrink: 0,
                      bgcolor: n.read ? 'transparent' : 'primary.main',
                    }}
                  />
                  <ListItemText
                    primary={n.text}
                    secondary={new Date(n.createdAt).toLocaleString()}
                    slotProps={{
                      primary: { sx: { fontWeight: n.read ? 400 : 500, lineHeight: 1.4 } },
                      secondary: { sx: { mt: 0.25, fontSize: '0.75rem' } },
                    }}
                  />
                </ListItemButton>
              ))}
            </List>
          )}
        </Box>
      </Popover>
    </>
  );
}
