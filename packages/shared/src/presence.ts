// Who else has an entry open (docs/design.md §4 "Edit presence"). The entry editor tells the
// server every `heartbeatMs` that it's open, and whether its person is editing (changed
// something in the last `editingIdleMs`); a person not heard from for `timeoutMs` has left.
// The editor shows who else is there and, before you type, warns about anyone editing.

export const PRESENCE_LIMITS = {
  heartbeatMs: 15_000,
  timeoutMs: 45_000,
  editingIdleMs: 60_000,
};

export const PRESENCE_STATES = ['viewing', 'editing'] as const;
export type PresenceState = (typeof PRESENCE_STATES)[number];

// One person with the entry open (across all their tabs), as the server reports them.
export interface PresencePerson {
  id: string;
  name: string | null;
  state: PresenceState;
  since: string;      // when they opened it
  seenAt: string;     // their latest heartbeat
  you: boolean;
}

// A tab's own id, made up by the editor: letters, digits, "-" and "_".
export const PRESENCE_TAB_PATTERN = /^[\w-]{1,64}$/;

export const isEditing = (lastEditAt: number | null, now: number, idleMs = PRESENCE_LIMITS.editingIdleMs) =>
  lastEditAt !== null && now - lastEditAt < idleMs;

const nameOf = (p: PresencePerson) => p.name ?? 'Someone';

// "A", "A and B", "A, B and C"
function joinNames(names: string[]): string {
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

const others = (people: PresencePerson[]) => people.filter(p => !p.you);

function inState(people: PresencePerson[], state: PresenceState): string | null {
  const names = others(people).filter(p => p.state === state).map(nameOf);
  return names.length ? `${joinNames(names)} ${names.length === 1 ? 'is' : 'are'} ${state}` : null;
}

// The line above the entry: who else is editing, then who else is viewing; null when alone.
export function presenceSummary(people: PresencePerson[]): string | null {
  const parts = [inState(people, 'editing'), inState(people, 'viewing')].filter((p): p is string => !!p);
  return parts.length ? parts.join(' · ') : null;
}

// The warning about other people editing. It stops you (`blocking`: the form waits) before
// you start typing, until you choose to edit anyway; once you're editing it only warns.
export function editWarning(people: PresencePerson[], you: { editing: boolean; confirmed: boolean }): { message: string; blocking: boolean } | null {
  const editing = others(people).filter(p => p.state === 'editing').map(nameOf);
  if (!editing.length) return null;
  return {
    message: `${joinNames(editing)} ${editing.length === 1 ? 'is' : 'are'} editing this entry right now. If you change it too, whoever saves second gets a conflict and has to load the other’s version.`,
    blocking: !you.editing && !you.confirmed,
  };
}
