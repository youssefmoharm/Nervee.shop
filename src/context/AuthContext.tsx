import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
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

/** Where the password-reset email sends the shopper (see ResetPassword.tsx). */
export const RESET_PASSWORD_PATH = '/reset-password';

function authErrorMessage(error: AuthError | null): string | null {
  if (!error) return null;
  return error.status === 429 ? RATE_LIMITED_MESSAGE : error.message;
}

interface AuthContextValue {
  user: User | null;
  session: Session | null;
  /** UX only: RLS, admin-gated RPCs and the Edge Functions' admin check enforce access. */
  isAdmin: boolean;
  /** True while the admin check for the signed-in user has not answered yet. */
  adminLoading: boolean;
  loading: boolean;
  signUp: (
    email: string,
    password: string,
    firstName: string,
    lastName: string,
    meta?: Record<string, unknown>,
  ) => Promise<{ error: string | null; needsEmailConfirmation: boolean }>;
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
  const [adminCheckedFor, setAdminCheckedFor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  useEffect(() => {
    navigateRef.current = navigate;
  }, [navigate]);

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

    const { data: listener } = supabase.auth.onAuthStateChange((event, newSession) => {
      setSession(newSession);
      setUser(newSession?.user ?? null);
      // A password-reset link signs the shopper in for the reset. When the link
      // lands anywhere else (Supabase falls back to the Site URL if the reset
      // URL is not in its redirect allow-list), take them to the form.
      if (event === 'PASSWORD_RECOVERY' && window.location.pathname !== RESET_PASSWORD_PATH) {
        navigateRef.current(RESET_PASSWORD_PATH, { replace: true });
      }
    });

    return () => listener.subscription.unsubscribe();
  }, []);

  // The admin check runs once per signed-in user, not on every token refresh:
  // a refresh hands over a new user object for the same account, and a failed
  // re-check used to flip isAdmin off and send an admin out of the dashboard.
  const userId = user?.id ?? null;
  useEffect(() => {
    if (!userId) {
      setIsAdmin(false);
      setAdminCheckedFor(null);
      return;
    }
    let cancelled = false;
    const checkAdmin = async () => {
      let admin = false;
      try {
        const { data, error } = await supabase
          .from('admin_users')
          .select('user_id')
          .eq('user_id', userId)
          .maybeSingle();
        if (error) logError('Failed to check admin status', error);
        admin = !error && !!data;
      } catch (error) {
        logError('Failed to check admin status', error);
      }
      if (!cancelled) {
        setIsAdmin(admin);
        setAdminCheckedFor(userId);
      }
    };
    checkAdmin();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const adminLoading = userId !== null && adminCheckedFor !== userId;

  const performSignUp: AuthContextValue['signUp'] = async (
    email,
    password,
    firstName,
    lastName,
    meta,
  ) => {
    if (!isSupabaseConfigured) {
      return { error: NOT_CONFIGURED_MESSAGE, needsEmailConfirmation: false };
    }

    // Straight to Supabase Auth, which applies its own limits to the shopper
    // (Authentication → Rate Limits) and, with email confirmation on, answers
    // alike for new and existing addresses. The auth-sign-up Edge Function
    // this used to call added nothing on top (SECURITY_AUDIT.md A-13).
    try {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: { data: { first_name: firstName, last_name: lastName, ...(meta ?? {}) } },
      });
      // With "Confirm email" on, Supabase returns no session until the link
      // is clicked; with it off, the shopper is signed in straight away.
      return { error: authErrorMessage(error), needsEmailConfirmation: !error && !data?.session };
    } catch (error) {
      logError('Sign-up request failed', error);
      return { error: AUTH_UNREACHABLE_MESSAGE, needsEmailConfirmation: false };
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

  /**
   * Signs out everywhere. When Supabase cannot be reached, supabase-js keeps
   * the session, so the shopper would still look signed in on this device;
   * fall back to clearing it locally.
   */
  const signOut = async () => {
    let failure: unknown = null;
    try {
      const { error } = await supabase.auth.signOut();
      failure = error;
    } catch (error) {
      failure = error;
    }
    if (failure) {
      logError('Sign-out request failed; clearing the session on this device', failure);
      try {
        await supabase.auth.signOut({ scope: 'local' });
      } catch (error) {
        logError('Local sign-out failed', error);
      }
    }
  };

  const requestPasswordReset: AuthContextValue['requestPasswordReset'] = async email => {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}${RESET_PASSWORD_PATH}`,
    });
    return { error: authErrorMessage(error) };
  };

  const updatePassword: AuthContextValue['updatePassword'] = async newPassword => {
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    return { error: authErrorMessage(error) };
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        isAdmin: isAdmin && !adminLoading,
        adminLoading,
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
