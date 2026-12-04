-- Migration 075: admin roles & permissions (RBAC), permission-based RLS,
-- append-only audit log.
--
-- WHY: until now every row in admin_users had identical, unlimited power and
-- every admin policy was "auth.uid() IN (SELECT user_id FROM admin_users)".
-- The admin control center needs least-privilege roles (Super Admin, Store
-- Manager, Inventory / Order / Marketing Manager, Analyst) enforced by the
-- database, not by hidden buttons.
--
--   * admin_permissions / admin_roles / admin_role_permissions: the matrix.
--     super_admin implicitly holds every permission (present and future).
--   * admin_has_permission(text): the single check used by RLS policies,
--     RPCs and edge functions.
--   * admin_users.role becomes a FK to admin_roles. The legacy 'admin' role
--     (full access) maps to 'store_manager' (everything except team/role
--     management); existing 'super_admin' rows are unchanged.
--   * Every admin RLS policy is rewritten to a permission check, scoped
--     TO authenticated so anon never evaluates admin_has_permission().
--   * admin_activity_log gains metadata, an admin SELECT path (audit.view)
--     and an immutability trigger: no API role, and no admin, can edit or
--     delete audit history.
--   * The legacy analytics RPCs (get_*) are no longer callable by signed-in
--     users: any admin could read revenue through them regardless of role.
--     The new dashboard uses the permission-checked admin_* RPCs (081).
--
-- Rollback: restore the previous policies from 044-066 and re-grant the
-- get_* RPCs; admin_users.role values other than admin/super_admin must be
-- mapped back first.

