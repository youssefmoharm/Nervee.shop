import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useReportRange } from '../lib/dates';
import { useAdminQuery, useDebounced } from '../lib/hooks';
import { dateTime, titleCase } from '../lib/format';
import { sanitizeSearchInput } from '../../lib/adminOrders';
import { toAdminError } from '../lib/rpc';
import type { ExportSpec } from '../lib/export';
import { DateRangeControl } from '../components/DateRangeControl';
import { ExportMenu } from '../components/ExportMenu';
import {
  Card,
  Drawer,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Pagination,
  Select,
  SkeletonRows,
  TD,
  TH,
  Table,
} from '../components/ui';

interface LogRow {
  id: string;
  user_email: string;
  action: string;
  resource_type: string | null;
  resource_id: string | null;
  old_value: unknown;
  new_value: unknown;
  metadata: unknown;
  created_at: string;
}

const PAGE = 50;
const COLUMNS =
  'id, user_email, action, resource_type, resource_id, old_value, new_value, metadata, created_at';

/** Read-only view of admin_activity_log (append-only; no one edits it from the dashboard). */
export default function Audit() {
  const { range } = useReportRange();
  const [params, setParams] = useSearchParams();
  const openId = params.get('id');
  const [actor, setActor] = useState('');
  const [action, setAction] = useState('');
  const [resource, setResource] = useState('');
  const [page, setPage] = useState(1);
  const actorQ = useDebounced(actor.trim(), 300);
  const actionQ = useDebounced(action.trim(), 300);

  const build = (from: number, to: number) => {
    let q = supabase
      .from('admin_activity_log')
      .select(COLUMNS, { count: 'exact' })
      .gte('created_at', range.current.from.toISOString())
      .lt('created_at', range.current.to.toISOString())
      .order('created_at', { ascending: false })
      .range(from, to);
    const a = sanitizeSearchInput(actorQ);
    const b = sanitizeSearchInput(actionQ);
    if (a) q = q.ilike('user_email', `%${a}%`);
    if (b) q = q.ilike('action', `%${b}%`);
    if (resource) q = q.eq('resource_type', resource);
    return q;
  };
  const key = JSON.stringify({
    f: range.current.from.getTime(),
    t: range.current.to.getTime(),
    actorQ,
    actionQ,
    resource,
    page,
  });
  const list = useAdminQuery(async () => {
    const res = await build((page - 1) * PAGE, page * PAGE - 1);
    if (res.error) throw toAdminError(res.error);
    return { rows: (res.data ?? []) as LogRow[], total: res.count ?? 0 };
  }, [key]);
  const detail = useAdminQuery(
    async () => {
      const res = await supabase
        .from('admin_activity_log')
        .select(COLUMNS)
        .eq('id', openId!)
        .maybeSingle();
      if (res.error) throw toAdminError(res.error);
      return res.data as LogRow | null;
    },
    [openId],
    { enabled: !!openId },
  );

  const exportSpec = async (): Promise<ExportSpec<LogRow>> => {
    const all: LogRow[] = [];
    for (let from = 0; from < 20000; from += 1000) {
      const res = await build(from, from + 999);
      if (res.error) throw toAdminError(res.error);
      all.push(...((res.data ?? []) as LogRow[]));
      if ((res.data ?? []).length < 1000) break;
    }
    return {
      name: 'audit-log',
      title: 'Audit log',
      subtitle: range.label,
      rows: all,
      columns: [
        { key: 'created_at', label: 'When', format: 'datetime' },
        { key: 'user_email', label: 'Who' },
        { key: 'action', label: 'Action' },
        { key: 'resource_type', label: 'Resource' },
        { key: 'resource_id', label: 'Resource ID' },
        { key: 'old_value', label: 'Before' },
        { key: 'new_value', label: 'After' },
      ],
    };
  };

  const rows = list.data?.rows ?? [];
  const setOpen = (id: string | null) =>
    setParams(prev => {
      const n = new URLSearchParams(prev);
      if (id) n.set('id', id);
      else n.delete('id');
      return n;
    });

  return (
    <div data-testid="audit-page">
      <PageHeader
        title="Audit log"
        description="Every admin change, export and sign-in recorded by the database. Entries cannot be edited or deleted."
        actions={
          <>
            <DateRangeControl />
            <ExportMenu
              report="audit_log"
              build={exportSpec}
              params={{ range: range.label, actor: actorQ, action: actionQ, resource }}
            />
          </>
        }
      />
      <Card bodyClassName="p-0">
        <div className="flex flex-wrap gap-3 border-b border-admin-border p-4">
          <div className="relative min-w-[180px] flex-1">
            <Search
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-admin-faint"
              aria-hidden
            />
            <Input
              aria-label="Filter by admin email"
              placeholder="Admin email"
              value={actor}
              onChange={e => {
                setActor(e.target.value);
                setPage(1);
              }}
              className="pl-9"
            />
          </div>
          <Input
            aria-label="Filter by action"
            placeholder="Action, e.g. product."
            value={action}
            onChange={e => {
              setAction(e.target.value);
              setPage(1);
            }}
            className="w-auto min-w-[180px]"
          />
          <Select
            aria-label="Resource type"
            value={resource}
            onChange={e => {
              setResource(e.target.value);
              setPage(1);
            }}
            className="w-auto"
          >
            <option value="">All resources</option>
            {[
              'orders',
              'products',
              'product_inventory',
              'refunds',
              'order_return_requests',
              'discount_codes',
              'customers',
              'site_content',
              'admin_users',
              'admin_roles',
              'operating_expenses',
              'support_tickets',
              'reports',
            ].map(r => (
              <option key={r} value={r}>
                {titleCase(r)}
              </option>
            ))}
          </Select>
        </div>
        {list.error && !list.data ? (
          <div className="p-4">
            <ErrorState error={list.error} onRetry={list.reload} />
          </div>
        ) : list.loading && !list.data ? (
          <div className="p-4">
            <SkeletonRows rows={10} />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState title="No entries for these filters" testId="audit-empty" />
        ) : (
          <Table testId="audit-table" minWidth={760}>
            <thead>
              <tr>
                <TH>When</TH>
                <TH>Who</TH>
                <TH>Action</TH>
                <TH>Resource</TH>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr
                  key={r.id}
                  className="cursor-pointer border-t border-admin-border/70 hover:bg-admin-subtle/40"
                  onClick={() => setOpen(r.id)}
                >
                  <TD className="whitespace-nowrap text-admin-muted">{dateTime(r.created_at)}</TD>
                  <TD>{r.user_email}</TD>
                  <TD>
                    <button
                      type="button"
                      className="font-mono text-xs text-admin-accent hover:underline"
                      onClick={() => setOpen(r.id)}
                    >
                      {r.action}
                    </button>
                  </TD>
                  <TD className="text-admin-muted">
                    {r.resource_type ? titleCase(r.resource_type) : '—'}
                    {r.resource_id && (
                      <span className="ml-1 font-mono text-xs">
                        {r.resource_id.length > 24
                          ? `${r.resource_id.slice(0, 24)}…`
                          : r.resource_id}
                      </span>
                    )}
                  </TD>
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
      <Drawer open={!!openId} onClose={() => setOpen(null)} title="Audit entry">
        {detail.error ? (
          <ErrorState error={detail.error} onRetry={detail.reload} />
        ) : !detail.data ? (
          detail.loading ? (
            <SkeletonRows rows={5} />
          ) : (
            <EmptyState title="Entry not found" />
          )
        ) : (
          <div className="space-y-3 text-sm" data-testid="audit-detail">
            <dl className="space-y-1">
              <Row label="When" value={dateTime(detail.data.created_at)} />
              <Row label="Who" value={detail.data.user_email} />
              <Row label="Action" value={detail.data.action} />
              <Row
                label="Resource"
                value={`${detail.data.resource_type ?? '—'} ${detail.data.resource_id ?? ''}`}
              />
            </dl>
            {(['old_value', 'new_value', 'metadata'] as const).map(k =>
              detail.data![k] ? (
                <div key={k}>
                  <p className="mb-1 text-xs font-medium text-admin-muted">
                    {k === 'old_value' ? 'Before' : k === 'new_value' ? 'After' : 'Details'}
                  </p>
                  <pre className="max-h-64 overflow-auto rounded bg-admin-subtle p-2 text-[11px]">
                    {JSON.stringify(detail.data![k], null, 2)}
                  </pre>
                </div>
              ) : null,
            )}
          </div>
        )}
      </Drawer>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-admin-muted">{label}</dt>
      <dd className="break-all text-right">{value}</dd>
    </div>
  );
}
