import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import DragIndicatorIcon from '@mui/icons-material/DragIndicator';
import Box from '@mui/material/Box';
import Tooltip from '@mui/material/Tooltip';
import type { Breakpoint, Theme } from '@mui/material/styles';
import useMediaQuery from '@mui/material/useMediaQuery';
import {
  SPLIT_DEFAULTS,
  clampSplitPercent,
  loadSplitPercent,
  nextSplitPercentFromKey,
  saveSplitPercent,
  splitPercentFromPointer,
} from '../utils/previewSplit';

export interface ResizableSplitProps {
  left: ReactNode;
  right?: ReactNode;
  storageKey: string;
  defaultLeftPercent?: number;
  minLeftPercent?: number;
  maxLeftPercent?: number;
  desktopBreakpoint?: Breakpoint;
  ariaLabel?: string;
  stickyRight?: boolean;
  rightStickyTop?: number | string;
}

// Desktop-only horizontal split pane with a draggable, keyboard-accessible divider.
// Below `desktopBreakpoint`, panes stack vertically in a single column so narrow
// viewports never scroll horizontally.
export function ResizableSplit({
  left,
  right,
  storageKey,
  defaultLeftPercent = SPLIT_DEFAULTS.defaultPercent,
  minLeftPercent = SPLIT_DEFAULTS.minPercent,
  maxLeftPercent = SPLIT_DEFAULTS.maxPercent,
  desktopBreakpoint = 'lg',
  ariaLabel = 'Resize preview pane',
  stickyRight = false,
  rightStickyTop = 16,
}: ResizableSplitProps) {
  const isDesktop = useMediaQuery((theme: Theme) => theme.breakpoints.up(desktopBreakpoint), { noSsr: true });
  const bounds = { min: minLeftPercent, max: maxLeftPercent };
  const [leftPercent, setLeftPercent] = useState<number>(() =>
    loadSplitPercent(storageKey, defaultLeftPercent, bounds),
  );
  const [dragging, setDragging] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const commitPercent = useCallback((next: number) => {
    const clamped = clampSplitPercent(next, { min: minLeftPercent, max: maxLeftPercent });
    setLeftPercent(clamped);
    saveSplitPercent(storageKey, clamped);
  }, [maxLeftPercent, minLeftPercent, storageKey]);

  const resetSplit = useCallback(() => {
    commitPercent(defaultLeftPercent);
  }, [commitPercent, defaultLeftPercent]);

  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: PointerEvent) => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      commitPercent(splitPercentFromPointer(e.clientX, rect.left, rect.width, { min: minLeftPercent, max: maxLeftPercent }));
    };
    const onUp = () => setDragging(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [dragging, commitPercent, minLeftPercent, maxLeftPercent]);

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    setDragging(true);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const next = nextSplitPercentFromKey(leftPercent, e.key, defaultLeftPercent, {
      min: minLeftPercent,
      max: maxLeftPercent,
    });
    if (next === null) return;
    e.preventDefault();
    commitPercent(next);
  };

  const hasRight = right !== null && right !== undefined && right !== false;

  if (!isDesktop) {
    return (
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
        <Box sx={{ minWidth: 0 }}>{left}</Box>
        {hasRight && <Box sx={{ minWidth: 0 }}>{right}</Box>}
      </Box>
    );
  }

  return (
    <Box
      ref={containerRef}
      data-testid={`resizable-split-${storageKey}`}
      sx={{
        display: 'grid',
        gridTemplateColumns: hasRight ? `minmax(0, ${leftPercent}%) 16px minmax(0, ${100 - leftPercent}%)` : 'minmax(0, 1fr)',
        alignItems: 'start',
        width: '100%',
        minWidth: 0,
      }}
    >
      <Box sx={{ minWidth: 0, pointerEvents: dragging ? 'none' : 'auto' }}>
        {left}
      </Box>

      {hasRight && (
        <Tooltip title="Drag to resize · Double-click or press Enter to reset" placement="top" arrow>
          <Box
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label={ariaLabel}
            aria-valuenow={Math.round(leftPercent)}
            aria-valuemin={minLeftPercent}
            aria-valuemax={maxLeftPercent}
            onPointerDown={handlePointerDown}
            onDoubleClick={resetSplit}
            onKeyDown={handleKeyDown}
            sx={{
              alignSelf: 'stretch',
              minHeight: 160,
              cursor: 'col-resize',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              position: 'relative',
              touchAction: 'none',
              borderRadius: 1,
              transition: 'background-color 150ms ease',
              '&::before': {
                content: '""',
                position: 'absolute',
                top: 8,
                bottom: 8,
                left: '50%',
                width: dragging ? 3 : 2,
                transform: 'translateX(-50%)',
                borderRadius: 2,
                bgcolor: dragging ? 'primary.main' : 'divider',
                transition: 'background-color 150ms ease, width 150ms ease',
              },
              '&:hover::before, &:focus-visible::before': {
                bgcolor: 'primary.main',
                width: 3,
              },
              '&:hover, &:focus-visible': {
                bgcolor: 'action.hover',
              },
            }}
          >
            <Box
              aria-hidden="true"
              sx={{
                position: 'sticky',
                top: '35vh',
                zIndex: 1,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 16,
                height: 36,
                borderRadius: 1,
                bgcolor: dragging ? 'primary.main' : 'background.paper',
                color: dragging ? 'primary.contrastText' : 'text.secondary',
                border: 1,
                borderColor: dragging ? 'primary.main' : 'divider',
                boxShadow: 1,
                transition: 'background-color 150ms ease, color 150ms ease, border-color 150ms ease',
              }}
            >
              <DragIndicatorIcon sx={{ fontSize: 14 }} />
            </Box>
          </Box>
        </Tooltip>
      )}

      {hasRight && (
        <Box
          sx={{
            minWidth: 0,
            pointerEvents: dragging ? 'none' : 'auto',
            ...(stickyRight ? { position: 'sticky', top: rightStickyTop } : {}),
          }}
        >
          {right}
        </Box>
      )}
    </Box>
  );
}
