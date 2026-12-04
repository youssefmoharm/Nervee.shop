import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Box,
  CreditCard,
  PackageCheck,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  Truck,
  UserPlus,
  XCircle,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAccess } from '../lib/access';
import {
  analytics,
  comparisonPeriod,
  orders as ordersApi,
  type ActivityItem,
  type KpiNow,
  type OrderRow,
  type ProductPerformanceRow,
  type QueueCounts,
  type SeriesPoint,
} from '../lib/api';
import { formatPeriod, useReportRange, type Grain } from '../lib/dates';
import { GRAIN_LABEL, useGrain } from '../lib/grain';
import { useAdminQuery, type QueryState } from '../lib/hooks';
import { bucketLabel, money, moneyCompact, num, pct, relative, titleCase } from '../lib/format';
import { change, derive } from '../lib/metrics';
import { unwrap } from '../lib/rpc';
import {
  SERIES_METRICS,
  alignSeries,
  metricFormat,
  metricValue,
  type SeriesMetric,
} from '../lib/series';
import { BarList, ChartFrame, Legend, TrendChart, useChartColors } from '../components/charts';
import { DateRangeControl } from '../components/DateRangeControl';
import { KpiCard } from '../components/KpiCard';
import {
  Card,
  Delta,
  EmptyState,
  ErrorState,
  Notice,
  PageHeader,
  QueryView,
  Select,
  SegmentedControl,
  Skeleton,
  StatusBadge,
  TD,
  TH,
  Table,
  Tabs,
} from '../components/ui';

