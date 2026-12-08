import { useState, type ReactNode } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import ArrowDropDownIcon from '@mui/icons-material/ArrowDropDown';
import HelpOutlineIcon from '@mui/icons-material/HelpOutlineOutlined';
import KeyIcon from '@mui/icons-material/KeyOutlined';
import LogoutIcon from '@mui/icons-material/LogoutOutlined';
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
import { useAuth } from '../contexts/AuthContext';
import { NotificationBell } from './NotificationBell';

// `fullWidth` drops the usual maximum width, for pages laid out in columns side by side
// (the entry editor: its steps, the document and the field panel).
export function AppShell({ breadcrumbs, fullWidth, children }: { breadcrumbs?: { label: string; to?: string }[]; fullWidth?: boolean; children: ReactNode }) {
  const maxWidth = fullWidth ? false : 'lg';
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [accountMenu, setAccountMenu] = useState<HTMLElement | null>(null);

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
            <Typography component={RouterLink} to="/" variant="h6" sx={{ color: 'inherit', textDecoration: 'none', mr: 2 }}>OpenCMS</Typography>
            {user?.orgRole === 'org_admin' && <Button component={RouterLink} to="/admin/users" color="inherit">Users</Button>}
            {user?.orgRole === 'org_admin' && <Button component={RouterLink} to="/admin/retention" color="inherit">Data retention</Button>}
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
            >
              {user?.name}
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
              <MenuItem component={RouterLink} to="/account/settings" onClick={() => setAccountMenu(null)}>
                <ListItemIcon><SettingsIcon fontSize="small" /></ListItemIcon>Settings
              </MenuItem>
              <MenuItem component={RouterLink} to="/account/tokens" onClick={() => setAccountMenu(null)}>
                <ListItemIcon><KeyIcon fontSize="small" /></ListItemIcon>Access tokens
              </MenuItem>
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
