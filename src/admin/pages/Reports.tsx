import type { ReactNode } from 'react';
import { supabase } from '../../lib/supabase';
import { useAccess, type Permission } from '../lib/access';
import {
  analytics,
  catalog,
  customers as customersApi,
  type InventoryRow,
  type SeriesPoint,
} from '../lib/api';
import { toLocalDateInput, useReportRange } from '../lib/dates';
import { useGrain, GRAIN_LABEL } from '../lib/grain';
import { titleCase } from '../lib/format';
import { profitAndLoss } from '../lib/metrics';
import { toAdminError } from '../lib/rpc';
import type { ExportSpec } from '../lib/export';
import { DateRangeControl } from '../components/DateRangeControl';
import { ExportMenu } from '../components/ExportMenu';
import { Card, Notice, PageHeader, Select } from '../components/ui';

interface ReportDef {
  key: string;
  title: string;
  description: string;
  any: Permission[];
  periodic: boolean;
  build: () => Promise<ExportSpec<Record<string, unknown>>>;
}

/**
 * Report centre: each report is built on demand from the same database
 * functions the dashboard uses, for the selected period, and every export is
 * written to the audit log.
 */
export default function Reports() {
  const { range } = useReportRange();
  const { grain, setGrain, options } = useGrain();
  const { canAny } = useAccess();
  const p = range.current;
  const sub = range.label;

  const reports: ReportDef[] = [
    {
      key: 'sales_summary',
      title: 'Sales summary',
      description: `${GRAIN_LABEL[grain]} orders, units, gross sales, discounts, shipping, revenue, refunds and customers.`,
      any: ['analytics.view', 'finance.view'],
      periodic: true,
      build: async () => {
        const rows = await analytics.timeseries(p, grain, range.tz);
        return spec<SeriesPoint>('sales-summary', 'Sales summary', sub, rows, [
          ['bucket', 'Period'],
          ['orders', 'Orders', 'number'],
          ['units', 'Units', 'number'],
          ['gross_sales', 'Gross sales', 'money'],
          ['discounts', 'Discounts', 'money'],
          ['shipping', 'Shipping', 'money'],
          ['total_revenue', 'Total revenue', 'money'],
          ['refunds', 'Refunds (verified)', 'money'],
          ['customers', 'Customers', 'number'],
          ['new_customers', 'New customers', 'number'],
        ]);
      },
    },
    {
      key: 'orders',
      title: 'Orders',
      description: 'Every order placed in the period with customer, totals and payment status.',
      any: ['orders.view'],
      periodic: true,
      build: async () => {
        const all: Record<string, unknown>[] = [];
        for (let from = 0; from < 20000; from += 1000) {
          const res = await supabase
            .from('orders')
            .select(
              'order_number, created_at, status, payment_status, payment_provider, first_name, last_name, email, governorate, city, subtotal, discount_amount, discount_code, shipping_cost, total',
            )
            .gte('created_at', p.from.toISOString())
            .lt('created_at', p.to.toISOString())
            .order('created_at', { ascending: false })
            .range(from, from + 999);
          if (res.error) throw toAdminError(res.error);
          all.push(...((res.data ?? []) as Record<string, unknown>[]));
          if ((res.data ?? []).length < 1000) break;
        }
        return spec('orders', 'Orders', sub, all, [
          ['order_number', 'Order'],
          ['created_at', 'Placed', 'datetime'],
          ['status', 'Status'],
          ['payment_status', 'Payment'],
          ['payment_provider', 'Method'],
          ['first_name', 'First name'],
          ['last_name', 'Last name'],
          ['email', 'Email'],
          ['governorate', 'Governorate'],
          ['city', 'City'],
          ['subtotal', 'Subtotal', 'money'],
          ['discount_amount', 'Discount', 'money'],
          ['discount_code', 'Code'],
          ['shipping_cost', 'Shipping', 'money'],
          ['total', 'Total', 'money'],
        ]);
      },
    },
    {
      key: 'product_performance',
      title: 'Product performance',
      description: 'Units, revenue, views, conversion, returns and stock per product.',
      any: ['analytics.view'],
      periodic: true,
      build: async () => {
        const rows = await analytics.productPerformance(range);
        return spec(
          'product-performance',
          'Product performance',
          sub,
          rows as unknown as Record<string, unknown>[],
          [
            ['name', 'Product'],
            ['category', 'Category'],
            ['status', 'Status'],
            ['units', 'Units', 'number'],
            ['revenue', 'Revenue', 'money'],
            ['orders', 'Orders', 'number'],
            ['prev_units', 'Units (comparison)', 'number'],
            ['view_sessions', 'Viewing sessions', 'number'],
            ['purchase_sessions', 'Purchasing sessions', 'number'],
            ['return_orders', 'Orders with returns', 'number'],
            ['available', 'Stock', 'number'],
          ],
        );
      },
    },
    {
      key: 'sales_by_category',
      title: 'Sales by category',
      description: 'Units and revenue per category.',
      any: ['analytics.view', 'finance.view'],
      periodic: true,
      build: async () => {
        const rows = await analytics.itemBreakdown(p, 'category', 50);
        return spec(
          'sales-by-category',
          'Sales by category',
          sub,
          rows as unknown as Record<string, unknown>[],
          [
            ['label', 'Category'],
            ['orders', 'Orders', 'number'],
            ['units', 'Units', 'number'],
            ['revenue', 'Revenue', 'money'],
          ],
        );
      },
    },
    {
      key: 'profit_and_loss',
      title: 'Profit and loss',
      description: 'Net sales, recorded costs, expenses and net profit, with cost coverage.',
      any: ['finance.view'],
      periodic: true,
      build: async () => {
        const report = await analytics.finance(p, 'month', range.tz);
        const pl = profitAndLoss(report);
        const rows = [
          ['Gross sales', pl.grossSales],
          ['Discounts', -pl.discounts],
          ['Refunds (verified)', -pl.refunds],
          ['Net sales', pl.netSales],
          ['Cost of goods sold (recorded costs)', -pl.cogs],
          ['Gross profit', pl.grossProfit],
          ['Shipping charged', pl.shippingRevenue],
          ['Operating expenses', -pl.operatingExpenses],
          ['Net profit', pl.netProfit],
          ['Sales without a recorded cost', pl.uncostedSales],
        ].map(([line, amount]) => ({ line, amount }));
        return spec(
          'profit-and-loss',
          'Profit and loss',
          `${sub} · cost coverage ${Math.round((pl.costCoverage ?? 1) * 100)}%`,
          rows,
          [
            ['line', 'Line'],
            ['amount', 'Amount (EGP)', 'money'],
          ],
        );
      },
    },
    {
      key: 'refunds',
      title: 'Refunds',
      description: 'Refund records with status, method and verification reference.',
      any: ['orders.view', 'returns.view'],
      periodic: true,
      build: async () => {
        const rows = await analytics.refunds(p);
        return spec('refunds', 'Refunds', sub, rows as unknown as Record<string, unknown>[], [
          ['created_at', 'Recorded', 'datetime'],
          ['order_number', 'Order'],
          ['amount', 'Amount', 'money'],
          ['status', 'Status'],
          ['method', 'Method'],
          ['reference', 'Reference'],
          ['verified_at', 'Verified', 'datetime'],
          ['reason', 'Reason'],
        ]);
      },
    },
    {
      key: 'discounts',
      title: 'Discount codes',
      description: 'Orders, revenue and discount given per code.',
      any: ['marketing.view'],
      periodic: true,
      build: async () => {
        const d = await analytics.discounts(p);
        return spec(
          'discount-codes',
          'Discount code performance',
          sub,
          d.codes as unknown as Record<string, unknown>[],
          [
            ['code', 'Code'],
            ['campaign', 'Campaign'],
            ['discount_type', 'Type'],
            ['discount_value', 'Value', 'number'],
            ['orders', 'Orders', 'number'],
            ['revenue', 'Revenue', 'money'],
            ['discount_given', 'Discount given', 'money'],
            ['new_customers', 'New customers', 'number'],
          ],
        );
      },
    },
    {
      key: 'expenses',
      title: 'Operating expenses',
      description: 'Expenses dated in the period.',
      any: ['finance.view'],
      periodic: true,
      build: async () => {
        const res = await supabase
          .from('operating_expenses')
          .select('incurred_on, category, description, amount, notes')
          .gte('incurred_on', toLocalDateInput(p.from))
          .lte('incurred_on', toLocalDateInput(new Date(p.to.getTime() - 1)))
          .order('incurred_on');
        if (res.error) throw toAdminError(res.error);
        return spec(
          'expenses',
          'Operating expenses',
          sub,
          (res.data ?? []) as Record<string, unknown>[],
          [
            ['incurred_on', 'Date', 'date'],
            ['category', 'Category'],
            ['description', 'Description'],
            ['amount', 'Amount', 'money'],
            ['notes', 'Notes'],
          ],
        );
      },
    },
    {
      key: 'inventory',
      title: 'Inventory snapshot',
      description: 'Current stock per product and size (not period-based).',
      any: ['inventory.view'],
      periodic: false,
      build: async () => {
        const all: InventoryRow[] = [];
        for (let offset = 0; offset < 5000; offset += 200) {
          const res = await catalog.inventory({ limit: 200, offset });
          all.push(...res.rows);
          if (res.rows.length < 200) break;
        }
        const rows = all.flatMap(r =>
          r.sizes.map(s => ({
            product: r.name,
            sku: r.sku,
            category: r.category,
            size: s.size,
            available: s.available,
            reserved: s.reserved,
            threshold: s.threshold,
          })),
        );
        return spec(
          'inventory',
          'Inventory snapshot',
          `As of ${new Date().toLocaleString('en-GB')}`,
          rows,
          [
            ['product', 'Product'],
            ['sku', 'SKU'],
            ['category', 'Category'],
            ['size', 'Size'],
            ['available', 'Available', 'number'],
            ['reserved', 'Reserved', 'number'],
            ['threshold', 'Low-stock threshold', 'number'],
          ],
        );
      },
    },
    {
      key: 'customers',
      title: 'Customers',
      description: 'All customers with order count, spend and lifecycle (not period-based).',
      any: ['customers.view'],
      periodic: false,
      build: async () => {
        const all: Record<string, unknown>[] = [];
        for (let offset = 0; offset < 50000; offset += 200) {
          const res = await customersApi.list({ limit: 200, offset });
          all.push(...(res.rows as unknown as Record<string, unknown>[]));
          if (res.rows.length < 200) break;
        }
        return spec('customers', 'Customers', 'All customers', all, [
          ['name', 'Name'],
          ['email', 'Email'],
          ['phone', 'Phone'],
          ['governorate', 'Governorate'],
          ['orders', 'Orders', 'number'],
          ['total_spent', 'Total spent', 'money'],
          ['first_order_at', 'First order', 'date'],
          ['last_order_at', 'Last order', 'date'],
          ['lifecycle', 'Lifecycle'],
        ]);
      },
    },
  ];

  const visible = reports.filter(r => canAny(r.any));

  return (
    <div data-testid="reports-page">
      <PageHeader
        title="Reports"
        description="Download reports as CSV, Excel or PDF. Every export is recorded in the audit log."
        actions={
          <>
            <Select
              aria-label="Group sales by"
              value={grain}
              onChange={e => setGrain(e.target.value as typeof grain)}
              className="w-auto"
            >
              {options.map(g => (
                <option key={g} value={g}>
                  {GRAIN_LABEL[g]}
                </option>
              ))}
            </Select>
            <DateRangeControl />
          </>
        }
      />
      {visible.length === 0 ? (
        <Notice tone="info">Your role cannot open any report data.</Notice>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="report-list">
          {visible.map(r => (
            <ReportCard
              key={r.key}
              title={r.title}
              description={r.description}
              period={r.periodic ? range.label : 'Current snapshot'}
            >
              <ExportMenu
                report={r.key}
                build={r.build}
                params={{
                  range: r.periodic ? range.label : null,
                  grain: r.key === 'sales_summary' ? grain : null,
                }}
                label="Download"
              />
            </ReportCard>
          ))}
        </div>
      )}
    </div>
  );
}

function ReportCard({
  title,
  description,
  period,
  children,
}: {
  title: string;
  description: string;
  period: string;
  children: ReactNode;
}) {
  return (
    <Card title={title} description={description} actions={children}>
      <p className="text-xs text-admin-faint">{period}</p>
    </Card>
  );
}

type Col = [
  key: string,
  label: string,
  format?: 'money' | 'number' | 'date' | 'datetime' | 'percent',
];

function spec<Row>(
  name: string,
  title: string,
  subtitle: string,
  rows: Row[],
  cols: Col[],
): ExportSpec<Record<string, unknown>> {
  return {
    name,
    title,
    subtitle,
    rows: rows as unknown as Record<string, unknown>[],
    columns: cols.map(([key, label, format]) => ({
      key,
      label,
      format,
      value:
        key === 'status' || key === 'lifecycle'
          ? (r: Record<string, unknown>) => titleCase(String(r[key] ?? ''))
          : undefined,
    })),
  };
}
