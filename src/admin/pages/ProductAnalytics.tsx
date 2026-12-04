import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Pencil } from 'lucide-react';
import { useAccess } from '../lib/access';
import { analytics } from '../lib/api';
import { useReportRange } from '../lib/dates';
import { useAdminQuery } from '../lib/hooks';
import { bucketLabel, money, num, pct } from '../lib/format';
import { ratio } from '../lib/metrics';
import { BarList, ChartFrame, TrendChart } from '../components/charts';
import { DateRangeControl } from '../components/DateRangeControl';
import {
  Badge,
  Card,
  EmptyState,
  Notice,
  PageHeader,
  QueryView,
  SkeletonRows,
  Stat,
  StatusBadge,
  TD,
  TH,
  Table,
  buttonClass,
} from '../components/ui';

/** Sales, demand and stock for one product over the selected period. */
export default function ProductAnalytics() {
  const { id = '' } = useParams<{ id: string }>();
  const { range } = useReportRange();
  const { can } = useAccess();
  const key = `${id}:${range.current.from.getTime()}:${range.current.to.getTime()}`;
  const query = useAdminQuery(() => analytics.productAnalytics(id, range.current, range.tz), [key]);

  return (
    <div data-testid="product-analytics">
      <QueryView query={query} skeleton={<SkeletonRows rows={10} />}>
        {data =>
          !data ? (
            <EmptyState
              title="Product not found"
              action={
                <Link to="/admin/products" className={buttonClass()}>
                  Back to products
                </Link>
              }
            />
          ) : (
            <>
              <PageHeader
                eyebrow={
                  <Link
                    to="/admin/products"
                    className="inline-flex items-center gap-1 hover:text-admin-text"
                  >
                    <ArrowLeft size={13} aria-hidden /> Products
                  </Link>
                }
                title={data.product.name}
                description={
                  <span className="inline-flex flex-wrap items-center gap-2">
                    <StatusBadge status={data.product.status} />
                    <span>{data.product.category}</span>
                    {data.product.sku && <span className="font-mono">{data.product.sku}</span>}
                    <span>{money(data.product.price)}</span>
                  </span>
                }
                actions={
                  <>
                    <DateRangeControl />
                    <Link to={`/admin/products/${id}`} className={buttonClass()}>
                      <Pencil size={14} aria-hidden /> Edit
                    </Link>
                  </>
                }
              />
              <Body data={data} canCost={can('finance.view')} />
            </>
          )
        }
      </QueryView>
    </div>
  );
}

