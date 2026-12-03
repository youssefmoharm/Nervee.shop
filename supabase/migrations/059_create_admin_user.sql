-- Migration 059: Grant super_admin to the store owner's existing account
-- Date: 2026-11-29 (rewritten 2026-12-02, security audit)
--
-- SECURITY: the original version of this migration INSERTed an auth.users row
-- (admin@nerve.test) with a hardcoded, committed password and made it
-- super_admin. A credential in git is a backdoor on every database the
-- migration reaches, so it has been removed. It also could not run on
-- Supabase: auth.users.confirmed_at is a generated column, so the INSERT
-- errored and blocked every later migration in `supabase db push`.
--
-- Admin accounts must be created through Supabase Auth (dashboard / invite)
-- with a strong unique password + MFA, then granted here or via SQL editor:
--   INSERT INTO admin_users (user_id, role) VALUES ('<uuid>', 'super_admin');
--
-- This version only grants the role when that account already exists, so it
-- is a no-op on fresh / preview / CI databases. Idempotent.

INSERT INTO admin_users (user_id, role)
SELECT u.id, 'super_admin'
FROM auth.users u
WHERE u.id = '65c61612-cb80-4b3b-9138-3d75eed9d732'::uuid
ON CONFLICT (user_id) DO UPDATE SET role = 'super_admin'
  WHERE admin_users.role IS DISTINCT FROM 'super_admin';
