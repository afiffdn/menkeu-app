import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { authApi, getStoredToken, setStoredToken } from '../services/api';
import { offlineStore } from '../services/offlineStore';
import type { DeviceType, Family, User } from '../types/finance';
import { isNetworkOfflineError } from '../utils/offlineQueue';

interface AuthContextValue {
  user: User | null;
  families: Family[];
  deviceType: DeviceType;
  abilities: string[];
  isPosOnly: boolean;
  loading: boolean;
  isOfflineSession: boolean;
  refreshProfile: () => Promise<void>;
  login: (payload: {
    email: string;
    password: string;
    device_name?: string;
    device_type?: DeviceType;
  }) => Promise<{ device_type: DeviceType; abilities: string[] }>;
  register: (payload: {
    name: string;
    email: string;
    password: string;
    family_name?: string;
    device_name?: string;
    device_type?: DeviceType;
  }) => Promise<{ device_type: DeviceType; abilities: string[] }>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function computeIsPosOnly(abilities: string[], deviceType: DeviceType): boolean {
  if (abilities.includes('*') || abilities.includes('finance')) return false;
  return abilities.includes('pos') || deviceType === 'cashier';
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [families, setFamilies] = useState<Family[]>([]);
  const [deviceType, setDeviceType] = useState<DeviceType>('web');
  const [abilities, setAbilities] = useState<string[]>(['*']);
  const [loading, setLoading] = useState<boolean>(true);
  const [isOfflineSession, setIsOfflineSession] = useState<boolean>(false);

  const refreshProfile = useCallback(async () => {
    const token = getStoredToken();
    if (!token) {
      setUser(null);
      setFamilies([]);
      setDeviceType('web');
      setAbilities(['*']);
      setIsOfflineSession(false);
      setLoading(false);
      return;
    }

    // Fast path when browser is already known offline: restore cached session immediately
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const cached = await offlineStore.loadAuthSession();
      if (cached?.user) {
        setUser(cached.user);
        setFamilies(cached.families ?? []);
        setDeviceType(cached.device_type ?? 'web');
        setAbilities(cached.abilities ?? ['*']);
        setIsOfflineSession(true);
        setLoading(false);
        return;
      }
    }

    try {
      const data = await authApi.me();
      const nextDeviceType = data.device_type ?? 'web';
      const nextAbilities = data.abilities?.length ? data.abilities : ['*'];
      setUser(data.user);
      setFamilies(data.families ?? []);
      setDeviceType(nextDeviceType);
      setAbilities(nextAbilities);
      setIsOfflineSession(false);
      await offlineStore.saveAuthSession(data.user, data.families ?? [], {
        device_type: nextDeviceType,
        abilities: nextAbilities,
      });
    } catch (err) {
      if (isNetworkOfflineError(err)) {
        const cached = await offlineStore.loadAuthSession();
        if (cached?.user) {
          setUser(cached.user);
          setFamilies(cached.families ?? []);
          setDeviceType(cached.device_type ?? 'web');
          setAbilities(cached.abilities ?? ['*']);
          setIsOfflineSession(true);
          setLoading(false);
          return;
        }
      }
      setStoredToken(null);
      await offlineStore.clearAuthSession();
      setUser(null);
      setFamilies([]);
      setDeviceType('web');
      setAbilities(['*']);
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
      setDeviceType('web');
      setAbilities(['*']);
      setIsOfflineSession(false);
    };
    window.addEventListener('ff:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('ff:unauthorized', handleUnauthorized);
  }, []);

  const login = useCallback(
    async (payload: {
      email: string;
      password: string;
      device_name?: string;
      device_type?: DeviceType;
    }) => {
      const data = await authApi.login(payload);
      setStoredToken(data.token);
      const nextDeviceType = data.device_type ?? payload.device_type ?? 'web';
      const nextAbilities = data.abilities?.length
        ? data.abilities
        : nextDeviceType === 'cashier'
        ? ['pos']
        : ['*'];
      setDeviceType(nextDeviceType);
      setAbilities(nextAbilities);
      await refreshProfile();
      return { device_type: nextDeviceType, abilities: nextAbilities };
    },
    [refreshProfile]
  );

  const register = useCallback(
    async (payload: {
      name: string;
      email: string;
      password: string;
      family_name?: string;
      device_name?: string;
      device_type?: DeviceType;
    }) => {
      const data = await authApi.register(payload);
      setStoredToken(data.token);
      const nextDeviceType = data.device_type ?? payload.device_type ?? 'web';
      const nextAbilities = data.abilities?.length
        ? data.abilities
        : nextDeviceType === 'cashier'
        ? ['pos']
        : ['*'];
      setDeviceType(nextDeviceType);
      setAbilities(nextAbilities);
      await refreshProfile();
      return { device_type: nextDeviceType, abilities: nextAbilities };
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
      setDeviceType('web');
      setAbilities(['*']);
      setIsOfflineSession(false);
    }
  }, []);

  const isPosOnly = computeIsPosOnly(abilities, deviceType);

  return (
    <AuthContext.Provider
      value={{
        user,
        families,
        deviceType,
        abilities,
        isPosOnly,
        loading,
        isOfflineSession,
        refreshProfile,
        login,
        register,
        logout,
      }}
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
