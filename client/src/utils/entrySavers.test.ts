import { describe, expect, it, vi } from 'vitest';
import { EntrySavers, hasConflict, hasUnsavedChanges, shownStatus } from './entrySavers';

const saver = (ok: boolean) => ({ flush: vi.fn(async () => ok) });

describe('EntrySavers', () => {
  it('saves the open translation too before anything uses the saved entry', async () => {
    const savers = new EntrySavers();
    const main = saver(true);
    const translation = saver(true);
    savers.main = main;
    savers.translation = translation;
    expect(await savers.saveAll()).toBe(true);
    expect(main.flush).toHaveBeenCalledOnce();
    expect(translation.flush).toHaveBeenCalledOnce();
  });

  it('fails when the translation couldn’t be saved', async () => {
    const savers = new EntrySavers();
    savers.main = saver(true);
    savers.translation = saver(false);
    expect(await savers.saveAll()).toBe(false);
  });

  it('stops at the first one that couldn’t be saved', async () => {
    const savers = new EntrySavers();
    const translation = saver(true);
    savers.main = saver(false);
    savers.translation = translation;
    expect(await savers.saveAll()).toBe(false);
    expect(translation.flush).not.toHaveBeenCalled();
  });

  it('tries the shown one again: the translation while one is open', () => {
    const savers = new EntrySavers();
    const main = saver(true);
    const translation = saver(true);
    savers.main = main;
    savers.translation = translation;
    void savers.retry(true);
    expect(translation.flush).toHaveBeenCalledOnce();
    expect(main.flush).not.toHaveBeenCalled();
    void savers.retry(false);
    expect(main.flush).toHaveBeenCalledOnce();
  });
});

describe('save statuses', () => {
  it('shows the open translation’s status, else the entry’s', () => {
    expect(shownStatus({ main: 'saved', translation: 'error' })).toBe('error');
    expect(shownStatus({ main: 'pending', translation: null })).toBe('pending');
  });

  it('has unsaved changes when either has', () => {
    expect(hasUnsavedChanges({ main: 'saved', translation: 'pending' })).toBe(true);
    expect(hasUnsavedChanges({ main: 'saving', translation: null })).toBe(true);
    expect(hasUnsavedChanges({ main: 'saved', translation: 'saved' })).toBe(false);
  });

  it('has a conflict when either has', () => {
    expect(hasConflict({ main: 'saved', translation: 'conflict' })).toBe(true);
    expect(hasConflict({ main: 'conflict', translation: null })).toBe(true);
    expect(hasConflict({ main: 'saved', translation: 'error' })).toBe(false);
  });
});
