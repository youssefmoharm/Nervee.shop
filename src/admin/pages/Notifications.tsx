import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CheckCheck } from 'lucide-react';
import {
  NOTIFICATION_CATEGORIES,
  notifications as api,
  type AdminNotification,
  type NotificationCategory,
} from '../lib/api';
import { useAction, useAdminQuery } from '../lib/hooks';
import { dateTime, relative, titleCase } from '../lib/format';
import { SeverityIcon } from '../components/NotificationsBell';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  QueryView,
  SegmentedControl,
  Select,
  SkeletonRows,
  Tabs,
  Toggle,
  cx,
} from '../components/ui';

const CATEGORY_HELP: Record<NotificationCategory, string> = {
  orders: 'New orders, orders waiting too long, cancellations',
  payments: 'Failed or captured payments',
  inventory: 'Sizes running low or selling out',
  returns: 'New return and cancellation requests, refunds to verify',
  support: 'New tickets and contact messages',
  sales: 'Sales milestones and unusual drops',
  system: 'Email failures, scheduled job errors',
};

export default function Notifications() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'preferences' ? 'preferences' : 'inbox';
  return (
    <div data-testid="notifications-page">
      <PageHeader
        title="Notifications"
        description="Alerts raised by the database when something needs attention. You only receive categories your role can act on."
      />
      <div className="mb-4">
        <Tabs
          label="Notification views"
          value={tab}
          onChange={v => setParams(v === 'inbox' ? {} : { tab: v }, { replace: true })}
          tabs={[
            { value: 'inbox', label: 'Inbox' },
            { value: 'preferences', label: 'Preferences' },
          ]}
        />
      </div>
      {tab === 'inbox' ? <Inbox /> : <Preferences />}
    </div>
  );
}

function Inbox() {
  const navigate = useNavigate();
  const [category, setCategory] = useState('');
  const [unreadOnly, setUnreadOnly] = useState<'all' | 'unread'>('all');
  const [pages, setPages] = useState<AdminNotification[][]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<Error | null>(null);
  const { run, pending } = useAction();
  const q = useAdminQuery(
    async () => {
      setPages([]);
      return api.list({
        limit: 30,
        category: category || null,
        unreadOnly: unreadOnly === 'unread',
      });
    },
    [category, unreadOnly],
    { refreshMs: 60_000 },
  );
  const items = [...(q.data?.items ?? []), ...pages.flat()];
  const lastPage = pages.length ? pages[pages.length - 1] : q.data?.items;
  const canLoadMore = (lastPage?.length ?? 0) === 30;

  const loadMore = async () => {
    const before = items[items.length - 1]?.created_at;
    if (!before) return;
    setLoadingMore(true);
    try {
      const res = await api.list({
        limit: 30,
        before,
        category: category || null,
        unreadOnly: unreadOnly === 'unread',
      });
      setPages(p => [...p, res.items]);
      setMoreError(null);
    } catch (err) {
      setMoreError(err as Error);
    } finally {
      setLoadingMore(false);
    }
  };

  const markRead = (ids: string[] | null) =>
    run(() => api.markRead(ids), { error: 'Not marked as read' }).then(n => {
      if (n !== undefined) q.reload();
    });

  return (
    <Card
      bodyClassName="p-0"
      title={q.data ? `${q.data.unread} unread` : 'Inbox'}
      actions={
        <Button
          size="sm"
          icon={<CheckCheck size={14} aria-hidden />}
          onClick={() => void markRead(null)}
          disabled={pending || !q.data?.unread}
        >
          Mark all read
        </Button>
      }
    >
      <div className="flex flex-wrap items-center gap-3 border-b border-admin-border p-4">
        <Select
          aria-label="Category"
          value={category}
          onChange={e => setCategory(e.target.value)}
          className="w-auto"
        >
          <option value="">All categories</option>
          {NOTIFICATION_CATEGORIES.map(c => (
            <option key={c} value={c}>
              {titleCase(c)}
            </option>
          ))}
        </Select>
        <SegmentedControl
          label="Read state"
          value={unreadOnly}
          onChange={setUnreadOnly}
          options={[
            { value: 'all', label: 'All' },
            { value: 'unread', label: 'Unread' },
          ]}
        />
      </div>
      <QueryView
        query={q}
        skeleton={
          <div className="p-4">
            <SkeletonRows rows={8} />
          </div>
        }
      >
        {() =>
          items.length === 0 ? (
            <EmptyState title="You're all caught up" testId="notifications-empty" />
          ) : (
            <>
              <ul className="divide-y divide-admin-border/70" data-testid="notifications-list">
                {items.map(n => (
                  <li
                    key={n.id}
                    className={cx(
                      'flex items-start gap-3 px-4 py-3',
                      !n.read && 'bg-admin-accent/5',
                    )}
                  >
                    <span className="mt-0.5">
                      <SeverityIcon severity={n.severity} />
                    </span>
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left"
                      onClick={() => {
                        if (!n.read) void api.markRead([n.id]).catch(() => undefined);
                        if (n.link) navigate(n.link);
                      }}
                    >
                      <p
                        className={cx(
                          'text-sm',
                          n.read ? 'text-admin-text' : 'font-semibold text-admin-text',
                        )}
                      >
                        {n.title}
                      </p>
                      {n.body && <p className="text-sm text-admin-muted">{n.body}</p>}
                      <p className="mt-0.5 text-xs text-admin-faint" title={dateTime(n.created_at)}>
                        {titleCase(n.category)} · {relative(n.created_at)}
                      </p>
                    </button>
                    {!n.read && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void markRead([n.id])}
                        disabled={pending}
                      >
                        Mark read
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
              {moreError && (
                <div className="p-4">
                  <ErrorState error={moreError} onRetry={() => void loadMore()} />
                </div>
              )}
              {canLoadMore && (
                <div className="border-t border-admin-border p-3 text-center">
                  <Button size="sm" onClick={() => void loadMore()} loading={loadingMore}>
                    Load older
                  </Button>
                </div>
              )}
            </>
          )
        }
      </QueryView>
    </Card>
  );
}

function Preferences() {
  const q = useAdminQuery(() => api.preferences(), []);
  const { run } = useAction();
  return (
    <Card
      title="What to notify me about"
      description="Changes apply to you only. Turned-off categories still appear on the dashboard."
    >
      <QueryView query={q} skeleton={<SkeletonRows rows={7} />}>
        {prefs => (
          <ul className="space-y-4" data-testid="notification-preferences">
            {NOTIFICATION_CATEGORIES.map(c => (
              <li key={c}>
                <Toggle
                  checked={prefs[c] !== false}
                  label={titleCase(c)}
                  description={CATEGORY_HELP[c]}
                  onChange={async enabled => {
                    q.setData(p => ({ ...(p ?? {}), [c]: enabled }));
                    const ok = await run(() => api.setPreference(c, enabled), {
                      error: 'Preference not saved',
                    });
                    if (ok === undefined) q.reload();
                  }}
                />
              </li>
            ))}
          </ul>
        )}
      </QueryView>
    </Card>
  );
}
