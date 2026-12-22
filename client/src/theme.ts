import { createTheme } from '@mui/material/styles';

// Editorial Material UI theme with light and dark color schemes. CSS variables
// (--mui-palette-…) let plain CSS (rich text, help articles) follow the scheme too.
export const theme = createTheme({
  // A class on <html> rather than the media query, so a person's own choice can override
  // the device's (Settings). index.html sets it before the app loads.
  cssVariables: { colorSchemeSelector: 'class' },
  shape: { borderRadius: 10 },
  typography: {
    fontFamily: '"Roboto", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    h4: { fontSize: '1.75rem', fontWeight: 600, letterSpacing: '-0.02em', lineHeight: 1.25 },
    h5: { fontSize: '1.375rem', fontWeight: 600, letterSpacing: '-0.015em', lineHeight: 1.3 },
    h6: { fontSize: '1.0625rem', fontWeight: 600, letterSpacing: '-0.01em', lineHeight: 1.35 },
    subtitle1: { fontSize: '0.975rem', fontWeight: 600, lineHeight: 1.4 },
    subtitle2: { fontSize: '0.875rem', fontWeight: 600, lineHeight: 1.4 },
    body1: { fontSize: '0.9375rem', lineHeight: 1.6 },
    body2: { fontSize: '0.875rem', lineHeight: 1.55 },
    caption: { fontSize: '0.78125rem', lineHeight: 1.45 },
    button: { textTransform: 'none', fontWeight: 500, letterSpacing: '0.005em' },
  },
  colorSchemes: {
    light: {
      palette: {
        primary: { main: '#2952cc', light: '#5579e6', dark: '#1c3ba0', contrastText: '#ffffff' },
        secondary: { main: '#4f46e5', light: '#818cf8', dark: '#3730a3' },
        success: { main: '#15803d', light: '#22c55e', dark: '#166534' },
        warning: { main: '#b45309', light: '#f59e0b', dark: '#92400e' },
        error: { main: '#dc2626', light: '#ef4444', dark: '#b91c1c' },
        info: { main: '#0369a1', light: '#0ea5e9', dark: '#075985' },
        background: { default: '#f5f7fb', paper: '#ffffff' },
        text: { primary: '#0f172a', secondary: '#475569', disabled: '#94a3b8' },
        divider: 'rgba(15, 23, 42, 0.1)',
        action: {
          hover: 'rgba(15, 23, 42, 0.04)',
          selected: 'rgba(41, 82, 204, 0.08)',
        },
      },
    },
    dark: {
      palette: {
        primary: { main: '#7ea2ff', light: '#a5bfff', dark: '#547ce8', contrastText: '#0b1020' },
        secondary: { main: '#a5b4fc', light: '#c7d2fe', dark: '#818cf8' },
        success: { main: '#4ade80', light: '#86efac', dark: '#22c55e' },
        warning: { main: '#fbbf24', light: '#fcd34d', dark: '#d97706' },
        error: { main: '#f87171', light: '#fca5a5', dark: '#ef4444' },
        info: { main: '#38bdf8', light: '#7dd3fc', dark: '#0284c7' },
        background: { default: '#0c111b', paper: '#131a26' },
        text: { primary: '#f1f5f9', secondary: '#94a3b8', disabled: '#64748b' },
        divider: 'rgba(148, 163, 184, 0.16)',
        action: {
          hover: 'rgba(241, 245, 249, 0.05)',
          selected: 'rgba(126, 162, 255, 0.14)',
        },
      },
    },
  },
  components: {
    // A dense admin UI: compact fields everywhere, so pages don't repeat size="small".
    MuiTextField: { defaultProps: { size: 'small' } },
    MuiFormControl: { defaultProps: { size: 'small' } },
    MuiSelect: { defaultProps: { size: 'small' } },
    MuiTable: { defaultProps: { size: 'small' } },
    MuiCard: {
      defaultProps: { variant: 'outlined' },
      styleOverrides: {
        root: ({ theme }) => ({
          borderRadius: 12,
          borderColor: theme.vars.palette.divider,
          backgroundImage: 'none',
          boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
          ...theme.applyStyles('dark', {
            boxShadow: '0 1px 2px rgba(0, 0, 0, 0.25)',
          }),
        }),
      },
    },
    MuiCardHeader: {
      styleOverrides: {
        root: { paddingLeft: 20, paddingRight: 20 },
      },
    },
    MuiCardContent: {
      styleOverrides: {
        root: {
          padding: 20,
          '&:last-child': { paddingBottom: 20 },
        },
      },
    },
    MuiPaper: {
      styleOverrides: {
        root: { backgroundImage: 'none' },
        outlined: ({ theme }) => ({
          borderColor: theme.vars.palette.divider,
        }),
      },
    },
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: {
        root: {
          borderRadius: 8,
          fontWeight: 500,
          minHeight: 34,
          paddingLeft: 14,
          paddingRight: 14,
          transition: 'background-color 150ms ease, border-color 150ms ease, color 150ms ease',
        },
        sizeSmall: { minHeight: 30, paddingLeft: 10, paddingRight: 10 },
        sizeLarge: { minHeight: 42, paddingTop: 10, paddingBottom: 10, fontSize: '0.95rem' },
        outlined: ({ theme }) => ({
          borderColor: theme.vars.palette.divider,
          '&:hover': {
            borderColor: theme.vars.palette.text.disabled,
          },
        }),
      },
    },
    MuiIconButton: {
      styleOverrides: {
        root: { borderRadius: 8, minWidth: 34, minHeight: 34 },
        sizeSmall: { minWidth: 30, minHeight: 30 },
      },
    },
    MuiChip: {
      styleOverrides: {
        root: { fontWeight: 500, borderRadius: 7 },
        sizeSmall: { height: 24, fontSize: '0.75rem' },
      },
    },
    MuiTab: {
      styleOverrides: {
        root: ({ theme }) => ({
          minHeight: 42,
          minWidth: 'auto',
          paddingLeft: 10,
          paddingRight: 10,
          fontSize: '0.85rem',
          borderTopLeftRadius: 8,
          borderTopRightRadius: 8,
          fontWeight: 500,
          color: theme.vars.palette.text.secondary,
          transition: 'color 150ms ease, background-color 150ms ease',
          '&:hover': {
            color: theme.vars.palette.text.primary,
            backgroundColor: theme.vars.palette.action.hover,
          },
          '&.Mui-selected': {
            color: theme.vars.palette.primary.main,
            fontWeight: 600,
          },
        }),
      },
    },
    MuiTabs: {
      styleOverrides: {
        indicator: { height: 2.5, borderTopLeftRadius: 2, borderTopRightRadius: 2 },
      },
    },
    MuiTableHead: {
      styleOverrides: {
        root: ({ theme }) => ({
          backgroundColor: theme.vars.palette.action.hover,
        }),
      },
    },
    MuiTableCell: {
      styleOverrides: {
        root: ({ theme }) => ({
          borderBottomColor: theme.vars.palette.divider,
          fontVariantNumeric: 'tabular-nums',
        }),
        head: ({ theme }) => ({
          fontWeight: 600,
          fontSize: '0.8125rem',
          letterSpacing: '0.01em',
          color: theme.vars.palette.text.secondary,
          paddingTop: 10,
          paddingBottom: 10,
        }),
        body: {
          paddingTop: 11,
          paddingBottom: 11,
        },
      },
    },
    MuiTableRow: {
      styleOverrides: {
        root: ({ theme }) => ({
          transition: 'background-color 120ms ease',
          '&:last-child td': { borderBottom: 0 },
          'tbody &:hover': { backgroundColor: theme.vars.palette.action.hover },
        }),
      },
    },
    MuiOutlinedInput: {
      styleOverrides: {
        root: { borderRadius: 8 },
      },
    },
    MuiDialog: {
      styleOverrides: {
        paper: { borderRadius: 14 },
      },
    },
    MuiDialogTitle: {
      styleOverrides: {
        root: { fontWeight: 600, fontSize: '1.125rem', padding: '18px 22px' },
      },
    },
    MuiDialogContent: {
      styleOverrides: {
        root: { padding: '20px 22px' },
      },
    },
    MuiDialogActions: {
      styleOverrides: {
        root: { padding: '14px 22px', gap: 8 },
      },
    },
    MuiMenu: {
      styleOverrides: {
        paper: ({ theme }) => ({
          borderRadius: 10,
          border: `1px solid ${theme.vars.palette.divider}`,
          marginTop: 4,
          boxShadow: '0 8px 24px rgba(15, 23, 42, 0.12)',
          ...theme.applyStyles('dark', {
            boxShadow: '0 10px 28px rgba(0, 0, 0, 0.45)',
          }),
        }),
      },
    },
    MuiMenuItem: {
      styleOverrides: {
        root: { borderRadius: 6, marginLeft: 4, marginRight: 4 },
      },
    },
    MuiAlert: {
      styleOverrides: {
        root: { borderRadius: 10 },
      },
    },
    MuiToggleButtonGroup: {
      styleOverrides: {
        root: { borderRadius: 8 },
      },
    },
    MuiToggleButton: {
      styleOverrides: {
        root: { borderRadius: 8, textTransform: 'none', fontWeight: 500 },
      },
    },
    MuiListItemButton: {
      styleOverrides: {
        root: { borderRadius: 8 },
      },
    },
    MuiLink: {
      defaultProps: { underline: 'hover' },
    },
  },
});

// Where the browser keeps the chosen mode ('system' | 'light' | 'dark'): a copy of the
// account's setting, so pages apply it before anyone signs in. index.html reads it too.
export const COLOR_SCHEME_STORAGE_KEY = 'opencms-color-scheme';

// sx for a native file input inside a `Button component="label"`: hidden from view, but
// still in the page for screen readers and for tests that set its files.
export const visuallyHidden = { position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clipPath: 'inset(50%)', whiteSpace: 'nowrap' } as const;