export default function Overview() {
  const { can, canAny, access } = useAccess();
  const { range } = useReportRange();
  const { grain, setGrain, options } = useGrain();
  const showCompare = range.compare !== 'none';
  const rangeKey = `${range.current.from.getTime()}-${range.current.to.getTime()}-${range.compare}`;
  const canSeries = canAny(['analytics.view', 'finance.view']);

  const kpis = useAdminQuery(() => analytics.kpis(range), [rangeKey], { refreshMs: 120_000 });
  const series = useAdminQuery(
    () => analytics.timeseries(range.current, grain, range.tz),
    [rangeKey, grain],
    { enabled: canSeries },
  );
  const prevSeries = useAdminQuery(
    () => analytics.timeseries(comparisonPeriod(range), grain, range.tz),
    [rangeKey, grain],
    { enabled: canSeries && showCompare },
  );
  const queue = useAdminQuery(() => ordersApi.queue(), [], { refreshMs: 60_000 });

  const cur = derive(kpis.data?.current);
  const prev = derive(kpis.data?.previous);
  const c = kpis.data?.current;
  const p = kpis.data?.previous;
  const now = kpis.data?.now;
  const canMoney = !!kpis.data?.can_view_revenue;
  const sparkOf = (metric: SeriesMetric) =>
    series.data ? series.data.map(pt => metricValue(pt, metric) ?? 0) : undefined;
  const sparkPrevOf = (metric: SeriesMetric) =>
    prevSeries.data ? prevSeries.data.map(pt => metricValue(pt, metric) ?? 0) : undefined;
  const loading = kpis.loading && !kpis.data;
  const firstName = access?.displayName?.split(' ')[0];

  return (
    <div data-testid="admin-dashboard" className="space-y-6">
      <PageHeader
        title="Dashboard"
        eyebrow={firstName ? `Welcome back, ${firstName}` : 'Business overview'}
        description={
          <>
            {formatPeriod(range.current)}
            {showCompare && range.previous && (
              <span className="text-admin-faint">
                {' '}
                · compared with {formatPeriod(range.previous)}
              </span>
            )}
          </>
        }
        actions={<DateRangeControl />}
      />

      {kpis.error && !kpis.data ? (
        <Card>
          <ErrorState error={kpis.error} onRetry={kpis.reload} />
        </Card>
      ) : (
        <>
          <AttentionStrip now={now} queue={queue.data} canOrders={can('orders.view')} />

          <section
            aria-label="Key performance indicators"
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4"
          >
            {canMoney && (
              <>
                <KpiCard
                  testId="kpi-total-revenue"
                  label="Total revenue"
                  value={money(cur.totalRevenue)}
                  current={cur.totalRevenue}
                  previous={prev.totalRevenue}
                  previousDisplay={money(prev.totalRevenue)}
                  showComparison={showCompare}
                  spark={sparkOf('total_revenue')}
                  sparkComparison={sparkPrevOf('total_revenue')}
                  loading={loading}
                  to={can('analytics.view') ? '/admin/analytics' : undefined}
                />
                <KpiCard
                  testId="kpi-net-revenue"
                  label="Net revenue"
                  value={money(cur.netRevenue)}
                  current={cur.netRevenue}
                  previous={prev.netRevenue}
                  hint={cur.refunds ? `After ${money(cur.refunds)} verified refunds` : undefined}
                  previousDisplay={money(prev.netRevenue)}
                  showComparison={showCompare}
                  spark={sparkOf('net_revenue')}
                  sparkComparison={sparkPrevOf('net_revenue')}
                  loading={loading}
                />
              </>
            )}
            <KpiCard
              testId="kpi-orders"
              label="Total orders"
              value={num(c?.orders)}
              current={c?.orders ?? null}
              previous={p?.orders ?? null}
              previousDisplay={num(p?.orders)}
              showComparison={showCompare}
              spark={sparkOf('orders')}
              sparkComparison={sparkPrevOf('orders')}
              loading={loading}
              to={can('orders.view') ? '/admin/orders' : undefined}
            />
            {canMoney && (
              <KpiCard
                testId="kpi-aov"
                label="Average order value"
                value={money(cur.aov)}
                current={cur.aov}
                previous={prev.aov}
                previousDisplay={money(prev.aov)}
                showComparison={showCompare}
                spark={sparkOf('aov')}
                sparkComparison={sparkPrevOf('aov')}
                loading={loading}
              />
            )}
            <KpiCard
              testId="kpi-customers"
              label="Customers"
              value={num(c?.customers)}
              current={c?.customers ?? null}
              previous={p?.customers ?? null}
              hint={
                c
                  ? `${num(c.new_customers)} new · ${num(cur.returningCustomers)} returning · ${num(
                      now?.total_customers,
                    )} all time`
                  : undefined
              }
              showComparison={showCompare}
              spark={sparkOf('customers')}
              sparkComparison={sparkPrevOf('customers')}
              loading={loading}
              to={can('customers.view') ? '/admin/customers' : undefined}
            />
            <KpiCard
              testId="kpi-conversion"
              label="Conversion rate"
              value={c && c.sessions > 0 ? pct(cur.conversionRate) : '—'}
              current={cur.conversionRate}
              previous={p && p.sessions > 0 ? prev.conversionRate : null}
              hint={
                c && c.sessions > 0
                  ? `${num(c.purchase_sessions)} of ${num(c.sessions)} tracked sessions purchased`
                  : now?.tracking_since
                  ? 'No consented sessions tracked in this period'
                  : 'Starts once visitors accept analytics cookies'
              }
              meter={c && c.sessions > 0 ? cur.conversionRate : undefined}
              showComparison={showCompare && !!c && c.sessions > 0}
              loading={loading}
              to={can('analytics.view') ? '/admin/analytics?tab=conversion' : undefined}
            />
            {kpis.data?.can_view_costs && (
              <KpiCard
                testId="kpi-gross-profit"
                label="Gross profit"
                value={money(cur.grossProfit)}
                current={cur.grossProfit}
                previous={prev.grossProfit}
                hint={
                  cur.costCoverage !== null && cur.costCoverage < 1
                    ? `Unit cost recorded for ${pct(cur.costCoverage, 0)} of units sold`
                    : cur.grossMargin !== null
                    ? `${pct(cur.grossMargin)} margin on net sales`
                    : undefined
                }
                showComparison={showCompare}
                loading={loading}
                to="/admin/finance"
              />
            )}
            {canMoney && (
              <KpiCard
                testId="kpi-refunds"
                label="Refunds (verified)"
                value={money(cur.refunds)}
                current={cur.refunds}
                previous={prev.refunds}
                invert
                hint={
                  c
                    ? `${num(c.refunds_count)} refund${
                        c.refunds_count === 1 ? '' : 's'
                      } verified in period`
                    : undefined
                }
                showComparison={showCompare}
                spark={series.data?.map(pt => pt.refunds ?? 0)}
                sparkComparison={prevSeries.data?.map(pt => pt.refunds ?? 0)}
                loading={loading}
                to={
                  canAny(['returns.view', 'orders.refund'])
                    ? '/admin/returns?tab=refunds'
                    : undefined
                }
              />
            )}
            <KpiCard
              testId="kpi-pending-orders"
              label="Pending orders"
              value={num(c?.pending)}
              current={c?.pending ?? null}
              previous={p?.pending ?? null}
              hint="Placed in period, not yet delivered"
              meter={c ? (c.orders_placed > 0 ? c.pending / c.orders_placed : 0) : undefined}
              showComparison={showCompare}
              loading={loading}
              to={can('orders.view') ? '/admin/orders?status=open' : undefined}
            />
            <KpiCard
              testId="kpi-completed-orders"
              label="Completed orders"
              value={num(c?.completed)}
              current={c?.completed ?? null}
              previous={p?.completed ?? null}
              hint="Delivered"
              meter={c ? (c.orders_placed > 0 ? c.completed / c.orders_placed : 0) : undefined}
              showComparison={showCompare}
              loading={loading}
            />
            <KpiCard
              testId="kpi-cancelled-orders"
              label="Cancelled orders"
              value={num(c?.cancelled)}
              current={c?.cancelled ?? null}
              previous={p?.cancelled ?? null}
              invert
              hint={
                cur.cancellationRate !== null
                  ? `${pct(cur.cancellationRate)} of orders placed`
                  : undefined
              }
              meter={cur.cancellationRate ?? (c ? 0 : undefined)}
              showComparison={showCompare}
              loading={loading}
            />
            <KpiCard
              testId="kpi-products"
              label="Active products"
              value={num(now?.active_products)}
              current={now?.products_added ?? null}
              previous={now?.products_added_previous ?? null}
              hint={
                now
                  ? `${num(now.products_added)} added in period · ${num(now.draft_products)} drafts`
                  : undefined
              }
              showComparison={showCompare}
              loading={loading}
              to={can('products.view') ? '/admin/products' : undefined}
            />
            <KpiCard
              testId="kpi-low-stock"
              label="Running low on stock"
              value={num(now?.low_stock_skus)}
              current={null}
              previous={null}
              live
              hint={now ? `${num(now.out_of_stock_skus)} sizes sold out` : undefined}
              showComparison={false}
              loading={loading}
              to={can('inventory.view') ? '/admin/inventory?stock=low' : undefined}
            />
          </section>

          {!canMoney && kpis.data && (
            <Notice tone="info" title="Revenue figures are hidden for your role">
              Order and stock counts are shown; money values need the Analytics or Finance
              permission.
            </Notice>
          )}
        </>
      )}

      {canSeries && (
        <RevenueChart
          series={series}
          prevSeries={prevSeries}
          showCompare={showCompare}
          grain={grain}
          setGrain={setGrain}
          grainChoices={options}
        />
      )}

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          {canAny(['analytics.view', 'products.view']) && <SalesPerformance />}
          {canSeries && <RevenueBreakdown />}
          {can('orders.view') && <RecentOrders />}
        </div>
        <div className="space-y-6">
          <PipelineStrip
            queue={queue.data}
            periodCompleted={c?.completed}
            periodCancelled={c?.cancelled}
          />
          <ActivityFeed />
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function AttentionTile({
  label,
  count,
  to,
  icon,
  testId,
  tone,
}: {
  label: string;
  count: number | undefined;
  to?: string;
  icon: ReactNode;
  testId: string;
  tone: 'warn' | 'bad' | 'info';
}) {
  const active = (count ?? 0) > 0;
  const content = (
    <div
      className={
        'flex items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors ' +
        (active
          ? tone === 'bad'
            ? 'border-admin-bad/30 bg-admin-bad/5'
            : tone === 'warn'
            ? 'border-admin-warn/30 bg-admin-warn/5'
            : 'border-admin-accent/25 bg-admin-accent/5'
          : 'border-admin-border bg-admin-surface')
      }
    >
      <span
        className={
          active
            ? tone === 'bad'
              ? 'text-admin-bad'
              : tone === 'warn'
              ? 'text-admin-warn'
              : 'text-admin-accent'
            : 'text-admin-faint'
        }
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate text-xs text-admin-muted">{label}</span>
      <span className="nv-num text-lg font-semibold text-admin-text" data-testid={testId}>
        {count === undefined ? '—' : count.toLocaleString()}
      </span>
    </div>
  );
  return to ? (
    <Link to={to} className="block rounded-xl">
      {content}
    </Link>
  ) : (
    content
  );
}

function AttentionStrip({
  now,
  queue,
  canOrders,
}: {
  now: KpiNow | undefined;
  queue: QueueCounts | undefined;
  canOrders: boolean;
}) {
  const { can, canAny } = useAccess();
  return (
    <section aria-label="Needs attention" data-testid="attention-strip">
      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-admin-faint">
        Needs attention now
      </h2>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
        <AttentionTile
          label="Awaiting confirmation"
          count={now?.awaiting_confirmation}
          to={canOrders ? '/admin/orders?status=placed' : undefined}
          icon={<ShoppingBag size={16} aria-hidden />}
          testId="attention-pending-orders-count"
          tone="warn"
        />
        <AttentionTile
          label="Ready to ship"
          count={now?.awaiting_shipment}
          to={canOrders ? '/admin/orders?status=processing' : undefined}
          icon={<PackageCheck size={16} aria-hidden />}
          testId="attention-awaiting-shipment-count"
          tone="info"
        />
        <AttentionTile
          label="Stale orders (24h+)"
          count={queue ? queue.stale_placed + queue.stale_shipped : undefined}
          to={canOrders ? '/admin/orders?status=stale' : undefined}
          icon={<AlertTriangle size={16} aria-hidden />}
          testId="attention-stale-orders-count"
          tone="bad"
        />
        <AttentionTile
          label="Low stock sizes"
          count={now?.low_stock_skus}
          to={can('inventory.view') ? '/admin/inventory?stock=low' : undefined}
          icon={<Box size={16} aria-hidden />}
          testId="attention-low-stock-count"
          tone="warn"
        />
        <AttentionTile
          label="Pending returns"
          count={now?.pending_returns}
          to={canAny(['returns.view', 'orders.refund']) ? '/admin/returns' : undefined}
          icon={<RotateCcw size={16} aria-hidden />}
          testId="attention-pending-returns-count"
          tone="warn"
        />
        <AttentionTile
          label="Refunds to verify"
          count={now?.pending_refunds}
          to={canAny(['returns.view', 'orders.refund']) ? '/admin/returns?tab=refunds' : undefined}
          icon={<CreditCard size={16} aria-hidden />}
          testId="attention-pending-refunds-count"
          tone="bad"
        />
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------

function RevenueChart({
  series,
  prevSeries,
  showCompare,
  grain,
  setGrain,
  grainChoices,
}: {
  series: QueryState<SeriesPoint[]>;
  prevSeries: QueryState<SeriesPoint[]>;
  showCompare: boolean;
  grain: Grain;
  setGrain: (g: Grain) => void;
  grainChoices: Grain[];
}) {
  const { range } = useReportRange();
  const colors = useChartColors();
  const [metric, setMetric] = useState<SeriesMetric>('total_revenue');
  const fmt = metricFormat(metric);
  const rows = useMemo(
    () =>
      series.data
        ? alignSeries(series.data, showCompare ? prevSeries.data : undefined, metric)
        : [],
    [series.data, prevSeries.data, showCompare, metric],
  );
  const total = (pts: typeof series.data) => {
    if (!pts) return null;
    if (metric === 'aov') {
      const rev = pts.reduce((s, x) => s + (x.total_revenue ?? 0), 0);
      const ord = pts.reduce((s, x) => s + x.orders, 0);
      return ord > 0 ? rev / ord : null;
    }
    return pts.reduce((s, x) => s + (metricValue(x, metric) ?? 0), 0);
  };
  const curTotal = total(series.data);
  const prevTotal = showCompare ? total(prevSeries.data) : null;
  const label = SERIES_METRICS.find(m => m.value === metric)?.label ?? '';
  const empty = !!series.data && series.data.every(pt => pt.orders === 0);

  return (
    <ChartFrame
      testId="revenue-chart"
      title={`${GRAIN_LABEL[grain]} ${label.toLowerCase()}`}
      description={
        <span className="inline-flex flex-wrap items-center gap-2">
          <span className="nv-num text-sm font-semibold text-admin-text">
            {curTotal === null ? '—' : fmt(curTotal)}
          </span>
          {showCompare && prevTotal !== null && (
            <>
              <Delta
                value={change(curTotal, prevTotal)}
                isNew={prevTotal === 0 && (curTotal ?? 0) > 0}
              />
              <span>vs {fmt(prevTotal)} in the comparison period</span>
            </>
          )}
        </span>
      }
      actions={
        <>
          <SegmentedControl
            label="Chart metric"
            value={metric}
            onChange={setMetric}
            options={SERIES_METRICS.filter(
              m => m.value !== 'customers' && m.value !== 'net_revenue',
            ).map(m => ({ value: m.value, label: m.label }))}
          />
          <Select
            aria-label="Group by"
            value={grain}
            onChange={e => setGrain(e.target.value as Grain)}
            className="h-8 w-auto text-xs"
          >
            {grainChoices.map(g => (
              <option key={g} value={g}>
                {GRAIN_LABEL[g]}
              </option>
            ))}
          </Select>
        </>
      }
      legend={
        showCompare ? (
          <Legend
            items={[
              { label: `Current · ${formatPeriod(range.current)}`, color: colors.series[0] },
              {
                label: `Comparison · ${range.previous ? formatPeriod(range.previous) : ''}`,
                color: colors.comparison,
              },
            ]}
          />
        ) : undefined
      }
      rows={rows}
      columns={[
        { key: 'bucket', label: 'Period', render: r => bucketLabel(r.bucket, grain) },
        {
          key: 'current',
          label: label,
          align: 'right',
          render: r => (r.current === null ? '—' : fmt(r.current)),
        },
        ...(showCompare
          ? [
              {
                key: 'previous',
                label: 'Comparison',
                align: 'right' as const,
                render: (r: (typeof rows)[number]) => (r.previous === null ? '—' : fmt(r.previous)),
              },
              {
                key: 'change',
                label: 'Change',
                align: 'right' as const,
                render: (r: (typeof rows)[number]) => (
                  <Delta
                    value={change(r.current, r.previous)}
                    isNew={r.previous === 0 && (r.current ?? 0) > 0}
                  />
                ),
              },
            ]
          : []),
      ]}
      empty={empty}
      emptyText="No orders in this period yet."
    >
      {series.error && !series.data ? (
        <ErrorState error={series.error} onRetry={series.reload} />
      ) : !series.data ? (
        <Skeleton className="h-[280px] w-full" />
      ) : (
        <TrendChart
          ariaLabel={`${label} by ${grain}`}
          data={rows}
          xKey="bucket"
          height={280}
          formatX={v => bucketLabel(v, grain)}
          formatY={metricFormat(metric, true)}
          series={[
            ...(showCompare
              ? [
                  {
                    key: 'previous',
                    label: 'Comparison',
                    color: 'comparison' as const,
                    format: fmt,
                  },
                ]
              : []),
            { key: 'current', label: 'Current', color: 0, kind: 'area' as const, format: fmt },
          ]}
          tooltipLabel={(row, _l, key) => {
            const b =
              key === 'previous' ? (row.previousBucket as string | null) : (row.bucket as string);
            return b ? bucketLabel(b, grain) : '—';
          }}
        />
      )}
    </ChartFrame>
  );
}

// ---------------------------------------------------------------------------

type MoverTab = 'rising' | 'declining' | 'worst' | 'profit';

function SalesPerformance() {
  const { range } = useReportRange();
  const rangeKey = `${range.current.from.getTime()}-${range.current.to.getTime()}-${range.compare}`;
  const perf = useAdminQuery(() => analytics.productPerformance(range), [rangeKey]);
  const [tab, setTab] = useState<MoverTab>('rising');
  const costsVisible = perf.data?.some(r => r.cogs !== null) ?? false;

  const lists = useMemo(() => {
    const rows = perf.data ?? [];
    const sold = rows.filter(r => r.units > 0);
    const best = [...sold].sort((a, b) => b.units - a.units || b.revenue - a.revenue).slice(0, 6);
    const worst = rows
      .filter(r => r.status === 'active')
      .sort((a, b) => a.units - b.units || a.revenue - b.revenue || a.name.localeCompare(b.name))
      .slice(0, 6);
    const withChange = rows
      .filter(r => r.prev_revenue > 0 || r.revenue > 0)
      .map(r => ({ r, diff: r.revenue - r.prev_revenue }));
    const rising = withChange
      .filter(x => x.diff > 0)
      .sort((a, b) => b.diff - a.diff)
      .slice(0, 6);
    const declining = withChange
      .filter(x => x.diff < 0)
      .sort((a, b) => a.diff - b.diff)
      .slice(0, 6);
    // Profit only where every unit sold has a recorded cost: no estimates.
    const profit = sold
      .filter(r => r.cogs !== null && r.costed_units === r.units)
      .map(r => ({ r, profit: r.revenue - (r.cogs ?? 0) }))
      .sort((a, b) => b.profit - a.profit)
      .slice(0, 6);
    return { best, worst, rising, declining, profit };
  }, [perf.data]);

  const productLink = (r: ProductPerformanceRow) => (
    <Link to={`/admin/products/${encodeURIComponent(r.id)}/analytics`} className="hover:underline">
      {r.name}
    </Link>
  );

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card
        title="Best Selling Products"
        description="By units sold in the period (cancelled and refunded orders excluded)"
        testId="best-sellers"
      >
        <QueryView query={perf}>
          {() => (
            <BarList
              items={lists.best.map(r => ({
                key: r.id,
                label: productLink(r),
                value: r.units,
                display: `${num(r.units)} sold`,
                secondary: money(r.revenue),
              }))}
              emptyText="No products sold in this period."
            />
          )}
        </QueryView>
      </Card>
      <Card
        title="Sales movers"
        description="Product revenue vs the comparison period"
        actions={
          <Tabs<MoverTab>
            label="Sales movers"
            value={tab}
            onChange={setTab}
            tabs={[
              { value: 'rising', label: 'Rising' },
              { value: 'declining', label: 'Declining' },
              { value: 'worst', label: 'Lowest' },
              ...(costsVisible ? [{ value: 'profit' as const, label: 'Most profitable' }] : []),
            ]}
          />
        }
      >
        <QueryView query={perf}>
          {() => {
            if (tab === 'rising' || tab === 'declining') {
              const list = tab === 'rising' ? lists.rising : lists.declining;
              return (
                <BarList
                  color={tab === 'rising' ? 2 : 1}
                  items={list.map(({ r, diff }) => ({
                    key: r.id,
                    label: productLink(r),
                    value: Math.abs(diff),
                    display: `${diff > 0 ? '+' : '−'}${money(Math.abs(diff))}`,
                    secondary: `${money(r.prev_revenue)} → ${money(r.revenue)}`,
                  }))}
                  emptyText={
                    tab === 'rising'
                      ? 'No product grew vs the comparison period.'
                      : 'No product declined vs the comparison period.'
                  }
                />
              );
            }
            if (tab === 'worst') {
              return (
                <BarList
                  color={1}
                  items={lists.worst.map(r => ({
                    key: r.id,
                    label: productLink(r),
                    value: r.units,
                    display: `${num(r.units)} sold`,
                    secondary: `${num(r.available)} in stock`,
                  }))}
                  emptyText="No active products."
                />
              );
            }
            return lists.profit.length === 0 ? (
              <EmptyState
                title="No fully costed sales yet"
                description="Profit is only ranked for products whose every unit sold has a recorded cost. Add unit costs in the product editor."
              />
            ) : (
              <BarList
                color={2}
                items={lists.profit.map(({ r, profit }) => ({
                  key: r.id,
                  label: productLink(r),
                  value: Math.max(0, profit),
                  display: money(profit),
                  secondary: `${pct(r.revenue > 0 ? profit / r.revenue : null)} margin`,
                }))}
              />
            );
          }}
        </QueryView>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------

type BreakdownTab = 'product' | 'category' | 'payment_method';

function RevenueBreakdown() {
  const { range } = useReportRange();
  const [tab, setTab] = useState<BreakdownTab>('category');
  const rangeKey = `${range.current.from.getTime()}-${range.current.to.getTime()}`;
  const data = useAdminQuery(async () => {
    if (tab === 'payment_method') {
      const rows = await analytics.orderBreakdown(range.current, 'payment_method', 8);
      return rows.map(r => ({
        key: r.key,
        label: titleCase(r.label),
        revenue: r.revenue,
        detail: `${num(r.orders)} orders`,
      }));
    }
    const rows = await analytics.itemBreakdown(range.current, tab, 8);
    return rows.map(r => ({
      key: r.key,
      label: r.label,
      revenue: r.revenue,
      detail: `${num(r.units)} units`,
    }));
  }, [rangeKey, tab]);

  return (
    <Card
      title="Revenue breakdown"
      description={
        tab === 'payment_method'
          ? 'Order totals by payment method'
          : 'Item sales (before order discounts and shipping)'
      }
      actions={
        <Tabs<BreakdownTab>
          label="Breakdown"
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'category', label: 'Category' },
            { value: 'product', label: 'Product' },
            { value: 'payment_method', label: 'Payment method' },
          ]}
        />
      }
      testId="revenue-breakdown"
    >
      <QueryView query={data}>
        {rows => (
          <BarList
            items={rows.map(r => ({
              key: r.key,
              label: r.label,
              value: r.revenue,
              display: moneyCompact(r.revenue),
              secondary: r.detail,
            }))}
            emptyText="No sales in this period."
          />
        )}
      </QueryView>
    </Card>
  );
}

// ---------------------------------------------------------------------------

function RecentOrders() {
  const recent = useAdminQuery(
    async () =>
      unwrap(
        await supabase
          .from('orders')
          .select(
            'id, order_number, first_name, last_name, email, total, status, payment_status, payment_provider, placed_at, created_at',
          )
          .order('created_at', { ascending: false })
          .limit(8),
      ) as OrderRow[],
    [],
    { refreshMs: 60_000 },
  );
  return (
    <Card
      title="Recent orders"
      actions={
        <Link to="/admin/orders" className="text-xs font-medium text-admin-accent hover:underline">
          View all
        </Link>
      }
      bodyClassName="p-0 sm:p-0"
      testId="recent-orders"
    >
      <QueryView query={recent}>
        {rows =>
          rows.length === 0 ? (
            <EmptyState title="No orders yet" />
          ) : (
            <Table minWidth={520}>
              <thead>
                <tr>
                  <TH>Order</TH>
                  <TH>Customer</TH>
                  <TH>Status</TH>
                  <TH align="right">Total</TH>
                  <TH align="right">Placed</TH>
                </tr>
              </thead>
              <tbody>
                {rows.map(o => (
                  <tr key={o.id} className="hover:bg-admin-subtle/60">
                    <TD>
                      <Link
                        to={`/admin/orders/${o.id}`}
                        className="font-medium text-admin-accent hover:underline"
                      >
                        {o.order_number}
                      </Link>
                    </TD>
                    <TD className="max-w-[180px] truncate">
                      {`${o.first_name} ${o.last_name}`.trim()}
                    </TD>
                    <TD>
                      <StatusBadge status={o.status} />
                    </TD>
                    <TD align="right">{money(o.total)}</TD>
                    <TD align="right" className="text-admin-muted">
                      {relative(o.placed_at ?? o.created_at)}
                    </TD>
                  </tr>
                ))}
              </tbody>
            </Table>
          )
        }
      </QueryView>
    </Card>
  );
}

function PipelineStrip({
  queue,
  periodCompleted,
  periodCancelled,
}: {
  queue: QueueCounts | undefined;
  periodCompleted: number | undefined;
  periodCancelled: number | undefined;
}) {
  const steps = [
    {
      key: 'placed',
      label: 'Placed',
      value: queue?.placed,
      icon: <ShoppingBag size={14} aria-hidden />,
    },
    {
      key: 'processing',
      label: 'Processing',
      value: queue?.processing,
      icon: <PackageCheck size={14} aria-hidden />,
    },
    {
      key: 'shipped',
      label: 'Shipped',
      value: queue?.shipped,
      icon: <Truck size={14} aria-hidden />,
    },
  ];
  return (
    <Card title="Fulfillment pipeline" description="Open orders right now" testId="status-strip">
      <ol className="grid grid-cols-3 gap-2">
        {steps.map(s => (
          <li key={s.key} className="rounded-lg border border-admin-border p-2.5">
            <div className="flex items-center gap-1 text-[11px] text-admin-muted">
              {s.icon}
              {s.label}
            </div>
            <div className="nv-num mt-1 text-xl font-semibold text-admin-text">
              {s.value === undefined ? '—' : num(s.value)}
            </div>
          </li>
        ))}
      </ol>
      <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
        <div className="flex items-center justify-between rounded-lg bg-admin-subtle px-2.5 py-2">
          <dt className="text-admin-muted">Delivered in period</dt>
          <dd className="nv-num font-semibold text-admin-text">{num(periodCompleted)}</dd>
        </div>
        <div className="flex items-center justify-between rounded-lg bg-admin-subtle px-2.5 py-2">
          <dt className="text-admin-muted">Cancelled in period</dt>
          <dd className="nv-num font-semibold text-admin-text">{num(periodCancelled)}</dd>
        </div>
      </dl>
    </Card>
  );
}

// ---------------------------------------------------------------------------

function activityIcon(type: string) {
  if (type === 'order_placed')
    return <ShoppingBag size={15} className="text-admin-accent" aria-hidden />;
  if (type === 'customer_registered')
    return <UserPlus size={15} className="text-admin-accent" aria-hidden />;
  if (type === 'payment_received')
    return <CreditCard size={15} className="text-admin-good" aria-hidden />;
  if (type === 'payment_failed' || type === 'order_cancelled' || type === 'refund_failed')
    return <XCircle size={15} className="text-admin-bad" aria-hidden />;
  if (type.startsWith('refund'))
    return <RotateCcw size={15} className="text-admin-warn" aria-hidden />;
  if (type.startsWith('order_'))
    return <Truck size={15} className="text-admin-muted" aria-hidden />;
  if (type.startsWith('inventory'))
    return <Box size={15} className="text-admin-muted" aria-hidden />;
  if (type === 'product_created')
    return <PackageCheck size={15} className="text-admin-muted" aria-hidden />;
  return <ShieldCheck size={15} className="text-admin-muted" aria-hidden />;
}

function ActivityFeed() {
  const feed = useAdminQuery(() => analytics.activity(25), [], { refreshMs: 30_000 });
  return (
    <Card
      title={
        <span className="inline-flex items-center gap-2">
          Live activity
          <span className="relative flex h-2 w-2" aria-hidden>
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-admin-good opacity-60" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-admin-good" />
          </span>
        </span>
      }
      description="Updates every 30 seconds"
      testId="activity-feed"
    >
      <QueryView query={feed}>
        {(items: ActivityItem[]) =>
          items.length === 0 ? (
            <EmptyState title="No activity yet" />
          ) : (
            <ol className="-my-1 max-h-[560px] space-y-0.5 overflow-y-auto nv-scrollbar">
              {items.map((a, i) => {
                const inner = (
                  <div className="flex gap-3 rounded-lg px-1.5 py-2 hover:bg-admin-subtle">
                    <span className="mt-0.5 shrink-0">{activityIcon(a.type)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-admin-text">{a.title}</span>
                      {a.detail && (
                        <span className="block truncate text-xs text-admin-muted">{a.detail}</span>
                      )}
                      <span className="block text-[11px] text-admin-faint">
                        {relative(a.at)}
                        {a.actor ? ` · ${a.actor}` : ''}
                      </span>
                    </span>
                  </div>
                );
                return (
                  <li key={`${a.type}-${a.at}-${i}`}>
                    {a.link ? <Link to={a.link}>{inner}</Link> : inner}
                  </li>
                );
              })}
            </ol>
          )
        }
      </QueryView>
    </Card>
  );
}
