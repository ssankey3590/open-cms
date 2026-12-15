import { describe, expect, it, vi } from 'vitest';
import { releaseAdder, type ReleaseSend } from './releaseAdder';

const made = { id: 'r1', name: 'Spring launch' };

// A stand-in for the API: makes releases and adds items, failing the first `failItems` adds.
function fakeApi(failItems = 0) {
  let failures = failItems;
  return vi.fn<ReleaseSend>(async (path: string) => {
    if (path.endsWith('/items')) {
      if (failures > 0) { failures -= 1; throw new Error('Failed to fetch'); }
      return made;
    }
    return made;
  });
}

const makeIt = { make: { name: 'Spring launch', environment: 'production' } };

describe('releaseAdder', () => {
  it('makes the release, then adds the entries to it', async () => {
    const send = fakeApi();
    const add = releaseAdder('p1', send);
    await expect(add(makeIt, ['e1'], 'publish')).resolves.toEqual(made);
    expect(send.mock.calls).toEqual([
      ['/projects/p1/releases', 'POST', { name: 'Spring launch', environment: 'production' }],
      ['/projects/p1/releases/r1/items', 'POST', { entryIds: ['e1'], action: 'publish' }],
    ]);
  });

  it('after the entries fail to go in, trying again adds them to the release it made, not a new one', async () => {
    const send = fakeApi(1);
    const onMade = vi.fn();
    const add = releaseAdder('p1', send, onMade);
    await expect(add(makeIt, ['e1'], 'publish')).rejects.toThrow('Failed to fetch');
    expect(onMade).toHaveBeenCalledWith(made);
    await add(makeIt, ['e1'], 'publish');
    expect(send.mock.calls.filter(([path]) => path === '/projects/p1/releases')).toHaveLength(1);
    expect(send).toHaveBeenLastCalledWith('/projects/p1/releases/r1/items', 'POST', { entryIds: ['e1'], action: 'publish' });
  });

  it('adds straight to a release that already exists', async () => {
    const send = fakeApi();
    await releaseAdder('p1', send)({ release: { id: 'r9' } }, ['e1'], 'unpublish');
    expect(send.mock.calls).toEqual([['/projects/p1/releases/r9/items', 'POST', { entryIds: ['e1'], action: 'unpublish' }]]);
  });

  it('a release that could not be made is made on the next try', async () => {
    const send = vi.fn<ReleaseSend>().mockRejectedValueOnce(new Error('Failed to fetch')).mockResolvedValue(made);
    const add = releaseAdder('p1', send);
    await expect(add(makeIt, ['e1'], 'publish')).rejects.toThrow('Failed to fetch');
    await add(makeIt, ['e1'], 'publish');
    expect(send.mock.calls.map(([path]) => path)).toEqual(['/projects/p1/releases', '/projects/p1/releases', '/projects/p1/releases/r1/items']);
  });
});
