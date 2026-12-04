import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Autosaver, type SaveStatus } from './autosaver';

// A save() whose calls resolve or reject when the test says so.
function controlledSave() {
  const calls: { value: string; resolve: () => void; reject: (e: unknown) => void }[] = [];
  const save = vi.fn((value: string) => new Promise<void>((resolve, reject) => { calls.push({ value, resolve, reject }); }));
  return { save, calls };
}

const tick = () => vi.advanceTimersByTimeAsync(0);

describe('Autosaver', () => {
  let statuses: SaveStatus[];
  beforeEach(() => { vi.useFakeTimers(); statuses = []; });
  afterEach(() => { vi.useRealTimers(); });

  function make(save: (v: string) => Promise<void>, extra: Partial<ConstructorParameters<typeof Autosaver<string>>[1]> = {}) {
    return new Autosaver<string>('a', { save, delayMs: 1000, onStatus: s => statuses.push(s), ...extra });
  }

  it('saves once, after the user pauses', async () => {
    const { save, calls } = controlledSave();
    const saver = make(save);
    saver.update('ab');
    await vi.advanceTimersByTimeAsync(500);
    saver.update('abc');
    await vi.advanceTimersByTimeAsync(999);
    expect(save).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(calls.map(c => c.value)).toEqual(['abc']);
    calls[0]!.resolve();
    await tick();
    expect(saver.status).toBe('saved');
    expect(statuses).toEqual(['pending', 'pending', 'saving', 'saved']);
  });

  it('does not save a value that is back to what was saved', async () => {
    const { save } = controlledSave();
    const saver = make(save);
    saver.update('b');
    saver.update('a');
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).not.toHaveBeenCalled();
    expect(saver.status).toBe('saved');
  });

  it('never runs two saves at once, and saves changes made during a save afterwards', async () => {
    const { save, calls } = controlledSave();
    const saver = make(save);
    saver.update('b');
    await vi.advanceTimersByTimeAsync(1000);
    saver.update('c');
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls).toHaveLength(1);

    // The user already paused while the first save ran, so the second starts at once.
    calls[0]!.resolve();
    await tick();
    expect(calls.map(c => c.value)).toEqual(['b', 'c']);
    calls[1]!.resolve();
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls).toHaveLength(2);
    expect(saver.status).toBe('saved');
  });

  it('flush() saves immediately and waits for it', async () => {
    const { save, calls } = controlledSave();
    const saver = make(save);
    saver.update('b');
    const done = saver.flush();
    await tick();
    expect(calls).toHaveLength(1);
    calls[0]!.resolve();
    expect(await done).toBe(true);
    expect(saver.isSaved).toBe(true);
  });

  it('holds back values that fail local validation', async () => {
    const { save } = controlledSave();
    const saver = make(save, { canSave: v => !v.includes('!') });
    saver.update('b!');
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).not.toHaveBeenCalled();
    expect(saver.status).toBe('invalid');
    expect(await saver.flush()).toBe(false);
  });

  it('stops for good on a conflict', async () => {
    const { save, calls } = controlledSave();
    const saver = make(save, { isConflict: e => e === 'conflict' });
    saver.update('b');
    await vi.advanceTimersByTimeAsync(1000);
    calls[0]!.reject('conflict');
    await tick();
    expect(saver.status).toBe('conflict');

    saver.update('c');
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls).toHaveLength(1);
    expect(await saver.flush()).toBe(false);
  });

  it('retries after an error on the next change', async () => {
    const { save, calls } = controlledSave();
    const saver = make(save);
    saver.update('b');
    await vi.advanceTimersByTimeAsync(1000);
    calls[0]!.reject(new Error('offline'));
    await tick();
    expect(saver.status).toBe('error');

    saver.update('bc');
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls.map(c => c.value)).toEqual(['b', 'bc']);
  });

  it('reset() marks a value as saved without saving it', async () => {
    const { save } = controlledSave();
    const saver = make(save);
    saver.update('b');
    saver.reset('z');
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).not.toHaveBeenCalled();
    expect(saver.isSaved).toBe(true);
  });
});