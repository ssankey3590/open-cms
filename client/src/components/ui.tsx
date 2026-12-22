import type { ChangeEvent, ReactElement, ReactNode } from 'react';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutlineOutlined';
import Box from '@mui/material/Box';
import MuiCard from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import CardHeader from '@mui/material/CardHeader';
import MuiCheckbox from '@mui/material/Checkbox';
import CircularProgress from '@mui/material/CircularProgress';
import MuiDialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import FormControlLabel from '@mui/material/FormControlLabel';
import Stack from '@mui/material/Stack';
import Tab from '@mui/material/Tab';
import MuiTabs from '@mui/material/Tabs';
import Typography from '@mui/material/Typography';
import { STICKY_Z_INDEX, stickyTopFor } from '../utils/stickyLayout';

// The app's own compositions of MUI components, shared by the pages.

// A titled section of a page. Browser tests find cards by their h2.
export function Card({ title, actions, children }: { title?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <MuiCard component="section">
      {(title || actions) && (
        <CardHeader
          component="header"
          title={title}
          action={actions}
          slotProps={{
            title: { component: 'h2', variant: 'subtitle1', sx: { fontWeight: 600 } },
            action: { sx: { alignSelf: 'center', m: 0 } },
          }}
          sx={{ borderBottom: 1, borderColor: 'divider', py: 1.5, bgcolor: 'action.hover' }}
        />
      )}
      <CardContent>{children}</CardContent>
    </MuiCard>
  );
}

export function CheckboxField({ label, checked, onChange, disabled, inputLabel }: {
  label: ReactNode;
  checked: boolean;
  onChange: (e: ChangeEvent<HTMLInputElement>) => void;
  disabled?: boolean;
  // An accessible name for the checkbox itself, when the visible label isn't enough.
  inputLabel?: string;
}) {
  return (
    <FormControlLabel
      label={label}
      disabled={disabled}
      control={<MuiCheckbox size="small" checked={checked} onChange={onChange} slotProps={{ input: inputLabel ? { 'aria-label': inputLabel } : {} }} />}
    />
  );
}

export function Dialog({ open, title, onClose, children, actions, maxWidth = 'sm' }: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  actions: ReactNode;
  maxWidth?: 'xs' | 'sm' | 'md' | 'lg';
}) {
  return (
    <MuiDialog open={open} onClose={onClose} fullWidth maxWidth={maxWidth}>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent dividers>{children}</DialogContent>
      <DialogActions>{actions}</DialogActions>
    </MuiDialog>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <Typography
      role="alert"
      variant="body2"
      color="error"
      sx={{ display: 'inline-flex', alignItems: 'flex-start', gap: 0.75, fontWeight: 500 }}
    >
      <ErrorOutlineIcon fontSize="small" aria-hidden="true" sx={{ mt: '1px', flexShrink: 0 }} />
      <Box component="span">{children}</Box>
    </Typography>
  );
}

export function Muted({ children }: { children: ReactNode }) {
  return <Typography variant="body2" color="text.secondary">{children}</Typography>;
}

export function EmptyState({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return (
    <Stack
      direction="row"
      spacing={1.5}
      sx={{
        alignItems: 'center',
        py: 2.5,
        px: 2,
        borderRadius: 2,
        border: 1,
        borderStyle: 'dashed',
        borderColor: 'divider',
        bgcolor: 'background.default',
        color: 'text.secondary',
      }}
    >
      {icon && (
        <Box sx={{ display: 'flex', color: 'text.disabled', flexShrink: 0 }} aria-hidden="true">
          {icon}
        </Box>
      )}
      <Typography variant="body2" color="text.secondary">{children}</Typography>
    </Stack>
  );
}

export function Tabs<T extends string>({ tabs, active, onChange, sticky = false }: {
  tabs: { id: T; label: string; icon?: ReactElement }[];
  active: T;
  onChange: (id: T) => void;
  sticky?: boolean;
}) {
  const tabsEl = (
    <MuiTabs
      value={active}
      onChange={(_, id: T) => onChange(id)}
      variant="scrollable"
      scrollButtons="auto"
      sx={{ borderBottom: 1, borderColor: 'divider', mb: sticky ? 0 : 3 }}
    >
      {tabs.map(t => (
        <Tab
          key={t.id}
          value={t.id}
          label={t.label}
          icon={t.icon}
          iconPosition="start"
          sx={{ gap: 0.75, minHeight: 44 }}
        />
      ))}
    </MuiTabs>
  );
  if (!sticky) return tabsEl;
  return (
    <Box
      data-testid="sticky-tabs"
      sx={{
        position: 'sticky',
        top: stickyTopFor('tabs'),
        zIndex: STICKY_Z_INDEX.subBar,
        bgcolor: 'background.default',
        pt: 0.5,
        mb: 3,
      }}
    >
      {tabsEl}
    </Box>
  );
}

// A whole page waiting for its first data (signing in): the spinner index.html shows
// while the app boots, in the same place, so the two run on as one.
export function PageLoading() {
  return (
    <Box sx={{ position: 'fixed', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', bgcolor: 'background.default' }}>
      <CircularProgress aria-label="Loading OpenCMS" />
    </Box>
  );
}

export function Loading() {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, py: 1, color: 'text.secondary' }}>
      <CircularProgress size={16} color="inherit" />
      <Typography variant="body2">Loading…</Typography>
    </Box>
  );
}
