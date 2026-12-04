import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAccess } from '../lib/access';
import { analytics, catalog, type FinanceReport, type FinanceSeriesPoint } from '../lib/api';
import { toLocalDateInput, useReportRange } from '../lib/dates';
import { GRAIN_LABEL, useGrain } from '../lib/grain';
import { useAction, useAdminQuery } from '../lib/hooks';
import { bucketLabel, date, money, num, pct, titleCase } from '../lib/format';
import { profitAndLoss } from '../lib/metrics';
import { toAdminError } from '../lib/rpc';
import type { ExportSpec } from '../lib/export';
import { BarList, ChartFrame, Legend, StackedBars, useChartColors } from '../components/charts';
import { DateRangeControl } from '../components/DateRangeControl';
import { ExportMenu } from '../components/ExportMenu';
import {
  Button,
  Card,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  Input,
  Notice,
  PageHeader,
  QueryView,
  Select,
  SkeletonRows,
  TD,
  TH,
  Table,
  Textarea,
  cx,
} from '../components/ui';

export const EXPENSE_CATEGORIES = [
  'marketing',
  'shipping',
  'payment_fees',
  'packaging',
  'salaries',
  'rent',
  'software',
  'other',
] as const;

interface Expense {
  id: string;
  category: (typeof EXPENSE_CATEGORIES)[number];
  description: string;
  amount: number;
  incurred_on: string;
  notes: string | null;
  created_at: string;
}

export default function Finance() {
  const { range } = useReportRange();
  const { grain, setGrain, options } = useGrain();
  const g = grain === 'hour' ? 'day' : grain;
  const key = `${range.current.from.getTime()}:${range.current.to.getTime()}:${g}`;
  const report = useAdminQuery(() => analytics.finance(range.current, g, range.tz), [key]);

  return (
    <div data-testid="finance-page">
      <PageHeader
        title="Finance"
        description="Profit and loss from recorded orders, verified refunds, recorded product costs and the operating expenses entered below. Revenue is never shown as profit."
        actions={<DateRangeControl />}
      />
      <QueryView query={report} skeleton={<SkeletonRows rows={10} />}>
        {data => (
          <div className="space-y-4">
            <ProfitAndLoss data={data} />
            <ChartFrame
              title={`${GRAIN_LABEL[g]} revenue, costs and expenses`}
              description={range.label}
              rows={data.series}
              empty={data.series.every(p => p.total_revenue === 0 && p.expenses === 0)}
              legend={<FinanceLegend />}
              actions={
                <Select
                  aria-label="Group by"
                  value={grain}
                  onChange={e => setGrain(e.target.value as typeof grain)}
                  className="h-8 w-auto text-xs"
                >
                  {options
                    .filter(o => o !== 'hour')
                    .map(o => (
                      <option key={o} value={o}>
                        {GRAIN_LABEL[o]}
                      </option>
                    ))}
                </Select>
              }
              columns={[
                {
                  key: 'bucket',
                  label: 'Period',
                  render: (r: FinanceSeriesPoint) => bucketLabel(r.bucket, g),
                },
                {
                  key: 'net',
                  label: 'Net sales',
                  align: 'right',
                  render: r => money(r.gross_sales - r.discounts - r.refunds),
                },
                {
                  key: 'cogs',
                  label: 'COGS (recorded)',
                  align: 'right',
                  render: r => money(r.cogs),
                },
                {
                  key: 'expenses',
                  label: 'Expenses',
                  align: 'right',
                  render: r => money(r.expenses),
                },
              ]}
              testId="finance-chart"
            >
              <StackedBars
                stacked={false}
                data={data.series.map(p => ({
                  bucket: p.bucket,
                  net: p.gross_sales - p.discounts - p.refunds,
                  cogs: p.cogs,
                  expenses: p.expenses,
                }))}
                xKey="bucket"
                series={[
                  { key: 'net', label: 'Net sales', color: 0, kind: 'bar' },
                  { key: 'cogs', label: 'COGS', color: 1, kind: 'bar' },
                  { key: 'expenses', label: 'Expenses', color: 2, kind: 'bar' },
                ]}
                formatX={v => bucketLabel(v, g)}
                formatY={v => money(v)}
                ariaLabel="Net sales, cost of goods and expenses over time"
              />
            </ChartFrame>
            <div className="grid gap-4 lg:grid-cols-2">
              <Card title="Expenses by category" description={range.label}>
                <BarList
                  color={2}
                  items={data.expenses_by_category.map(e => ({
                    key: e.category,
                    label: titleCase(e.category),
                    value: e.amount,
                    display: money(e.amount),
                    secondary: `${e.entries} entries`,
                  }))}
                  emptyText="No expenses recorded for this period."
                />
              </Card>
              <CostCoverage data={data} onChanged={report.reload} />
            </div>
            <Expenses onChanged={report.reload} />
          </div>
        )}
      </QueryView>
    </div>
  );
}

