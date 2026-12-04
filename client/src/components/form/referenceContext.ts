// Where reference fields find entries to link to. The entry editor provides it; without
// it (the schema builder's preview) a reference field only describes itself.
import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { EntryList } from '../../types/api';
import { api } from '../../utils/api';

export interface EntryRef { id: string; title: string; contentTypeUid: string }

export interface ReferenceSource {
  search: (refTo: string[], q: string) => Promise<EntryRef[]>;
  titles: Record<string, { title: string; contentTypeUid: string }>;   // known entries, by id
  remember: (refs: EntryRef[]) => void;
}

export const ReferenceContext = createContext<ReferenceSource | null>(null);

export const useReferences = () => useContext(ReferenceContext);

// A source backed by the project's entries API, starting from the titles the entry came with.
export function useReferenceSource(projectId: string, initial: ReferenceSource['titles']): ReferenceSource {
  const [titles, setTitles] = useState(initial);
  const remember = useCallback((refs: EntryRef[]) => {
    setTitles(t => ({ ...t, ...Object.fromEntries(refs.map(r => [r.id, { title: r.title, contentTypeUid: r.contentTypeUid }])) }));
  }, []);
  const search = useCallback(async (refTo: string[], q: string) => {
    const query = new URLSearchParams({ contentType: refTo.join(','), limit: '8', ...(q.trim() && { q: q.trim() }) });
    const list = await api<EntryList>(`/projects/${projectId}/entries?${query}`);
    return list.items.map(e => ({ id: e.id, title: e.title, contentTypeUid: e.contentType.uid }));
  }, [projectId]);
  return useMemo(() => ({ search, titles, remember }), [search, titles, remember]);
}
