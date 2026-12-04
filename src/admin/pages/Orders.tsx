import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { FilterX, Search } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { sanitizeSearchInput } from '../../lib/adminOrders';
import { useAccess } from '../lib/access';
import { orders as ordersApi, type OrderRow, type OrderStatus } from '../lib/api';
import { useAdminQuery, useDebounced } from '../lib/hooks';
import { date, dateTime, money, titleCase } from '../lib/format';
import { toAdminError } from '../lib/rpc';
import { addDays, parseLocalDate } from '../lib/dates';
import type { ExportSpec } from '../lib/export';
import { ExportMenu } from '../components/ExportMenu';
import { OrderStatusSelect } from '../components/OrderStatusControl';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Input,
  PageHeader,
  Pagination,
  Select,
  SkeletonRows,
  StatusBadge,
  TD,
  TH,
  Table,
  Tabs,
} from '../components/ui';

const PAGE_SIZE = 25;

type StatusFilter = '' | 'open' | 'stale' | OrderStatus;

interface Filters {
  status: StatusFilter;
  q: string;
  pay: string;
  method: string;
  from: string;
  to: string;
  min: string;
  max: string;
  sort: string;
}

interface ListRow extends OrderRow {
  tracking_number: string | null;
  shipped_at: string | null;
  delivered_at: string | null;
  order_items?: { product_name: string; quantity: number }[];
}

const LIST_COLUMNS =
  'id, order_number, email, first_name, last_name, phone, total, status, payment_status, payment_provider, delivery_method, governorate, city, tracking_number, shipped_at, delivered_at, placed_at, created_at, discount_code, order_items(product_name, quantity)';

const SORTS: Record<string, { column: string; ascending: boolean; label: string }> = {
  newest: { column: 'created_at', ascending: false, label: 'Newest first' },
  oldest: { column: 'created_at', ascending: true, label: 'Oldest first' },
  total_desc: { column: 'total', ascending: false, label: 'Highest total' },
  total_asc: { column: 'total', ascending: true, label: 'Lowest total' },
};

/** Builds the PostgREST query for the current filters (also used for export). */
function ordersQuery(f: Filters, count: boolean) {
  const sort = SORTS[f.sort] ?? SORTS.newest;
  let q = supabase
    .from('orders')
    .select(LIST_COLUMNS, count ? { count: 'exact' } : undefined)
    .order(sort.column, { ascending: sort.ascending })
    .order('id', { ascending: false });

  if (f.status === 'open') q = q.in('status', ['placed', 'processing', 'shipped']);
  else if (f.status === 'stale') {
    const day = new Date(Date.now() - 24 * 3600_000).toISOString();
    const week = new Date(Date.now() - 7 * 24 * 3600_000).toISOString();
    q = q.or(
      `and(status.eq.placed,placed_at.lt.${day}),and(status.eq.shipped,shipped_at.lt.${week})`,
    );
  } else if (f.status) q = q.eq('status', f.status);

  if (f.pay) q = q.eq('payment_status', f.pay);
  if (f.method) q = q.eq('payment_provider', f.method);

  const term = sanitizeSearchInput(f.q);
  if (term) {
    // Server-side search: the term is sanitized so it cannot add filter clauses.
    q = q.or(
      `order_number.ilike.%${term}%,email.ilike.%${term}%,first_name.ilike.%${term}%,last_name.ilike.%${term}%,phone.ilike.%${term}%`,
    );
  }
  const from = parseLocalDate(f.from);
  const to = parseLocalDate(f.to);
  if (from) q = q.gte('created_at', from.toISOString());
  if (to) q = q.lt('created_at', addDays(to, 1).toISOString());
  const min = Number(f.min);
  const max = Number(f.max);
  if (f.min !== '' && Number.isFinite(min)) q = q.gte('total', Math.round(min));
  if (f.max !== '' && Number.isFinite(max)) q = q.lte('total', Math.round(max));
  return q;
}

