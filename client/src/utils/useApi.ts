import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from './api';

// Loads a GET endpoint; reload() refetches after a mutation. Pass null to skip.
export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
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
      .then(d => { if (!cancelled) { setData(d); setError(''); } })
      .catch(e => { if (!cancelled) setError(errorMessage(e)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [path, version]);

  const reload = useCallback(() => setVersion(v => v + 1), []);
  return { data, setData, error, loading, reload };
}
