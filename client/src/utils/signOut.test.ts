import { describe, expect, it } from 'vitest';
import { beforeSignOut, runBeforeSignOut } from './signOut';

describe('beforeSignOut', () => {
  it('runs every registered task, and waits for them, before signing out', async () => {
    const done: string[] = [];
    const stopA = beforeSignOut(async () => { await new Promise(r => setTimeout(r, 5)); done.push('a'); });
    const stopB = beforeSignOut(async () => { done.push('b'); });
    await runBeforeSignOut();
    expect(done.sort()).toEqual(['a', 'b']);
    stopA();
    stopB();
  });

  it('forgets a task once it is unregistered', async () => {
    let runs = 0;
    const stop = beforeSignOut(async () => { runs += 1; });
    stop();
    await runBeforeSignOut();
    expect(runs).toBe(0);
  });

  it('signs out even when a task fails', async () => {
    const stop = beforeSignOut(async () => { throw new Error('offline'); });
    await expect(runBeforeSignOut()).resolves.toBeUndefined();
    stop();
  });
});
