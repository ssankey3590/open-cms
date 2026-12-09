import { useCallback, useEffect, useRef, useState } from 'react';
import { editWarning, type PresencePerson } from '@opencms/shared';
import { api } from '../../utils/api';
import { PresenceBeat } from '../../utils/presenceBeat';
import { beforeSignOut } from '../../utils/signOut';

// This tab's own id, so the server tells one person's tabs apart.
const newTabId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

// Who else has the entry open (docs/design.md §4 "Edit presence"): the heartbeat while the
// editor is open, what it hears back, and the warning about other people editing.
export function usePresence(projectId: string, entryId: string) {
  const [people, setPeople] = useState<PresencePerson[]>([]);
  const [editing, setEditing] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const beatRef = useRef<PresenceBeat | null>(null);

  useEffect(() => {
    const tab = newTabId();
    const path = `/projects/${projectId}/entries/${entryId}/presence`;
    let left: Promise<unknown> = Promise.resolve();
    const beat = new PresenceBeat({
      send: async e => (await api<{ people: PresencePerson[] }>(path, 'PUT', { tab, editing: e })).people,
      leave: () => { left = api(`${path}?tab=${tab}`, 'DELETE', undefined, { keepalive: true }).catch(() => {}); },
      onPeople: p => { setPeople(p); setEditing(beat.editing); },
    });
    beatRef.current = beat;
    beat.start();
    // Closing the tab or leaving the app: say so, rather than wait to be timed out. Signing
    // out says so first, while the session still lets it.
    const gone = () => beat.dispose();
    window.addEventListener('pagehide', gone);
    const stopWaiting = beforeSignOut(() => { beat.dispose(); return left; });
    return () => {
      window.removeEventListener('pagehide', gone);
      stopWaiting();
      beat.dispose();
    };
  }, [projectId, entryId]);

  // Called on every change the person makes.
  const edited = useCallback(() => {
    beatRef.current?.edited();
    setEditing(true);
  }, []);

  return {
    others: people.filter(p => !p.you),
    warning: editWarning(people, { editing, confirmed }),
    edited,
    editAnyway: () => setConfirmed(true),
  };
}
