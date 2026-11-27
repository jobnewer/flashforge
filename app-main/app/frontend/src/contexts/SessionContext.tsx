import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { client } from '@/lib/api';

/** The web SDK attaches `localStorage.token` as the bearer token on every API request. */
const TOKEN_KEY = 'token';

export interface SessionUser {
  id: string;
  username: string;
}

interface SessionResponse {
  token: string;
  user: SessionUser;
}

interface SessionContextValue {
  user: SessionUser | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  register: (username: string, password: string) => Promise<void>;
  logout: () => void;
}

const SessionContext = createContext<SessionContextValue | null>(null);

function readToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function writeToken(token: string | null) {
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, token);
    else window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    // storage unavailable: the session lasts until reload
  }
}

/** Turns an SDK/axios error into a readable message, including FastAPI validation errors. */
export function authErrorMessage(error: unknown, fallback: string): string {
  const e = error as {
    data?: { detail?: unknown };
    response?: { data?: { detail?: unknown }; status?: number };
    message?: string;
  };
  const detail = e?.data?.detail ?? e?.response?.data?.detail;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail) && detail.length > 0) return '请填写完整的用户名和密码';
  if (e?.response?.status === 401) return '用户名或密码错误';
  return e?.message && !e.message.startsWith('Request failed') ? e.message : fallback;
}

function statusOf(error: unknown): number | undefined {
  const e = error as { status?: number; response?: { status?: number } };
  return e?.response?.status ?? e?.status;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!readToken()) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    client.apiCall
      .invoke({ url: '/api/v1/simple-auth/me', method: 'GET' })
      .then((response) => {
        if (cancelled) return;
        const data = (response as { data?: SessionUser }).data;
        setUser(data?.id ? data : null);
      })
      .catch((error) => {
        if (cancelled) return;
        const status = statusOf(error);
        if (status === 401 || status === 403) writeToken(null);
        setUser(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const authenticate = useCallback(async (path: 'login' | 'register', username: string, password: string) => {
    const fallback = path === 'login' ? '登录失败，请稍后重试' : '注册失败，请稍后重试';
    try {
      const response = await client.apiCall.invoke({
        url: `/api/v1/simple-auth/${path}`,
        method: 'POST',
        data: { username, password },
      });
      const session = (response as { data?: SessionResponse }).data;
      if (!session?.token || !session.user) throw new Error(fallback);
      writeToken(session.token);
      setUser(session.user);
    } catch (error) {
      throw new Error(authErrorMessage(error, fallback));
    }
  }, []);

  const login = useCallback((username: string, password: string) => authenticate('login', username, password), [authenticate]);
  const register = useCallback(
    (username: string, password: string) => authenticate('register', username, password),
    [authenticate],
  );

  const logout = useCallback(() => {
    writeToken(null);
    setUser(null);
  }, []);

  const value = useMemo(() => ({ user, loading, login, register, logout }), [user, loading, login, register, logout]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const context = useContext(SessionContext);
  if (!context) throw new Error('useSession must be used within a SessionProvider');
  return context;
}