function Body({
  data,
  canCost,
}: {
  data: NonNullable<Awaited<ReturnType<typeof analytics.productAnalytics>>>;
  canCost: boolean;
}) {
  const { range } = useReportRange();
  const t = data.totals;
  const asp = ratio(t.revenue, t.units);
  const conversion = ratio(data.purchase_sessions, data.events.view_sessions);
  const returnRate = ratio(data.returns.return_requests, data.returns.orders_with_product);
  const stock = data.inventory.reduce((s, i) => s + i.available, 0);
  const avgUnits = data.category_average.products
    ? data.category_average.units / data.category_average.products
    : null;
  const avgRevenue = data.category_average.products
    ? data.category_average.revenue / data.category_average.products
    : null;
  const grain = data.series.length > 0 && data.series[0].bucket.includes('T') ? 'hour' : 'day';
  const costed = canCost && t.cogs !== null && t.costed_units === t.units && t.units > 0;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        <Stat label="Units sold" value={num(t.units)} hint={`${num(t.orders)} orders`} />
        <Stat label="Revenue" value={money(t.revenue)} hint="Item revenue, after line discounts" />
        <Stat label="Avg selling price" value={money(asp)} />
        <Stat label="In stock now" value={num(stock)} tone={stock === 0 ? 'bad' : undefined} />
        <Stat
          label="View → purchase"
          value={pct(conversion)}
          hint={
            data.events.view_sessions
              ? `${num(data.events.view_sessions)} viewing sessions`
              : 'No tracked views (consent-based)'
          }
        />
        <Stat
          label="Return requests"
          value={num(data.returns.return_requests)}
          hint={returnRate === null ? 'No orders yet' : `${pct(returnRate)} of orders`}
        />
        <Stat
          label="Lifetime units"
          value={num(data.lifetime.units)}
          hint={money(data.lifetime.revenue)}
        />
        {canCost ? (
          <Stat
            label="Gross profit"
            value={costed ? money(t.revenue - (t.cogs ?? 0)) : '—'}
            hint={
              costed
                ? `Margin ${pct(ratio(t.revenue - (t.cogs ?? 0), t.revenue))}`
                : 'Needs a recorded cost for every unit sold'
            }
          />
        ) : (
          <Stat label="Category average" value={num(avgUnits)} hint="Units per product" />
        )}
      </div>

      <ChartFrame
        title="Sales over time"
        description={range.label}
        rows={data.series}
        empty={data.series.every(p => p.units === 0)}
        emptyText="No sales of this product in this period."
        columns={[
          { key: 'bucket', label: 'Period', render: r => bucketLabel(r.bucket, grain) },
          { key: 'units', label: 'Units', align: 'right', render: r => num(r.units) },
          { key: 'revenue', label: 'Revenue', align: 'right', render: r => money(r.revenue) },
        ]}
        testId="product-sales-chart"
      >
        <TrendChart
          data={data.series as unknown as Record<string, unknown>[]}
          xKey="bucket"
          series={[{ key: 'revenue', label: 'Revenue', color: 0, kind: 'area' }]}
          formatX={v => bucketLabel(v, grain)}
          formatY={v => money(v)}
          ariaLabel={`Revenue for ${data.product.name} over ${range.label}`}
        />
      </ChartFrame>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="By size">
          <BarList
            items={data.by_size.map(s => ({
              key: s.key,
              label: s.key,
              value: s.units,
              display: `${num(s.units)} units`,
              secondary: money(s.revenue),
            }))}
          />
        </Card>
        <Card title="By color">
          <BarList
            color={1}
            items={data.by_color.map(s => ({
              key: s.key,
              label: s.key,
              value: s.units,
              display: `${num(s.units)} units`,
              secondary: money(s.revenue),
            }))}
          />
        </Card>
        <Card
          title="Compared with its category"
          description={`${data.category_average.products} products in ${data.product.category}`}
        >
          <dl className="space-y-2 text-sm">
            <Row label="Units (this product)" value={num(t.units)} />
            <Row
              label="Units (category average)"
              value={num(avgUnits === null ? null : Math.round(avgUnits * 10) / 10)}
            />
            <Row label="Revenue (this product)" value={money(t.revenue)} />
            <Row label="Revenue (category average)" value={money(avgRevenue)} />
          </dl>
          {avgUnits !== null && avgUnits > 0 && (
            <div className="mt-3">
              <Badge tone={t.units >= avgUnits ? 'good' : 'warn'}>
                {t.units >= avgUnits ? 'Above' : 'Below'} category average
              </Badge>
            </div>
          )}
        </Card>
      </div>

      <Card
        title="Stock by size"
        actions={
          <Link
            to={`/admin/inventory?product=${encodeURIComponent(data.product.id)}`}
            className="text-xs font-medium text-admin-accent hover:underline"
          >
            Open in inventory
          </Link>
        }
        bodyClassName="p-0"
      >
        {data.inventory.length === 0 ? (
          <EmptyState title="No sizes set up" />
        ) : (
          <Table minWidth={420}>
            <thead>
              <tr>
                <TH>Size</TH>
                <TH align="right">Available</TH>
                <TH align="right">Reserved</TH>
                <TH align="right">Alert at</TH>
              </tr>
            </thead>
            <tbody>
              {data.inventory.map(i => (
                <tr key={i.size} className="border-t border-admin-border/70">
                  <TD>{i.size}</TD>
                  <TD align="right" className="nv-num">
                    {i.available}{' '}
                    {i.available === 0 ? (
                      <Badge tone="bad">Out</Badge>
                    ) : i.available <= i.threshold ? (
                      <Badge tone="warn">Low</Badge>
                    ) : null}
                  </TD>
                  <TD align="right" className="nv-num">
                    {i.reserved}
                  </TD>
                  <TD align="right" className="nv-num">
                    {i.threshold}
                  </TD>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {data.events.views === 0 && (
        <Notice tone="info" title="No view data">
          Product views are only recorded for visitors who accept analytics cookies, so conversion
          may be missing or understated.
        </Notice>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-admin-muted">{label}</dt>
      <dd className="nv-num text-admin-text">{value}</dd>
    </div>
  );
}
