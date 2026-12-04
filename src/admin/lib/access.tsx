import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { rpc, toAdminError, type AdminRequestError } from './rpc';

/** Permission keys seeded by migration 075 (admin_permissions). */
export const PERMISSIONS = [
  'dashboard.view',
  'analytics.view',
  'finance.view',
  'finance.write',
  'products.view',
  'products.write',
  'inventory.view',
  'inventory.write',
  'orders.view',
  'orders.write',
  'orders.refund',
  'returns.view',
  'returns.write',
  'customers.view',
  'customers.write',
  'marketing.view',
  'marketing.write',
  'content.write',
  'content.publish',
  'support.view',
  'support.write',
  'reports.export',
  'audit.view',
  'system.view',
  'team.manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export interface AdminAccess {
  userId: string;
  email: string | null;
  displayName: string | null;
  role: string;
  roleName: string;
  permissions: ReadonlySet<Permission>;
  /** True when roles are not in the database yet (migration 075 pending). */
  legacy: boolean;
}

interface AccessRow {
  user_id: string;
  email: string | null;
  display_name: string | null;
  role: string;
  role_name: string | null;
  permissions: string[] | null;
}

interface AccessContextValue {
  access: AdminAccess | null;
  loading: boolean;
  error: AdminRequestError | null;
  can: (permission: Permission) => boolean;
  canAny: (permissions: readonly Permission[]) => boolean;
  reload: () => void;
}

const AccessContext = createContext<AccessContextValue | null>(null);

export function AdminAccessProvider({
  userId,
  email,
  children,
}: {
  userId: string;
  email: string | null;
  children: ReactNode;
}) {
  const [access, setAccess] = useState<AdminAccess | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<AdminRequestError | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    rpc<AccessRow | null>('admin_my_access')
      .then(row => {
        if (cancelled) return;
        setError(null);
        setAccess(
          row
            ? {
                userId: row.user_id,
                email: row.email,
                displayName: row.display_name,
                role: row.role,
                roleName: row.role_name ?? row.role,
                permissions: new Set((row.permissions ?? []) as Permission[]),
                legacy: false,
              }
            : null,
        );
      })
      .catch(err => {
        if (cancelled) return;
        const e = toAdminError(err);
        if (e.kind === 'missing_migration') {
          // Before migration 075 every admin had full access; mirror that
          // (the database still enforces its own pre-075 rules).
          setAccess({
            userId,
            email,
            displayName: null,
            role: 'admin',
            roleName: 'Administrator',
            permissions: new Set(PERMISSIONS),
            legacy: true,
          });
          setError(null);
        } else {
          setError(e);
          setAccess(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [userId, email, tick]);

  const can = useCallback(
    (permission: Permission) => !!access && access.permissions.has(permission),
    [access],
  );
  const canAny = useCallback(
    (permissions: readonly Permission[]) => permissions.some(p => can(p)),
    [can],
  );
  const reload = useCallback(() => setTick(t => t + 1), []);

  const value = useMemo(
    () => ({ access, loading, error, can, canAny, reload }),
    [access, loading, error, can, canAny, reload],
  );
  return <AccessContext.Provider value={value}>{children}</AccessContext.Provider>;
}

export function useAccess(): AccessContextValue {
  const ctx = useContext(AccessContext);
  if (!ctx) throw new Error('useAccess must be used inside AdminAccessProvider');
  return ctx;
}

/** Renders children only when the admin holds one of the permissions. */
export function Can({
  permission,
  any,
  children,
  fallback = null,
}: {
  permission?: Permission;
  any?: readonly Permission[];
  children: ReactNode;
  fallback?: ReactNode;
}) {
  const { can, canAny } = useAccess();
  const ok = permission ? can(permission) : any ? canAny(any) : true;
  return <>{ok ? children : fallback}</>;
}
