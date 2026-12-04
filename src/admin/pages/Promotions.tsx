import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAccess } from '../lib/access';
import { CATEGORIES, analytics, type DiscountCode, type DiscountPerformance } from '../lib/api';
import { toLocalDateInput, useReportRange } from '../lib/dates';
import { useAction, useAdminQuery } from '../lib/hooks';
import { date, money, num, pct } from '../lib/format';
import { ratio } from '../lib/metrics';
import { toAdminError } from '../lib/rpc';
import type { ExportSpec } from '../lib/export';
import { DateRangeControl } from '../components/DateRangeControl';
import { ExportMenu } from '../components/ExportMenu';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  Input,
  Notice,
  PageHeader,
  QueryView,
  SegmentedControl,
  Select,
  SkeletonRows,
  Stat,
  TD,
  TH,
  Table,
  Toggle,
} from '../components/ui';

type CodeRow = DiscountPerformance['codes'][number];

function codeState(
  c: DiscountCode,
  now = new Date(),
): { label: string; tone: 'good' | 'warn' | 'neutral' | 'bad' } {
  if (!c.is_active) return { label: 'Paused', tone: 'neutral' };
  if (c.valid_from && new Date(c.valid_from) > now) return { label: 'Scheduled', tone: 'warn' };
  if (c.valid_until && new Date(c.valid_until) < now) return { label: 'Expired', tone: 'bad' };
  if (c.usage_limit !== null && (c.usage_count ?? 0) >= c.usage_limit)
    return { label: 'Used up', tone: 'bad' };
  return { label: 'Active', tone: 'good' };
}

