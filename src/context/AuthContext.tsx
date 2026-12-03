import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { AuthError, Session, User } from '@supabase/supabase-js';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { trackSignUp, trackLogin } from '../lib/analytics';
import { logError } from '../lib/logger';

const NOT_CONFIGURED_MESSAGE =
  'Authentication is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.';

/** Supabase Auth's own per-IP and email limits answer 429 (Authentication → Rate Limits). */
export const RATE_LIMITED_MESSAGE =
  'Too many attempts right now. Please wait a few minutes and try again.';

export const AUTH_UNREACHABLE_MESSAGE =
  'Could not reach the sign-in service. Check your connection and try again.';

function authErrorMessage(error: AuthError | null): string | null {
  if (!error) return null;
  return error.status === 429 ? RATE_LIMITED_MESSAGE : error.message;
}

interface AuthContextValue {
  user: User | null;
  session: Session | null;
  isAdmin: boolean;
  loading: boolean;
  signUp: (
    email: string,
    password: string,
    firstName: string,
    lastName: string,
    meta?: Record<string, unknown>,
  ) => Promise<{ error: string | null }>;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
  requestPasswordReset: (email: string) => Promise<{ error: string | null }>;
  updatePassword: (newPassword: string) => Promise<{ error: string | null }>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setLoading(false);
      return;
    }

    const initSession = async () => {
      try {
        const { data } = await supabase.auth.getSession();
        setSession(data.session);
        setUser(data.session?.user ?? null);
      } catch (error) {
        logError('Failed to get session', error);
      } finally {
        setLoading(false);
      }
    };

    initSession();

    const { data: listener } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession);
      setUser(newSession?.user ?? null);
    });

    return () => listener.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!user) {
      setIsAdmin(false);
      return;
    }
    let cancelled = false;
    const checkAdmin = async () => {
      try {
        const { data } = await supabase
          .from('admin_users')
          .select('user_id')
          .eq('user_id', user.id)
          .maybeSingle();
        if (!cancelled) setIsAdmin(!!data);
      } catch (error) {
        if (!cancelled) {
          logError('Failed to check admin status', error);
          setIsAdmin(false);
        }
      }
    };
    checkAdmin();
    return () => {
      cancelled = true;
    };
  }, [user]);

  const performSignUp: AuthContextValue['signUp'] = async (
    email,
    password,
    firstName,
    lastName,
    meta,
  ) => {
    if (!isSupabaseConfigured) return { error: NOT_CONFIGURED_MESSAGE };

    // Straight to Supabase Auth, which applies its own limits to the shopper
    // (Authentication → Rate Limits) and, with email confirmation on, answers
    // alike for new and existing addresses. The auth-sign-up Edge Function
    // this used to call added nothing on top (SECURITY_AUDIT.md A-13).
    try {
      const { error } = await supabase.auth.signUp({
        email,
        password,
        options: { data: { first_name: firstName, last_name: lastName, ...(meta ?? {}) } },
      });
      return { error: authErrorMessage(error) };
    } catch (error) {
      logError('Sign-up request failed', error);
      return { error: AUTH_UNREACHABLE_MESSAGE };
    }
  };

  const performSignIn: AuthContextValue['signIn'] = async (email, password) => {
    if (!isSupabaseConfigured) return { error: NOT_CONFIGURED_MESSAGE };

    try {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      return { error: authErrorMessage(error) };
    } catch (error) {
      logError('Sign-in request failed', error);
      return { error: AUTH_UNREACHABLE_MESSAGE };
    }
  };

  /**
   * Public auth API. Both wrappers report the funnel step only on success and
   * never send the email address, the password or any other identity — the
   * GA4 recommended events take nothing but the auth method.
   */
  const signUp: AuthContextValue['signUp'] = async (email, password, firstName, lastName, meta) => {
    const result = await performSignUp(email, password, firstName, lastName, meta);
    if (!result.error) trackSignUp();
    return result;
  };

  const signIn: AuthContextValue['signIn'] = async (email, password) => {
    const result = await performSignIn(email, password);
    if (!result.error) trackLogin();
    return result;
  };

  const signOut = async () => {
    await supabase.auth.signOut();
  };

  const requestPasswordReset: AuthContextValue['requestPasswordReset'] = async email => {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    return { error: error?.message ?? null };
  };

  const updatePassword: AuthContextValue['updatePassword'] = async newPassword => {
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    return { error: error?.message ?? null };
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        isAdmin,
        loading,
        signUp,
        signIn,
        signOut,
        requestPasswordReset,
        updatePassword,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
