import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowDownRight,
  ArrowUpRight,
  History,
  PackagePlus,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAccess } from '../lib/access';
import {
  CATEGORIES,
  INVENTORY_REASONS,
  MOVEMENT_REASON_LABEL,
  STANDARD_SIZES,
  catalog,
  sortedSizes,
  type InventoryRow,
  type StockMode,
} from '../lib/api';
import { useReportRange } from '../lib/dates';
import { useAction, useAdminQuery, useDebounced } from '../lib/hooks';
import { dateTime, money, num, pct } from '../lib/format';
import { toAdminError } from '../lib/rpc';
import type { ExportSpec } from '../lib/export';
import { DateRangeControl } from '../components/DateRangeControl';
import { ExportMenu } from '../components/ExportMenu';
import { AdjustStockDialog } from '../components/StockDialogs';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Notice,
  PageHeader,
  Pagination,
  SegmentedControl,
  Select,
  SkeletonRows,
  Stat,
  StatusBadge,
  TD,
  TH,
  Table,
  Tabs,
  Textarea,
  cx,
} from '../components/ui';

const PAGE_SIZE = 25;
const HISTORY_PAGE = 50;

type StockFilter = '' | 'attention' | 'out' | 'low' | 'healthy';
const STOCK_FILTERS: { value: StockFilter; label: string }[] = [
  { value: '', label: 'All' },
  { value: 'attention', label: 'Needs attention' },
  { value: 'out', label: 'Out of stock' },
  { value: 'low', label: 'Low stock' },
  { value: 'healthy', label: 'Healthy' },
];