function itemsSummary(items: ListRow['order_items']): string {
  if (!items || items.length === 0) return '—';
  const units = items.reduce((s, i) => s + i.quantity, 0);
  const first = items[0].product_name;
  return items.length === 1
    ? `${first}${units > 1 ? ` ×${units}` : ''}`
    : `${first} +${items.length - 1} more (${units} items)`;
}

function shippingStatus(o: ListRow): { label: string; detail?: string } {
  if (o.status === 'delivered' || o.status === 'refunded')
    return { label: 'Delivered', detail: o.delivered_at ? date(o.delivered_at) : undefined };
  if (o.status === 'shipped')
    return { label: 'In transit', detail: o.tracking_number ?? undefined };
  if (o.status === 'cancelled') return { label: 'Not shipped' };
  return { label: 'Not shipped yet' };
}

export default function Orders() {
  const { can } = useAccess();
  const [params, setParams] = useSearchParams();
  const filters: Filters = {
    status: (params.get('status') ?? '') as StatusFilter,
    q: params.get('q') ?? '',
    pay: params.get('pay') ?? '',
    method: params.get('method') ?? '',
    from: params.get('from') ?? '',
    to: params.get('to') ?? '',
    min: params.get('min') ?? '',
    max: params.get('max') ?? '',
    sort: params.get('sort') ?? 'newest',
  };
  const page = Math.max(1, Number(params.get('page') ?? '1') || 1);
  const [search, setSearch] = useState(filters.q);
  const debounced = useDebounced(search, 300);

  const setFilter = (patch: Partial<Filters> & { page?: number }) => {
    setParams(
      prev => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(patch)) {
          if (k === 'page') continue;
          if (v === '' || v === undefined) next.delete(k);
          else next.set(k, String(v));
        }
        if (patch.page && patch.page > 1) next.set('page', String(patch.page));
        else next.delete('page');
        return next;
      },
      { replace: true },
    );
  };

  useEffect(() => {
    if (debounced !== filters.q) setFilter({ q: debounced });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const key = JSON.stringify({ ...filters, page });
  const list = useAdminQuery(async () => {
    const offset = (page - 1) * PAGE_SIZE;
    const { data, error, count } = await ordersQuery(filters, true).range(
      offset,
      offset + PAGE_SIZE - 1,
    );
    if (error) throw toAdminError(error);
    return { rows: (data ?? []) as unknown as ListRow[], total: count ?? 0 };
  }, [key]);
  const queue = useAdminQuery(() => ordersApi.queue(), [], { refreshMs: 60_000 });

  const hasFilters = !!(
    filters.q ||
    filters.pay ||
    filters.method ||
    filters.from ||
    filters.to ||
    filters.min ||
    filters.max
  );

  const exportSpec = async (): Promise<ExportSpec<ListRow>> => {
    const rows: ListRow[] = [];
    for (let offset = 0; offset < 10_000; offset += 1000) {
      const { data, error } = await ordersQuery(filters, false).range(offset, offset + 999);
      if (error) throw toAdminError(error);
      rows.push(...((data ?? []) as unknown as ListRow[]));
      if (!data || data.length < 1000) break;
    }
    return {
      name: 'orders',
      title: 'Orders',
      subtitle: describeFilters(filters),
      rows,
      columns: [
        { key: 'order_number', label: 'Order' },
        { key: 'created_at', label: 'Placed', format: 'datetime' },
        { key: 'customer', label: 'Customer', value: r => `${r.first_name} ${r.last_name}`.trim() },
        { key: 'email', label: 'Email' },
        { key: 'phone', label: 'Phone' },
        { key: 'items', label: 'Items', value: r => itemsSummary(r.order_items) },
        {
          key: 'units',
          label: 'Units',
          format: 'number',
          value: r => (r.order_items ?? []).reduce((s, i) => s + i.quantity, 0),
        },
        { key: 'total', label: 'Total', format: 'money' },
        {
          key: 'payment_provider',
          label: 'Payment method',
          value: r => (r.payment_provider ?? '').toUpperCase(),
        },
        { key: 'payment_status', label: 'Payment status' },
        { key: 'status', label: 'Status' },
        { key: 'governorate', label: 'Governorate' },
        { key: 'city', label: 'City' },
        { key: 'tracking_number', label: 'Tracking' },
        { key: 'discount_code', label: 'Discount code' },
      ],
    };
  };

  const tabs = useMemo(
    () => [
      { value: '' as StatusFilter, label: 'All' },
      {
        value: 'open' as StatusFilter,
        label: 'Open',
        count: queue.data ? queue.data.placed + queue.data.processing + queue.data.shipped : null,
      },
      { value: 'placed' as StatusFilter, label: 'To confirm', count: queue.data?.placed ?? null },
      {
        value: 'processing' as StatusFilter,
        label: 'To ship',
        count: queue.data?.processing ?? null,
      },
      { value: 'shipped' as StatusFilter, label: 'Shipped', count: queue.data?.shipped ?? null },
      { value: 'delivered' as StatusFilter, label: 'Delivered' },
      { value: 'cancelled' as StatusFilter, label: 'Cancelled' },
      { value: 'refunded' as StatusFilter, label: 'Refunded' },
      {
        value: 'stale' as StatusFilter,
        label: 'Stale',
        count: queue.data ? queue.data.stale_placed + queue.data.stale_shipped : null,
      },
    ],
    [queue.data],
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Orders"
        description="Confirm, ship and deliver orders. Payment status changes only through recorded payments and verified refunds."
        actions={<ExportMenu report="orders" build={exportSpec} params={{ ...filters }} />}
      />

      <Tabs<StatusFilter>
        label="Order status"
        value={filters.status}
        onChange={v => setFilter({ status: v })}
        tabs={tabs}
      />

      <Card bodyClassName="p-3 sm:p-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-6">
          <div className="relative md:col-span-2">
            <Search
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-admin-faint"
              aria-hidden
            />
            <Input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Order number, customer name, email or phone"
              aria-label="Search orders"
              className="pl-9"
              data-testid="orders-search-input"
            />
          </div>
          <Select
            aria-label="Payment status"
            value={filters.pay}
            onChange={e => setFilter({ pay: e.target.value })}
          >
            <option value="">Any payment status</option>
            {['pending', 'paid', 'partially_refunded', 'refunded', 'voided', 'failed'].map(s => (
              <option key={s} value={s}>
                {titleCase(s)}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Payment method"
            value={filters.method}
            onChange={e => setFilter({ method: e.target.value })}
          >
            <option value="">Any payment method</option>
            <option value="cod">Cash on delivery</option>
            <option value="paymob">Card (Paymob)</option>
          </Select>
          <Select
            aria-label="Sort orders"
            value={filters.sort}
            onChange={e => setFilter({ sort: e.target.value })}
          >
            {Object.entries(SORTS).map(([k, s]) => (
              <option key={k} value={k}>
                {s.label}
              </option>
            ))}
          </Select>
          <Button
            variant="ghost"
            icon={<FilterX size={14} />}
            disabled={!hasFilters}
            onClick={() => {
              setSearch('');
              setFilter({ q: '', pay: '', method: '', from: '', to: '', min: '', max: '' });
            }}
          >
            Clear filters
          </Button>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
          <Field label="Placed from" htmlFor="orders-from">
            <Input
              id="orders-from"
              type="date"
              value={filters.from}
              max={filters.to || undefined}
              onChange={e => setFilter({ from: e.target.value })}
            />
          </Field>
          <Field label="Placed to" htmlFor="orders-to">
            <Input
              id="orders-to"
              type="date"
              value={filters.to}
              min={filters.from || undefined}
              onChange={e => setFilter({ to: e.target.value })}
            />
          </Field>
          <Field label="Min total (EGP)" htmlFor="orders-min">
            <Input
              id="orders-min"
              type="number"
              inputMode="numeric"
              min={0}
              value={filters.min}
              onChange={e => setFilter({ min: e.target.value })}
            />
          </Field>
          <Field label="Max total (EGP)" htmlFor="orders-max">
            <Input
              id="orders-max"
              type="number"
              inputMode="numeric"
              min={0}
              value={filters.max}
              onChange={e => setFilter({ max: e.target.value })}
            />
          </Field>
        </div>
      </Card>

      <Card bodyClassName="p-0 sm:p-0">
        {list.loading && !list.data ? (
          <div className="p-4">
            <SkeletonRows rows={8} />
          </div>
        ) : list.error && !list.data ? (
          <ErrorState error={list.error} onRetry={list.reload} />
        ) : (
          <>
            <Table testId="orders-table" minWidth={1080}>
              <thead>
                <tr>
                  <TH>Order</TH>
                  <TH>Date</TH>
                  <TH>Customer</TH>
                  <TH>Products</TH>
                  <TH align="right">Total</TH>
                  <TH>Payment</TH>
                  <TH>Fulfillment</TH>
                  <TH>Shipping</TH>
                </tr>
              </thead>
              <tbody>
                {(list.data?.rows ?? []).map(o => {
                  const ship = shippingStatus(o);
                  return (
                    <tr key={o.id} className="hover:bg-admin-subtle/60">
                      <TD>
                        <Link
                          to={`/admin/orders/${o.id}`}
                          className="font-medium text-admin-accent hover:underline"
                        >
                          {o.order_number}
                        </Link>
                      </TD>
                      <TD className="whitespace-nowrap text-admin-muted">
                        {dateTime(o.placed_at ?? o.created_at)}
                      </TD>
                      <TD className="max-w-[180px]">
                        <div className="truncate">{`${o.first_name} ${o.last_name}`.trim()}</div>
                        <div className="truncate text-xs text-admin-faint">
                          {[o.city, o.governorate].filter(Boolean).join(', ')}
                        </div>
                      </TD>
                      <TD className="max-w-[220px] truncate text-admin-muted">
                        {itemsSummary(o.order_items)}
                      </TD>
                      <TD align="right">{money(o.total)}</TD>
                      <TD>
                        <div className="flex flex-col items-start gap-1">
                          <span className="text-xs text-admin-muted">
                            {(o.payment_provider ?? '—').toUpperCase()}
                          </span>
                          <StatusBadge status={o.payment_status ?? 'pending'} />
                        </div>
                      </TD>
                      <TD>
                        <OrderStatusSelect
                          order={o}
                          disabled={!can('orders.write') && !can('orders.refund')}
                          onChanged={status =>
                            list.setData(prev =>
                              prev
                                ? {
                                    ...prev,
                                    rows: prev.rows.map(r =>
                                      r.id === o.id ? { ...r, status } : r,
                                    ),
                                  }
                                : { rows: [], total: 0 },
                            )
                          }
                        />
                      </TD>
                      <TD className="whitespace-nowrap">
                        <div className="text-xs text-admin-text">{ship.label}</div>
                        {ship.detail && (
                          <div className="max-w-[140px] truncate text-[11px] text-admin-faint">
                            {ship.detail}
                          </div>
                        )}
                      </TD>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
            {list.data && list.data.rows.length === 0 && (
              <EmptyState
                title="No orders match these filters"
                description={
                  hasFilters || filters.status
                    ? 'Try clearing filters.'
                    : 'Orders appear here as customers check out.'
                }
              />
            )}
            <div className="px-4 pb-3">
              <Pagination
                page={page}
                pageSize={PAGE_SIZE}
                total={list.data?.total ?? 0}
                onPage={p => setFilter({ page: p })}
              />
            </div>
          </>
        )}
      </Card>
    </div>
  );
}

function describeFilters(f: Filters): string {
  const parts: string[] = [];
  if (f.status) parts.push(`status: ${f.status}`);
  if (f.q) parts.push(`search: "${f.q}"`);
  if (f.pay) parts.push(`payment: ${f.pay}`);
  if (f.method) parts.push(`method: ${f.method}`);
  if (f.from || f.to) parts.push(`placed ${f.from || '…'} to ${f.to || '…'}`);
  if (f.min || f.max) parts.push(`total ${f.min || '0'}–${f.max || '∞'} EGP`);
  return parts.length ? parts.join(' · ') : 'All orders';
}
