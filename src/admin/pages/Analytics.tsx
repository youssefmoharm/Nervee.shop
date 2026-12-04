import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAccess } from '../lib/access';
import {
  analytics,
  comparisonPeriod,
  type ItemDimension,
  type OrderDimension,
  type ProductPerformanceRow,
} from '../lib/api';
import { formatPeriod, useReportRange } from '../lib/dates';
import { GRAIN_LABEL, useGrain } from '../lib/grain';
import { useAdminQuery } from '../lib/hooks';
import { bucketLabel, date, money, num, pct, titleCase } from '../lib/format';
import { change, derive, funnelRates, ratio } from '../lib/metrics';
import { SERIES_METRICS, alignSeries, metricFormat, type SeriesMetric } from '../lib/series';
import type { ExportSpec } from '../lib/export';
import {
  BarList,
  ChartFrame,
  FunnelBars,
  Legend,
  StackedBars,
  TrendChart,
  useChartColors,
} from '../components/charts';
import { DateRangeControl } from '../components/DateRangeControl';
import { ExportMenu } from '../components/ExportMenu';
import {
  Card,
  Delta,
  EmptyState,
  Notice,
  PageHeader,
  QueryView,
  Select,
  SegmentedControl,
  SkeletonRows,
  Stat,
  TD,
  TH,
  Table,
  Tabs,
} from '../components/ui';

type Tab = 'sales' | 'customers' | 'products' | 'conversion' | 'geography';
const TABS: { value: Tab; label: string }[] = [
  { value: 'sales', label: 'Sales' },
  { value: 'customers', label: 'Customers' },
  { value: 'products', label: 'Products' },
  { value: 'conversion', label: 'Conversion' },
  { value: 'geography', label: 'Geography' },
];

export default function Analytics() {
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab') as Tab | null;
  const tab: Tab = raw && TABS.some(t => t.value === raw) ? raw : 'sales';
  return (
    <div data-testid="analytics-page">
      <PageHeader
        title="Analytics"
        description="Every number is calculated from orders, refunds and tracked sessions in the database for the selected period."
        actions={<DateRangeControl />}
      />
      <div className="mb-4">
        <Tabs
          label="Analytics sections"
          value={tab}
          onChange={v =>
            setParams(prev => {
              const n = new URLSearchParams(prev);
              if (v === 'sales') n.delete('tab');
              else n.set('tab', v);
              return n;
            })
          }
          tabs={TABS}
        />
      </div>
      {tab === 'sales' && <Sales />}
      {tab === 'customers' && <Customers />}
      {tab === 'products' && <Products />}
      {tab === 'conversion' && <Conversion />}
      {tab === 'geography' && <Geography />}
    </div>
  );
}

// ---------------------------------------------------------------------------

