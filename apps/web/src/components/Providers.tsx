'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { CheckCircle2, AlertTriangle, Info, XCircle, X } from 'lucide-react';
import { apiFetch } from '@/lib/api';

// ===== THEME =====
type Theme = 'light' | 'dark';
interface ThemeCtx {
  theme: Theme;
  toggleTheme: () => void;
}
const ThemeContext = createContext<ThemeCtx>({ theme: 'light', toggleTheme: () => {} });
export const useTheme = () => useContext(ThemeContext);

// ===== TOAST =====
type ToastType = 'success' | 'error' | 'info' | 'warning';
interface ToastItem {
  id: number;
  type: ToastType;
  message: string;
}
interface ToastCtx {
  toast: (message: string, type?: ToastType) => void;
}
const ToastContext = createContext<ToastCtx>({ toast: () => {} });
export const useToast = () => useContext(ToastContext);

// ===== AUTH =====
export interface AuthUser {
  id: string;
  email: string;
  emailVerified: boolean;
  fullName: string;
  avatarUrl: string | null;
  role: 'CUSTOMER' | 'SUPER_ADMIN';
  status: 'ACTIVE' | 'SUSPENDED';
  mfaEnabled: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface AuthSession {
  id: string;
  csrfToken: string;
  mfaVerified: boolean;
  reauthValid: boolean;
}

interface AuthCtx {
  user: AuthUser | null;
  session: AuthSession | null;
  loading: boolean;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthCtx>({
  user: null,
  session: null,
  loading: true,
  refresh: async () => {},
  logout: async () => {}
});

export const useAuth = () => useContext(AuthContext);

export function Providers({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<Theme>('light');
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const stored = window.localStorage.getItem('hp_theme') as Theme | null;
    const preferred: Theme =
      stored === 'dark' || stored === 'light'
        ? stored
        : window.matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light';
    setTheme(preferred);
    document.documentElement.setAttribute('data-theme', preferred);
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: Theme = prev === 'light' ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', next);
      window.localStorage.setItem('hp_theme', next);
      return next;
    });
  }, []);

  const toast = useCallback((message: string, type: ToastType = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const res = await apiFetch<{ user: AuthUser; session: AuthSession }>('/api/auth/me');
      setUser(res.user);
      setSession(res.session);
    } catch {
      setUser(null);
      setSession(null);
    } finally {
      setLoading(false);
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore if already logged out
    } finally {
      setUser(null);
      setSession(null);
      window.location.href = '/';
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme }}>
      <ToastContext.Provider value={{ toast }}>
        <AuthContext.Provider value={{ user, session, loading, refresh, logout }}>
          {children}
          <div className="toast-container" role="region" aria-live="polite" aria-label="Thông báo">
            {toasts.map((item) => (
              <div key={item.id} className="toast">
                {item.type === 'success' && <CheckCircle2 size={18} color="var(--brand-emerald)" />}
                {item.type === 'error' && <XCircle size={18} color="var(--brand-rose)" />}
                {item.type === 'warning' && <AlertTriangle size={18} color="var(--brand-amber)" />}
                {item.type === 'info' && <Info size={18} color="var(--brand-blue)" />}
                <span style={{ flex: 1 }}>{item.message}</span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ padding: 4 }}
                  aria-label="Đóng thông báo"
                  onClick={() => setToasts((prev) => prev.filter((t) => t.id !== item.id))}
                >
                  <X size={14} />
                </button>
              </div>
            ))}
          </div>
        </AuthContext.Provider>
      </ToastContext.Provider>
    </ThemeContext.Provider>
  );
}
