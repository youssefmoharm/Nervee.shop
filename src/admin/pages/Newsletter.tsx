import { useState } from 'react';
import { Search } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAccess } from '../lib/access';
import { useAction, useAdminQuery, useDebounced } from '../lib/hooks';
import { date, num } from '../lib/format';
import { sanitizeSearchInput } from '../../lib/adminOrders';
import { toAdminError } from '../lib/rpc';
import type { ExportSpec } from '../lib/export';
import { ExportMenu } from '../components/ExportMenu';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Pagination,
  SegmentedControl,
  SkeletonRows,
  Stat,
  TD,
  TH,
  Table,
} from '../components/ui';

interface Subscriber {
  id: string;
  email: string;
  is_active: boolean | null;
  created_at: string;
}

const PAGE = 50;

export default function Newsletter() {
  const { can } = useAccess();
  const canWrite = can('marketing.write');
  const [status, setStatus] = useState<'' | 'active' | 'inactive'>('active');
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim(), 300);
  const [page, setPage] = useState(1);
  const [target, setTarget] = useState<Subscriber | null>(null);
  const { run, pending } = useAction();

  const build = (from: number, to: number) => {
    let query = supabase
      .from('newsletter_subscribers')
      .select('id, email, is_active, created_at', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(from, to);
    if (status === 'active') query = query.eq('is_active', true);
    if (status === 'inactive') query = query.eq('is_active', false);
    const term = sanitizeSearchInput(q);
    if (term) query = query.ilike('email', `%${term}%`);
    return query;
  };
  const list = useAdminQuery(async () => {
    const res = await build((page - 1) * PAGE, page * PAGE - 1);
    if (res.error) throw toAdminError(res.error);
    return { rows: (res.data ?? []) as Subscriber[], total: res.count ?? 0 };
  }, [status, q, page]);
  const counts = useAdminQuery(async () => {
    const [a, i] = await Promise.all([
      supabase
        .from('newsletter_subscribers')
        .select('id', { count: 'exact', head: true })
        .eq('is_active', true),
      supabase
        .from('newsletter_subscribers')
        .select('id', { count: 'exact', head: true })
        .eq('is_active', false),
    ]);
    if (a.error) throw toAdminError(a.error);
    if (i.error) throw toAdminError(i.error);
    return { active: a.count ?? 0, inactive: i.count ?? 0 };
  }, []);

  const toggle = async () => {
    if (!target) return;
    const ok = await run(
      async () => {
        const res = await supabase
          .from('newsletter_subscribers')
          .update({ is_active: !target.is_active })
          .eq('id', target.id);
        if (res.error) throw toAdminError(res.error);
        return true;
      },
      { success: target.is_active ? 'Unsubscribed' : 'Resubscribed', error: 'Not updated' },
    );
    setTarget(null);
    if (ok) {
      list.reload();
      counts.reload();
    }
  };

  const exportSpec = async (): Promise<ExportSpec<Subscriber>> => {
    const all: Subscriber[] = [];
    for (let from = 0; from < 100000; from += 1000) {
      const res = await build(from, from + 999);
      if (res.error) throw toAdminError(res.error);
      all.push(...((res.data ?? []) as Subscriber[]));
      if ((res.data ?? []).length < 1000) break;
    }
    return {
      name: 'newsletter-subscribers',
      title: 'Newsletter subscribers',
      subtitle: status ? `Status: ${status}` : 'All',
      rows: all,
      columns: [
        { key: 'email', label: 'Email' },
        { key: 'is_active', label: 'Subscribed', value: r => (r.is_active ? 'yes' : 'no') },
        { key: 'created_at', label: 'Signed up', format: 'date' },
      ],
    };
  };

  const rows = list.data?.rows ?? [];
  return (
    <div data-testid="newsletter-page">
      <PageHeader
        title="Newsletter"
        description="People who signed up for emails. Only subscribed addresses may be emailed."
        actions={
          <ExportMenu report="newsletter" build={exportSpec} params={{ status, search: q }} />
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 md:w-1/2">
        <Stat label="Subscribed" value={num(counts.data?.active)} />
        <Stat label="Unsubscribed" value={num(counts.data?.inactive)} />
      </div>
      <Card bodyClassName="p-0">
        <div className="flex flex-wrap items-end gap-3 border-b border-admin-border p-4">
          <div className="relative min-w-[200px] flex-1">
            <Search
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-admin-faint"
              aria-hidden
            />
            <Input
              aria-label="Search subscribers"
              value={search}
              onChange={e => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search email"
              className="pl-9"
            />
          </div>
          <SegmentedControl
            label="Subscription status"
            value={status}
            onChange={v => {
              setStatus(v);
              setPage(1);
            }}
            options={[
              { value: 'active', label: 'Subscribed' },
              { value: 'inactive', label: 'Unsubscribed' },
              { value: '', label: 'All' },
            ]}
          />
        </div>
        {list.error && !list.data ? (
          <div className="p-4">
            <ErrorState error={list.error} onRetry={list.reload} />
          </div>
        ) : list.loading && !list.data ? (
          <div className="p-4">
            <SkeletonRows rows={8} />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState title="No subscribers here" testId="newsletter-empty" />
        ) : (
          <Table testId="newsletter-table" minWidth={480}>
            <thead>
              <tr>
                <TH>Email</TH>
                <TH>Status</TH>
                <TH>Signed up</TH>
                {canWrite && (
                  <TH align="right">
                    <span className="sr-only">Actions</span>
                  </TH>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map(s => (
                <tr key={s.id} className="border-t border-admin-border/70">
                  <TD>{s.email}</TD>
                  <TD>
                    <Badge tone={s.is_active ? 'good' : 'neutral'}>
                      {s.is_active ? 'Subscribed' : 'Unsubscribed'}
                    </Badge>
                  </TD>
                  <TD className="text-admin-muted">{date(s.created_at)}</TD>
                  {canWrite && (
                    <TD align="right">
                      <Button size="sm" variant="ghost" onClick={() => setTarget(s)}>
                        {s.is_active ? 'Unsubscribe' : 'Resubscribe'}
                      </Button>
                    </TD>
                  )}
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        {list.data && list.data.total > PAGE && (
          <div className="border-t border-admin-border p-3">
            <Pagination page={page} pageSize={PAGE} total={list.data.total} onPage={setPage} />
          </div>
        )}
      </Card>
      <ConfirmDialog
        open={!!target}
        onClose={() => setTarget(null)}
        onConfirm={() => void toggle()}
        pending={pending}
        tone={target?.is_active ? 'danger' : 'primary'}
        title={
          target?.is_active ? `Unsubscribe ${target.email}?` : `Resubscribe ${target?.email ?? ''}?`
        }
        confirmLabel={target?.is_active ? 'Unsubscribe' : 'Resubscribe'}
        body={
          target?.is_active
            ? 'They stop receiving newsletter emails.'
            : 'Only resubscribe someone who has asked you to. They will receive newsletter emails again.'
        }
      />
    </div>
  );
}
