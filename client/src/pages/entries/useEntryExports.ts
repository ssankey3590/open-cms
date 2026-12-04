import { useEffect } from 'react';
import type { DocumentExport } from '../../types/api';
import { useApi } from '../../utils/useApi';

export const isPendingExport = (e: DocumentExport) => e.status === 'queued' || e.status === 'running';

// The entry's latest exports (the server keeps the last 20), loaded once `active` (the
// history is open, or an export was made) and again every 1.5 s while one is being made.
export function useEntryExports(projectId: string, entryId: string, active: boolean) {
  const exports = useApi<DocumentExport[]>(active ? `/projects/${projectId}/entries/${entryId}/exports` : null);
  const pending = exports.data?.some(isPendingExport);
  const { reload } = exports;
  useEffect(() => {
    if (!pending) return;
    const t = setTimeout(reload, 1500);
    return () => clearTimeout(t);
  }, [pending, exports.data, reload]);
  return exports;
}
