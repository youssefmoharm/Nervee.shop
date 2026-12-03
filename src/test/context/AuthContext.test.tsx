import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, waitFor, act, cleanup } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import {
  AuthProvider,
  useAuth,
  RATE_LIMITED_MESSAGE,
  AUTH_UNREACHABLE_MESSAGE,
} from '../../context/AuthContext';

/**
 * Sign-in and sign-up go straight to Supabase Auth. They used to go through
 * the auth-sign-in / auth-sign-up Edge Functions, whose production copies
 * rejected every sign-up and signed every shopper in twice (SECURITY_AUDIT.md
 * A-13). These tests pin the direct calls and the messages shoppers see, plus
 * the session handling around them: the admin check, sign-out and the
 * password-reset link.
 */

type Listener = (event: AuthChangeEvent, session: Session | null) => void;

const auth = vi.hoisted(() => ({
  signUp: vi.fn(),
  signInWithPassword: vi.fn(),
  getSession: vi.fn(),
  onAuthStateChange: vi.fn(),
  signOut: vi.fn(),
  resetPasswordForEmail: vi.fn(),
  updateUser: vi.fn(),
}));
const adminCheck = vi.hoisted(() => ({ maybeSingle: vi.fn() }));
const from = vi.hoisted(() =>
  vi.fn(() => ({
    select: () => ({ eq: () => ({ maybeSingle: adminCheck.maybeSingle }) }),
  })),
);
const config = vi.hoisted(() => ({ configured: true }));
const analytics = vi.hoisted(() => ({ trackSignUp: vi.fn(), trackLogin: vi.fn() }));
const logger = vi.hoisted(() => ({ logError: vi.fn() }));

vi.mock('../../lib/supabase', () => ({
  supabase: { auth, from },
  get isSupabaseConfigured() {
    return config.configured;
  },
}));
vi.mock('../../lib/analytics', () => analytics);
vi.mock('../../lib/logger', () => logger);

let api: ReturnType<typeof useAuth>;
let path = '';
let emit: Listener = () => {};

function Probe() {
  api = useAuth();
  path = useLocation().pathname;
  return null;
}

function sessionFor(id: string): Session {
  return { access_token: `token-${id}`, user: { id } } as unknown as Session;
}

async function renderAuth(start = '/') {
  render(
    <MemoryRouter initialEntries={[start]}>
      <AuthProvider>
        <Probe />
      </AuthProvider>
    </MemoryRouter>,
  );
  if (config.configured) {
    await waitFor(() => expect(auth.getSession).toHaveBeenCalled());
    await waitFor(() => expect(api.loading).toBe(false));
  }
}

async function run<T>(call: () => Promise<T>): Promise<T> {
  let result!: T;
  await act(async () => {
    result = await call();
  });
  return result;
}

beforeEach(() => {
  vi.clearAllMocks();
  config.configured = true;
  auth.getSession.mockResolvedValue({ data: { session: null } });
  auth.onAuthStateChange.mockImplementation((listener: Listener) => {
    emit = listener;
    return { data: { subscription: { unsubscribe: vi.fn() } } };
  });
  adminCheck.maybeSingle.mockResolvedValue({ data: null, error: null });
});

afterEach(() => {
  cleanup();
});

