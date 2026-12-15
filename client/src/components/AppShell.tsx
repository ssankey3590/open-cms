import { useState, type ReactNode } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import ArrowDropDownIcon from '@mui/icons-material/ArrowDropDown';
import RetentionIcon from '@mui/icons-material/AutoDeleteOutlined';
import HelpOutlineIcon from '@mui/icons-material/HelpOutlineOutlined';
import KeyIcon from '@mui/icons-material/KeyOutlined';
import LogoutIcon from '@mui/icons-material/LogoutOutlined';
import UsersIcon from '@mui/icons-material/PeopleOutlined';
import SettingsIcon from '@mui/icons-material/SettingsOutlined';
import AppBar from '@mui/material/AppBar';
import Box from '@mui/material/Box';
import Breadcrumbs from '@mui/material/Breadcrumbs';
import Button from '@mui/material/Button';
import Container from '@mui/material/Container';
import Divider from '@mui/material/Divider';
import IconButton from '@mui/material/IconButton';
import Link from '@mui/material/Link';
import ListItemIcon from '@mui/material/ListItemIcon';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Toolbar from '@mui/material/Toolbar';
import Typography from '@mui/material/Typography';
import useMediaQuery from '@mui/material/useMediaQuery';
import type { Theme } from '@mui/material/styles';
import { useAuth } from '../contexts/AuthContext';
import { topBarLinks } from '../utils/topBar';
import { NotificationBell } from './NotificationBell';

const MENU_ICONS: Record<string, ReactNode> = {
  '/admin/users': <UsersIcon fontSize="small" />,
  '/admin/retention': <RetentionIcon fontSize="small" />,
  '/account/settings': <SettingsIcon fontSize="small" />,
  '/account/tokens': <KeyIcon fontSize="small" />,
};

// `fullWidth` drops the usual maximum width, for pages laid out in columns side by side
// (the entry editor: its steps, the document and the field panel).
export function AppShell({ breadcrumbs, fullWidth, children }: { breadcrumbs?: { label: string; to?: string }[]; fullWidth?: boolean; children: ReactNode }) {
  const maxWidth = fullWidth ? false : 'lg';
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [accountMenu, setAccountMenu] = useState<HTMLElement | null>(null);
  // Phones: an org admin's pages move into the account menu so the bar fits (topBarLinks).
  const narrow = useMediaQuery((theme: Theme) => theme.breakpoints.down('sm'), { noSsr: true });
  const links = topBarLinks(user?.orgRole, narrow);

  async function handleLogout() {
    setAccountMenu(null);
    await logout();
    navigate('/login');
  }

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: 'background.default' }}>
      <AppBar position="static" elevation={0}>
        <Container maxWidth={maxWidth}>
          <Toolbar disableGutters variant="dense" sx={{ gap: 1 }}>
            <Typography component={RouterLink} to="/" variant="h6" sx={{ color: 'inherit', textDecoration: 'none', mr: { xs: 0, sm: 2 } }}>OpenCMS</Typography>
            {links.bar.map(l => <Button key={l.to} component={RouterLink} to={l.to} color="inherit">{l.label}</Button>)}
            <Box sx={{ flexGrow: 1 }} />
            {user && <NotificationBell />}
            <IconButton component="a" href="/help" target="_blank" rel="noopener" aria-label="Help (opens in a new tab)" title="Help" color="inherit">
              <HelpOutlineIcon />
            </IconButton>
            <Button
              id="account-button"
              color="inherit"
              endIcon={<ArrowDropDownIcon />}
              aria-haspopup="true"
              aria-controls={accountMenu ? 'account-menu' : undefined}
              aria-expanded={accountMenu ? 'true' : undefined}
              onClick={e => setAccountMenu(e.currentTarget)}
              sx={{ minWidth: 0 }}
            >
              <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: { xs: 120, sm: 'none' } }}>{user?.name}</Box>
            </Button>
            <Menu
              id="account-menu"
              anchorEl={accountMenu}
              open={!!accountMenu}
              onClose={() => setAccountMenu(null)}
              anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
              transformOrigin={{ vertical: 'top', horizontal: 'right' }}
              slotProps={{ list: { 'aria-labelledby': 'account-button' } }}
            >
              {links.menu.map(l => (
                <MenuItem key={l.to} component={RouterLink} to={l.to} onClick={() => setAccountMenu(null)}>
                  <ListItemIcon>{MENU_ICONS[l.to]}</ListItemIcon>{l.label}
                </MenuItem>
              ))}
              <Divider />
              <MenuItem onClick={handleLogout}>
                <ListItemIcon><LogoutIcon fontSize="small" /></ListItemIcon>Sign out
              </MenuItem>
            </Menu>
          </Toolbar>
        </Container>
      </AppBar>
      <Container maxWidth={maxWidth} component="main" sx={{ py: 4 }}>
        {breadcrumbs && breadcrumbs.length > 0 && (
          <Breadcrumbs sx={{ mb: 1, typography: 'body2' }}>
            {breadcrumbs.map((b, i) =>
              b.to
                ? <Link key={i} component={RouterLink} to={b.to} underline="hover" color="inherit">{b.label}</Link>
                : <Typography key={i} variant="body2" color="text.primary">{b.label}</Typography>,
            )}
          </Breadcrumbs>
        )}
        {children}
      </Container>
    </Box>
  );
}
