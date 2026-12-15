import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from './api';
import { shownData, type Loaded } from './loadedData';

// Loads a GET endpoint; reload() refetches after a mutation. Pass null to skip.
// Pages that edit one record pass { onlyThisPath: true }: while another address loads they get
// no data (so they show Loading), never the previous record's (see loadedData.ts).
export function useApi<T>(path: string | null, { onlyThisPath = false } = {}) {
  const [loaded, setLoaded] = useState<Loaded<T>>({ path: null, data: null });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(path !== null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (path === null) return;
    let cancelled = false;
    // Loading/error state is synchronized from the async request.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    api<T>(path)
      .then(d => { if (!cancelled) { setLoaded({ path, data: d }); setError(''); } })
      .catch(e => { if (!cancelled) setError(errorMessage(e)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [path, version]);

  const reload = useCallback(() => setVersion(v => v + 1), []);
  // A value set after a save belongs to the address shown.
  const setData = useCallback((data: T | null) => setLoaded({ path, data }), [path]);
  return { data: shownData(loaded, path, { onlyThisPath }), setData, error, loading, reload };
}
