import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Bell, ClipboardList, Gauge, LogOut, Menu, Monitor, Moon, Sun, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useAccess } from '../lib/access';
import { NAV, type NavItem } from '../nav';
import { useAdminQuery } from '../lib/hooks';
import { orders as ordersApi } from '../lib/api';
import { useAdminTheme, type ThemePreference } from '../lib/theme';
import { GlobalSearch } from './GlobalSearch';
import { NotificationsBell } from './NotificationsBell';
import { MenuItem, Popover, cx } from './ui';

function useNavCounts(enabled: boolean) {
  return useAdminQuery(() => ordersApi.queue(), [], { enabled, refreshMs: 60_000 });
}

function Sidebar({ open, onNavigate }: { open: boolean; onNavigate: () => void }) {
  const { canAny, can } = useAccess();
  const counts = useNavCounts(can('orders.view'));
  const badgeFor = (b?: NavItem['badge']) => {
    if (!b || !counts.data) return null;
    const n =
      b === 'orders'
        ? counts.data.placed
        : counts.data.pending_returns + counts.data.pending_refunds;
    return n > 0 ? n : null;
  };
  return (
    <nav
      aria-label="Admin"
      className={cx(
        'fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-admin-border bg-admin-surface transition-transform duration-200 lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 lg:transition-none',
        open ? 'translate-x-0' : '-translate-x-full',
      )}
    >
      <div className="flex h-14 shrink-0 items-center gap-2 border-b border-admin-border px-5">
        <Link
          to="/admin"
          onClick={onNavigate}
          className="flex items-baseline gap-2"
          aria-label="NERVE admin home"
        >
          <span className="font-display text-xl tracking-wide text-admin-text">NERVE</span>
          <span className="font-edit text-[11px] uppercase tracking-widest2 text-admin-muted">
            Admin
          </span>
        </Link>
      </div>
      <div className="flex-1 overflow-y-auto px-3 py-4 nv-scrollbar">
        {NAV.map(group => {
          const items = group.items.filter(i => i.any.length === 0 || canAny(i.any));
          if (items.length === 0) return null;
          return (
            <div key={group.label ?? 'main'} className="mb-5">
              {group.label && (
                <div className="mb-1.5 px-2.5 text-[11px] font-semibold uppercase tracking-wider text-admin-faint">
                  {group.label}
                </div>
              )}
              <ul className="space-y-0.5">
                {items.map(item => {
                  const badge = badgeFor(item.badge);
                  return (
                    <li key={item.to}>
                      <NavLink
                        to={item.to}
                        end={item.end}
                        onClick={onNavigate}
                        className={({ isActive }) =>
                          cx(
                            'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors',
                            isActive
                              ? 'bg-admin-subtle text-admin-text'
                              : 'text-admin-muted hover:bg-admin-subtle hover:text-admin-text',
                          )
                        }
                      >
                        <span className="shrink-0" aria-hidden>
                          {item.icon}
                        </span>
                        <span className="flex-1 truncate">{item.label}</span>
                        {badge !== null && (
                          <span className="nv-num rounded-full bg-admin-accent/15 px-1.5 text-[11px] font-semibold text-admin-accent">
                            {badge}
                            <span className="sr-only"> need attention</span>
                          </span>
                        )}
                      </NavLink>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
      <div className="border-t border-admin-border p-3">
        <a
          href="/"
          className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-admin-muted hover:bg-admin-subtle hover:text-admin-text"
        >
          <Gauge size={18} aria-hidden />
          View storefront
        </a>
      </div>
    </nav>
  );
}

const THEME_OPTIONS: { value: ThemePreference; label: string; icon: ReactNode }[] = [
  { value: 'light', label: 'Light', icon: <Sun size={14} /> },
  { value: 'dark', label: 'Dark', icon: <Moon size={14} /> },
  { value: 'system', label: 'System', icon: <Monitor size={14} /> },
];

function ProfileMenu() {
  const { access } = useAccess();
  const { signOut } = useAuth();
  const { preference, setPreference } = useAdminTheme();
  const navigate = useNavigate();
  const name = access?.displayName || access?.email || 'Admin';
  const initials = name
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(p => p[0]?.toUpperCase())
    .join('');
  return (
    <Popover
      label="Account"
      width="w-72"
      trigger={({ toggle, open }) => (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-haspopup="dialog"
          className="flex h-9 items-center gap-2 rounded-lg px-1.5 hover:bg-admin-subtle"
          data-testid="admin-profile-button"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-admin-primary text-[11px] font-semibold text-admin-primary-fg">
            {initials || 'A'}
          </span>
          <span className="sr-only">Account menu</span>
        </button>
      )}
    >
      {close => (
        <div>
          <div className="border-b border-admin-border px-3 py-2.5">
            <p className="truncate text-sm font-medium text-admin-text">{name}</p>
            {access?.email && access.displayName && (
              <p className="truncate text-xs text-admin-muted">{access.email}</p>
            )}
            <p className="mt-1 text-xs text-admin-muted">
              Role: <span className="font-medium text-admin-text">{access?.roleName ?? '—'}</span>
              {access?.legacy && ' (roles pending migration)'}
            </p>
          </div>
          <div className="px-3 py-2.5">
            <p className="mb-1.5 text-xs font-medium text-admin-muted">Theme</p>
            <div className="grid grid-cols-3 gap-1" role="radiogroup" aria-label="Theme">
              {THEME_OPTIONS.map(o => (
                <button
                  key={o.value}
                  type="button"
                  role="radio"
                  aria-checked={preference === o.value}
                  onClick={() => setPreference(o.value)}
                  className={cx(
                    'flex items-center justify-center gap-1 rounded-md border px-2 py-1.5 text-xs',
                    preference === o.value
                      ? 'border-admin-accent bg-admin-accent/10 text-admin-text'
                      : 'border-admin-border text-admin-muted hover:text-admin-text',
                  )}
                >
                  {o.icon}
                  {o.label}
                </button>
              ))}
            </div>
          </div>
          <div className="border-t border-admin-border p-1">
            <MenuItem
              icon={<Bell size={14} />}
              onClick={() => {
                close();
                navigate('/admin/notifications?tab=preferences');
              }}
            >
              Notification preferences
            </MenuItem>
            <MenuItem
              icon={<ClipboardList size={14} />}
              onClick={() => {
                close();
                navigate('/admin/notifications');
              }}
            >
              All notifications
            </MenuItem>
            <MenuItem
              icon={<LogOut size={14} />}
              onClick={async () => {
                close();
                await signOut();
                navigate('/login');
              }}
            >
              Sign out
            </MenuItem>
          </div>
        </div>
      )}
    </Popover>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const location = useLocation();

  // Close the drawer on navigation and with Escape.
  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <div className="flex min-h-screen">
      <Sidebar open={open} onNavigate={() => setOpen(false)} />
      {open && (
        <div
          className="fixed inset-0 z-40 bg-black/40 lg:hidden"
          role="presentation"
          onClick={() => setOpen(false)}
        />
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-admin-border bg-admin-surface/95 px-3 backdrop-blur sm:px-5 nv-admin-noprint">
          <button
            type="button"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-admin-muted hover:bg-admin-subtle lg:hidden"
            onClick={() => setOpen(o => !o)}
            aria-label={open ? 'Close menu' : 'Open menu'}
            aria-expanded={open}
            data-testid="admin-menu-button"
          >
            {open ? <X size={18} /> : <Menu size={18} />}
          </button>
          <div className="min-w-0 flex-1">
            <GlobalSearch />
          </div>
          <NotificationsBell />
          <ProfileMenu />
        </header>
        <main
          id="admin-main"
          className="mx-auto w-full max-w-[1400px] flex-1 px-3 py-5 sm:px-5 lg:px-8 lg:py-7"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
