import { describe, expect, it } from 'vitest';
import {
  APP_BAR_HEIGHT,
  EDITOR_BAR_HEIGHT,
  STICKY_GAP,
  STICKY_Z_INDEX,
  stickyMaxHeight,
  stickyTopFor,
} from './stickyLayout';

describe('stickyLayout', () => {
  it('stacks sticky regions cleanly without overlapping each other', () => {
    expect(stickyTopFor('appBar')).toBe(0);
    expect(stickyTopFor('tabs')).toBe(APP_BAR_HEIGHT);
    expect(stickyTopFor('editorBar')).toBe(APP_BAR_HEIGHT);
    expect(stickyTopFor('sidebar')).toBe(APP_BAR_HEIGHT + STICKY_GAP);
    expect(stickyTopFor('editorSidebar')).toBe(APP_BAR_HEIGHT + EDITOR_BAR_HEIGHT + STICKY_GAP);
    expect(stickyTopFor('editorSidebar')).toBeGreaterThan(stickyTopFor('editorBar'));
  });

  it('keeps z-index layers ordered below MUI modals and menus', () => {
    expect(STICKY_Z_INDEX.appBar).toBeGreaterThan(STICKY_Z_INDEX.subBar);
    expect(STICKY_Z_INDEX.subBar).toBeGreaterThan(STICKY_Z_INDEX.sidebar);
    expect(STICKY_Z_INDEX.appBar).toBeLessThanOrEqual(1100);
  });

  it('computes viewport-safe max heights for sticky sidebars', () => {
    expect(stickyMaxHeight('sidebar')).toBe(`calc(100vh - ${APP_BAR_HEIGHT + STICKY_GAP + 16}px)`);
    expect(stickyMaxHeight('editorSidebar')).toBe(`calc(100vh - ${APP_BAR_HEIGHT + EDITOR_BAR_HEIGHT + STICKY_GAP + 16}px)`);
  });
});
