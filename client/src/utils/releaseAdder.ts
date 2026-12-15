import type { ReleaseAction } from '@opencms/shared';

export type ReleaseSend = (path: string, method: 'POST', body: unknown) => Promise<{ id: string }>;
export type ReleaseChoice = { release: { id: string } } | { make: { name: string; environment: string } };

// Adds entries to a release, making it first when asked (the Add to release dialog's
// "New release…"). The release it makes is kept: if the entries then fail to go in,
// trying again adds them to that release instead of making a second one. onMade tells
// the dialog, which then shows it as the release picked. Framework-free so BDD can drive it.
export function releaseAdder<R extends { id: string }>(projectId: string, send: ReleaseSend, onMade?: (release: R) => void) {
  let made: R | null = null;
  return async (choice: ReleaseChoice, entryIds: string[], action: ReleaseAction): Promise<R> => {
    let target: { id: string };
    if ('make' in choice) {
      if (!made) {
        made = await send(`/projects/${projectId}/releases`, 'POST', choice.make) as R;
        onMade?.(made);
      }
      target = made;
    } else {
      target = choice.release;
    }
    return await send(`/projects/${projectId}/releases/${target.id}/items`, 'POST', { entryIds, action }) as R;
  };
}