-- ---------------------------------------------------------------------------
-- 1. Permission catalog, roles, role -> permission matrix
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.admin_permissions (
  key text PRIMARY KEY CHECK (key ~ '^[a-z]+\.[a-z_]+$'),
  module text NOT NULL,
  label text NOT NULL,
  description text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.admin_roles (
  key text PRIMARY KEY CHECK (key ~ '^[a-z][a-z_]{1,39}$'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 60),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 300),
  is_system boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 100,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.admin_role_permissions (
  role_key text NOT NULL REFERENCES public.admin_roles(key) ON DELETE CASCADE ON UPDATE CASCADE,
  permission text NOT NULL REFERENCES public.admin_permissions(key) ON DELETE CASCADE,
  PRIMARY KEY (role_key, permission)
);
-- Foreign keys are indexed (migration 072 / Supabase advisor unindexed_foreign_keys).
CREATE INDEX IF NOT EXISTS idx_admin_role_permissions_permission
  ON public.admin_role_permissions (permission);

INSERT INTO public.admin_permissions (key, module, label, description, sort_order) VALUES
  ('dashboard.view',  'Overview',   'View overview',          'Business overview, KPIs and activity feed.', 10),
  ('analytics.view',  'Analytics',  'View analytics',         'Sales, product, customer, conversion and geographic analytics (aggregates only).', 20),
  ('finance.view',    'Finance',    'View finance',           'Profit & loss, cost of goods, expenses and margins.', 30),
  ('finance.write',   'Finance',    'Manage finance data',    'Record operating expenses and product cost prices.', 31),
  ('products.view',   'Products',   'View products',          'Catalog, drafts and product analytics.', 40),
  ('products.write',  'Products',   'Edit products',          'Create, edit, publish, archive and delete products and collections.', 41),
  ('inventory.view',  'Inventory',  'View inventory',         'Stock levels, reservations and movement history.', 50),
  ('inventory.write', 'Inventory',  'Adjust inventory',       'Add, remove or set stock and low-stock thresholds.', 51),
  ('orders.view',     'Orders',     'View orders',            'Orders, customer delivery details, payments and timelines.', 60),
  ('orders.write',    'Orders',     'Process orders',         'Confirm, ship, deliver and cancel orders; add internal notes.', 61),
  ('orders.refund',   'Orders',     'Issue refunds',          'Create refunds and record their verification.', 62),
  ('returns.view',    'Returns',    'View returns',           'Return and cancellation requests.', 70),
  ('returns.write',   'Returns',    'Resolve returns',        'Approve, reject and complete return requests.', 71),
  ('customers.view',  'Customers',  'View customers',         'Customer profiles, contact details and order history.', 80),
  ('customers.write', 'Customers',  'Manage segments',        'Create and edit customer segments; add customer notes.', 81),
  ('marketing.view',  'Marketing',  'View marketing',         'Discount codes, campaign performance and newsletter.', 90),
  ('marketing.write', 'Marketing',  'Manage marketing',       'Create, edit and delete discount codes; manage subscribers.', 91),
  ('content.write',   'Content',    'Edit content drafts',    'Edit storefront content drafts and upload content images.', 100),
  ('content.publish', 'Content',    'Publish content',        'Publish or roll back storefront content.', 101),
  ('support.view',    'Support',    'View support',           'Contact messages, support tickets and chat escalations.', 110),
  ('support.write',   'Support',    'Handle support',         'Reply to and resolve support requests.', 111),
  ('reports.export',  'Reports',    'Export reports',         'Download CSV, Excel and PDF reports.', 120),
  ('audit.view',      'Security',   'View audit log',         'Read the immutable admin activity log.', 130),
  ('system.view',     'Security',   'View system health',     'Email delivery, background jobs and payment health.', 131),
  ('team.manage',     'Security',   'Manage team & roles',    'Add or remove admins and change role permissions.', 133)
ON CONFLICT (key) DO UPDATE SET module = EXCLUDED.module, label = EXCLUDED.label,
  description = EXCLUDED.description, sort_order = EXCLUDED.sort_order;

INSERT INTO public.admin_roles (key, name, description, is_system, sort_order) VALUES
  ('super_admin',       'Super Admin',       'Full access, including team, roles and security settings.', true, 1),
  ('store_manager',     'Store Manager',     'Runs the store day to day: everything except team and role management.', true, 2),
  ('inventory_manager', 'Inventory Manager', 'Stock levels and catalog visibility. No financial data.', true, 3),
  ('order_manager',     'Order Manager',     'Order fulfilment, returns and customer support. Cannot issue refunds or manage the team.', true, 4),
  ('marketing_manager', 'Marketing Manager', 'Discounts, campaigns, storefront content and customer segments.', true, 5),
  ('analyst',           'Analyst',           'Read-only reports and analytics. Cannot modify anything.', true, 6)
ON CONFLICT (key) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description,
  is_system = true, sort_order = EXCLUDED.sort_order;

-- Seed the default matrix once; later edits made through the Team screen are
-- preserved (ON CONFLICT DO NOTHING, and no deletes here).
INSERT INTO public.admin_role_permissions (role_key, permission)
SELECT r.role_key, p.permission FROM (VALUES
  ('store_manager', ARRAY['dashboard.view','analytics.view','finance.view','finance.write',
    'products.view','products.write','inventory.view','inventory.write','orders.view',
    'orders.write','orders.refund','returns.view','returns.write','customers.view',
    'customers.write','marketing.view','marketing.write','content.write','content.publish',
    'support.view','support.write','reports.export','audit.view','system.view']),
  ('inventory_manager', ARRAY['dashboard.view','products.view','inventory.view','inventory.write',
    'reports.export']),
  ('order_manager', ARRAY['dashboard.view','orders.view','orders.write','returns.view',
    'returns.write','customers.view','support.view','support.write','products.view',
    'inventory.view','reports.export']),
  ('marketing_manager', ARRAY['dashboard.view','analytics.view','products.view','marketing.view',
    'marketing.write','content.write','content.publish','customers.view','customers.write',
    'reports.export']),
  ('analyst', ARRAY['dashboard.view','analytics.view','finance.view','products.view',
    'inventory.view','marketing.view','reports.export'])
) AS r(role_key, perms)
CROSS JOIN LATERAL unnest(r.perms) AS p(permission)
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------------
-- 2. admin_users.role -> admin_roles
-- ---------------------------------------------------------------------------
ALTER TABLE public.admin_users DROP CONSTRAINT IF EXISTS valid_role;
UPDATE public.admin_users SET role = 'store_manager' WHERE role IS NULL OR role = 'admin';
ALTER TABLE public.admin_users ALTER COLUMN role SET DEFAULT 'store_manager';
ALTER TABLE public.admin_users ALTER COLUMN role SET NOT NULL;
ALTER TABLE public.admin_users ADD COLUMN IF NOT EXISTS display_name text
  CHECK (display_name IS NULL OR char_length(display_name) <= 80);
ALTER TABLE public.admin_users ADD COLUMN IF NOT EXISTS added_by uuid;
ALTER TABLE public.admin_users ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
-- Scripts and docs written before RBAC insert role 'admin'; keep them
-- working by mapping the legacy name onto its successor.
CREATE OR REPLACE FUNCTION public.normalize_admin_role()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.role IS NULL OR NEW.role = 'admin' THEN
    NEW.role := 'store_manager';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS normalize_admin_role ON public.admin_users;
CREATE TRIGGER normalize_admin_role BEFORE INSERT OR UPDATE OF role ON public.admin_users
  FOR EACH ROW EXECUTE FUNCTION public.normalize_admin_role();

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_users_role_fkey') THEN
    ALTER TABLE public.admin_users ADD CONSTRAINT admin_users_role_fkey
      FOREIGN KEY (role) REFERENCES public.admin_roles(key) ON UPDATE CASCADE;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_admin_users_role ON public.admin_users (role);

-- ---------------------------------------------------------------------------
-- 3. Permission checks
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_has_permission(p_permission text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM admin_users au
    WHERE au.user_id = auth.uid()
      AND (au.role = 'super_admin'
           OR EXISTS (SELECT 1 FROM admin_role_permissions rp
                      WHERE rp.role_key = au.role AND rp.permission = p_permission))
  );
$$;
COMMENT ON FUNCTION public.admin_has_permission(text) IS
  'True when the calling user is an admin whose role grants the permission (super_admin: all).';

-- Raises 42501 unless the caller holds the permission. Used by admin RPCs.
CREATE OR REPLACE FUNCTION public.admin_require(p_permission text)
RETURNS void
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT admin_has_permission(p_permission) THEN
    RAISE EXCEPTION 'Permission denied: % required', p_permission USING ERRCODE = '42501';
  END IF;
END;
$$;

-- Permission check for an explicit user id (edge functions act with the
-- service role and pass the verified caller id).
CREATE OR REPLACE FUNCTION public.admin_user_has_permission(p_user_id uuid, p_permission text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM admin_users au
    WHERE au.user_id = p_user_id
      AND (au.role = 'super_admin'
           OR EXISTS (SELECT 1 FROM admin_role_permissions rp
                      WHERE rp.role_key = au.role AND rp.permission = p_permission))
  );
$$;

-- What the signed-in user may do; drives navigation and button visibility in
-- the dashboard (the database still enforces every action independently).
CREATE OR REPLACE FUNCTION public.admin_my_access()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE WHEN au.user_id IS NULL THEN NULL ELSE jsonb_build_object(
    'user_id', au.user_id,
    'email', (SELECT email FROM auth.users WHERE id = au.user_id),
    'display_name', au.display_name,
    'role', au.role,
    'role_name', r.name,
    'permissions', CASE WHEN au.role = 'super_admin'
      THEN (SELECT COALESCE(jsonb_agg(key ORDER BY sort_order), '[]'::jsonb) FROM admin_permissions)
      ELSE (SELECT COALESCE(jsonb_agg(rp.permission ORDER BY p.sort_order), '[]'::jsonb)
            FROM admin_role_permissions rp JOIN admin_permissions p ON p.key = rp.permission
            WHERE rp.role_key = au.role) END
  ) END
  FROM (SELECT auth.uid() AS uid) me
  LEFT JOIN admin_users au ON au.user_id = me.uid
  LEFT JOIN admin_roles r ON r.key = au.role;
$$;

-- ---------------------------------------------------------------------------
-- 4. Audit log: metadata, semantic writer, immutability
-- ---------------------------------------------------------------------------
ALTER TABLE public.admin_activity_log ADD COLUMN IF NOT EXISTS metadata jsonb;
-- created_at DESC is already indexed (idx_admin_activity_log_created_at, migration 044).
CREATE INDEX IF NOT EXISTS idx_admin_activity_log_resource ON public.admin_activity_log (resource_type, resource_id);
CREATE INDEX IF NOT EXISTS idx_admin_activity_log_user ON public.admin_activity_log (user_id, created_at DESC);

-- Semantic audit entries written by admin RPCs ("inventory.adjusted",
-- "refund.created", ...). p_actor defaults to the caller.
CREATE OR REPLACE FUNCTION public.admin_audit(
  p_action text, p_resource_type text, p_resource_id text,
  p_old jsonb DEFAULT NULL, p_new jsonb DEFAULT NULL, p_metadata jsonb DEFAULT NULL,
  p_actor uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := COALESCE(p_actor, auth.uid());
BEGIN
  INSERT INTO admin_activity_log (user_id, user_email, action, resource_type, resource_id,
    old_value, new_value, metadata)
  VALUES (v_actor, COALESCE((SELECT email FROM auth.users WHERE id = v_actor), 'system'),
    p_action, p_resource_type, p_resource_id, p_old, p_new, p_metadata);
END;
$$;

-- Row-level trigger: logs admin writes to audited tables with the changed
-- columns; no-op updates (only updated_at moved) are skipped.
CREATE OR REPLACE FUNCTION public.log_admin_activity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_user_email text;
  v_old jsonb := CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN to_jsonb(OLD) END;
  v_new jsonb := CASE WHEN TG_OP IN ('UPDATE', 'INSERT') THEN to_jsonb(NEW) END;
  v_row jsonb := COALESCE(v_new, v_old);
  v_changed text[];
BEGIN
  IF v_user_id IS NULL OR NOT EXISTS (SELECT 1 FROM admin_users WHERE user_id = v_user_id) THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP = 'UPDATE' THEN
    SELECT array_agg(n.key ORDER BY n.key) INTO v_changed
    FROM jsonb_each(v_new) n
    WHERE n.key NOT IN ('updated_at') AND (v_old -> n.key) IS DISTINCT FROM n.value;
    IF v_changed IS NULL THEN
      RETURN NEW;
    END IF;
  END IF;
  SELECT email INTO v_user_email FROM auth.users WHERE id = v_user_id;
  INSERT INTO admin_activity_log (user_id, user_email, action, resource_type, resource_id,
    old_value, new_value, metadata)
  VALUES (
    v_user_id, COALESCE(v_user_email, 'unknown'), TG_OP, TG_TABLE_NAME,
    COALESCE(v_row->>'id', v_row->>'key', v_row->>'order_id', v_row->>'user_id',
             v_row->>'product_id', v_row->>'role_key'),
    v_old, v_new,
    CASE WHEN v_changed IS NOT NULL THEN jsonb_build_object('changed', to_jsonb(v_changed)) END
  );
  RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  -- Shared by every append-only table (activity log, inventory ledger, notes,
  -- content versions), so columns are read through jsonb, not NEW.<col>.
  -- The only permitted change: ON DELETE SET NULL of an actor's auth row on
  -- the activity log (the stored email keeps the entry attributable).
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'admin_activity_log' THEN
    IF (to_jsonb(NEW)->>'user_id') IS NULL AND (to_jsonb(OLD)->>'user_id') IS NOT NULL
       AND (to_jsonb(NEW) - 'user_id') = (to_jsonb(OLD) - 'user_id') THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS admin_activity_log_immutable ON public.admin_activity_log;
CREATE TRIGGER admin_activity_log_immutable BEFORE UPDATE OR DELETE ON public.admin_activity_log
  FOR EACH ROW EXECUTE FUNCTION public.prevent_audit_mutation();
DROP TRIGGER IF EXISTS admin_activity_log_no_truncate ON public.admin_activity_log;
CREATE TRIGGER admin_activity_log_no_truncate BEFORE TRUNCATE ON public.admin_activity_log
  FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_audit_mutation();

REVOKE ALL ON public.admin_activity_log FROM anon, authenticated;
GRANT SELECT ON public.admin_activity_log TO authenticated;
DROP POLICY IF EXISTS "Admins can view activity log" ON public.admin_activity_log;
CREATE POLICY "Audit viewers read activity log" ON public.admin_activity_log FOR SELECT
  TO authenticated USING ((SELECT public.admin_has_permission('audit.view')));

-- Audit the RBAC tables themselves.
DROP TRIGGER IF EXISTS trigger_log_admin_activity ON public.admin_roles;
CREATE TRIGGER trigger_log_admin_activity AFTER INSERT OR UPDATE OR DELETE ON public.admin_roles
  FOR EACH ROW EXECUTE FUNCTION public.log_admin_activity();
DROP TRIGGER IF EXISTS trigger_log_admin_activity ON public.admin_role_permissions;
CREATE TRIGGER trigger_log_admin_activity AFTER INSERT OR UPDATE OR DELETE ON public.admin_role_permissions
  FOR EACH ROW EXECUTE FUNCTION public.log_admin_activity();
DROP TRIGGER IF EXISTS update_admin_users_updated_at ON public.admin_users;
CREATE TRIGGER update_admin_users_updated_at BEFORE UPDATE ON public.admin_users
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
DROP TRIGGER IF EXISTS update_admin_roles_updated_at ON public.admin_roles;
CREATE TRIGGER update_admin_roles_updated_at BEFORE UPDATE ON public.admin_roles
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- ---------------------------------------------------------------------------
-- 5. RLS on the RBAC tables (writes only through the team RPCs below)
-- ---------------------------------------------------------------------------
ALTER TABLE public.admin_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_role_permissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_permissions, public.admin_roles, public.admin_role_permissions FROM anon, authenticated;
GRANT SELECT ON public.admin_permissions, public.admin_roles, public.admin_role_permissions TO authenticated;
DROP POLICY IF EXISTS "Admins read permission catalog" ON public.admin_permissions;
CREATE POLICY "Admins read permission catalog" ON public.admin_permissions FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = auth.uid()));
DROP POLICY IF EXISTS "Admins read roles" ON public.admin_roles;
CREATE POLICY "Admins read roles" ON public.admin_roles FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = auth.uid()));
DROP POLICY IF EXISTS "Admins read role permissions" ON public.admin_role_permissions;
CREATE POLICY "Admins read role permissions" ON public.admin_role_permissions FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = auth.uid()));

