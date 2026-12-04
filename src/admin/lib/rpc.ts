import { supabase } from '../../lib/supabase';

/**
 * Every admin read and write goes through Supabase with the signed-in
 * admin's own JWT: RLS and the permission checks inside the SECURITY
 * DEFINER RPCs decide what is allowed. Nothing here uses a service key.
 */

export type AdminErrorKind =
  | 'forbidden'
  | 'missing_migration'
  | 'validation'
  | 'network'
  | 'unknown';

export class AdminRequestError extends Error {
  readonly kind: AdminErrorKind;
  readonly code?: string;

  constructor(message: string, kind: AdminErrorKind, code?: string) {
    super(message);
    this.name = 'AdminRequestError';
    this.kind = kind;
    this.code = code;
  }
}

interface PostgrestLikeError {
  code?: string;
  message?: string;
  details?: string | null;
  hint?: string | null;
}

export const MISSING_MIGRATION_MESSAGE =
  'This screen needs a database update that has not been applied yet. Apply the pending Supabase migrations, then reload.';

export function toAdminError(err: unknown): AdminRequestError {
  if (err instanceof AdminRequestError) return err;
  const e = (err ?? {}) as PostgrestLikeError;
  const code = e.code;
  const message = (
    e.message ||
    (err instanceof Error ? err.message : '') ||
    'Request failed'
  ).trim();

  // PGRST202: function missing from the schema cache; 42883: undefined
  // function; PGRST205 / 42P01: table missing.
  if (code === 'PGRST202' || code === '42883' || code === 'PGRST205' || code === '42P01') {
    return new AdminRequestError(MISSING_MIGRATION_MESSAGE, 'missing_migration', code);
  }
  if (
    code === '42501' ||
    /permission denied/i.test(message) ||
    /row-level security/i.test(message)
  ) {
    return new AdminRequestError(
      /permission denied: /i.test(message)
        ? message
        : 'Your role does not allow this action. Ask a Super Admin if you need access.',
      'forbidden',
      code,
    );
  }
  if (code === '23505') {
    return new AdminRequestError(
      'That value is already in use. Choose a different one.',
      'validation',
      code,
    );
  }
  if (
    code === 'P0001' ||
    code === '23514' ||
    code === '22P02' ||
    code === '23502' ||
    code === '22023'
  ) {
    return new AdminRequestError(message, 'validation', code);
  }
  if (/failed to fetch|networkerror|network request failed|load failed/i.test(message)) {
    return new AdminRequestError(
      'Could not reach the server. Check your connection and try again.',
      'network',
      code,
    );
  }
  return new AdminRequestError(message, 'unknown', code);
}

/** Call an RPC and return its data, throwing AdminRequestError on failure. */
export async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw toAdminError(error);
  return data as T;
}

/** Unwrap a PostgREST builder result, throwing AdminRequestError on failure. */
export function unwrap<T>(result: { data: T | null; error: unknown; count?: number | null }): T {
  if (result.error) throw toAdminError(result.error);
  return result.data as T;
}

export function errorMessage(err: unknown): string {
  return toAdminError(err).message;
}