describe('AuthContext: sign-in and sign-up call Supabase Auth directly', () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    fetchSpy = vi.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it('signs in with Supabase Auth and calls no Edge Function', async () => {
    auth.signInWithPassword.mockResolvedValue({ data: {}, error: null });
    await renderAuth();

    const result = await run(() => api.signIn('shopper@example.test', 'Secret#123'));

    expect(result).toEqual({ error: null });
    expect(auth.signInWithPassword).toHaveBeenCalledTimes(1);
    expect(auth.signInWithPassword).toHaveBeenCalledWith({
      email: 'shopper@example.test',
      password: 'Secret#123',
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(analytics.trackLogin).toHaveBeenCalledTimes(1);
  });

  it("shows Supabase's message for wrong credentials and records no login", async () => {
    auth.signInWithPassword.mockResolvedValue({
      data: {},
      error: { message: 'Invalid login credentials', status: 400 },
    });
    await renderAuth();

    const result = await run(() => api.signIn('shopper@example.test', 'wrong'));

    expect(result).toEqual({ error: 'Invalid login credentials' });
    expect(analytics.trackLogin).not.toHaveBeenCalled();
  });

  it('registers with Supabase Auth, keeps the profile fields and calls no Edge Function', async () => {
    auth.signUp.mockResolvedValue({ data: { user: { id: 'u-new' }, session: null }, error: null });
    await renderAuth();

    const meta = { date_of_birth: '2000-01-01', gender: 'female', profile_photo_name: null };
    const result = await run(() =>
      api.signUp('new@example.test', 'Secret#123', 'Nour', 'Hassan', meta),
    );

    // No session yet: "Confirm email" is on, so the shopper must click the link.
    expect(result).toEqual({ error: null, needsEmailConfirmation: true });
    expect(auth.signUp).toHaveBeenCalledTimes(1);
    expect(auth.signUp).toHaveBeenCalledWith({
      email: 'new@example.test',
      password: 'Secret#123',
      options: {
        data: {
          first_name: 'Nour',
          last_name: 'Hassan',
          date_of_birth: '2000-01-01',
          gender: 'female',
          profile_photo_name: null,
        },
      },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(analytics.trackSignUp).toHaveBeenCalledTimes(1);
  });

  it('reports a signed-in shopper when Supabase confirms the account straight away', async () => {
    auth.signUp.mockResolvedValue({
      data: { user: { id: 'u-new' }, session: sessionFor('u-new') },
      error: null,
    });
    await renderAuth();

    const result = await run(() => api.signUp('new@example.test', 'Secret#123', 'Nour', 'Hassan'));

    expect(result).toEqual({ error: null, needsEmailConfirmation: false });
  });

  it('turns a 429 from Supabase Auth into a wait-and-retry message', async () => {
    const limited = { data: {}, error: { message: 'email rate limit exceeded', status: 429 } };
    auth.signUp.mockResolvedValue(limited);
    auth.signInWithPassword.mockResolvedValue(limited);
    auth.resetPasswordForEmail.mockResolvedValue(limited);
    await renderAuth();

    const signUp = await run(() => api.signUp('new@example.test', 'Secret#123', 'Nour', 'Hassan'));
    const signIn = await run(() => api.signIn('shopper@example.test', 'Secret#123'));
    const reset = await run(() => api.requestPasswordReset('shopper@example.test'));

    expect(signUp).toEqual({ error: RATE_LIMITED_MESSAGE, needsEmailConfirmation: false });
    expect(signIn).toEqual({ error: RATE_LIMITED_MESSAGE });
    expect(reset).toEqual({ error: RATE_LIMITED_MESSAGE });
    expect(analytics.trackSignUp).not.toHaveBeenCalled();
    expect(analytics.trackLogin).not.toHaveBeenCalled();
  });

  it('reports an unreachable auth service instead of throwing, and logs it', async () => {
    auth.signInWithPassword.mockRejectedValue(new Error('network down'));
    auth.signUp.mockRejectedValue(new Error('network down'));
    await renderAuth();

    const signIn = await run(() => api.signIn('shopper@example.test', 'Secret#123'));
    const signUp = await run(() => api.signUp('new@example.test', 'Secret#123', 'Nour', 'Hassan'));

    expect(signIn).toEqual({ error: AUTH_UNREACHABLE_MESSAGE });
    expect(signUp).toEqual({ error: AUTH_UNREACHABLE_MESSAGE, needsEmailConfirmation: false });
    expect(logger.logError).toHaveBeenCalledTimes(2);
  });

  it('refuses without calling Supabase when it is not configured', async () => {
    config.configured = false;
    await renderAuth();

    const signIn = await run(() => api.signIn('shopper@example.test', 'Secret#123'));
    const signUp = await run(() => api.signUp('new@example.test', 'Secret#123', 'Nour', 'Hassan'));

    expect(signIn.error).toMatch(/not configured/);
    expect(signUp.error).toMatch(/not configured/);
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
    expect(auth.signUp).not.toHaveBeenCalled();
  });
});

describe('AuthContext: the admin check', () => {
  it('reports the check as pending until it answers, so admin pages wait', async () => {
    auth.getSession.mockResolvedValue({ data: { session: sessionFor('admin-1') } });
    let answer!: (value: unknown) => void;
    adminCheck.maybeSingle.mockReturnValue(new Promise(resolve => (answer = resolve)));
    await renderAuth('/admin');

    // The session is known, the admin check is not: no "Access Denied" yet.
    expect(api.user?.id).toBe('admin-1');
    expect(api.adminLoading).toBe(true);
    expect(api.isAdmin).toBe(false);

    await act(async () => answer({ data: { user_id: 'admin-1' }, error: null }));

    expect(api.adminLoading).toBe(false);
    expect(api.isAdmin).toBe(true);
  });

  it('keeps admin access through a token refresh without asking again', async () => {
    auth.getSession.mockResolvedValue({ data: { session: sessionFor('admin-1') } });
    adminCheck.maybeSingle.mockResolvedValue({ data: { user_id: 'admin-1' }, error: null });
    await renderAuth('/admin');
    await waitFor(() => expect(api.isAdmin).toBe(true));

    // A failing re-check used to flip isAdmin off and bounce the admin home.
    adminCheck.maybeSingle.mockResolvedValue({ data: null, error: { message: 'network' } });
    await act(async () => emit('TOKEN_REFRESHED', sessionFor('admin-1')));

    expect(from).toHaveBeenCalledTimes(1);
    expect(api.isAdmin).toBe(true);
    expect(api.adminLoading).toBe(false);
  });

  it('checks again, and waits again, when another account signs in', async () => {
    auth.getSession.mockResolvedValue({ data: { session: sessionFor('admin-1') } });
    adminCheck.maybeSingle.mockResolvedValue({ data: { user_id: 'admin-1' }, error: null });
    await renderAuth('/admin');
    await waitFor(() => expect(api.isAdmin).toBe(true));

    let answer!: (value: unknown) => void;
    adminCheck.maybeSingle.mockReturnValue(new Promise(resolve => (answer = resolve)));
    await act(async () => emit('SIGNED_IN', sessionFor('shopper-2')));

    // The previous account's admin flag never shows for the new one.
    expect(api.adminLoading).toBe(true);
    expect(api.isAdmin).toBe(false);

    await act(async () => answer({ data: null, error: null }));
    expect(from).toHaveBeenCalledTimes(2);
    expect(api.adminLoading).toBe(false);
    expect(api.isAdmin).toBe(false);
  });

  it('treats a failed admin check as not admin and logs why', async () => {
    auth.getSession.mockResolvedValue({ data: { session: sessionFor('admin-1') } });
    const failure = { message: 'permission denied for table admin_users' };
    adminCheck.maybeSingle.mockResolvedValue({ data: null, error: failure });
    await renderAuth('/admin');

    await waitFor(() => expect(api.adminLoading).toBe(false));
    expect(api.isAdmin).toBe(false);
    expect(logger.logError).toHaveBeenCalledWith('Failed to check admin status', failure);
  });

  it('has nothing to check without a signed-in user', async () => {
    await renderAuth();

    expect(api.adminLoading).toBe(false);
    expect(api.isAdmin).toBe(false);
    expect(from).not.toHaveBeenCalled();
  });
});

describe('AuthContext: sign-out', () => {
  it('signs out everywhere with one call when Supabase answers', async () => {
    auth.signOut.mockResolvedValue({ error: null });
    await renderAuth();

    await run(() => api.signOut());

    expect(auth.signOut).toHaveBeenCalledTimes(1);
    expect(auth.signOut).toHaveBeenCalledWith();
  });

  it('clears the session on this device when Supabase cannot be reached', async () => {
    // supabase-js keeps the session when the sign-out request fails.
    auth.signOut
      .mockResolvedValueOnce({ error: { message: 'Failed to fetch', status: 0 } })
      .mockResolvedValueOnce({ error: null });
    await renderAuth();

    await run(() => api.signOut());

    expect(auth.signOut).toHaveBeenCalledTimes(2);
    expect(auth.signOut).toHaveBeenLastCalledWith({ scope: 'local' });
    expect(logger.logError).toHaveBeenCalled();
  });
});

describe('AuthContext: password reset', () => {
  it('sends the reset email with the reset page as the return address', async () => {
    auth.resetPasswordForEmail.mockResolvedValue({ data: {}, error: null });
    await renderAuth();

    const result = await run(() => api.requestPasswordReset('shopper@example.test'));

    expect(result).toEqual({ error: null });
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith('shopper@example.test', {
      redirectTo: `${window.location.origin}/reset-password`,
    });
  });

  it('takes a shopper whose reset link landed on another page to the reset form', async () => {
    await renderAuth('/');
    expect(path).toBe('/');

    await act(async () => emit('PASSWORD_RECOVERY', sessionFor('shopper-1')));

    expect(path).toBe('/reset-password');
  });

  it('leaves other sign-in events where they are', async () => {
    await renderAuth('/shop');

    await act(async () => emit('SIGNED_IN', sessionFor('shopper-1')));

    expect(path).toBe('/shop');
  });
});
