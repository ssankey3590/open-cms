import { createContext, useContext } from 'react';
import type { UserPreferences } from '@opencms/shared';
import type { CurrentUser } from '../types/api';

export type User = CurrentUser;

export type LoginResult = { mfaRequired: false } | { mfaRequired: true; challengeToken: string };

export interface AuthContextValue {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<LoginResult>;
  verifyMfa: (challengeToken: string, code: string) => Promise<void>;
  setMfaEnabled: (enabled: boolean) => void;
  logout: () => Promise<void>;
  // Changes your own password (clearing mustChangePassword); returns how many of your
  // other sessions were signed out.
  changePassword: (currentPassword: string, newPassword: string) => Promise<number>;
  // Saves some of your settings to your account.
  savePreferences: (changes: Partial<UserPreferences>) => Promise<void>;
}

// Provider lives in AuthProvider.tsx so this file exports no components (Fast Refresh).
export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
