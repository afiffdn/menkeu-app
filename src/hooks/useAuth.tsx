import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { authApi, getStoredToken, setStoredToken } from '../services/api';
import { offlineStore } from '../services/offlineStore';
import type { Family, User } from '../types/finance';
import { isNetworkOfflineError } from '../utils/offlineQueue';

interface AuthContextValue {
  user: User | null;
  families: Family[];
  loading: boolean;
  isOfflineSession: boolean;
  refreshProfile: () => Promise<void>;
  login: (payload: { email: string; password: string }) => Promise<void>;
  register: (payload: {
    name: string;
    email: string;
    password: string;
    family_name?: string;
  }) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [families, setFamilies] = useState<Family[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [isOfflineSession, setIsOfflineSession] = useState<boolean>(false);

  const refreshProfile = useCallback(async () => {
    const allowNoLoginProbe = import.meta.env.VITE_WORKSPACE_NO_LOGIN === 'true';
    const token = getStoredToken();
    if (!token && !allowNoLoginProbe) {
      setUser(null);
      setFamilies([]);
      setIsOfflineSession(false);
      setLoading(false);
      return;
    }

    // Fast path when browser is already known offline: restore cached session immediately
    if (typeof navigator !== 'undefined' && navigator.onLine === false && token) {
      const cached = await offlineStore.loadAuthSession();
      if (cached?.user) {
        setUser(cached.user);
        setFamilies(cached.families ?? []);
        setIsOfflineSession(true);
        setLoading(false);
        return;
      }
    }

    try {
      const data = await authApi.me();
      setUser(data.user);
      setFamilies(data.families);
      setIsOfflineSession(false);
      await offlineStore.saveAuthSession(data.user, data.families);
    } catch (err) {
      if (isNetworkOfflineError(err) && token) {
        const cached = await offlineStore.loadAuthSession();
        if (cached?.user) {
          setUser(cached.user);
          setFamilies(cached.families ?? []);
          setIsOfflineSession(true);
          setLoading(false);
          return;
        }
      }
      setStoredToken(null);
      await offlineStore.clearAuthSession();
      setUser(null);
      setFamilies([]);
      setIsOfflineSession(false);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshProfile();
  }, [refreshProfile]);

  useEffect(() => {
    const handleUnauthorized = () => {
      void offlineStore.clearAuthSession();
      setUser(null);
      setFamilies([]);
      setIsOfflineSession(false);
    };
    window.addEventListener('ff:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('ff:unauthorized', handleUnauthorized);
  }, []);

  const login = useCallback(
    async (payload: { email: string; password: string }) => {
      const data = await authApi.login(payload);
      setStoredToken(data.token);
      await refreshProfile();
    },
    [refreshProfile]
  );

  const register = useCallback(
    async (payload: { name: string; email: string; password: string; family_name?: string }) => {
      const data = await authApi.register(payload);
      setStoredToken(data.token);
      await refreshProfile();
    },
    [refreshProfile]
  );

  const logout = useCallback(async () => {
    try {
      if (getStoredToken()) {
        await authApi.logout();
      }
    } catch {
      // ignore network error on logout
    } finally {
      setStoredToken(null);
      await offlineStore.clearAuthSession();
      setUser(null);
      setFamilies([]);
      setIsOfflineSession(false);
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{ user, families, loading, isOfflineSession, refreshProfile, login, register, logout }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
