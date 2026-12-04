import { createTheme } from '@mui/material/styles';

// Stock Material Design, light or dark. CSS variables (--mui-palette-…) let plain CSS
// (rich text, help articles) follow the scheme too.
export const theme = createTheme({
  // A class on <html> rather than the media query, so a person's own choice can override
  // the device's (Settings). index.html sets it before the app loads.
  cssVariables: { colorSchemeSelector: 'class' },
  colorSchemes: { light: true, dark: true },
  components: {
    // A dense admin UI: compact fields everywhere, so pages don't repeat size="small".
    MuiTextField: { defaultProps: { size: 'small' } },
    MuiFormControl: { defaultProps: { size: 'small' } },
    MuiSelect: { defaultProps: { size: 'small' } },
    MuiTable: { defaultProps: { size: 'small' } },
    MuiCard: { defaultProps: { variant: 'outlined' } },
  },
});

// Where the browser keeps the chosen mode ('system' | 'light' | 'dark'): a copy of the
// account's setting, so pages apply it before anyone signs in. index.html reads it too.
export const COLOR_SCHEME_STORAGE_KEY = 'opencms-color-scheme';

// sx for a native file input inside a `Button component="label"`: hidden from view, but
// still in the page for screen readers and for tests that set its files.
export const visuallyHidden = { position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clipPath: 'inset(50%)', whiteSpace: 'nowrap' } as const;
