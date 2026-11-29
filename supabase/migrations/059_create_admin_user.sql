-- Migration 059: Grant admin role to existing user
-- Date: 2026-11-29
-- 
-- This script grants admin role to a user in your Supabase auth.users table.
-- You need to replace 'YOUR_USER_ID' with your actual user ID.
--
-- To find your user ID:
-- 1. Go to Supabase Dashboard → Authentication → Users
-- 2. Find your user and copy the UUID
-- 3. Replace 'YOUR_USER_ID' below with that UUID

-- Replace 'YOUR_USER_ID' with your actual user ID from auth.users
-- You can check by running: SELECT id, email FROM auth.users LIMIT 10;
UPDATE admin_users
SET role = 'super_admin'
WHERE user_id = 'YOUR_USER_ID';

-- If you want to create a new user instead, uncomment and update:
/*
INSERT INTO auth.users (
  id, email, encrypted_password, email_confirmed_at, created_at, updated_at,
  raw_app_meta_data, raw_user_meta_data, is_super_admin, confirmed_at
) VALUES (
  gen_random_uuid(),
  'admin@nerve.test',
  crypt('Admin123!', gen_salt('bf')),
  now(), now(), now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{}'::jsonb, false, now()
);

INSERT INTO admin_users (user_id, role)
SELECT id, 'super_admin' FROM auth.users WHERE email = 'admin@nerve.test';
*/
