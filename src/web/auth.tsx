/** Session context. The active role drives which menu items render (M7-02). */
import { createContext, useContext, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { getToken, post, setToken } from './api';

export interface SessionUser {
  username: string;
  active_role: string;
}

interface AuthValue {
  user: SessionUser | null;
  login: (username: string, password: string) => Promise<void>;
  logout: () => void;
  setActiveRole: (role: string) => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

const USER_KEY = 'meridian.user';

function readStoredUser(): SessionUser | null {
  if (!getToken()) return null;
  const raw = localStorage.getItem(USER_KEY);
  return raw ? (JSON.parse(raw) as SessionUser) : null;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(readStoredUser);

  const value = useMemo<AuthValue>(
    () => ({
      user,
      async login(username, password) {
        const result = await post<{ token: string; user: SessionUser }>('/api/auth/login', {
          username,
          password,
        });
        setToken(result.token);
        localStorage.setItem(USER_KEY, JSON.stringify(result.user));
        setUser(result.user);
      },
      logout() {
        setToken(null);
        localStorage.removeItem(USER_KEY);
        setUser(null);
      },
      // The switch must reach the server; a client-only change would leave the
      // permission check evaluating the previous role (M7-13).
      async setActiveRole(role) {
        const next = await post<SessionUser>('/api/auth/active-role', { role });
        localStorage.setItem(USER_KEY, JSON.stringify(next));
        setUser(next);
      },
    }),
    [user],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}

/** Which nav entries each role may see. Mirrors the server permission matrix. */
export const ROLE_MENU: Record<string, string[]> = {
  RelationshipManager: ['/customers', '/facilities', '/onboarding/APP-1'],
  CreditAnalyst: ['/customers', '/facilities', '/monitoring/watchlist'],
  Underwriter: ['/customers', '/facilities', '/approvals'],
  OperationsOfficer: ['/customers', '/facilities'],
  ComplianceOfficer: ['/customers'],
  PortfolioManager: ['/dashboard', '/customers', '/facilities', '/reports/portfolio-exposure'],
  RiskOfficer: ['/facilities', '/approvals', '/monitoring/watchlist'],
  Administrator: ['/admin/users', '/customers', '/dashboard'],
};
