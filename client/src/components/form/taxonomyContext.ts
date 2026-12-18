import { createContext, useContext } from 'react';
import type { TaxonomyMap } from '@opencms/shared';

export const TaxonomyContext = createContext<TaxonomyMap>({});

export const useTaxonomies = () => useContext(TaxonomyContext);
