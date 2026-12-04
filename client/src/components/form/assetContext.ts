// Where asset fields find files. The entry editor provides it; without it (the schema
// builder's preview) an asset field only describes itself.
import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { Asset } from '../../types/api';

export interface AssetSource {
  projectId: string;
  canUpload: boolean;
  known: Record<string, Asset>;   // assets seen so far, by id
  remember: (a: Asset) => void;
}

export const AssetContext = createContext<AssetSource | null>(null);

export const useAssets = () => useContext(AssetContext);

export function useAssetSource(projectId: string, canUpload: boolean, initial: Record<string, Asset>): AssetSource {
  const [known, setKnown] = useState(initial);
  const remember = useCallback((a: Asset) => setKnown(k => ({ ...k, [a.id]: a })), []);
  return useMemo(() => ({ projectId, canUpload, known, remember }), [projectId, canUpload, known, remember]);
}
