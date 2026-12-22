import { useState, type ReactNode } from 'react';
import { Link as RouterLink, useLocation, useNavigate } from 'react-router-dom';
import ArrowDropDownIcon from '@mui/icons-material/ArrowDropDown';
import RetentionIcon from '@mui/icons-material/AutoDeleteOutlined';
import HelpOutlineIcon from '@mui/icons-material/HelpOutlineOutlined';
import HistoryOutlinedIcon from '@mui/icons-material/HistoryOutlined';
import HomeOutlinedIcon from '@mui/icons-material/HomeOutlined';
import KeyIcon from '@mui/icons-material/KeyOutlined';
import LogoutIcon from '@mui/icons-material/LogoutOutlined';
import NavigateNextIcon from '@mui/icons-material/NavigateNext';
import UsersIcon from '@mui/icons-material/PeopleOutlined';
import SecurityIcon from '@mui/icons-material/SecurityOutlined';
import SettingsIcon from '@mui/icons-material/SettingsOutlined';
import AppBar from '@mui/material/AppBar';
import Avatar from '@mui/material/Avatar';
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
import { helpLinkFrom } from '../help/returnLink';
import { STICKY_Z_INDEX, stickyTopFor } from '../utils/stickyLayout';
import { topBarLinks } from '../utils/topBar';
import { SKIP_LINK_TARGET_ID } from '../utils/uxFeedback';
import { userInitials } from '../utils/userInitials';
import { BrandMark } from './BrandMark';
import { NotificationBell } from './NotificationBell';

const MENU_ICONS: Record<string, ReactNode> = {
  '/admin/users': <UsersIcon fontSize="small" />,
  '/admin/sso': <SecurityIcon fontSize="small" />,
  '/admin/retention': <RetentionIcon fontSize="small" />,
  '/admin/audit': <HistoryOutlinedIcon fontSize="small" />,
  '/account/settings': <SettingsIcon fontSize="small" />,
  '/account/tokens': <KeyIcon fontSize="small" />,
};

