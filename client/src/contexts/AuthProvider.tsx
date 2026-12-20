import { useEffect, useState, type ReactNode } from 'react';
import type { UserPreferences } from '@opencms/shared';
import { AuthContext, type LoginResult, type User } from './AuthContext';
import { api } from '../utils/api';
import { runBeforeSignOut } from '../utils/signOut';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api<{ user: User }>('/auth/me')
      .then(data => setUser(data.user))
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  async function login(email: string, password: string): Promise<LoginResult> {
    const res = await api<{ user?: User; mfaRequired?: boolean; challengeToken?: string }>('/auth/login', 'POST', { email, password });
    if (res.mfaRequired && res.challengeToken) {
      return { mfaRequired: true, challengeToken: res.challengeToken };
    }
    if (res.user) setUser(res.user);
    return { mfaRequired: false };
  }

  async function verifyMfa(challengeToken: string, code: string) {
    const { user } = await api<{ user: User }>('/auth/mfa/verify', 'POST', { challengeToken, code });
    setUser(user);
  }

  function setMfaEnabled(enabled: boolean) {
    setUser(u => u && { ...u, mfaEnabled: enabled });
  }

  async function logout() {
    await runBeforeSignOut();
    await api('/auth/logout', 'POST');
    setUser(null);
  }

  async function changePassword(currentPassword: string, newPassword: string) {
    const { endedSessions } = await api<{ endedSessions: number }>('/auth/password', 'PATCH', { currentPassword, newPassword });
    setUser(u => u && { ...u, mustChangePassword: false });
    return endedSessions;
  }

  async function savePreferences(changes: Partial<UserPreferences>) {
    const preferences = await api<UserPreferences>('/account/preferences', 'PATCH', changes);
    setUser(u => u && { ...u, preferences });
  }

  return (
    <AuthContext.Provider value={{ user, loading, login, verifyMfa, setMfaEnabled, logout, changePassword, savePreferences }}>
      {children}
    </AuthContext.Provider>
  );
}