function Sales() {
  const { range } = useReportRange();
  const { grain, setGrain, options } = useGrain();
  const [metric, setMetric] = useState<SeriesMetric>('total_revenue');
  const showCompare = !!range.previous;
  const key = `${range.current.from.getTime()}:${range.current.to.getTime()}:${grain}`;
  const kpis = useAdminQuery(() => analytics.kpis(range), [key, range.compare]);
  const series = useAdminQuery(() => analytics.timeseries(range.current, grain, range.tz), [key]);
  const prev = useAdminQuery(
    () => analytics.timeseries(comparisonPeriod(range), grain, range.tz),
    [key, range.compare],
    { enabled: showCompare },
  );
  const fmt = metricFormat(metric);
  const rows = useMemo(
    () =>
      series.data ? alignSeries(series.data, showCompare ? prev.data : undefined, metric) : [],
    [series.data, prev.data, showCompare, metric],
  );
  const label = SERIES_METRICS.find(m => m.value === metric)?.label ?? '';

  const cur = derive(kpis.data?.current);
  const before = derive(kpis.data?.previous);
  const stat = (
    name: string,
    a: number | null,
    b: number | null,
    f: (v: number | null) => string,
    invert = false,
  ) => (
    <Card>
      <p className="text-xs font-medium text-admin-muted">{name}</p>
      <p className="nv-num mt-1 text-xl font-semibold text-admin-text">{f(a)}</p>
      {showCompare && (
        <p className="mt-1 flex items-center gap-1.5 text-xs text-admin-muted">
          <Delta value={change(a, b)} invert={invert} isNew={b === 0 && (a ?? 0) !== 0} /> vs {f(b)}
        </p>
      )}
    </Card>
  );

  return (
    <div className="space-y-4">
      {kpis.data && !kpis.data.can_view_revenue && (
        <Notice tone="info">
          Your role cannot see revenue figures; only order counts are shown.
        </Notice>
      )}
      {kpis.data && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          {kpis.data.can_view_revenue &&
            stat('Gross sales', cur.grossSales, before.grossSales, money)}
          {kpis.data.can_view_revenue &&
            stat('Discounts', cur.discounts, before.discounts, money, true)}
          {kpis.data.can_view_revenue &&
            stat('Refunds (verified)', cur.refunds, before.refunds, money, true)}
          {kpis.data.can_view_revenue && stat('Net sales', cur.netSales, before.netSales, money)}
          {stat('Orders', kpis.data.current.orders, kpis.data.previous.orders, num)}
          {kpis.data.can_view_revenue && stat('Average order value', cur.aov, before.aov, money)}
          {stat('Units sold', kpis.data.current.units, kpis.data.previous.units, num)}
          {stat(
            'Cancellation rate',
            cur.cancellationRate,
            before.cancellationRate,
            v => pct(v),
            true,
          )}
          {stat(
            'Discounted orders',
            kpis.data.current.discounted_orders,
            kpis.data.previous.discounted_orders,
            num,
          )}
          {kpis.data.can_view_revenue &&
            stat('Shipping charged', cur.shipping, before.shipping, money)}
          {kpis.data.can_view_revenue &&
            stat('Total revenue', cur.totalRevenue, before.totalRevenue, money)}
          {kpis.data.can_view_revenue &&
            stat('Net revenue', cur.netRevenue, before.netRevenue, money)}
        </div>
      )}

      <QueryView query={series} skeleton={<SkeletonRows rows={6} />}>
        {data => (
          <ChartFrame
            testId="analytics-sales-chart"
            title={`${GRAIN_LABEL[grain]} ${label.toLowerCase()}`}
            description={`${formatPeriod(range.current)}${
              showCompare && range.previous ? ` vs ${formatPeriod(range.previous)}` : ''
            }`}
            rows={rows}
            empty={data.every(p => p.orders === 0)}
            legend={showCompare ? <ChartLegend label={label} /> : undefined}
            actions={
              <>
                <SegmentedControl
                  label="Metric"
                  value={metric}
                  onChange={setMetric}
                  options={SERIES_METRICS.filter(
                    m => kpis.data?.can_view_revenue !== false || !m.money,
                  ).map(m => ({ value: m.value, label: m.label }))}
                />
                <Select
                  aria-label="Group by"
                  value={grain}
                  onChange={e => setGrain(e.target.value as typeof grain)}
                  className="h-8 w-auto text-xs"
                >
                  {options.map(g => (
                    <option key={g} value={g}>
                      {GRAIN_LABEL[g]}
                    </option>
                  ))}
                </Select>
              </>
            }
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
                      render: (r: (typeof rows)[number]) =>
                        r.previous === null ? '—' : fmt(r.previous),
                    },
                  ]
                : []),
            ]}
          >
            <TrendChart
              data={rows}
              xKey="bucket"
              series={[
                ...(showCompare
                  ? [
                      {
                        key: 'previous',
                        label: 'Comparison period',
                        color: 'comparison' as const,
                        kind: 'line' as const,
                      },
                    ]
                  : []),
                { key: 'current', label, color: 0, kind: 'area' },
              ]}
              formatX={v => bucketLabel(v, grain)}
              formatY={metricFormat(metric, true)}
              ariaLabel={`${label} by ${grain}`}
            />
          </ChartFrame>
        )}
      </QueryView>

      <div className="grid gap-4 lg:grid-cols-2">
        <ItemBreakdown title="Revenue by category" dimension="category" color={1} />
        <OrderBreakdown title="Orders by payment method" dimension="payment_method" />
        <ItemBreakdown title="Sales by size" dimension="size" color={2} />
        <OrderBreakdown title="Discount codes used" dimension="discount_code" />
        <ItemBreakdown title="Revenue by collection" dimension="collection" color={3} />
        <OrderBreakdown title="Delivery method" dimension="delivery_method" />
      </div>
    </div>
  );
}

