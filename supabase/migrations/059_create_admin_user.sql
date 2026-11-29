-- Migration 059: Create admin user with super_admin role
-- Date: 2026-11-29
-- User ID: 65c61612-cb80-4b3b-9138-3d75eed9d732
--
-- This script creates an admin user if they don't exist and grants super_admin role.
-- Safe to run multiple times (idempotent).

-- Insert user if they don't exist (using ON CONFLICT to make it idempotent)
INSERT INTO auth.users (
  id,
  email,
  encrypted_password,
  email_confirmed_at,
  created_at,
  updated_at,
  raw_app_meta_data,
  raw_user_meta_data,
  is_super_admin,
  confirmed_at
)
SELECT
  '65c61612-cb80-4b3b-9138-3d75eed9d732'::uuid,
  'admin@nerve.test',
  crypt('Admin123!', gen_salt('bf')),
  now(),
  now(),
  now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{}'::jsonb,
  false,
  now()
WHERE NOT EXISTS (
  SELECT 1 FROM auth.users WHERE id = '65c61612-cb80-4b3b-9138-3d75eed9d732'
);

-- Insert into admin_users table with super_admin role (idempotent with ON CONFLICT)
INSERT INTO admin_users (user_id, role)
VALUES ('65c61612-cb80-4b3b-9138-3d75eed9d732', 'super_admin')
ON CONFLICT (user_id) DO UPDATE SET role = 'super_admin';
