// Coordinated sticky positioning offsets and z-index layers so sticky top bars,
// project/team tabs, editor toolbars, and sticky sidebars never collide.
export const APP_BAR_HEIGHT = 58;
export const STICKY_GAP = 12;
export const EDITOR_BAR_HEIGHT = 76;

export const STICKY_Z_INDEX = {
  appBar: 1100,
  subBar: 1050,
  sidebar: 10,
} as const;

export type StickyRegion = 'appBar' | 'tabs' | 'editorBar' | 'sidebar' | 'editorSidebar';

export function stickyTopFor(region: StickyRegion): number {
  switch (region) {
    case 'appBar':
      return 0;
    case 'tabs':
    case 'editorBar':
      return APP_BAR_HEIGHT;
    case 'sidebar':
      return APP_BAR_HEIGHT + STICKY_GAP;
    case 'editorSidebar':
      return APP_BAR_HEIGHT + EDITOR_BAR_HEIGHT + STICKY_GAP;
  }
}

export function stickyMaxHeight(region: 'sidebar' | 'editorSidebar'): string {
  return `calc(100vh - ${stickyTopFor(region) + 16}px)`;
}

// Desktop bounded editor shell: pins the editor action bar as a non-overlapping header
// above an independent scroll region (`stickyEditorBodySx`) so scrolled controls never sit
// hidden underneath sticky headers during clicks, keyboard focus, or scrollIntoView.
export const stickyEditorShellSx = {
  display: 'flex',
  flexDirection: 'column',
  gap: 2.5,
  flex: { md: 1 },
  minHeight: { md: 0 },
  overflow: { md: 'hidden' },
} as const;

export const stickyEditorBodySx = {
  flex: { md: 1 },
  minHeight: { md: 0 },
  overflowY: { md: 'auto' },
  pb: { md: 3.5 },
} as const;

// Shared sx for desktop pinned editor action bars (Entry, Template, Schema builders).
export const stickyEditorBarSx = {
  flexShrink: 0,
  zIndex: STICKY_Z_INDEX.subBar,
  bgcolor: 'background.paper',
  border: 1,
  borderColor: 'divider',
  borderRadius: 2.5,
  px: { xs: 1.5, sm: 2 },
  py: 1.5,
  boxShadow: '0 2px 8px rgba(15, 23, 42, 0.06)',
} as const;