function ChartLegend({ label }: { label: string }) {
  const colors = useChartColors();
  return (
    <Legend
      items={[
        { label, color: colors.series[0], kind: 'area' },
        { label: 'Comparison period', color: colors.comparison, kind: 'line' },
      ]}
    />
  );
}

function ItemBreakdown({
  title,
  dimension,
  color,
}: {
  title: string;
  dimension: ItemDimension;
  color: number;
}) {
  const { range } = useReportRange();
  const key = `${range.current.from.getTime()}:${range.current.to.getTime()}:${dimension}`;
  const q = useAdminQuery(() => analytics.itemBreakdown(range.current, dimension, 10), [key]);
  return (
    <Card title={title} description={range.label}>
      <QueryView query={q} skeleton={<SkeletonRows rows={4} />}>
        {rows => (
          <BarList
            color={color}
            items={rows.map(r => ({
              key: r.key,
              label: r.label || titleCase(r.key),
              value: r.revenue,
              display: money(r.revenue),
              secondary: `${num(r.units)} units`,
            }))}
          />
        )}
      </QueryView>
    </Card>
  );
}

function OrderBreakdown({ title, dimension }: { title: string; dimension: OrderDimension }) {
  const { range } = useReportRange();
  const key = `${range.current.from.getTime()}:${range.current.to.getTime()}:${dimension}`;
  const q = useAdminQuery(() => analytics.orderBreakdown(range.current, dimension, 10), [key]);
  return (
    <Card title={title} description={range.label}>
      <QueryView query={q} skeleton={<SkeletonRows rows={4} />}>
        {rows => (
          <BarList
            items={rows.map(r => ({
              key: r.key,
              label: r.label || titleCase(r.key),
              value: r.orders,
              display: `${num(r.orders)} orders`,
              secondary: money(r.revenue),
            }))}
          />
        )}
      </QueryView>
    </Card>
  );
}

// ---------------------------------------------------------------------------

function Customers() {
  const { range } = useReportRange();
  const { grain } = useGrain();
  const g = grain === 'hour' ? 'day' : grain;
  const key = `${range.current.from.getTime()}:${range.current.to.getTime()}:${g}`;
  const q = useAdminQuery(() => analytics.customers(range.current, g, range.tz), [key]);
  return (
    <QueryView query={q} skeleton={<SkeletonRows rows={8} />}>
      {c => {
        const retention = ratio(c.retained_buyers, c.previous_buyers);
        const repeatRate = ratio(c.repeat_customers, c.customers_with_orders);
        const ltv = ratio(c.lifetime_revenue, c.customers_with_orders);
        return (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Stat
                label="Buyers"
                value={num(c.buyers)}
                hint={`${num(c.new_buyers)} first-time · ${num(c.returning_buyers)} returning`}
              />
              <Stat
                label="Repeat purchase rate"
                value={pct(repeatRate)}
                hint={`${num(c.repeat_customers)} of ${num(
                  c.customers_with_orders,
                )} customers ordered twice or more`}
              />
              <Stat
                label="Retention"
                value={pct(retention)}
                hint="Previous-period buyers who bought again"
              />
              <Stat
                label="Lifetime value"
                value={money(ltv)}
                hint="Revenue per customer, all time"
              />
              <Stat
                label="Accounts created"
                value={num(c.new_accounts)}
                hint={`${num(c.registered_accounts)} registered in total`}
              />
            </div>
            <ChartFrame
              title="New vs returning buyers"
              description={range.label}
              rows={c.series}
              empty={c.series.every(p => p.new + p.returning === 0)}
              columns={[
                { key: 'bucket', label: 'Period', render: r => bucketLabel(r.bucket, g) },
                { key: 'new', label: 'New', align: 'right', render: r => num(r.new) },
                {
                  key: 'returning',
                  label: 'Returning',
                  align: 'right',
                  render: r => num(r.returning),
                },
              ]}
              legend={<BuyerLegend />}
            >
              <StackedBars
                data={c.series as unknown as Record<string, unknown>[]}
                xKey="bucket"
                series={[
                  { key: 'new', label: 'New', color: 0, kind: 'bar' },
                  { key: 'returning', label: 'Returning', color: 1, kind: 'bar' },
                ]}
                formatX={v => bucketLabel(v, g)}
                ariaLabel="New and returning buyers over time"
              />
            </ChartFrame>
            <div className="grid gap-4 lg:grid-cols-3">
              <Card title="Lifetime spend bands">
                <BarList
                  items={c.ltv_distribution.map(b => ({
                    key: b.band,
                    label: b.band,
                    value: b.customers,
                    display: num(b.customers),
                  }))}
                />
              </Card>
              <Card
                title="Where orders came from"
                description="First-party source of the session that ordered (consent-based)"
              >
                <BarList
                  color={2}
                  items={c.acquisition.map(a => ({
                    key: a.source,
                    label: titleCase(a.source),
                    value: a.orders,
                    display: `${num(a.orders)} orders`,
                    secondary: money(a.revenue),
                  }))}
                  emptyText="No attributed orders yet."
                />
              </Card>
              <Card title="Top customers" description="By spend in this period">
                {c.top_customers === null ? (
                  <p className="text-sm text-admin-muted">
                    Your role cannot see individual customers.
                  </p>
                ) : c.top_customers.length === 0 ? (
                  <EmptyState title="No buyers in this period" />
                ) : (
                  <ol className="space-y-2 text-sm">
                    {c.top_customers.map(t => (
                      <li key={t.email_key} className="flex justify-between gap-2">
                        <Link
                          to={`/admin/customers/${encodeURIComponent(t.email_key)}`}
                          className="truncate text-admin-accent hover:underline"
                        >
                          {t.name || 'Customer'}
                        </Link>
                        <span className="nv-num shrink-0 text-admin-text">
                          {money(t.total_spent)} · {t.orders}
                        </span>
                      </li>
                    ))}
                  </ol>
                )}
              </Card>
            </div>
          </div>
        );
      }}
    </QueryView>
  );
}

