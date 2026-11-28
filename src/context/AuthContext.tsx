import React, { createContext, useContext, useState, useCallback } from 'react';
import { apiFetch, setAuthToken } from '../lib/api.ts';
import type { UserProfile } from '../types/aerofly.ts';

interface AuthContextValue {
  user: UserProfile | null;
  authModalOpen: boolean;
  authModalMode: 'login' | 'register' | 'reset';
  openAuthModal: (mode?: 'login' | 'register' | 'reset') => void;
  closeAuthModal: () => void;
  login: (email: string, password: string) => Promise<UserProfile>;
  register: (payload: {
    email: string;
    password: string;
    full_name: string;
    phone?: string;
    nationality?: string;
    passport_number?: string;
    recovery_pin: string;
  }) => Promise<UserProfile>;
  resetPassword: (email: string, recovery_pin: string, new_password: string) => Promise<string>;
  updateProfile: (payload: {
    full_name: string;
    phone: string;
    nationality: string;
    passport_number: string;
    avatar_data?: string;
  }) => Promise<UserProfile>;
  refreshUser: () => Promise<void>;
  applyAuthSession: (user: UserProfile, token: string) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register' | 'reset'>('login');

  const openAuthModal = useCallback((mode: 'login' | 'register' | 'reset' = 'login') => {
    setAuthModalMode(mode);
    setAuthModalOpen(true);
  }, []);

  const closeAuthModal = useCallback(() => {
    setAuthModalOpen(false);
  }, []);

  const applyAuthSession = useCallback((nextUser: UserProfile, token: string) => {
    setAuthToken(token);
    setUser(nextUser);
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const res = await apiFetch<{ user: UserProfile; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setAuthToken(res.token);
    setUser(res.user);
    setAuthModalOpen(false);
    return res.user;
  }, []);

  const register = useCallback(
    async (payload: {
      email: string;
      password: string;
      full_name: string;
      phone?: string;
      nationality?: string;
      passport_number?: string;
      recovery_pin: string;
    }) => {
      const res = await apiFetch<{ user: UserProfile; token: string }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setAuthToken(res.token);
      setUser(res.user);
      setAuthModalOpen(false);
      return res.user;
    },
    []
  );

  const resetPassword = useCallback(
    async (email: string, recovery_pin: string, new_password: string) => {
      const res = await apiFetch<{ message: string }>('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ email, recovery_pin, new_password }),
      });
      return res.message;
    },
    []
  );

  const updateProfile = useCallback(
    async (payload: {
      full_name: string;
      phone: string;
      nationality: string;
      passport_number: string;
      avatar_data?: string;
    }) => {
      const res = await apiFetch<{ user: UserProfile }>('/api/auth/me', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      setUser(res.user);
      return res.user;
    },
    []
  );

  const refreshUser = useCallback(async () => {
    try {
      const res = await apiFetch<{ user: UserProfile }>('/api/auth/me');
      setUser(res.user);
    } catch {
      // Ignore if unauthenticated
    }
  }, []);

  const logout = useCallback(() => {
    setAuthToken(null);
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        authModalOpen,
        authModalMode,
        openAuthModal,
        closeAuthModal,
        login,
        register,
        resetPassword,
        updateProfile,
        refreshUser,
        applyAuthSession,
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
