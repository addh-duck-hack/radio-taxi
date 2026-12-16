import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { OperatorModule } from '@radiotaxi/shared';
import { api, tokenStore } from './api';
import { clearAnalyticsUser, setAnalyticsUser, trackLogin } from './analytics';
import type { User } from './types';

interface AuthState {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
  /** Vuelve a leer la sesión (el admin le cambió permisos o rol). */
  refresh: () => Promise<void>;
  /** ¿Puede usar este módulo? El admin siempre. */
  can: (module: OperatorModule) => boolean;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(Boolean(tokenStore.get()));

  useEffect(() => {
    if (!tokenStore.get()) return;
    api<{ role: string; profile: User }>('/auth/me')
      .then((r) => {
        if (r.role === 'driver') return tokenStore.clear();
        setUser(r.profile);
        setAnalyticsUser(r.profile.id);
      })
      .catch(() => tokenStore.clear())
      .finally(() => setLoading(false));
  }, []);

  const login = async (email: string, password: string) => {
    const r = await api<{ token: string; user: User }>('/auth/login', {
      method: 'POST',
      body: { email, password },
    });
    tokenStore.set(r.token);
    setUser(r.user);
    setAnalyticsUser(r.user.id);
    trackLogin(r.user.role);
  };

  const logout = () => {
    tokenStore.clear();
    setUser(null);
    clearAnalyticsUser();
  };

  const refresh = useCallback(async () => {
    const r = await api<{ role: string; profile: User }>('/auth/me');
    if (r.role !== 'driver') {
      setUser(r.profile);
      setAnalyticsUser(r.profile.id);
    }
  }, []);

  const can = (module: OperatorModule) =>
    !!user && (user.role === 'admin' || (user.modules ?? []).includes(module));

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, refresh, can }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth fuera de AuthProvider');
  return ctx;
}
