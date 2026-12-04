import { useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, Bell, CheckCheck, CheckCircle2, Info, XCircle } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { notifications, type AdminNotification } from '../lib/api';
import { useAdminQuery } from '../lib/hooks';
import { relative } from '../lib/format';
import { Popover, cx } from './ui';

export function SeverityIcon({ severity }: { severity: AdminNotification['severity'] }) {
  if (severity === 'critical')
    return <XCircle size={16} className="text-admin-bad" aria-label="Critical" />;
  if (severity === 'warning')
    return <AlertTriangle size={16} className="text-admin-warn" aria-label="Warning" />;
  if (severity === 'success')
    return <CheckCircle2 size={16} className="text-admin-good" aria-label="Success" />;
  return <Info size={16} className="text-admin-accent" aria-label="Info" />;
}

/**
 * Bell with unread count. New notifications arrive over Supabase Realtime
 * (RLS limits each admin to categories their role covers); a 60-second poll
 * covers dropped sockets.
 */
export function NotificationsBell() {
  const navigate = useNavigate();
  const query = useAdminQuery(() => notifications.list({ limit: 12 }), [], { refreshMs: 60_000 });
  const reloadRef = useRef(query.reload);
  reloadRef.current = query.reload;

  useEffect(() => {
    const channel = supabase
      .channel('admin-notifications')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'admin_notifications' },
        () => reloadRef.current(),
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, []);

  const unread = query.data?.unread ?? 0;
  const items = query.data?.items ?? [];

  const open = async (n: AdminNotification, close: () => void) => {
    close();
    if (!n.read && query.data) {
      const prev = query.data;
      query.setData({
        unread: Math.max(0, prev.unread - 1),
        items: prev.items.map(i => (i.id === n.id ? { ...i, read: true } : i)),
      });
      notifications.markRead([n.id]).catch(() => query.reload());
    }
    if (n.link) navigate(n.link);
  };

  const markAll = async () => {
    if (query.data)
      query.setData({ unread: 0, items: query.data.items.map(i => ({ ...i, read: true })) });
    await notifications.markRead(null).catch(() => undefined);
    query.reload();
  };

  return (
    <Popover
      label="Notifications"
      width="w-[22rem] max-w-[calc(100vw-1.5rem)]"
      trigger={({ toggle, open: isOpen }) => (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={isOpen}
          aria-haspopup="dialog"
          className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg text-admin-muted hover:bg-admin-subtle hover:text-admin-text"
          data-testid="admin-notifications-button"
        >
          <Bell size={18} aria-hidden />
          <span className="sr-only">Notifications{unread > 0 ? ` (${unread} unread)` : ''}</span>
          {unread > 0 && (
            <span
              className="nv-num absolute -right-0.5 -top-0.5 min-w-[18px] rounded-full bg-admin-bad px-1 text-center text-[10px] font-semibold leading-[18px] text-white"
              aria-hidden
            >
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </button>
      )}
    >
      {close => (
        <div>
          <div className="flex items-center justify-between border-b border-admin-border px-3 py-2">
            <p className="text-sm font-semibold text-admin-text">Notifications</p>
            <button
              type="button"
              onClick={markAll}
              disabled={unread === 0}
              className="inline-flex items-center gap-1 text-xs text-admin-accent disabled:text-admin-faint"
            >
              <CheckCheck size={14} aria-hidden /> Mark all read
            </button>
          </div>
          <div className="max-h-[60vh] overflow-y-auto nv-scrollbar">
            {query.error ? (
              <p className="px-3 py-6 text-center text-xs text-admin-muted">
                {query.error.message}
              </p>
            ) : items.length === 0 ? (
              <p className="px-3 py-8 text-center text-sm text-admin-muted">
                {query.loading ? 'Loading…' : 'You’re all caught up.'}
              </p>
            ) : (
              <ul>
                {items.map(n => (
                  <li key={n.id}>
                    <button
                      type="button"
                      onClick={() => open(n, close)}
                      className={cx(
                        'flex w-full gap-3 border-b border-admin-border/60 px-3 py-2.5 text-left hover:bg-admin-subtle',
                        !n.read && 'bg-admin-accent/5',
                      )}
                    >
                      <span className="mt-0.5 shrink-0">
                        <SeverityIcon severity={n.severity} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span
                          className={cx(
                            'block truncate text-sm',
                            n.read ? 'text-admin-muted' : 'font-medium text-admin-text',
                          )}
                        >
                          {n.title}
                        </span>
                        {n.body && (
                          <span className="line-clamp-2 block text-xs text-admin-muted">
                            {n.body}
                          </span>
                        )}
                        <span className="mt-0.5 block text-[11px] text-admin-faint">
                          {relative(n.created_at)} · {n.category}
                        </span>
                      </span>
                      {!n.read && (
                        <span
                          className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-admin-accent"
                          aria-label="Unread"
                        />
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="p-1">
            <Link
              to="/admin/notifications"
              onClick={close}
              className="block rounded-lg px-2.5 py-2 text-center text-sm text-admin-accent hover:bg-admin-subtle"
            >
              View all notifications
            </Link>
          </div>
        </div>
      )}
    </Popover>
  );
}