function FinanceLegend() {
  const c = useChartColors();
  return (
    <Legend
      items={[
        { label: 'Net sales', color: c.series[0], kind: 'bar' },
        { label: 'COGS', color: c.series[1], kind: 'bar' },
        { label: 'Expenses', color: c.series[2], kind: 'bar' },
      ]}
    />
  );
}

function ProfitAndLoss({ data }: { data: FinanceReport }) {
  const { range } = useReportRange();
  const pl = profitAndLoss(data);
  const lines: {
    label: string;
    value: number;
    sign?: '-' | '+';
    strong?: boolean;
    hint?: string;
  }[] = [
    { label: 'Gross sales', value: pl.grossSales, hint: 'Item subtotals of orders not cancelled' },
    { label: 'Discounts', value: pl.discounts, sign: '-' },
    { label: 'Refunds (verified)', value: pl.refunds, sign: '-', hint: 'Counted when verified' },
    { label: 'Net sales', value: pl.netSales, strong: true },
    { label: 'Cost of goods sold', value: pl.cogs, sign: '-', hint: 'Recorded unit costs only' },
    { label: 'Gross profit', value: pl.grossProfit, strong: true },
    { label: 'Shipping charged', value: pl.shippingRevenue, sign: '+' },
    {
      label: 'Operating expenses',
      value: pl.operatingExpenses,
      sign: '-',
      hint: 'Entered below, incl. payment fees',
    },
    { label: 'Net profit', value: pl.netProfit, strong: true },
  ];
  const spec = (): ExportSpec<(typeof lines)[number]> => ({
    name: 'profit-and-loss',
    title: 'Profit and loss',
    subtitle: range.label,
    rows: lines,
    columns: [
      { key: 'label', label: 'Line' },
      {
        key: 'value',
        label: 'Amount (EGP)',
        format: 'money',
        value: r => (r.sign === '-' ? -r.value : r.value),
      },
    ],
  });
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card
        title="Profit and loss"
        description={range.label}
        actions={
          <ExportMenu report="profit_and_loss" build={spec} params={{ range: range.label }} />
        }
        className="lg:col-span-2"
        testId="profit-and-loss"
      >
        <dl className="divide-y divide-admin-border/70 text-sm">
          {lines.map(l => (
            <div
              key={l.label}
              className={cx(
                'flex items-baseline justify-between gap-3 py-2',
                l.strong && 'font-semibold',
              )}
            >
              <dt className="text-admin-text">
                {l.label}
                {l.hint && (
                  <span className="ml-2 text-xs font-normal text-admin-faint">{l.hint}</span>
                )}
              </dt>
              <dd
                className={cx(
                  'nv-num',
                  l.strong && l.value < 0 ? 'text-admin-bad' : 'text-admin-text',
                )}
              >
                {l.sign === '-'
                  ? `− ${money(l.value)}`
                  : l.sign === '+'
                  ? `+ ${money(l.value)}`
                  : money(l.value)}
              </dd>
            </div>
          ))}
        </dl>
      </Card>
      <Card title="Margins">
        <dl className="space-y-3 text-sm">
          <div className="flex justify-between">
            <dt className="text-admin-muted">Gross margin</dt>
            <dd className="nv-num text-admin-text">{pct(pl.grossMargin)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-admin-muted">Net margin</dt>
            <dd className="nv-num text-admin-text">{pct(pl.netMargin)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-admin-muted">Units with a recorded cost</dt>
            <dd className="nv-num text-admin-text">{pct(pl.costCoverage)}</dd>
          </div>
        </dl>
        {pl.costCoverage !== null && pl.costCoverage < 1 && (
          <div className="mt-4">
            <Notice tone="warn" title="Profit is overstated">
              {money(pl.uncostedSales)} of sales have no recorded cost, so their cost is not
              deducted. Add costs to products and fill in past orders below.
            </Notice>
          </div>
        )}
      </Card>
    </div>
  );
}

function CostCoverage({ data, onChanged }: { data: FinanceReport; onChanged: () => void }) {
  const { can } = useAccess();
  const { range } = useReportRange();
  const { run, pending } = useAction();
  const [confirm, setConfirm] = useState(false);
  const s = data.summary;
  const kept = s.kept_units ?? 0;
  const costed = s.costed_units ?? 0;
  return (
    <Card title="Cost data">
      <dl className="space-y-2 text-sm">
        <div className="flex justify-between">
          <dt className="text-admin-muted">Units sold with a cost</dt>
          <dd className="nv-num">
            {num(costed)} / {num(kept)}
          </dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-admin-muted">Costs filled in from current product costs</dt>
          <dd className="nv-num">{num(s.backfilled_units ?? 0)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-admin-muted">Active products without a cost</dt>
          <dd className="nv-num">{num(data.products_without_cost)}</dd>
        </div>
      </dl>
      <p className="mt-3 text-xs text-admin-muted">
        New orders store the product cost at the moment of sale. Orders placed before a cost was
        entered can be filled in with today&apos;s cost; those items are marked as filled in, not as
        recorded at sale.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Link to="/admin/products" className="text-sm text-admin-accent hover:underline">
          Set costs on products
        </Link>
        {can('finance.write') && kept > costed && (
          <Button size="sm" onClick={() => setConfirm(true)} loading={pending}>
            Fill in missing costs for this period
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        tone="primary"
        pending={pending}
        title="Fill in missing order costs?"
        confirmLabel="Fill in costs"
        body={`Order items in ${range.label.toLowerCase()} without a cost get their product's current cost. Items whose product has no cost stay empty.`}
        onConfirm={async () => {
          const n = await run(() => catalog.backfillCosts(range.current), {
            error: 'Costs not filled in',
          });
          setConfirm(false);
          if (n !== undefined) {
            onChanged();
          }
        }}
      />
    </Card>
  );
}

function Expenses({ onChanged }: { onChanged: () => void }) {
  const { range } = useReportRange();
  const { can } = useAccess();
  const canWrite = can('finance.write');
  const { run, pending } = useAction();
  const [editing, setEditing] = useState<Partial<Expense> | null>(null);
  const [deleting, setDeleting] = useState<Expense | null>(null);
  const from = toLocalDateInput(range.current.from);
  const to = toLocalDateInput(new Date(range.current.to.getTime() - 1));
  const q = useAdminQuery(async () => {
    const res = await supabase
      .from('operating_expenses')
      .select('id, category, description, amount, incurred_on, notes, created_at')
      .gte('incurred_on', from)
      .lte('incurred_on', to)
      .order('incurred_on', { ascending: false })
      .limit(500);
    if (res.error) throw toAdminError(res.error);
    return (res.data ?? []) as Expense[];
  }, [from, to]);
  const rows = q.data ?? [];

  const remove = async () => {
    if (!deleting) return;
    const ok = await run(
      async () => {
        const res = await supabase.from('operating_expenses').delete().eq('id', deleting.id);
        if (res.error) throw toAdminError(res.error);
        return true;
      },
      { success: 'Expense deleted', error: 'Expense not deleted' },
    );
    setDeleting(null);
    if (ok) {
      q.reload();
      onChanged();
    }
  };

  const spec = (): ExportSpec<Expense> => ({
    name: 'expenses',
    title: 'Operating expenses',
    subtitle: range.label,
    rows,
    columns: [
      { key: 'incurred_on', label: 'Date', format: 'date' },
      { key: 'category', label: 'Category' },
      { key: 'description', label: 'Description' },
      { key: 'amount', label: 'Amount', format: 'money' },
      { key: 'notes', label: 'Notes' },
    ],
  });

  return (
    <Card
      title="Operating expenses"
      description={`Dated in ${range.label.toLowerCase()}`}
      actions={
        <>
          <ExportMenu report="expenses" build={spec} params={{ range: range.label }} />
          {canWrite && (
            <Button
              size="sm"
              variant="primary"
              icon={<Plus size={14} aria-hidden />}
              onClick={() =>
                setEditing({ category: 'marketing', incurred_on: toLocalDateInput(new Date()) })
              }
              data-testid="add-expense"
            >
              Add expense
            </Button>
          )}
        </>
      }
      bodyClassName="p-0"
    >
      <QueryView
        query={q}
        skeleton={
          <div className="p-4">
            <SkeletonRows rows={4} />
          </div>
        }
      >
        {() =>
          rows.length === 0 ? (
            <EmptyState
              title="No expenses in this period"
              description="Record marketing, shipping, payment fees and other costs to see net profit."
            />
          ) : (
            <Table testId="expenses-table" minWidth={640}>
              <thead>
                <tr>
                  <TH>Date</TH>
                  <TH>Category</TH>
                  <TH>Description</TH>
                  <TH align="right">Amount</TH>
                  {canWrite && (
                    <TH align="right">
                      <span className="sr-only">Actions</span>
                    </TH>
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.map(e => (
                  <tr key={e.id} className="border-t border-admin-border/70">
                    <TD className="whitespace-nowrap">{date(e.incurred_on)}</TD>
                    <TD>{titleCase(e.category)}</TD>
                    <TD>
                      {e.description}
                      {e.notes && <div className="text-xs text-admin-muted">{e.notes}</div>}
                    </TD>
                    <TD align="right" className="nv-num">
                      {money(e.amount)}
                    </TD>
                    {canWrite && (
                      <TD align="right">
                        <div className="flex justify-end">
                          <IconButton label={`Edit ${e.description}`} onClick={() => setEditing(e)}>
                            <Pencil size={15} />
                          </IconButton>
                          <IconButton
                            label={`Delete ${e.description}`}
                            onClick={() => setDeleting(e)}
                            className="hover:text-admin-bad"
                          >
                            <Trash2 size={15} />
                          </IconButton>
                        </div>
                      </TD>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
          )
        }
      </QueryView>
      {editing && (
        <ExpenseDialog
          initial={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            q.reload();
            onChanged();
          }}
        />
      )}
      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={() => void remove()}
        pending={pending}
        title="Delete this expense?"
        confirmLabel="Delete"
        body={
          deleting
            ? `${deleting.description}, ${money(deleting.amount)} on ${date(
                deleting.incurred_on,
              )}. Net profit for that period changes.`
            : ''
        }
      />
    </Card>
  );
}

function ExpenseDialog({
  initial,
  onClose,
  onSaved,
}: {
  initial: Partial<Expense>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { run, pending } = useAction();
  const [form, setForm] = useState({
    category: initial.category ?? 'marketing',
    description: initial.description ?? '',
    amount: initial.amount ? String(initial.amount) : '',
    incurred_on: initial.incurred_on ?? toLocalDateInput(new Date()),
    notes: initial.notes ?? '',
  });
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    const amount = Number(form.amount);
    if (form.description.trim().length < 2)
      return setError('Describe the expense (2+ characters).');
    if (!Number.isInteger(amount) || amount <= 0)
      return setError('Enter a whole amount in EGP above 0.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.incurred_on)) return setError('Choose a date.');
    setError(null);
    const row = {
      category: form.category,
      description: form.description.trim(),
      amount,
      incurred_on: form.incurred_on,
      notes: form.notes.trim() || null,
    };
    const ok = await run(
      async () => {
        const res = initial.id
          ? await supabase
              .from('operating_expenses')
              .update({ ...row, updated_at: new Date().toISOString() })
              .eq('id', initial.id)
          : await supabase.from('operating_expenses').insert(row);
        if (res.error) throw toAdminError(res.error);
        return true;
      },
      { success: initial.id ? 'Expense updated' : 'Expense added', error: 'Expense not saved' },
    );
    if (ok) onSaved();
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={initial.id ? 'Edit expense' : 'Add expense'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={pending} onClick={() => void save()}>
            Save
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Category" htmlFor="exp-category">
          <Select
            id="exp-category"
            value={form.category}
            onChange={e =>
              setForm(f => ({ ...f, category: e.target.value as Expense['category'] }))
            }
          >
            {EXPENSE_CATEGORIES.map(c => (
              <option key={c} value={c}>
                {titleCase(c)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Date" htmlFor="exp-date">
          <Input
            id="exp-date"
            type="date"
            value={form.incurred_on}
            onChange={e => setForm(f => ({ ...f, incurred_on: e.target.value }))}
          />
        </Field>
        <Field label="Description" htmlFor="exp-desc" className="sm:col-span-2" required>
          <Input
            id="exp-desc"
            maxLength={200}
            value={form.description}
            onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
          />
        </Field>
        <Field label="Amount (EGP)" htmlFor="exp-amount" error={error} required>
          <Input
            id="exp-amount"
            type="number"
            min={1}
            step={1}
            value={form.amount}
            onChange={e => setForm(f => ({ ...f, amount: e.target.value }))}
          />
        </Field>
        <Field label="Notes" htmlFor="exp-notes" className="sm:col-span-2">
          <Textarea
            id="exp-notes"
            rows={2}
            maxLength={500}
            value={form.notes}
            onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
          />
        </Field>
      </div>
    </Dialog>
  );
}
