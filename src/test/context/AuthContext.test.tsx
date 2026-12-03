import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, waitFor, act, cleanup } from '@testing-library/react';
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
 * A-13). These tests pin the direct calls and the messages shoppers see.
 */

const auth = vi.hoisted(() => ({
  signUp: vi.fn(),
  signInWithPassword: vi.fn(),
  getSession: vi.fn(async () => ({ data: { session: null } })),
  onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
  signOut: vi.fn(),
  resetPasswordForEmail: vi.fn(),
  updateUser: vi.fn(),
}));
const config = vi.hoisted(() => ({ configured: true }));
const analytics = vi.hoisted(() => ({ trackSignUp: vi.fn(), trackLogin: vi.fn() }));
const logger = vi.hoisted(() => ({ logError: vi.fn() }));

vi.mock('../../lib/supabase', () => ({
  supabase: { auth, from: vi.fn() },
  get isSupabaseConfigured() {
    return config.configured;
  },
}));
vi.mock('../../lib/analytics', () => analytics);
vi.mock('../../lib/logger', () => logger);

let api: ReturnType<typeof useAuth>;
function Probe() {
  api = useAuth();
  return null;
}

async function renderAuth() {
  render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
  if (config.configured) await waitFor(() => expect(auth.getSession).toHaveBeenCalled());
}

async function run<T>(call: () => Promise<T>): Promise<T> {
  let result!: T;
  await act(async () => {
    result = await call();
  });
  return result;
}

describe('AuthContext: sign-in and sign-up call Supabase Auth directly', () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    config.configured = true;
    fetchSpy = vi.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    fetchSpy.mockRestore();
    cleanup();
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
    auth.signUp.mockResolvedValue({ data: {}, error: null });
    await renderAuth();

    const meta = { date_of_birth: '2000-01-01', gender: 'female', profile_photo_name: null };
    const result = await run(() =>
      api.signUp('new@example.test', 'Secret#123', 'Nour', 'Hassan', meta),
    );

    expect(result).toEqual({ error: null });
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

  it('turns a 429 from Supabase Auth into a wait-and-retry message', async () => {
    const limited = { data: {}, error: { message: 'email rate limit exceeded', status: 429 } };
    auth.signUp.mockResolvedValue(limited);
    auth.signInWithPassword.mockResolvedValue(limited);
    await renderAuth();

    const signUp = await run(() => api.signUp('new@example.test', 'Secret#123', 'Nour', 'Hassan'));
    const signIn = await run(() => api.signIn('shopper@example.test', 'Secret#123'));

    expect(signUp).toEqual({ error: RATE_LIMITED_MESSAGE });
    expect(signIn).toEqual({ error: RATE_LIMITED_MESSAGE });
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
    expect(signUp).toEqual({ error: AUTH_UNREACHABLE_MESSAGE });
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