function BuyerLegend() {
  const colors = useChartColors();
  return (
    <Legend
      items={[
        { label: 'New', color: colors.series[0], kind: 'bar' },
        { label: 'Returning', color: colors.series[1], kind: 'bar' },
      ]}
    />
  );
}

// ---------------------------------------------------------------------------

type ProductSort = 'revenue' | 'units' | 'growth' | 'decline' | 'conversion' | 'returns';

function Products() {
  const { range } = useReportRange();
  const { can } = useAccess();
  const [sort, setSort] = useState<ProductSort>('revenue');
  const key = `${range.current.from.getTime()}:${range.current.to.getTime()}:${range.compare}`;
  const q = useAdminQuery(() => analytics.productPerformance(range), [key]);
  const canCost = can('finance.view');

  const sorted = useMemo(() => {
    const rows = [...(q.data ?? [])];
    const conv = (r: ProductPerformanceRow) => ratio(r.purchase_sessions, r.view_sessions) ?? -1;
    const by: Record<ProductSort, (a: ProductPerformanceRow, b: ProductPerformanceRow) => number> =
      {
        revenue: (a, b) => b.revenue - a.revenue,
        units: (a, b) => b.units - a.units,
        growth: (a, b) => b.units - b.prev_units - (a.units - a.prev_units),
        decline: (a, b) => a.units - a.prev_units - (b.units - b.prev_units),
        conversion: (a, b) => conv(b) - conv(a),
        returns: (a, b) =>
          (ratio(b.return_orders, b.orders) ?? 0) - (ratio(a.return_orders, a.orders) ?? 0),
      };
    return rows.sort(by[sort]);
  }, [q.data, sort]);

  const exportSpec = (): ExportSpec<ProductPerformanceRow> => ({
    name: 'product-performance',
    title: 'Product performance',
    subtitle: range.label,
    rows: sorted,
    columns: [
      { key: 'name', label: 'Product' },
      { key: 'category', label: 'Category' },
      { key: 'units', label: 'Units', format: 'number' },
      { key: 'revenue', label: 'Revenue', format: 'money' },
      { key: 'orders', label: 'Orders', format: 'number' },
      { key: 'prev_units', label: 'Units (comparison)', format: 'number' },
      { key: 'view_sessions', label: 'Viewing sessions', format: 'number' },
      { key: 'purchase_sessions', label: 'Purchasing sessions', format: 'number' },
      { key: 'return_orders', label: 'Orders with returns', format: 'number' },
      { key: 'available', label: 'Stock', format: 'number' },
      ...(canCost ? [{ key: 'cogs', label: 'COGS (recorded)', format: 'money' as const }] : []),
    ],
  });

  return (
    <Card
      title="Product performance"
      description={`${range.label}${
        range.previous ? `, change vs ${formatPeriod(range.previous)}` : ''
      }`}
      actions={
        <>
          <Select
            aria-label="Sort products"
            value={sort}
            onChange={e => setSort(e.target.value as ProductSort)}
            className="h-8 w-auto text-xs"
          >
            <option value="revenue">Highest revenue</option>
            <option value="units">Most units</option>
            <option value="growth">Fastest rising</option>
            <option value="decline">Fastest declining</option>
            <option value="conversion">Best view-to-purchase</option>
            <option value="returns">Highest return rate</option>
          </Select>
          <ExportMenu
            report="product_performance"
            build={exportSpec}
            params={{ range: range.label, sort }}
          />
        </>
      }
      bodyClassName="p-0"
    >
      <QueryView
        query={q}
        skeleton={
          <div className="p-4">
            <SkeletonRows rows={8} />
          </div>
        }
      >
        {() =>
          sorted.length === 0 ? (
            <EmptyState title="No products yet" />
          ) : (
            <Table testId="product-performance-table" minWidth={900}>
              <thead>
                <tr>
                  <TH>Product</TH>
                  <TH align="right">Units</TH>
                  <TH align="right">Change</TH>
                  <TH align="right">Revenue</TH>
                  <TH align="right">Avg price</TH>
                  <TH align="right">View → buy</TH>
                  <TH align="right">Return rate</TH>
                  {canCost && <TH align="right">Gross margin</TH>}
                  <TH align="right">Stock</TH>
                </tr>
              </thead>
              <tbody>
                {sorted.map(r => {
                  const conv = ratio(r.purchase_sessions, r.view_sessions);
                  const margin =
                    r.cogs !== null && r.costed_units === r.units && r.units > 0
                      ? ratio(r.revenue - r.cogs, r.revenue)
                      : null;
                  return (
                    <tr key={r.id} className="border-t border-admin-border/70">
                      <TD>
                        <Link
                          to={`/admin/products/${r.id}/analytics`}
                          className="font-medium text-admin-text hover:underline"
                        >
                          {r.name}
                        </Link>
                        <div className="text-xs text-admin-muted">
                          {r.category} · added {date(r.created_at)}
                        </div>
                      </TD>
                      <TD align="right" className="nv-num">
                        {num(r.units)}
                      </TD>
                      <TD align="right">
                        <Delta
                          value={change(r.units, r.prev_units)}
                          isNew={r.prev_units === 0 && r.units > 0}
                        />
                      </TD>
                      <TD align="right" className="nv-num">
                        {money(r.revenue)}
                      </TD>
                      <TD align="right" className="nv-num">
                        {money(ratio(r.revenue, r.units))}
                      </TD>
                      <TD align="right" className="nv-num">
                        {r.view_sessions ? pct(conv) : '—'}
                      </TD>
                      <TD align="right" className="nv-num">
                        {r.orders ? pct(ratio(r.return_orders, r.orders)) : '—'}
                      </TD>
                      {canCost && (
                        <TD align="right" className="nv-num">
                          {margin === null ? (
                            <span className="text-admin-faint">Cost missing</span>
                          ) : (
                            pct(margin)
                          )}
                        </TD>
                      )}
                      <TD align="right" className="nv-num">
                        {num(r.available)}
                      </TD>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          )
        }
      </QueryView>
    </Card>
  );
}

// ---------------------------------------------------------------------------

function Conversion() {
  const { range } = useReportRange();
  const key = `${range.current.from.getTime()}:${range.current.to.getTime()}`;
  const q = useAdminQuery(() => analytics.funnel(range.current), [key]);
  return (
    <QueryView query={q} skeleton={<SkeletonRows rows={8} />}>
      {f => {
        const steps = funnelRates([
          { label: 'Sessions', value: f.sessions },
          { label: 'Viewed a product', value: f.product_view_sessions },
          { label: 'Added to cart', value: f.add_to_cart_sessions },
          { label: 'Started checkout', value: f.checkout_sessions },
          { label: 'Purchased', value: f.purchase_sessions },
        ]);
        const ab = f.abandoned_carts;
        return (
          <div className="space-y-4">
            <Notice tone="info" title="How conversion is measured">
              Sessions are counted only for visitors who accepted analytics cookies
              {f.tracking_since
                ? `, recorded since ${date(f.tracking_since)}`
                : ' (no tracked sessions yet)'}
              . Rates are therefore based on consenting visitors, not all traffic.
            </Notice>
            <div className="grid gap-4 lg:grid-cols-2">
              <Card title="Purchase funnel" description={range.label} testId="conversion-funnel">
                {f.sessions === 0 ? (
                  <EmptyState title="No tracked sessions in this period" />
                ) : (
                  <FunnelBars steps={steps} />
                )}
              </Card>
              <Card
                title="Abandoned carts"
                description="Carts with an email that did not reach an order"
              >
                <dl className="grid grid-cols-2 gap-3">
                  <Stat label="Abandoned carts" value={num(ab.carts)} hint={money(ab.value)} />
                  <Stat label="Recovery emails sent" value={num(ab.emails_sent)} />
                  <Stat
                    label="Recovered"
                    value={num(ab.recovered)}
                    hint={money(ab.recovered_value)}
                  />
                  <Stat label="Recovery rate" value={pct(ratio(ab.recovered, ab.carts))} />
                </dl>
              </Card>
              <Card title="Conversion by device">
                <BarList
                  items={f.by_device.map(d => ({
                    key: d.device,
                    label: titleCase(d.device),
                    value: ratio(d.purchase_sessions, d.sessions) ?? 0,
                    display: pct(ratio(d.purchase_sessions, d.sessions)),
                    secondary: `${num(d.sessions)} sessions`,
                  }))}
                  emptyText="No tracked sessions."
                />
              </Card>
              <Card title="Conversion by traffic source">
                <BarList
                  color={1}
                  items={f.by_source.map(d => ({
                    key: d.source,
                    label: titleCase(d.source),
                    value: d.sessions,
                    display: `${num(d.sessions)} sessions`,
                    secondary: `${pct(ratio(d.purchase_sessions, d.sessions))} bought`,
                  }))}
                  emptyText="No tracked sessions."
                />
              </Card>
            </div>
          </div>
        );
      }}
    </QueryView>
  );
}

// ---------------------------------------------------------------------------

function Geography() {
  const { range } = useReportRange();
  const key = `${range.current.from.getTime()}:${range.current.to.getTime()}`;
  const q = useAdminQuery(() => analytics.geo(range.current), [key]);
  return (
    <QueryView query={q} skeleton={<SkeletonRows rows={8} />}>
      {g => (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Governorates" description={range.label} bodyClassName="p-0">
            {g.governorates.length === 0 ? (
              <EmptyState title="No orders in this period" />
            ) : (
              <Table minWidth={520}>
                <thead>
                  <tr>
                    <TH>Governorate</TH>
                    <TH align="right">Orders</TH>
                    <TH align="right">Revenue</TH>
                    <TH align="right">Cancelled</TH>
                    <TH align="right">Avg delivery</TH>
                  </tr>
                </thead>
                <tbody>
                  {g.governorates.map(r => (
                    <tr key={r.governorate} className="border-t border-admin-border/70">
                      <TD>{r.governorate || 'Unknown'}</TD>
                      <TD align="right" className="nv-num">
                        {num(r.orders)}
                      </TD>
                      <TD align="right" className="nv-num">
                        {money(r.revenue)}
                      </TD>
                      <TD align="right" className="nv-num">
                        {pct(ratio(r.cancelled, r.orders_placed))}
                      </TD>
                      <TD align="right" className="nv-num">
                        {r.avg_delivery_days === null
                          ? '—'
                          : `${num(Math.round(r.avg_delivery_days * 10) / 10)} d`}
                      </TD>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
          <Card title="Top cities">
            <BarList
              items={g.cities.map(c => ({
                key: `${c.governorate}:${c.city}`,
                label: `${c.city}, ${c.governorate}`,
                value: c.revenue,
                display: money(c.revenue),
                secondary: `${num(c.orders)} orders`,
              }))}
              emptyText="No orders in this period."
            />
          </Card>
        </div>
      )}
    </QueryView>
  );
}
