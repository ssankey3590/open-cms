import { useEffect } from 'react';
import { useColorScheme } from '@mui/material/styles';
import { useAuth } from '../contexts/AuthContext';

// Applies the signed-in person's light/dark setting from their account. The theme keeps a
// copy in the browser, so it also applies on the next visit before anyone signs in.
export function ColorSchemeSync() {
  const { user } = useAuth();
  const { setMode } = useColorScheme();
  const saved = user?.preferences.colorScheme;
  useEffect(() => {
    if (saved) setMode(saved);
  }, [saved, setMode]);
  return null;
}
