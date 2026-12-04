// supabase/functions/_shared/admin.ts
//
// Verifies the caller's JWT belongs to a real admin (checked against
// admin_users using the service-role client, bypassing RLS) and, when a
// permission is named, that the admin's role grants it (roles and
// permissions: migration 075). Every edge function that performs an
// admin-only action calls this FIRST — it's the one place that
// authorization decision gets made for edge functions; the database
// enforces the same permissions for everything the dashboard does directly.

import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

export interface AdminCaller {
  id: string;
  email: string | null;
  role: string | null;
}

/**
 * @param permission one permission key, or several (any one is enough).
 *   Omit only for actions every admin may take.
 * @returns the verified admin, or null when the caller is not an admin or
 *   lacks the permission (callers answer 403).
 */
export async function requireAdmin(
  req: Request,
  supabase: SupabaseClient,
  permission?: string | string[],
): Promise<AdminCaller | null> {
  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) return null;

  const { data: userData } = await supabase.auth.getUser(token);
  const user = userData?.user;
  if (!user) return null;

  const { data: adminRow } = await supabase
    .from('admin_users')
    .select('user_id, role')
    .eq('user_id', user.id)
    .maybeSingle();
  if (!adminRow) return null;

  const caller: AdminCaller = {
    id: user.id,
    email: user.email ?? null,
    role: adminRow.role ?? null,
  };
  const wanted =
    permission === undefined ? [] : Array.isArray(permission) ? permission : [permission];
  if (wanted.length === 0) return caller;

  for (const key of wanted) {
    const { data, error } = await supabase.rpc('admin_user_has_permission', {
      p_user_id: user.id,
      p_permission: key,
    });
    if (error) {
      // PGRST202 = the function does not exist yet (migration 075 not
      // applied). Before 075 there were no roles and every admin had full
      // access, so keep that behaviour for the deploy window. Any other
      // error fails closed.
      if (error.code === 'PGRST202') return caller;
      console.error('Permission check failed:', error.message);
      return null;
    }
    if (data === true) return caller;
  }
  return null;
}
