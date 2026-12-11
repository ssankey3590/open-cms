// Where lists with Auto IDs find what they need (shared/autoIds.ts). The entry editor
// provides the entry's ID counters and the Recount action; without it (the schema
// builder's preview, a read-only form) a list still numbers its new items, from its
// settings alone, and offers no recount.
import { assignIds } from '@opencms/shared';
import { createContext, useContext, useEffect } from 'react';
import type { IdList } from '@opencms/shared';

export interface IdSource {
  // The highest number each list may give out next, per the saved entry and this form
  // session (removing an unsaved item doesn't free its number again).
  counterFor: (key: string) => number | undefined;
  noteCounter: (key: string, counter: number) => void;
  // Opens the editor's Recount IDs dialog for the list at that dotted path (with its
  // display name); absent when the entry can't be edited.
  onRecount?: (key: string, name: string) => void;
}

export const IdContext = createContext<IdSource | null>(null);

export const useIdSource = () => useContext(IdContext);

// One item of a list with Auto IDs: what its Parent ID field offers, and what its own
// ID is (to leave out of that list).
export interface IdItemHere {
  list: IdList;
  items: Record<string, unknown>[];
  index: number;
  // The uid of the first single-line text field, to name the options by more than the ID.
  labelUid: string | null;
}

export const IdItemContext = createContext<IdItemHere | null>(null);

export const useIdItem = () => useContext(IdItemContext);

// Numbers the items of a list with an Auto ID whenever they change (added, removed,
// moved, or a Parent ID picked): new items get an ID after the highest number the list
// has given out (the entry's counter and this form session's), gaps close in Recount
// automatically mode, and Parent and Child IDs are worked out again — the same shared
// code the server uses, so the form shows exactly what a save will store. The result
// goes back through onChange; with nothing to change, nothing is sent.
export function useAssignIds(list: IdList | null, key: string, items: unknown[], onChange: (items: unknown[]) => void) {
  const ids = useContext(IdContext);
  useEffect(() => {
    if (!list) return;
    const r = assignIds(list, items, ids?.counterFor(key));
    ids?.noteCounter(key, r.counter);
    if (JSON.stringify(r.items) !== JSON.stringify(items)) onChange(r.items);
  });
}