-- Team managers see the whole team; everyone else keeps "own row" (066).
DROP POLICY IF EXISTS "Team managers read admin users" ON public.admin_users;
CREATE POLICY "Team managers read admin users" ON public.admin_users FOR SELECT TO authenticated
  USING ((SELECT public.admin_has_permission('team.manage')));

-- ---------------------------------------------------------------------------
-- 6. Team management RPCs (team.manage)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_list_team()
RETURNS TABLE (user_id uuid, email text, display_name text, role text, role_name text,
  created_at timestamptz, last_sign_in_at timestamptz, is_self boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM admin_require('team.manage');
  RETURN QUERY
  SELECT au.user_id, u.email::text, au.display_name, au.role, r.name, au.created_at,
         u.last_sign_in_at, au.user_id = auth.uid()
  FROM admin_users au
  JOIN admin_roles r ON r.key = au.role
  LEFT JOIN auth.users u ON u.id = au.user_id
  ORDER BY r.sort_order, u.email;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_add_member(p_email text, p_role text, p_display_name text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid;
BEGIN
  PERFORM admin_require('team.manage');
  IF NOT EXISTS (SELECT 1 FROM admin_roles WHERE key = p_role) THEN
    RAISE EXCEPTION 'Unknown role %', p_role USING ERRCODE = 'P0001';
  END IF;
  SELECT id INTO v_user FROM auth.users WHERE lower(email) = lower(trim(p_email));
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'No account exists for %. Ask them to create a store account first.', trim(p_email)
      USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM admin_users WHERE user_id = v_user) THEN
    RAISE EXCEPTION 'This account is already a team member' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO admin_users (user_id, role, display_name, added_by)
  VALUES (v_user, p_role, NULLIF(trim(p_display_name), ''), auth.uid());
  PERFORM admin_audit('team.member_added', 'admin_users', v_user::text, NULL,
    jsonb_build_object('email', trim(p_email), 'role', p_role));
  RETURN v_user;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_update_member(p_user_id uuid, p_role text, p_display_name text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old admin_users;
BEGIN
  PERFORM admin_require('team.manage');
  SELECT * INTO v_old FROM admin_users WHERE user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team member not found' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM admin_roles WHERE key = p_role) THEN
    RAISE EXCEPTION 'Unknown role %', p_role USING ERRCODE = 'P0001';
  END IF;
  IF v_old.role = 'super_admin' AND p_role <> 'super_admin'
     AND (SELECT count(*) FROM admin_users WHERE role = 'super_admin') <= 1 THEN
    RAISE EXCEPTION 'The store must keep at least one Super Admin' USING ERRCODE = 'P0001';
  END IF;
  UPDATE admin_users SET role = p_role, display_name = NULLIF(trim(p_display_name), '')
  WHERE user_id = p_user_id;
  IF v_old.role IS DISTINCT FROM p_role THEN
    PERFORM admin_audit('team.role_changed', 'admin_users', p_user_id::text,
      jsonb_build_object('role', v_old.role), jsonb_build_object('role', p_role));
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_remove_member(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old admin_users;
BEGIN
  PERFORM admin_require('team.manage');
  SELECT * INTO v_old FROM admin_users WHERE user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team member not found' USING ERRCODE = 'P0001';
  END IF;
  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'You cannot remove your own access' USING ERRCODE = 'P0001';
  END IF;
  IF v_old.role = 'super_admin' AND (SELECT count(*) FROM admin_users WHERE role = 'super_admin') <= 1 THEN
    RAISE EXCEPTION 'The store must keep at least one Super Admin' USING ERRCODE = 'P0001';
  END IF;
  DELETE FROM admin_users WHERE user_id = p_user_id;
  PERFORM admin_audit('team.member_removed', 'admin_users', p_user_id::text,
    jsonb_build_object('role', v_old.role), NULL);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_save_role(p_key text, p_name text, p_description text, p_permissions text[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old text[];
  v_bad text;
BEGIN
  PERFORM admin_require('team.manage');
  IF p_key = 'super_admin' THEN
    RAISE EXCEPTION 'Super Admin always has every permission and cannot be edited' USING ERRCODE = 'P0001';
  END IF;
  SELECT string_agg(x, ', ') INTO v_bad FROM unnest(COALESCE(p_permissions, '{}')) x
  WHERE x NOT IN (SELECT key FROM admin_permissions);
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'Unknown permissions: %', v_bad USING ERRCODE = 'P0001';
  END IF;
  SELECT array_agg(permission ORDER BY permission) INTO v_old FROM admin_role_permissions WHERE role_key = p_key;
  INSERT INTO admin_roles (key, name, description, is_system)
  VALUES (p_key, trim(p_name), COALESCE(trim(p_description), ''), false)
  ON CONFLICT (key) DO UPDATE SET
    name = CASE WHEN admin_roles.is_system THEN admin_roles.name ELSE EXCLUDED.name END,
    description = CASE WHEN admin_roles.is_system THEN admin_roles.description ELSE EXCLUDED.description END;
  DELETE FROM admin_role_permissions WHERE role_key = p_key AND permission <> ALL (COALESCE(p_permissions, '{}'));
  INSERT INTO admin_role_permissions (role_key, permission)
  SELECT p_key, x FROM unnest(COALESCE(p_permissions, '{}')) x ON CONFLICT DO NOTHING;
  PERFORM admin_audit('team.role_permissions_changed', 'admin_roles', p_key,
    jsonb_build_object('permissions', COALESCE(v_old, '{}')),
    jsonb_build_object('permissions', (SELECT array_agg(x ORDER BY x) FROM unnest(COALESCE(p_permissions, '{}')) x)));
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_delete_role(p_key text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM admin_require('team.manage');
  IF EXISTS (SELECT 1 FROM admin_roles WHERE key = p_key AND is_system) THEN
    RAISE EXCEPTION 'Built-in roles cannot be deleted' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM admin_users WHERE role = p_key) THEN
    RAISE EXCEPTION 'Reassign the members of this role before deleting it' USING ERRCODE = 'P0001';
  END IF;
  DELETE FROM admin_roles WHERE key = p_key;
  PERFORM admin_audit('team.role_deleted', 'admin_roles', p_key, NULL, NULL);
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Permission-based RLS for the existing admin policies
-- ---------------------------------------------------------------------------
-- Catalog
DROP POLICY IF EXISTS "Admins can do everything on products" ON public.products;
DROP POLICY IF EXISTS "Admins read products" ON public.products;
CREATE POLICY "Admins read products" ON public.products FOR SELECT TO authenticated
  USING ((SELECT public.admin_has_permission('products.view')));
DROP POLICY IF EXISTS "Product editors insert products" ON public.products;
CREATE POLICY "Product editors insert products" ON public.products FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.admin_has_permission('products.write')));
DROP POLICY IF EXISTS "Product editors update products" ON public.products;
CREATE POLICY "Product editors update products" ON public.products FOR UPDATE TO authenticated
  USING ((SELECT public.admin_has_permission('products.write')))
  WITH CHECK ((SELECT public.admin_has_permission('products.write')));
DROP POLICY IF EXISTS "Product editors delete products" ON public.products;
CREATE POLICY "Product editors delete products" ON public.products FOR DELETE TO authenticated
  USING ((SELECT public.admin_has_permission('products.write')));

DROP POLICY IF EXISTS "Admins can do everything on product_colors" ON public.product_colors;
DROP POLICY IF EXISTS "Product editors manage colors" ON public.product_colors;
CREATE POLICY "Product editors manage colors" ON public.product_colors FOR ALL TO authenticated
  USING ((SELECT public.admin_has_permission('products.write')))
  WITH CHECK ((SELECT public.admin_has_permission('products.write')));

DROP POLICY IF EXISTS "Admins can do everything on collections" ON public.collections;
DROP POLICY IF EXISTS "Product editors manage collections" ON public.collections;
CREATE POLICY "Product editors manage collections" ON public.collections FOR ALL TO authenticated
  USING ((SELECT public.admin_has_permission('products.write')))
  WITH CHECK ((SELECT public.admin_has_permission('products.write')));

DROP POLICY IF EXISTS "Admins can do everything on product_inventory" ON public.product_inventory;
DROP POLICY IF EXISTS "Stock editors insert inventory" ON public.product_inventory;
CREATE POLICY "Stock editors insert inventory" ON public.product_inventory FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.admin_has_permission('inventory.write'))
           OR (SELECT public.admin_has_permission('products.write')));
DROP POLICY IF EXISTS "Stock editors update inventory" ON public.product_inventory;
CREATE POLICY "Stock editors update inventory" ON public.product_inventory FOR UPDATE TO authenticated
  USING ((SELECT public.admin_has_permission('inventory.write')))
  WITH CHECK ((SELECT public.admin_has_permission('inventory.write')));
DROP POLICY IF EXISTS "Product editors delete inventory rows" ON public.product_inventory;
CREATE POLICY "Product editors delete inventory rows" ON public.product_inventory FOR DELETE TO authenticated
  USING ((SELECT public.admin_has_permission('products.write')));

-- Orders, payments, refunds, returns: read by permission; every write goes
-- through a SECURITY DEFINER function (update_order_status, refund and
-- return RPCs) so state machines and payment rules cannot be bypassed.
DROP POLICY IF EXISTS "Admins can view all orders" ON public.orders;
DROP POLICY IF EXISTS "Order viewers read orders" ON public.orders;
CREATE POLICY "Order viewers read orders" ON public.orders FOR SELECT TO authenticated
  USING ((SELECT public.admin_has_permission('orders.view')) OR (SELECT public.admin_has_permission('returns.view')));
DROP POLICY IF EXISTS "Admins can view all order items" ON public.order_items;
DROP POLICY IF EXISTS "Order viewers read order items" ON public.order_items;
CREATE POLICY "Order viewers read order items" ON public.order_items FOR SELECT TO authenticated
  USING ((SELECT public.admin_has_permission('orders.view')) OR (SELECT public.admin_has_permission('returns.view')));
DROP POLICY IF EXISTS "Admins can view status history" ON public.order_status_history;
DROP POLICY IF EXISTS "Order viewers read status history" ON public.order_status_history;
CREATE POLICY "Order viewers read status history" ON public.order_status_history FOR SELECT TO authenticated
  USING ((SELECT public.admin_has_permission('orders.view')));
DROP POLICY IF EXISTS "Admins can view payment attempts" ON public.payment_attempts;
DROP POLICY IF EXISTS "Order viewers read payment attempts" ON public.payment_attempts;
CREATE POLICY "Order viewers read payment attempts" ON public.payment_attempts FOR SELECT TO authenticated
  USING ((SELECT public.admin_has_permission('orders.view')));
DROP POLICY IF EXISTS "Admins can manage refunds" ON public.refunds;
DROP POLICY IF EXISTS "Order viewers read refunds" ON public.refunds;
CREATE POLICY "Order viewers read refunds" ON public.refunds FOR SELECT TO authenticated
  USING ((SELECT public.admin_has_permission('orders.view')) OR (SELECT public.admin_has_permission('returns.view')));
DROP POLICY IF EXISTS "Admins can manage all return requests" ON public.order_return_requests;
DROP POLICY IF EXISTS "Return viewers read return requests" ON public.order_return_requests;
CREATE POLICY "Return viewers read return requests" ON public.order_return_requests FOR SELECT TO authenticated
  USING ((SELECT public.admin_has_permission('returns.view')) OR (SELECT public.admin_has_permission('orders.view')));

-- Customers
DROP POLICY IF EXISTS "Admins can view all customers" ON public.customers;
DROP POLICY IF EXISTS "Customer viewers read customers" ON public.customers;
CREATE POLICY "Customer viewers read customers" ON public.customers FOR SELECT TO authenticated
  USING ((SELECT public.admin_has_permission('customers.view')));
DROP POLICY IF EXISTS "Customer viewers read addresses" ON public.customer_addresses;
CREATE POLICY "Customer viewers read addresses" ON public.customer_addresses FOR SELECT TO authenticated
  USING ((SELECT public.admin_has_permission('customers.view')));

-- Marketing
DROP POLICY IF EXISTS "Admins can manage discount codes" ON public.discount_codes;
DROP POLICY IF EXISTS "Marketing reads discount codes" ON public.discount_codes;
CREATE POLICY "Marketing reads discount codes" ON public.discount_codes FOR SELECT TO authenticated
  USING ((SELECT public.admin_has_permission('marketing.view')));
DROP POLICY IF EXISTS "Marketing writes discount codes" ON public.discount_codes;
CREATE POLICY "Marketing writes discount codes" ON public.discount_codes FOR ALL TO authenticated
  USING ((SELECT public.admin_has_permission('marketing.write')))
  WITH CHECK ((SELECT public.admin_has_permission('marketing.write')));
DROP POLICY IF EXISTS "Admins can view all newsletter subscribers" ON public.newsletter_subscribers;
DROP POLICY IF EXISTS "Admins can view subscribers" ON public.newsletter_subscribers;
DROP POLICY IF EXISTS "Marketing reads subscribers" ON public.newsletter_subscribers;
CREATE POLICY "Marketing reads subscribers" ON public.newsletter_subscribers FOR SELECT TO authenticated
  USING ((SELECT public.admin_has_permission('marketing.view')));
DROP POLICY IF EXISTS "Admins can update newsletter subscribers" ON public.newsletter_subscribers;
DROP POLICY IF EXISTS "Marketing updates subscribers" ON public.newsletter_subscribers;
CREATE POLICY "Marketing updates subscribers" ON public.newsletter_subscribers FOR UPDATE TO authenticated
  USING ((SELECT public.admin_has_permission('marketing.write')))
  WITH CHECK ((SELECT public.admin_has_permission('marketing.write')));
DROP POLICY IF EXISTS "Admins can view unsubscribe logs" ON public.unsubscribe_audit_log;
DROP POLICY IF EXISTS "Marketing reads unsubscribe logs" ON public.unsubscribe_audit_log;
CREATE POLICY "Marketing reads unsubscribe logs" ON public.unsubscribe_audit_log FOR SELECT TO authenticated
  USING ((SELECT public.admin_has_permission('marketing.view')));
DROP POLICY IF EXISTS "Admins can view back-in-stock requests" ON public.back_in_stock_requests;
DROP POLICY IF EXISTS "Stock viewers read back-in-stock requests" ON public.back_in_stock_requests;
CREATE POLICY "Stock viewers read back-in-stock requests" ON public.back_in_stock_requests FOR SELECT TO authenticated
  USING ((SELECT public.admin_has_permission('inventory.view')) OR (SELECT public.admin_has_permission('marketing.view')));

-- Support
DROP POLICY IF EXISTS "Admins can view messages" ON public.contact_messages;
DROP POLICY IF EXISTS "Support reads contact messages" ON public.contact_messages;
CREATE POLICY "Support reads contact messages" ON public.contact_messages FOR SELECT TO authenticated
  USING ((SELECT public.admin_has_permission('support.view')));
DROP POLICY IF EXISTS "Admins can update messages" ON public.contact_messages;
DROP POLICY IF EXISTS "Support updates contact messages" ON public.contact_messages;
CREATE POLICY "Support updates contact messages" ON public.contact_messages FOR UPDATE TO authenticated
  USING ((SELECT public.admin_has_permission('support.write')))
  WITH CHECK ((SELECT public.admin_has_permission('support.write')));
DROP POLICY IF EXISTS "Support reads tickets" ON public.support_tickets;
CREATE POLICY "Support reads tickets" ON public.support_tickets FOR SELECT TO authenticated
  USING ((SELECT public.admin_has_permission('support.view')));
DROP POLICY IF EXISTS "Support reads ticket responses" ON public.ticket_responses;
CREATE POLICY "Support reads ticket responses" ON public.ticket_responses FOR SELECT TO authenticated
  USING ((SELECT public.admin_has_permission('support.view')));
DROP POLICY IF EXISTS "Admins can view email logs" ON public.email_logs;
DROP POLICY IF EXISTS "System viewers read email logs" ON public.email_logs;
CREATE POLICY "System viewers read email logs" ON public.email_logs FOR SELECT TO authenticated
  USING ((SELECT public.admin_has_permission('system.view')));

-- Table privileges the policies above rely on (RLS still filters rows).
GRANT SELECT ON public.customer_addresses, public.support_tickets, public.ticket_responses,
  public.email_logs, public.order_status_history, public.payment_attempts, public.refunds
  TO authenticated;

-- ---------------------------------------------------------------------------
-- 8. Existing RPCs: permission checks
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_inventory_with_lock(p_product_id text, p_size text, p_new_quantity integer)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM admin_require('inventory.write');
  IF p_size IS NULL OR length(trim(p_size)) = 0 THEN
    RAISE EXCEPTION 'size is required' USING ERRCODE = 'P0001';
  END IF;
  IF p_new_quantity IS NULL OR p_new_quantity < 0 THEN
    RAISE EXCEPTION 'Stock quantity cannot be negative (got %)', p_new_quantity USING ERRCODE = 'P0001';
  END IF;
  PERFORM set_config('nerve.inventory_reason', 'manual_adjustment', true);
  INSERT INTO product_inventory (product_id, size, stock_quantity, in_stock)
  VALUES (p_product_id, trim(p_size), p_new_quantity, p_new_quantity > 0)
  ON CONFLICT (product_id, size) DO UPDATE
    SET stock_quantity = EXCLUDED.stock_quantity, in_stock = EXCLUDED.in_stock;
END;
$$;

-- Legacy analytics: service_role only (see header).
DO $$
DECLARE f regprocedure;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN ('get_best_sellers', 'get_customer_statistics',
      'get_daily_sales', 'get_daily_sales_summary', 'get_dashboard_overview',
      'get_inventory_statistics', 'get_monthly_sales', 'get_order_status_distribution',
      'get_order_status_distribution_rpc', 'get_return_analytics', 'get_revenue_breakdown',
      'get_sales_by_category', 'get_sales_by_location', 'get_top_products')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 9. Function privileges
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.admin_require(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_audit(text, text, text, jsonb, jsonb, jsonb, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_user_has_permission(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.log_admin_activity() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prevent_audit_mutation() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.normalize_admin_role() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_user_has_permission(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_audit(text, text, text, jsonb, jsonb, jsonb, uuid) TO service_role;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.admin_has_permission(text)', 'public.admin_my_access()', 'public.admin_list_team()',
    'public.admin_add_member(text, text, text)', 'public.admin_update_member(uuid, text, text)',
    'public.admin_remove_member(uuid)', 'public.admin_save_role(text, text, text, text[])',
    'public.admin_delete_role(text)', 'public.update_inventory_with_lock(text, text, integer)']
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
END $$;
