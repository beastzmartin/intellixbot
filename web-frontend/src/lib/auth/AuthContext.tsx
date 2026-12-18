'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { UserProfile, usersApi } from '@/lib/api/users.api';
import { authApi } from '@/lib/api/auth.api';
import { refreshAccessToken, setAccessToken } from '@/lib/api/client';
import { useRouter } from 'next/navigation';
import { queryCache } from '@/lib/data/query-cache';

interface AuthContextType {
  user: UserProfile | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<UserProfile | null>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const router = useRouter();

  useEffect(() => {
    const restoreSession = async () => {
      // The refresh cookie (HttpOnly) is the only thing that survives a reload
      setAccessToken(null);
      try {
        if (await refreshAccessToken()) setUser(await usersApi.getProfile());
      } catch {
        setAccessToken(null);
        setUser(null);
      } finally {
        setIsLoading(false);
      }
    };

    void restoreSession();

    const onExpired = () => {
      if (typeof window !== 'undefined') {
        try {
          sessionStorage.setItem('atmp_session_expired_notice', '1');
        } catch {
          // ignore
        }
      }
      setAccessToken(null);
      queryCache.clear();
      setUser(null);
    };
    window.addEventListener('atmp:session-expired', onExpired);
    return () => window.removeEventListener('atmp:session-expired', onExpired);
  }, []);

  const logout = async () => {
    try {
      await authApi.logout();
    } catch {
      // Ignore network errors on logout
    } finally {
      setAccessToken(null);
      // Cached workspace data must not outlive the session.
      queryCache.clear();
      if (typeof window !== 'undefined') {
        localStorage.removeItem('active_workspace_id');
        sessionStorage.removeItem('atmp_tab_active_workspace_id');
      }
      setUser(null);
      router.push('/login');
    }
  };

  const refreshProfile = useCallback(async () => {
    try {
      const profile = await usersApi.getProfile();
      setUser(profile);
      return profile;
    } catch {
      return null;
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        isAuthenticated: !!user,
        logout,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
