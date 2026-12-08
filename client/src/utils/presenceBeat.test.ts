import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PresencePerson } from '@opencms/shared';
import { PresenceBeat } from './presenceBeat';

const tick = () => vi.advanceTimersByTimeAsync(0);
const ava: PresencePerson = { id: 'a', name: 'Ava', state: 'editing', since: '', seenAt: '', you: false };

describe('PresenceBeat', () => {
  let sent: boolean[];
  let left: number;
  let people: PresencePerson[][];
  beforeEach(() => { vi.useFakeTimers(); sent = []; left = 0; people = []; });
  afterEach(() => { vi.useRealTimers(); });

  function make(send?: (editing: boolean) => Promise<PresencePerson[]>) {
    return new PresenceBeat({
      send: send ?? (async editing => { sent.push(editing); return [ava]; }),
      leave: () => { left += 1; },
      onPeople: p => people.push(p),
      intervalMs: 1000,
      editingIdleMs: 5000,
    });
  }

  it('says you are here at once, then every interval, and passes on who else is', async () => {
    const beat = make();
    beat.start();
    await tick();
    expect(sent).toEqual([false]);
    expect(people).toEqual([[ava]]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(sent).toEqual([false, false, false]);
    beat.dispose();
  });

  it('says at once when you start editing, and stops saying it once you pause long enough', async () => {
    const beat = make();
    beat.start();
    await tick();
    beat.edited();
    await tick();
    expect(sent).toEqual([false, true]);
    beat.edited();   // still editing: no extra beat
    await tick();
    expect(sent).toEqual([false, true]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent.at(-1)).toBe(false);
    expect(beat.editing).toBe(false);
    beat.dispose();
  });

  it('sends one beat at a time and keeps going after a failed one', async () => {
    let calls = 0;
    const beat = make(async () => { calls += 1; if (calls === 1) throw new Error('offline'); return []; });
    beat.start();
    await tick();
    expect(people).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(people).toEqual([[]]);
    beat.dispose();
  });

  it('leaves once when it is disposed, and beats no more', async () => {
    const beat = make();
    beat.start();
    await tick();
    beat.dispose();
    beat.dispose();
    await vi.advanceTimersByTimeAsync(3000);
    expect(left).toBe(1);
    expect(sent).toEqual([false]);
  });
});
