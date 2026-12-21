import { describe, expect, it } from 'vitest';
import {
  MIN_TOUCH_TARGET_PX,
  SKIP_LINK_TARGET_ID,
  saveStatusPresentation,
} from './uxFeedback';

describe('uxFeedback', () => {
  it('maps every save status to a distinct tone, icon kind, and plain-language label', () => {
    expect(saveStatusPresentation('saved')).toEqual({
      label: 'All changes saved',
      tone: 'success',
      icon: 'check',
    });
    expect(saveStatusPresentation('pending')).toEqual({
      label: 'Unsaved changes',
      tone: 'warning',
      icon: 'pending',
    });
    expect(saveStatusPresentation('saving')).toEqual({
      label: 'Saving…',
      tone: 'info',
      icon: 'spinner',
    });
    expect(saveStatusPresentation('invalid')).toEqual({
      label: 'Not saved: fix the highlighted fields',
      tone: 'error',
      icon: 'error',
    });
    expect(saveStatusPresentation('error')).toEqual({
      label: 'Couldn’t save',
      tone: 'error',
      icon: 'error',
    });
    expect(saveStatusPresentation('conflict')).toEqual({
      label: 'Not saved',
      tone: 'warning',
      icon: 'error',
    });
  });

  it('defines accessible skip-link target and mobile touch target standards', () => {
    expect(SKIP_LINK_TARGET_ID).toBe('main-content');
    expect(MIN_TOUCH_TARGET_PX).toBeGreaterThanOrEqual(30);
  });
});
