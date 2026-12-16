import Box from '@mui/material/Box';
import type { SxProps, Theme } from '@mui/material/styles';

// Geometric OpenCMS mark: layered content blocks/pages inside a rounded frame.
// Uses currentColor so it inherits the theme palette (primary.main, text.primary, etc.).
export function BrandMark({ size = 26, sx }: { size?: number; sx?: SxProps<Theme> }) {
  return (
    <Box
      component="svg"
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      sx={{ width: size, height: size, flexShrink: 0, display: 'block', color: 'primary.main', ...sx }}
    >
      <rect x="2" y="2" width="28" height="28" rx="8" fill="currentColor" fillOpacity="0.12" />
      <rect x="2.75" y="2.75" width="26.5" height="26.5" rx="7.25" stroke="currentColor" strokeOpacity="0.28" strokeWidth="1.5" />
      {/* Structured modular document blocks */}
      <rect x="8" y="8" width="16" height="4.5" rx="1.5" fill="currentColor" />
      <rect x="8" y="14.75" width="7" height="9.25" rx="1.5" fill="currentColor" fillOpacity="0.82" />
      <rect x="17" y="14.75" width="7" height="3.75" rx="1.5" fill="currentColor" fillOpacity="0.52" />
      <rect x="17" y="20.25" width="7" height="3.75" rx="1.5" fill="currentColor" fillOpacity="0.34" />
    </Box>
  );
}
