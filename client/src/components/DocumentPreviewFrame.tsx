import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Typography from '@mui/material/Typography';
import {
  PREVIEW_FRAME_HEIGHT,
  PREVIEW_FRAME_MIN_HEIGHT,
  PREVIEW_ZOOM_MODES,
  computePreviewZoom,
  countDocumentSheets,
  type PreviewZoom,
} from '../utils/previewSplit';

export interface DocumentPreviewFrameProps {
  html: string;
  title: string;
  subtitle?: string;
}

// Shared document preview frame used identically by the Entry previewer (DocumentPanel)
// and the Template previewer (TemplateEditorPage). Renders print-faithful page sheets
// with live ResizeObserver fit scaling and explicit zoom controls while keeping `srcDoc`
// directly on the sandboxed iframe (no scripts allowed).
export function DocumentPreviewFrame({ html, title, subtitle }: DocumentPreviewFrameProps) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const [zoom, setZoom] = useState<PreviewZoom>('fit');
  const [loaded, setLoaded] = useState(false);
  const pageCount = useMemo(() => countDocumentSheets(html), [html]);

  const applyZoom = useCallback(() => {
    const el = frameRef.current;
    const root = el?.contentDocument?.documentElement;
    if (!el || !root) return;
    root.style.zoom = String(computePreviewZoom(zoom, el.clientWidth));
  }, [zoom]);

  useEffect(() => {
    const el = frameRef.current;
    if (!loaded || !el) return;
    applyZoom();
    const observer = new ResizeObserver(applyZoom);
    observer.observe(el);
    return () => observer.disconnect();
  }, [loaded, applyZoom, html]);

  return (
    <Box data-testid="document-preview-frame">
      <Stack
        direction="row"
        spacing={1}
        useFlexGap
        sx={{
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          mb: 1,
          gap: 1,
        }}
      >
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', minWidth: 0 }}>
          <Chip size="small" variant="outlined" label={`${pageCount} ${pageCount === 1 ? 'page' : 'pages'}`} />
          {subtitle && (
            <Typography variant="caption" color="text.secondary" noWrap>
              {subtitle}
            </Typography>
          )}
        </Stack>
        <ToggleButtonGroup
          size="small"
          exclusive
          value={zoom}
          aria-label="Preview zoom"
          onChange={(_, v: PreviewZoom | null) => v && setZoom(v)}
        >
          {PREVIEW_ZOOM_MODES.map(mode => (
            <ToggleButton key={String(mode)} value={mode} sx={{ py: 0.25, px: 1, fontSize: '0.75rem' }}>
              {mode === 'fit' ? 'Fit' : `${mode}%`}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
      </Stack>

      {/* No allow-scripts: nothing in the preview executes; allow-same-origin only allows
          this page's ResizeObserver to adjust document zoom smoothly during resize drags. */}
      <Box
        component="iframe"
        ref={frameRef}
        title={title}
        sandbox="allow-same-origin"
        srcDoc={html}
        onLoad={() => { setLoaded(true); applyZoom(); }}
        sx={{
          display: 'block',
          width: '100%',
          height: PREVIEW_FRAME_HEIGHT,
          minHeight: PREVIEW_FRAME_MIN_HEIGHT,
          border: 1,
          borderColor: 'divider',
          borderRadius: 1,
          bgcolor: 'grey.200',
        }}
      />
    </Box>
  );
}