// `fullWidth` drops the usual maximum width, for pages laid out in columns side by side
// (the entry editor: its steps, the document and the field panel).
export function AppShell({ breadcrumbs, fullWidth, lockedViewport, children }: { breadcrumbs?: { label: string; to?: string }[]; fullWidth?: boolean; lockedViewport?: boolean; children: ReactNode }) {
  const maxWidth = fullWidth ? false : 'lg';
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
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
    <Box sx={{
      minHeight: '100vh',
      ...(lockedViewport ? { height: { md: '100vh' }, overflow: { md: 'hidden' } } : {}),
      bgcolor: 'background.default',
      display: 'flex',
      flexDirection: 'column',
      overflowX: 'clip',
    }}>
      <Box component="a" href={`#${SKIP_LINK_TARGET_ID}`} className="skip-link">
        Skip to main content
      </Box>
      <AppBar
        position="sticky"
        color="default"
        elevation={0}
        sx={{
          flexShrink: 0,
          top: stickyTopFor('appBar'),
          zIndex: STICKY_Z_INDEX.appBar,
          bgcolor: 'background.paper',
          color: 'text.primary',
          borderBottom: 1,
          borderColor: 'divider',
          boxShadow: '0 1px 3px rgba(15, 23, 42, 0.05)',
        }}
      >
        <Container maxWidth={maxWidth}>
          <Toolbar disableGutters sx={{ minHeight: { xs: 56, sm: 58 }, gap: 0.75 }}>
            <Link
              component={RouterLink}
              to="/"
              underline="none"
              color="text.primary"
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 1,
                mr: { xs: 0.5, sm: 2.5 },
                fontWeight: 600,
                fontSize: '1.05rem',
                letterSpacing: '-0.02em',
                borderRadius: 1,
                py: 0.5,
                '&:hover': { color: 'primary.main' },
              }}
            >
              <BrandMark size={26} />
              OpenCMS
            </Link>
            {links.bar.map(l => {
              const active = pathname === l.to || pathname.startsWith(`${l.to}/`);
              return (
                <Button
                  key={l.to}
                  component={RouterLink}
                  to={l.to}
                  startIcon={MENU_ICONS[l.to]}
                  aria-current={active ? 'page' : undefined}
                  sx={{
                    color: active ? 'primary.main' : 'text.secondary',
                    bgcolor: active ? 'action.selected' : 'transparent',
                    fontWeight: active ? 600 : 500,
                    px: 1.5,
                    '&:hover': {
                      bgcolor: active ? 'action.selected' : 'action.hover',
                      color: active ? 'primary.main' : 'text.primary',
                    },
                  }}
                >
                  {l.label}
                </Button>
              );
            })}
            <Box sx={{ flexGrow: 1 }} />
            {user && <NotificationBell />}
            <IconButton component="a" href={helpLinkFrom(pathname + search)} target="_blank" rel="noopener" aria-label="Help (opens in a new tab)" title="Help" color="inherit">
              <HelpOutlineIcon fontSize="small" />
            </IconButton>
            <Divider orientation="vertical" flexItem sx={{ display: { xs: 'none', sm: 'block' }, my: 1.75, mx: 0.5 }} />
            <Button
              id="account-button"
              color="inherit"
              endIcon={<ArrowDropDownIcon />}
              aria-haspopup="true"
              aria-controls={accountMenu ? 'account-menu' : undefined}
              aria-expanded={accountMenu ? 'true' : undefined}
              onClick={e => setAccountMenu(e.currentTarget)}
              sx={{ minWidth: 0, pl: 0.75, pr: 1, gap: 1, color: 'text.primary' }}
            >
              <Avatar
                aria-hidden="true"
                sx={{
                  width: 26,
                  height: 26,
                  fontSize: '0.72rem',
                  fontWeight: 600,
                  bgcolor: 'primary.main',
                  color: 'primary.contrastText',
                }}
              >
                {userInitials(user?.name, user?.email)}
              </Avatar>
              <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: { xs: 110, sm: 'none' } }}>{user?.name}</Box>
            </Button>
            <Menu
              id="account-menu"
              anchorEl={accountMenu}
              open={!!accountMenu}
              onClose={() => setAccountMenu(null)}
              anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
              transformOrigin={{ vertical: 'top', horizontal: 'right' }}
              slotProps={{ paper: { sx: { minWidth: 220 } }, list: { 'aria-labelledby': 'account-button' } }}
            >
              {user && (
                <Box sx={{ px: 2, py: 1.25 }}>
                  <Typography variant="subtitle2" noWrap>{user.name}</Typography>
                  <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{user.email}</Typography>
                </Box>
              )}
              {user && <Divider sx={{ my: 0.5 }} />}
              {links.menu.map(l => (
                <MenuItem key={l.to} component={RouterLink} to={l.to} onClick={() => setAccountMenu(null)}>
                  <ListItemIcon>{MENU_ICONS[l.to]}</ListItemIcon>{l.label}
                </MenuItem>
              ))}
              <Divider sx={{ my: 0.5 }} />
              <MenuItem onClick={handleLogout}>
                <ListItemIcon><LogoutIcon fontSize="small" /></ListItemIcon>Sign out
              </MenuItem>
            </Menu>
          </Toolbar>
        </Container>
      </AppBar>
      <Container
        id={SKIP_LINK_TARGET_ID}
        tabIndex={-1}
        maxWidth={maxWidth}
        component="main"
        sx={{
          py: { xs: 2.5, sm: 3.5 },
          flex: 1,
          ...(lockedViewport ? {
            pb: { md: 0 },
            minHeight: { md: 0 },
            display: { md: 'flex' },
            flexDirection: { md: 'column' },
            overflow: { md: 'hidden' },
          } : {}),
          '&:focus': { outline: 'none' },
        }}
      >
        {breadcrumbs && breadcrumbs.length > 0 && (
          <Breadcrumbs
            aria-label="Breadcrumb"
            separator={<NavigateNextIcon fontSize="small" sx={{ color: 'text.disabled' }} />}
            sx={{ mb: 1.5, typography: 'body2', flexShrink: 0 }}
          >
            {breadcrumbs.map((b, i) =>
              b.to ? (
                <Link
                  key={i}
                  component={RouterLink}
                  to={b.to}
                  underline="hover"
                  color="text.secondary"
                  sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, '&:hover': { color: 'primary.main' } }}
                >
                  {i === 0 && b.to === '/' && <HomeOutlinedIcon sx={{ fontSize: 16 }} aria-hidden="true" />}
                  {b.label}
                </Link>
              ) : (
                <Typography key={i} variant="body2" color="text.primary" sx={{ fontWeight: 500 }}>{b.label}</Typography>
              ),
            )}
          </Breadcrumbs>
        )}
        {children}
      </Container>
    </Box>
  );
}
