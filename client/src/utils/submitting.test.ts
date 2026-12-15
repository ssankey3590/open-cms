import { describe, expect, it, vi } from 'vitest';
import { oneSubmitAtATime } from './submitting';

// A promise the test settles by hand, standing in for a request in flight.
function pending() {
  let resolve!: () => void;
  let reject!: (err: Error) => void;
  const promise = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe('oneSubmitAtATime', () => {
  it('ignores a second submit while the first is still sending', async () => {
    const request = pending();
    const send = vi.fn(() => request.promise);
    const submit = oneSubmitAtATime(() => {});
    const first = submit(send);
    const second = submit(send);
    request.resolve();
    await Promise.all([first, second]);
    expect(send).toHaveBeenCalledOnce();
  });

  it('reports busy while sending and idle afterwards', async () => {
    const request = pending();
    const onBusy = vi.fn();
    const submit = oneSubmitAtATime(onBusy);
    const done = submit(() => request.promise);
    expect(onBusy.mock.calls).toEqual([[true]]);
    request.resolve();
    await done;
    expect(onBusy.mock.calls).toEqual([[true], [false]]);
  });

  it('accepts the next submit once the first has finished', async () => {
    const send = vi.fn(() => Promise.resolve());
    const submit = oneSubmitAtATime(() => {});
    await submit(send);
    await submit(send);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('accepts a retry after a failed submit, and passes the failure on', async () => {
    const request = pending();
    const onBusy = vi.fn();
    const submit = oneSubmitAtATime(onBusy);
    const failed = submit(() => request.promise);
    request.reject(new Error('offline'));
    await expect(failed).rejects.toThrow('offline');
    expect(onBusy).toHaveBeenLastCalledWith(false);
    const retry = vi.fn(() => Promise.resolve());
    await submit(retry);
    expect(retry).toHaveBeenCalledOnce();
  });
});