export default function Inventory() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'history' ? 'history' : 'stock';
  const product = params.get('product') ?? '';

  const set = (patch: Record<string, string>) =>
    setParams(
      prev => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(patch)) {
          if (v) next.set(k, v);
          else next.delete(k);
        }
        if (!('page' in patch)) next.delete('page');
        return next;
      },
      { replace: true },
    );

  return (
    <div data-testid="inventory-page">
      <PageHeader
        title="Inventory"
        description="Stock per size, as the store sells it. Every change is written to the movement history with who made it and why."
        actions={tab === 'history' ? <DateRangeControl /> : undefined}
      />
      <div className="mb-4">
        <Tabs
          label="Inventory views"
          value={tab}
          onChange={v => set({ tab: v === 'stock' ? '' : v })}
          tabs={[
            { value: 'stock', label: 'Stock levels' },
            { value: 'history', label: 'Movement history' },
          ]}
        />
      </div>
      {product && (
        <div className="mb-4 flex flex-wrap items-center gap-2 text-sm text-admin-muted">
          Showing one product: <span className="font-mono text-admin-text">{product}</span>
          <Button
            size="sm"
            variant="ghost"
            icon={<X size={13} aria-hidden />}
            onClick={() => set({ product: '' })}
          >
            Show all
          </Button>
        </div>
      )}
      {tab === 'stock' ? (
        <StockLevels product={product} set={set} />
      ) : (
        <MovementHistory product={product} set={set} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Stock levels
// ---------------------------------------------------------------------------

function StockLevels({
  product,
  set,
}: {
  product: string;
  set: (patch: Record<string, string>) => void;
}) {
  const { can } = useAccess();
  const canWrite = can('inventory.write');
  const canSeeCost = can('finance.view');
  const [params] = useSearchParams();
  const stock = (params.get('stock') ?? '') as StockFilter;
  const category = params.get('category') ?? '';
  const page = Math.max(1, Number(params.get('page') ?? '1') || 1);
  const [search, setSearch] = useState(params.get('q') ?? '');
  const q = useDebounced(search.trim(), 300);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [adjust, setAdjust] = useState<{ row: InventoryRow; size: string } | null>(null);
  const [thresholdFor, setThresholdFor] = useState<InventoryRow | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);

  useEffect(() => {
    if ((params.get('q') ?? '') !== q) set({ q });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const search_ = product || q;
  const key = JSON.stringify({ search_, category, stock, page });
  const query = useAdminQuery(
    () =>
      catalog.inventory({
        search: search_,
        category,
        stock,
        limit: product ? 200 : PAGE_SIZE,
        offset: product ? 0 : (page - 1) * PAGE_SIZE,
      }),
    [key],
  );
  useEffect(() => setSelected(new Set()), [key]);

  const rows = useMemo(() => {
    const all = query.data?.rows ?? [];
    return product ? all.filter(r => r.id === product) : all;
  }, [query.data, product]);
  const summary = query.data?.summary;

  const replaceSize = (productId: string, size: string, available: number) =>
    query.setData(prev =>
      prev
        ? {
            ...prev,
            rows: prev.rows.map(r => {
              if (r.id !== productId) return r;
              const sizes = r.sizes.map(s => (s.size === size ? { ...s, available } : s));
              return {
                ...r,
                sizes,
                available: sizes.reduce((sum, s) => sum + s.available, 0),
                any_out: sizes.some(s => s.available === 0),
                any_low: sizes.some(s => s.available > 0 && s.available <= s.threshold),
              };
            }),
          }
        : prev!,
    );

  const exportSpec = async (): Promise<
    ExportSpec<{ row: InventoryRow; size: InventoryRow['sizes'][number] }>
  > => {
    const all: InventoryRow[] = [];
    for (let offset = 0; offset < 5000; offset += 200) {
      const res = await catalog.inventory({ search: search_, category, stock, limit: 200, offset });
      all.push(...res.rows);
      if (res.rows.length < 200) break;
    }
    const flat = all
      .filter(r => !product || r.id === product)
      .flatMap(row => row.sizes.map(size => ({ row, size })));
    return {
      name: 'inventory',
      title: 'Inventory by size',
      subtitle:
        [
          stock && `filter: ${stock}`,
          category && `category: ${category}`,
          search_ && `search: "${search_}"`,
        ]
          .filter(Boolean)
          .join(' · ') || 'All active and draft products',
      rows: flat,
      columns: [
        { key: 'product', label: 'Product', value: r => r.row.name },
        { key: 'sku', label: 'SKU', value: r => r.row.sku },
        { key: 'category', label: 'Category', value: r => r.row.category },
        { key: 'size', label: 'Size', value: r => r.size.size },
        { key: 'available', label: 'Available', format: 'number', value: r => r.size.available },
        {
          key: 'reserved',
          label: 'Reserved (open orders)',
          format: 'number',
          value: r => r.size.reserved,
        },
        {
          key: 'threshold',
          label: 'Low-stock threshold',
          format: 'number',
          value: r => r.size.threshold,
        },
        ...(canSeeCost
          ? [
              {
                key: 'unit_cost',
                label: 'Unit cost',
                format: 'money' as const,
                value: (r: { row: InventoryRow }) => r.row.unit_cost,
              },
            ]
          : []),
      ],
    };
  };

  const allChecked = rows.length > 0 && rows.every(r => selected.has(r.id));
  const someChecked = rows.some(r => selected.has(r.id));

  return (
    <>
      {summary && (
        <div
          className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6"
          data-testid="inventory-summary"
        >
          <Stat
            label="Available to sell"
            value={num(summary.available_units)}
            hint={`${num(summary.skus)} sizes across ${num(summary.products)} products`}
          />
          <Stat
            label="Reserved"
            value={num(summary.reserved_units)}
            hint="In orders not yet shipped"
          />
          <Stat label="On hand" value={num(summary.on_hand_units)} hint="Available + reserved" />
          <Stat
            label="Out of stock"
            value={num(summary.out_of_stock_skus)}
            tone={summary.out_of_stock_skus > 0 ? 'bad' : undefined}
            hint="Sizes at 0"
          />
          <Stat
            label="Low stock"
            value={num(summary.low_stock_skus)}
            tone={summary.low_stock_skus > 0 ? 'warn' : undefined}
            hint="At or below threshold"
          />
          <Stat
            label="Stock value at retail"
            value={money(summary.retail_value)}
            hint={
              summary.cost_value !== null && summary.cost_value !== undefined
                ? `At cost: ${money(summary.cost_value)} (${pct(
                    summary.on_hand_units
                      ? (summary.cost_coverage_units ?? 0) / summary.on_hand_units
                      : 1,
                  )} of units costed)`
                : 'On-hand units × current price'
            }
          />
        </div>
      )}

      <Card bodyClassName="p-0">
        <div className="flex flex-wrap items-end gap-3 border-b border-admin-border p-4">
          <div className="min-w-[200px] flex-1">
            <label htmlFor="inventory-search" className="sr-only">
              Search inventory
            </label>
            <div className="relative">
              <Search
                size={15}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-admin-faint"
                aria-hidden
              />
              <Input
                id="inventory-search"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search by name, SKU or ID"
                className="pl-9"
                disabled={!!product}
              />
            </div>
          </div>
          <Select
            aria-label="Category"
            value={category}
            onChange={e => set({ category: e.target.value })}
            className="w-auto"
          >
            <option value="">All categories</option>
            {CATEGORIES.map(c => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
          <SegmentedControl<StockFilter>
            label="Stock filter"
            value={stock}
            onChange={v => set({ stock: v })}
            options={STOCK_FILTERS}
          />
          <div className="flex items-center gap-2">
            {canWrite && selected.size > 0 && (
              <Button
                variant="primary"
                icon={<SlidersHorizontal size={14} aria-hidden />}
                onClick={() => setBulkOpen(true)}
                data-testid="bulk-adjust-button"
              >
                Adjust {selected.size} selected
              </Button>
            )}
            <ExportMenu
              report="inventory"
              build={exportSpec}
              params={{ stock, category, search: search_ }}
            />
          </div>
        </div>

        {query.error && !query.data ? (
          <div className="p-4">
            <ErrorState error={query.error} onRetry={query.reload} />
          </div>
        ) : query.loading && !query.data ? (
          <div className="p-4">
            <SkeletonRows rows={8} />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            title={
              stock || q || category || product
                ? 'No products match these filters'
                : 'No stock records yet'
            }
            description={
              stock || q || category || product
                ? 'Try another filter.'
                : 'Add sizes to a product to start tracking its stock.'
            }
            testId="inventory-empty"
          />
        ) : (
          <Table testId="inventory-table" minWidth={860}>
            <thead>
              <tr>
                {canWrite && (
                  <TH className="w-10">
                    <Checkbox
                      label="Select all on this page"
                      checked={allChecked}
                      indeterminate={!allChecked && someChecked}
                      onChange={checked =>
                        setSelected(checked ? new Set(rows.map(r => r.id)) : new Set())
                      }
                    />
                  </TH>
                )}
                <TH>Product</TH>
                <TH>Stock by size</TH>
                <TH align="right">Available</TH>
                <TH align="right">Reserved</TH>
                {canSeeCost && <TH align="right">Unit cost</TH>}
                <TH align="right">
                  <span className="sr-only">Actions</span>
                </TH>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.id} className="border-t border-admin-border/70 hover:bg-admin-subtle/40">
                  {canWrite && (
                    <TD>
                      <Checkbox
                        label={`Select ${r.name}`}
                        checked={selected.has(r.id)}
                        onChange={checked =>
                          setSelected(prev => {
                            const next = new Set(prev);
                            if (checked) next.add(r.id);
                            else next.delete(r.id);
                            return next;
                          })
                        }
                      />
                    </TD>
                  )}
                  <TD>
                    <div className="flex items-center gap-3">
                      <div className="h-11 w-9 shrink-0 overflow-hidden rounded bg-admin-subtle">
                        {r.image && (
                          <img
                            src={r.image}
                            alt=""
                            className="h-full w-full object-cover"
                            loading="lazy"
                          />
                        )}
                      </div>
                      <div className="min-w-0">
                        <Link
                          to={`/admin/products/${r.id}`}
                          className="block truncate font-medium text-admin-text hover:underline"
                        >
                          {r.name}
                        </Link>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-admin-muted">
                          {r.sku && <span className="font-mono">{r.sku}</span>}
                          <span>{r.category}</span>
                          {r.status !== 'active' && <StatusBadge status={r.status} />}
                        </div>
                      </div>
                    </div>
                  </TD>
                  <TD>
                    <ul
                      className="flex flex-wrap gap-1.5"
                      aria-label={`Stock by size for ${r.name}`}
                    >
                      {r.sizes.map(s => {
                        const state =
                          s.available === 0 ? 'out' : s.available <= s.threshold ? 'low' : 'ok';
                        const label = `${s.size}: ${s.available}${
                          state === 'out' ? ', out of stock' : state === 'low' ? ', low stock' : ''
                        }${s.reserved ? `, ${s.reserved} reserved` : ''}`;
                        const chip = (
                          <>
                            <span className="font-medium">{s.size}</span>
                            <span className="nv-num">{s.available}</span>
                            {state !== 'ok' && (
                              <span aria-hidden>{state === 'out' ? '·out' : '·low'}</span>
                            )}
                          </>
                        );
                        const cls = cx(
                          'inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs',
                          state === 'out'
                            ? 'border-admin-bad/40 bg-admin-bad/10 text-admin-bad'
                            : state === 'low'
                            ? 'border-admin-warn/40 bg-admin-warn/10 text-admin-warn'
                            : 'border-admin-border text-admin-text',
                        );
                        return (
                          <li key={s.size}>
                            {canWrite ? (
                              <button
                                type="button"
                                className={cx(cls, 'hover:border-admin-accent')}
                                aria-label={`${label}. Adjust`}
                                title={`Threshold ${s.threshold}. Click to adjust.`}
                                onClick={() => setAdjust({ row: r, size: s.size })}
                              >
                                {chip}
                              </button>
                            ) : (
                              <span
                                className={cls}
                                aria-label={label}
                                title={`Threshold ${s.threshold}`}
                              >
                                {chip}
                              </span>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </TD>
                  <TD align="right" className="nv-num">
                    {num(r.available)}
                  </TD>
                  <TD align="right" className="nv-num text-admin-muted">
                    {num(r.reserved)}
                  </TD>
                  {canSeeCost && (
                    <TD align="right" className="nv-num">
                      {r.unit_cost === null ? (
                        <span className="text-admin-faint">Not set</span>
                      ) : (
                        money(r.unit_cost)
                      )}
                    </TD>
                  )}
                  <TD align="right">
                    <div className="flex justify-end gap-1">
                      {canWrite && (
                        <Button size="sm" variant="ghost" onClick={() => setThresholdFor(r)}>
                          Alerts
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={<History size={13} aria-hidden />}
                        onClick={() => set({ tab: 'history', product: r.id })}
                        aria-label={`Movement history for ${r.name}`}
                      >
                        History
                      </Button>
                    </div>
                  </TD>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        {!product && query.data && query.data.total > PAGE_SIZE && (
          <div className="border-t border-admin-border p-3">
            <Pagination
              page={page}
              pageSize={PAGE_SIZE}
              total={query.data.total}
              onPage={p => set({ page: p > 1 ? String(p) : '' })}
            />
          </div>
        )}
      </Card>

      {adjust && (
        <AdjustStockDialog
          productId={adjust.row.id}
          productName={adjust.row.name}
          size={adjust.size}
          current={adjust.row.sizes.find(s => s.size === adjust.size)?.available ?? 0}
          onClose={() => setAdjust(null)}
          onDone={qty => {
            replaceSize(adjust.row.id, adjust.size, qty);
            query.reload();
          }}
        />
      )}
      {thresholdFor && (
        <ThresholdDialog
          row={thresholdFor}
          onClose={() => setThresholdFor(null)}
          onDone={() => {
            setThresholdFor(null);
            query.reload();
          }}
        />
      )}
      {bulkOpen && (
        <BulkAdjustDialog
          rows={rows.filter(r => selected.has(r.id))}
          onClose={() => setBulkOpen(false)}
          onDone={() => {
            setBulkOpen(false);
            setSelected(new Set());
            query.reload();
          }}
        />
      )}
    </>
  );
}

function ThresholdDialog({
  row,
  onClose,
  onDone,
}: {
  row: InventoryRow;
  onClose: () => void;
  onDone: () => void;
}) {
  const { run, pending } = useAction();
  const [size, setSize] = useState<string>('');
  const current = size ? row.sizes.find(s => s.size === size)?.threshold : row.sizes[0]?.threshold;
  const [value, setValue] = useState(String(current ?? 5));
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0 || n > 10000) {
      setError('Enter a whole number from 0 to 10,000.');
      return;
    }
    const changed = await run(() => catalog.setThreshold(row.id, size || null, n), {
      success: `Low-stock alert for ${row.name}${size ? ` (${size})` : ''} set to ${n}`,
      error: 'Threshold not saved',
    });
    if (changed !== undefined) onDone();
  };

  return (
    <ConfirmDialog
      open
      onClose={onClose}
      onConfirm={() => void submit()}
      pending={pending}
      tone="primary"
      title={`Low-stock alerts · ${row.name}`}
      confirmLabel="Save threshold"
      body="A size counts as low stock when its available quantity is at or below this number. Low-stock sizes appear on the dashboard and raise a notification."
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Apply to" htmlFor="threshold-size">
          <Select id="threshold-size" value={size} onChange={e => setSize(e.target.value)}>
            <option value="">All sizes</option>
            {row.sizes.map(s => (
              <option key={s.size} value={s.size}>
                {s.size} (now {s.threshold})
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Alert at or below" htmlFor="threshold-value" error={error} required>
          <Input
            id="threshold-value"
            type="number"
            min={0}
            max={10000}
            step={1}
            value={value}
            onChange={e => setValue(e.target.value)}
          />
        </Field>
      </div>
    </ConfirmDialog>
  );
}

function BulkAdjustDialog({
  rows,
  onClose,
  onDone,
}: {
  rows: InventoryRow[];
  onClose: () => void;
  onDone: () => void;
}) {
  const { run, pending } = useAction();
  const [mode, setMode] = useState<StockMode>('add');
  const [qty, setQty] = useState('');
  // The sizes the selected products actually have (letters, 30, 32 ...).
  const sizeOptions = useMemo(
    () => sortedSizes(rows.flatMap(r => r.sizes.map(s => s.size))),
    [rows],
  );
  const [sizes, setSizes] = useState<Set<string>>(() => new Set(sizeOptions));
  const [reason, setReason] = useState<string>('restock');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const n = Number(qty);
  const changes = rows.flatMap(r =>
    r.sizes
      .filter(s => sizes.has(s.size))
      .map(s => ({
        product_id: r.id,
        size: s.size,
        mode,
        quantity: n,
        current: s.available,
        name: r.name,
      })),
  );
  const short = mode === 'remove' ? changes.filter(c => c.current < n) : [];

  const submit = async () => {
    if (!Number.isInteger(n) || n < 0 || (mode !== 'set' && n === 0) || n > 100000) {
      setError(
        mode === 'set'
          ? 'Enter a whole number from 0 to 100,000.'
          : 'Enter a whole number from 1 to 100,000.',
      );
      return;
    }
    if (changes.length === 0) {
      setError('None of the selected products has the chosen sizes.');
      return;
    }
    if (short.length > 0) {
      setError(
        `${short.length} size${
          short.length === 1 ? ' has' : 's have'
        } less than ${n} in stock. Nothing was changed.`,
      );
      return;
    }
    setError(null);
    const done = await run(
      () =>
        catalog.bulkAdjust(
          changes.map(({ product_id, size, mode: m, quantity }) => ({
            product_id,
            size,
            mode: m,
            quantity,
          })),
          reason,
          note.trim() || null,
        ),
      {
        success: `${changes.length} stock record${changes.length === 1 ? '' : 's'} updated`,
        error: 'Stock not changed',
      },
    );
    if (done !== undefined) onDone();
  };

  return (
    <ConfirmDialog
      open
      onClose={onClose}
      onConfirm={() => void submit()}
      pending={pending}
      tone="primary"
      title={`Adjust stock for ${rows.length} product${rows.length === 1 ? '' : 's'}`}
      confirmLabel={
        changes.length
          ? `Apply to ${changes.length} size${changes.length === 1 ? '' : 's'}`
          : 'Apply'
      }
      body="All changes are applied together: if one cannot be made, none are. Each change is recorded in the movement history."
    >
      <div className="space-y-3">
        <SegmentedControl<StockMode>
          label="Change type"
          size="md"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'add', label: 'Add' },
            { value: 'remove', label: 'Remove' },
            { value: 'set', label: 'Set to' },
          ]}
        />
        <Field label="Quantity per size" htmlFor="bulk-qty" error={error} required>
          <Input
            id="bulk-qty"
            type="number"
            min={0}
            max={100000}
            step={1}
            inputMode="numeric"
            value={qty}
            onChange={e => setQty(e.target.value)}
          />
        </Field>
        <fieldset>
          <legend className="mb-1 text-xs font-medium text-admin-text">Sizes</legend>
          <div className="flex flex-wrap gap-3">
            {sizeOptions.map(s => (
              <Checkbox
                key={s}
                label={s}
                checked={sizes.has(s)}
                onChange={checked =>
                  setSizes(prev => {
                    const next = new Set(prev);
                    if (checked) next.add(s);
                    else next.delete(s);
                    return next;
                  })
                }
              />
            ))}
          </div>
        </fieldset>
        <Field label="Reason" htmlFor="bulk-reason" required>
          <Select id="bulk-reason" value={reason} onChange={e => setReason(e.target.value)}>
            {INVENTORY_REASONS.map(r => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Note (optional)" htmlFor="bulk-note">
          <Textarea
            id="bulk-note"
            rows={2}
            maxLength={300}
            value={note}
            onChange={e => setNote(e.target.value)}
          />
        </Field>
        {short.length > 0 && (
          <Notice tone="warn" title="Not enough stock">
            {short
              .slice(0, 4)
              .map(c => `${c.name} ${c.size} (${c.current})`)
              .join(', ')}
            {short.length > 4 ? ` and ${short.length - 4} more` : ''}.
          </Notice>
        )}
      </div>
    </ConfirmDialog>
  );
}

// ---------------------------------------------------------------------------
// Movement history (append-only ledger)
// ---------------------------------------------------------------------------

interface Movement {
  id: number;
  product_id: string;
  product_name: string | null;
  size: string;
  previous_quantity: number;
  new_quantity: number;
  delta: number;
  reason: string;
  note: string | null;
  order_id: string | null;
  actor_email: string | null;
  created_at: string;
}

const MOVEMENT_COLUMNS =
  'id, product_id, product_name, size, previous_quantity, new_quantity, delta, reason, note, order_id, actor_email, created_at';

function MovementHistory({
  product,
  set,
}: {
  product: string;
  set: (patch: Record<string, string>) => void;
}) {
  const { range } = useReportRange();
  const [params] = useSearchParams();
  const reason = params.get('reason') ?? '';
  const direction = params.get('direction') ?? '';
  const size = params.get('size') ?? '';
  const page = Math.max(1, Number(params.get('page') ?? '1') || 1);
  // Every size label in the catalog, for the filter (product_inventory is public).
  const sizeList = useAdminQuery(async () => {
    const res = await supabase.from('product_inventory').select('size');
    if (res.error) throw toAdminError(res.error);
    return sortedSizes((res.data ?? []).map(r => String(r.size)));
  }, []);
  const sizeOptions = sortedSizes([...(sizeList.data ?? STANDARD_SIZES), ...(size ? [size] : [])]);

  const build = (from: number, to: number) => {
    let q = supabase
      .from('inventory_movements')
      .select(MOVEMENT_COLUMNS, { count: 'exact' })
      .gte('created_at', range.current.from.toISOString())
      .lt('created_at', range.current.to.toISOString())
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to);
    if (product) q = q.eq('product_id', product);
    if (reason) q = q.eq('reason', reason);
    if (size) q = q.eq('size', size);
    if (direction === 'in') q = q.gt('delta', 0);
    if (direction === 'out') q = q.lt('delta', 0);
    return q;
  };

  const key = JSON.stringify({
    f: range.current.from.getTime(),
    t: range.current.to.getTime(),
    product,
    reason,
    size,
    direction,
    page,
  });
  const query = useAdminQuery(async () => {
    const res = await build((page - 1) * HISTORY_PAGE, page * HISTORY_PAGE - 1);
    if (res.error) throw toAdminError(res.error);
    return { rows: (res.data ?? []) as Movement[], total: res.count ?? 0 };
  }, [key]);

  const totals = useMemo(() => {
    const rows = query.data?.rows ?? [];
    return {
      in: rows.filter(r => r.delta > 0).reduce((s, r) => s + r.delta, 0),
      out: rows.filter(r => r.delta < 0).reduce((s, r) => s - r.delta, 0),
    };
  }, [query.data]);

  const exportSpec = async (): Promise<ExportSpec<Movement>> => {
    const all: Movement[] = [];
    for (let from = 0; from < 20000; from += 1000) {
      const res = await build(from, from + 999);
      if (res.error) throw toAdminError(res.error);
      all.push(...((res.data ?? []) as Movement[]));
      if ((res.data ?? []).length < 1000) break;
    }
    return {
      name: 'inventory-movements',
      title: 'Inventory movements',
      subtitle: [
        range.label,
        product && `product: ${product}`,
        reason && `reason: ${MOVEMENT_REASON_LABEL[reason] ?? reason}`,
        size && `size: ${size}`,
      ]
        .filter(Boolean)
        .join(' · '),
      rows: all,
      columns: [
        { key: 'created_at', label: 'Date', format: 'datetime' },
        { key: 'product_name', label: 'Product' },
        { key: 'product_id', label: 'Product ID' },
        { key: 'size', label: 'Size' },
        { key: 'previous_quantity', label: 'Before', format: 'number' },
        { key: 'delta', label: 'Change', format: 'number' },
        { key: 'new_quantity', label: 'After', format: 'number' },
        { key: 'reason', label: 'Reason', value: r => MOVEMENT_REASON_LABEL[r.reason] ?? r.reason },
        { key: 'note', label: 'Note' },
        { key: 'order_id', label: 'Order ID' },
        { key: 'actor_email', label: 'By' },
      ],
    };
  };

  const rows = query.data?.rows ?? [];

  return (
    <Card bodyClassName="p-0">
      <div className="flex flex-wrap items-end gap-3 border-b border-admin-border p-4">
        <Select
          aria-label="Reason"
          value={reason}
          onChange={e => set({ reason: e.target.value })}
          className="w-auto"
        >
          <option value="">All reasons</option>
          {Object.entries(MOVEMENT_REASON_LABEL).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
        <Select
          aria-label="Size"
          value={size}
          onChange={e => set({ size: e.target.value })}
          className="w-auto"
        >
          <option value="">All sizes</option>
          {sizeOptions.map(s => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </Select>
        <SegmentedControl
          label="Direction"
          value={direction}
          onChange={v => set({ direction: v })}
          options={[
            { value: '', label: 'All' },
            { value: 'in', label: 'Stock in' },
            { value: 'out', label: 'Stock out' },
          ]}
        />
        <div className="ml-auto flex items-center gap-3">
          {rows.length > 0 && (
            <span className="text-xs text-admin-muted">
              This page: <span className="text-admin-good">+{num(totals.in)}</span> /{' '}
              <span className="text-admin-bad">−{num(totals.out)}</span>
            </span>
          )}
          <ExportMenu
            report="inventory_movements"
            build={exportSpec}
            params={{ product, reason, size, direction, range: range.label }}
          />
        </div>
      </div>
      {query.error && !query.data ? (
        <div className="p-4">
          <ErrorState error={query.error} onRetry={query.reload} />
        </div>
      ) : query.loading && !query.data ? (
        <div className="p-4">
          <SkeletonRows rows={10} />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState
          title="No stock movements in this period"
          description={`Nothing matched ${range.label.toLowerCase()}. Try a longer period or remove filters.`}
          icon={<PackagePlus size={20} aria-hidden />}
          testId="movements-empty"
        />
      ) : (
        <Table testId="movements-table" minWidth={900}>
          <thead>
            <tr>
              <TH>Date</TH>
              <TH>Product</TH>
              <TH>Size</TH>
              <TH align="right">Change</TH>
              <TH align="right">Before → after</TH>
              <TH>Reason</TH>
              <TH>Note</TH>
              <TH>By</TH>
            </tr>
          </thead>
          <tbody>
            {rows.map(m => (
              <tr key={m.id} className="border-t border-admin-border/70">
                <TD className="whitespace-nowrap text-admin-muted">{dateTime(m.created_at)}</TD>
                <TD>
                  <Link
                    to={`/admin/products/${m.product_id}`}
                    className="text-admin-text hover:underline"
                  >
                    {m.product_name ?? m.product_id}
                  </Link>
                </TD>
                <TD>{m.size}</TD>
                <TD align="right">
                  <span
                    className={cx(
                      'nv-num inline-flex items-center gap-0.5 font-medium',
                      m.delta > 0
                        ? 'text-admin-good'
                        : m.delta < 0
                        ? 'text-admin-bad'
                        : 'text-admin-muted',
                    )}
                  >
                    {m.delta > 0 ? (
                      <ArrowUpRight size={13} aria-hidden />
                    ) : m.delta < 0 ? (
                      <ArrowDownRight size={13} aria-hidden />
                    ) : null}
                    {m.delta > 0 ? `+${m.delta}` : m.delta < 0 ? `−${Math.abs(m.delta)}` : '0'}
                  </span>
                </TD>
                <TD align="right" className="nv-num whitespace-nowrap text-admin-muted">
                  {m.previous_quantity} → {m.new_quantity}
                </TD>
                <TD>
                  <Badge
                    tone={
                      m.reason.startsWith('order_')
                        ? 'info'
                        : m.reason === 'damaged' || m.reason === 'lost'
                        ? 'warn'
                        : 'neutral'
                    }
                    icon={false}
                  >
                    {MOVEMENT_REASON_LABEL[m.reason] ?? m.reason}
                  </Badge>
                  {m.order_id && (
                    <Link
                      to={`/admin/orders/${m.order_id}`}
                      className="ml-2 text-xs text-admin-accent hover:underline"
                    >
                      Order
                    </Link>
                  )}
                </TD>
                <TD className="max-w-[220px] truncate text-admin-muted">
                  <span title={m.note ?? undefined}>{m.note ?? '—'}</span>
                </TD>
                <TD className="text-admin-muted">
                  {m.actor_email ?? (m.reason.startsWith('order_') ? 'Checkout' : 'System')}
                </TD>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {query.data && query.data.total > HISTORY_PAGE && (
        <div className="border-t border-admin-border p-3">
          <Pagination
            page={page}
            pageSize={HISTORY_PAGE}
            total={query.data.total}
            onPage={p => set({ page: p > 1 ? String(p) : '' })}
          />
        </div>
      )}
    </Card>
  );
}