export default function Promotions() {
  const { range } = useReportRange();
  const { can } = useAccess();
  const canWrite = can('marketing.write');
  const [params, setParams] = useSearchParams();
  const highlight = params.get('code');
  const [editing, setEditing] = useState<Partial<DiscountCode> | null>(null);
  const [deleting, setDeleting] = useState<CodeRow | null>(null);
  const { run, pending } = useAction();
  const key = `${range.current.from.getTime()}:${range.current.to.getTime()}`;
  const perf = useAdminQuery(() => analytics.discounts(range.current), [key]);

  const rows = useMemo(() => {
    const list = [...(perf.data?.codes ?? [])];
    if (highlight) list.sort((a, b) => (a.code === highlight ? -1 : b.code === highlight ? 1 : 0));
    return list;
  }, [perf.data, highlight]);

  const toggle = async (c: CodeRow) => {
    const ok = await run(
      async () => {
        const res = await supabase
          .from('discount_codes')
          .update({ is_active: !c.is_active, updated_at: new Date().toISOString() })
          .eq('id', c.id);
        if (res.error) throw toAdminError(res.error);
        return true;
      },
      { success: `${c.code} ${c.is_active ? 'paused' : 'activated'}`, error: 'Code not updated' },
    );
    if (ok) perf.reload();
  };

  const remove = async () => {
    if (!deleting) return;
    const used = deleting.orders > 0 || (deleting.usage_count ?? 0) > 0;
    const ok = await run(
      async () => {
        // Used codes are paused, not deleted, so past orders keep a valid reference.
        const res = used
          ? await supabase
              .from('discount_codes')
              .update({ is_active: false, updated_at: new Date().toISOString() })
              .eq('id', deleting.id)
          : await supabase.from('discount_codes').delete().eq('id', deleting.id);
        if (res.error) throw toAdminError(res.error);
        return true;
      },
      {
        success: used
          ? `${deleting.code} has been used, so it was paused instead`
          : `${deleting.code} deleted`,
        error: 'Code not deleted',
      },
    );
    setDeleting(null);
    if (ok) perf.reload();
  };

  const exportSpec = (): ExportSpec<CodeRow> => ({
    name: 'discount-codes',
    title: 'Discount code performance',
    subtitle: range.label,
    rows,
    columns: [
      { key: 'code', label: 'Code' },
      { key: 'campaign', label: 'Campaign' },
      { key: 'state', label: 'Status', value: r => codeState(r).label },
      { key: 'discount_type', label: 'Type' },
      { key: 'discount_value', label: 'Value', format: 'number' },
      { key: 'orders', label: 'Orders', format: 'number' },
      { key: 'revenue', label: 'Revenue', format: 'money' },
      { key: 'discount_given', label: 'Discount given', format: 'money' },
      { key: 'new_customers', label: 'New customers', format: 'number' },
      { key: 'usage_count', label: 'Uses (all time)', format: 'number' },
      { key: 'valid_until', label: 'Ends', format: 'date' },
    ],
  });

  return (
    <div data-testid="promotions-page">
      <PageHeader
        title="Promotions"
        description="Discount codes and how they perform. Results count orders placed with each code in the selected period."
        actions={
          <>
            <DateRangeControl />
            <ExportMenu
              report="discount_codes"
              build={exportSpec}
              params={{ range: range.label }}
            />
            {canWrite && (
              <Button
                variant="primary"
                icon={<Plus size={15} aria-hidden />}
                onClick={() => setEditing({})}
                data-testid="new-discount-button"
              >
                New code
              </Button>
            )}
          </>
        }
      />
      <QueryView query={perf} skeleton={<SkeletonRows rows={8} />}>
        {d => (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
              <Stat
                label="Orders with a code"
                value={num(d.totals.discounted_orders)}
                hint={`${pct(ratio(d.totals.discounted_orders, d.totals.orders))} of ${num(
                  d.totals.orders,
                )} orders`}
              />
              <Stat label="Discount given" value={money(d.totals.discount_given)} />
              <Stat label="Revenue from code orders" value={money(d.totals.revenue)} />
              <Stat
                label="Abandoned carts recovered"
                value={num(d.recovery.recovered)}
                hint={`${money(d.recovery.recovered_value)} of ${num(d.recovery.carts)} carts`}
              />
              <Stat
                label="Newsletter subscribers"
                value={num(d.newsletter.active)}
                hint={`+${num(d.newsletter.new)} new · ${num(d.newsletter.unsubscribed)} left`}
              />
              <Stat label="Recovery emails sent" value={num(d.recovery.emails_sent)} />
            </div>
            <Card title="Discount codes" bodyClassName="p-0">
              {rows.length === 0 ? (
                <EmptyState
                  title="No discount codes yet"
                  description={canWrite ? 'Create a code to run a promotion.' : undefined}
                  testId="discounts-empty"
                />
              ) : (
                <Table testId="discounts-table" minWidth={980}>
                  <thead>
                    <tr>
                      <TH>Code</TH>
                      <TH>Status</TH>
                      <TH>Discount</TH>
                      <TH>Applies to</TH>
                      <TH align="right">Orders</TH>
                      <TH align="right">Revenue</TH>
                      <TH align="right">Discount given</TH>
                      <TH align="right">Uses</TH>
                      <TH>Runs</TH>
                      {canWrite && (
                        <TH align="right">
                          <span className="sr-only">Actions</span>
                        </TH>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(c => {
                      const s = codeState(c);
                      return (
                        <tr
                          key={c.id}
                          className={`border-t border-admin-border/70 ${
                            c.code === highlight ? 'bg-admin-accent/5' : ''
                          }`}
                        >
                          <TD>
                            <span className="font-mono font-medium text-admin-text">{c.code}</span>
                            {c.campaign && (
                              <div className="text-xs text-admin-muted">{c.campaign}</div>
                            )}
                          </TD>
                          <TD>
                            <Badge tone={s.tone}>{s.label}</Badge>
                          </TD>
                          <TD className="nv-num">
                            {c.discount_type === 'percentage'
                              ? `${c.discount_value}%`
                              : money(c.discount_value)}
                            {c.minimum_purchase ? (
                              <div className="text-[11px] text-admin-faint">
                                min {money(c.minimum_purchase)}
                              </div>
                            ) : null}
                          </TD>
                          <TD className="text-admin-muted">
                            {c.applies_to === 'all'
                              ? 'Everything'
                              : c.applies_to === 'categories'
                              ? c.categories.join(', ')
                              : `${c.product_ids.length} products`}
                          </TD>
                          <TD align="right" className="nv-num">
                            {num(c.orders)}
                          </TD>
                          <TD align="right" className="nv-num">
                            {money(c.revenue)}
                          </TD>
                          <TD align="right" className="nv-num">
                            {money(c.discount_given)}
                          </TD>
                          <TD align="right" className="nv-num">
                            {num(c.usage_count ?? 0)}
                            {c.usage_limit !== null ? ` / ${num(c.usage_limit)}` : ''}
                          </TD>
                          <TD className="whitespace-nowrap text-xs text-admin-muted">
                            {date(c.valid_from)} – {c.valid_until ? date(c.valid_until) : 'no end'}
                          </TD>
                          {canWrite && (
                            <TD align="right">
                              <div className="flex items-center justify-end gap-1">
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => void toggle(c)}
                                  disabled={pending}
                                >
                                  {c.is_active ? 'Pause' : 'Activate'}
                                </Button>
                                <IconButton label={`Edit ${c.code}`} onClick={() => setEditing(c)}>
                                  <Pencil size={15} />
                                </IconButton>
                                <IconButton
                                  label={`Delete ${c.code}`}
                                  onClick={() => setDeleting(c)}
                                  className="hover:text-admin-bad"
                                >
                                  <Trash2 size={15} />
                                </IconButton>
                              </div>
                            </TD>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </Table>
              )}
            </Card>
          </div>
        )}
      </QueryView>
      {editing && (
        <CodeDialog
          initial={editing}
          onClose={() => setEditing(null)}
          onSaved={code => {
            setEditing(null);
            setParams(p => {
              const n = new URLSearchParams(p);
              n.set('code', code);
              return n;
            });
            perf.reload();
          }}
        />
      )}
      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={() => void remove()}
        pending={pending}
        title={`Delete ${deleting?.code ?? 'code'}?`}
        confirmLabel="Delete code"
        body="Customers can no longer use it. If the code was already used on orders it is paused instead, so order history keeps it."
      />
    </div>
  );
}

function CodeDialog({
  initial,
  onClose,
  onSaved,
}: {
  initial: Partial<DiscountCode>;
  onClose: () => void;
  onSaved: (code: string) => void;
}) {
  const { run, pending } = useAction();
  const products = useAdminQuery(async () => {
    const res = await supabase
      .from('products')
      .select('id, name')
      .neq('status', 'archived')
      .order('name')
      .limit(500);
    if (res.error) throw toAdminError(res.error);
    return (res.data ?? []) as { id: string; name: string }[];
  }, []);
  const [f, setF] = useState({
    code: initial.code ?? '',
    description: initial.description ?? '',
    campaign: initial.campaign ?? '',
    discount_type: initial.discount_type ?? 'percentage',
    discount_value: initial.discount_value ? String(initial.discount_value) : '',
    minimum_purchase: initial.minimum_purchase ? String(initial.minimum_purchase) : '',
    usage_limit: initial.usage_limit ? String(initial.usage_limit) : '',
    valid_from: initial.valid_from
      ? toLocalDateInput(new Date(initial.valid_from))
      : toLocalDateInput(new Date()),
    valid_until: initial.valid_until
      ? toLocalDateInput(new Date(new Date(initial.valid_until).getTime() - 1))
      : '',
    is_active: initial.is_active ?? true,
    applies_to: initial.applies_to ?? 'all',
    categories: initial.categories ?? [],
    product_ids: initial.product_ids ?? [],
  });
  const [error, setError] = useState<string | null>(null);
  const up = (patch: Partial<typeof f>) => setF(prev => ({ ...prev, ...patch }));

  const save = async () => {
    const code = f.code.trim().toUpperCase();
    const value = Number(f.discount_value);
    const min = f.minimum_purchase ? Number(f.minimum_purchase) : null;
    const limit = f.usage_limit ? Number(f.usage_limit) : null;
    if (!/^[A-Z0-9_-]{3,30}$/.test(code)) return setError('Code: 3–30 letters, numbers, - or _.');
    if (!Number.isInteger(value) || value <= 0)
      return setError('Enter a whole discount value above 0.');
    if (f.discount_type === 'percentage' && value > 90)
      return setError('Percentage discounts can be at most 90%.');
    if (min !== null && (!Number.isInteger(min) || min < 0))
      return setError('Minimum purchase must be a whole amount.');
    if (limit !== null && (!Number.isInteger(limit) || limit < 1))
      return setError('Usage limit must be at least 1.');
    if (f.valid_until && f.valid_until < f.valid_from)
      return setError('The end date is before the start date.');
    if (f.applies_to === 'categories' && f.categories.length === 0)
      return setError('Choose at least one category.');
    if (f.applies_to === 'products' && f.product_ids.length === 0)
      return setError('Choose at least one product.');
    setError(null);
    const fromDate = new Date(`${f.valid_from}T00:00:00`);
    const untilDate = f.valid_until
      ? new Date(new Date(`${f.valid_until}T00:00:00`).getTime() + 86_400_000)
      : null;
    const row = {
      code,
      description: f.description.trim() || null,
      campaign: f.campaign.trim() || null,
      discount_type: f.discount_type,
      discount_value: value,
      minimum_purchase: min,
      usage_limit: limit,
      valid_from: fromDate.toISOString(),
      valid_until: untilDate ? untilDate.toISOString() : null,
      is_active: f.is_active,
      applies_to: f.applies_to,
      categories: f.applies_to === 'categories' ? f.categories : [],
      product_ids: f.applies_to === 'products' ? f.product_ids : [],
      updated_at: new Date().toISOString(),
    };
    const ok = await run(
      async () => {
        const res = initial.id
          ? await supabase.from('discount_codes').update(row).eq('id', initial.id)
          : await supabase.from('discount_codes').insert(row);
        if (res.error) throw toAdminError(res.error);
        return true;
      },
      { success: `${code} saved`, error: 'Code not saved' },
    );
    if (ok) onSaved(code);
  };

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={initial.id ? `Edit ${initial.code}` : 'New discount code'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={pending}
            onClick={() => void save()}
            data-testid="save-discount-button"
          >
            Save code
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Code" htmlFor="dc-code" required error={error}>
          <Input
            id="dc-code"
            value={f.code}
            maxLength={30}
            onChange={e => up({ code: e.target.value.toUpperCase() })}
            className="font-mono"
          />
        </Field>
        <Field label="Campaign (optional)" htmlFor="dc-campaign" hint="Groups codes in reports.">
          <Input
            id="dc-campaign"
            value={f.campaign}
            maxLength={60}
            onChange={e => up({ campaign: e.target.value })}
          />
        </Field>
        <Field label="Type" htmlFor="dc-type">
          <SegmentedControl
            label="Discount type"
            size="md"
            value={f.discount_type}
            onChange={v => up({ discount_type: v })}
            options={[
              { value: 'percentage', label: 'Percent off' },
              { value: 'fixed', label: 'Amount off' },
            ]}
          />
        </Field>
        <Field
          label={f.discount_type === 'percentage' ? 'Percent off' : 'Amount off (EGP)'}
          htmlFor="dc-value"
          required
        >
          <Input
            id="dc-value"
            type="number"
            min={1}
            max={f.discount_type === 'percentage' ? 90 : undefined}
            step={1}
            value={f.discount_value}
            onChange={e => up({ discount_value: e.target.value })}
          />
        </Field>
        <Field label="Minimum purchase (EGP)" htmlFor="dc-min">
          <Input
            id="dc-min"
            type="number"
            min={0}
            step={1}
            value={f.minimum_purchase}
            onChange={e => up({ minimum_purchase: e.target.value })}
          />
        </Field>
        <Field label="Usage limit (total)" htmlFor="dc-limit" hint="Empty = unlimited">
          <Input
            id="dc-limit"
            type="number"
            min={1}
            step={1}
            value={f.usage_limit}
            onChange={e => up({ usage_limit: e.target.value })}
          />
        </Field>
        <Field label="Starts" htmlFor="dc-from">
          <Input
            id="dc-from"
            type="date"
            value={f.valid_from}
            onChange={e => up({ valid_from: e.target.value })}
          />
        </Field>
        <Field label="Ends (inclusive)" htmlFor="dc-until" hint="Empty = no end date">
          <Input
            id="dc-until"
            type="date"
            value={f.valid_until}
            onChange={e => up({ valid_until: e.target.value })}
          />
        </Field>
        <Field label="Applies to" htmlFor="dc-applies" className="sm:col-span-2">
          <Select
            id="dc-applies"
            value={f.applies_to}
            onChange={e => up({ applies_to: e.target.value as DiscountCode['applies_to'] })}
          >
            <option value="all">Whole order</option>
            <option value="categories">Specific categories</option>
            <option value="products">Specific products</option>
          </Select>
        </Field>
        {f.applies_to === 'categories' && (
          <div className="flex flex-wrap gap-3 sm:col-span-2">
            {CATEGORIES.map(c => (
              <Checkbox
                key={c}
                label={c}
                checked={f.categories.includes(c)}
                onChange={on =>
                  up({ categories: on ? [...f.categories, c] : f.categories.filter(x => x !== c) })
                }
              />
            ))}
          </div>
        )}
        {f.applies_to === 'products' && (
          <div className="max-h-48 space-y-1 overflow-y-auto rounded-lg border border-admin-border p-2 sm:col-span-2">
            {(products.data ?? []).map(p => (
              <Checkbox
                key={p.id}
                label={p.name}
                checked={f.product_ids.includes(p.id)}
                onChange={on =>
                  up({
                    product_ids: on
                      ? [...f.product_ids, p.id]
                      : f.product_ids.filter(x => x !== p.id),
                  })
                }
              />
            ))}
          </div>
        )}
        <Field label="Internal description" htmlFor="dc-desc" className="sm:col-span-2">
          <Input
            id="dc-desc"
            value={f.description}
            maxLength={200}
            onChange={e => up({ description: e.target.value })}
          />
        </Field>
        <div className="sm:col-span-2">
          <Toggle
            checked={f.is_active}
            onChange={v => up({ is_active: v })}
            label="Active"
            description="Paused codes are refused at checkout."
          />
        </div>
        {f.applies_to !== 'all' && (
          <div className="sm:col-span-2">
            <Notice tone="info">
              The discount is calculated only on matching items in the cart; checkout re-checks this
              on the server.
            </Notice>
          </div>
        )}
      </div>
    </Dialog>
  );
}
