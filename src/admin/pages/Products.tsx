import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BarChart3, ChevronDown, Pencil, Plus, Search } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useToast } from '../../context/ToastContext';
import { useAccess } from '../lib/access';
import { CATEGORIES, catalog, type BulkProductAction, type ProductListRow } from '../lib/api';
import { useAction, useAdminQuery, useDebounced } from '../lib/hooks';
import { date, money, num } from '../lib/format';
import { unwrap } from '../lib/rpc';
import type { ExportSpec } from '../lib/export';
import { ExportMenu } from '../components/ExportMenu';
import {
  Badge,
  Button,
  buttonClass,
  Card,
  Checkbox,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  MenuItem,
  PageHeader,
  Pagination,
  Popover,
  Select,
  SkeletonRows,
  StatusBadge,
  TD,
  TH,
  Table,
  Tabs,
} from '../components/ui';

const PAGE_SIZE = 25;

const SORTS = [
  { value: 'created_desc', label: 'Newest' },
  { value: 'created_asc', label: 'Oldest' },
  { value: 'name_asc', label: 'Name A–Z' },
  { value: 'price_desc', label: 'Price: high to low' },
  { value: 'price_asc', label: 'Price: low to high' },
  { value: 'stock_asc', label: 'Stock: lowest first' },
  { value: 'sold_desc', label: 'Best selling' },
  { value: 'revenue_desc', label: 'Highest revenue' },
];

type BulkKind =
  | { action: 'set_status'; status: 'active' | 'draft' | 'archived' }
  | { action: 'set_featured'; value: boolean }
  | { action: 'set_category' }
  | { action: 'set_collection' }
  | { action: 'add_tag' }
  | { action: 'remove_tag' }
  | { action: 'adjust_price_percent' }
  | { action: 'delete' };

export default function Products() {
  const { can } = useAccess();
  const canWrite = can('products.write');
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const category = params.get('category') ?? '';
  const stock = (params.get('stock') ?? '') as '' | 'out' | 'low' | 'in';
  const sort = params.get('sort') ?? 'created_desc';
  const page = Math.max(1, Number(params.get('page') ?? '1') || 1);
  const [search, setSearch] = useState(params.get('q') ?? '');
  const q = useDebounced(search.trim(), 300);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<BulkKind | null>(null);

  const set = (patch: Record<string, string | number>) =>
    setParams(
      prev => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(patch)) {
          if (v === '' || (v === 1 && k === 'page')) next.delete(k);
          else next.set(k, String(v));
        }
        if (!('page' in patch)) next.delete('page');
        return next;
      },
      { replace: true },
    );

  useEffect(() => {
    if ((params.get('q') ?? '') !== q) set({ q });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const key = JSON.stringify({ q, status, category, stock, sort, page });
  const list = useAdminQuery(
    () =>
      catalog.list({
        search: q,
        category,
        status,
        stock,
        sort,
        limit: PAGE_SIZE,
        offset: (page - 1) * PAGE_SIZE,
      }),
    [key],
  );
  useEffect(() => setSelected(new Set()), [key]);

  const rows = list.data?.rows ?? [];
  const allChecked = rows.length > 0 && rows.every(r => selected.has(r.id));
  const someChecked = rows.some(r => selected.has(r.id));

  const exportSpec = async (): Promise<ExportSpec<ProductListRow>> => {
    const all: ProductListRow[] = [];
    for (let offset = 0; offset < 5000; offset += 200) {
      const res = await catalog.list({
        search: q,
        category,
        status,
        stock,
        sort,
        limit: 200,
        offset,
      });
      all.push(...res.rows);
      if (res.rows.length < 200) break;
    }
    return {
      name: 'products',
      title: 'Products',
      subtitle:
        [
          status && `status: ${status}`,
          category && `category: ${category}`,
          stock && `stock: ${stock}`,
          q && `search: "${q}"`,
        ]
          .filter(Boolean)
          .join(' · ') || 'All products',
      rows: all,
      columns: [
        { key: 'name', label: 'Product' },
        { key: 'sku', label: 'SKU' },
        { key: 'category', label: 'Category' },
        { key: 'status', label: 'Status' },
        { key: 'price', label: 'Price', format: 'money' },
        { key: 'compare_at_price', label: 'Compare-at', format: 'money' },
        { key: 'stock', label: 'Stock', format: 'number' },
        { key: 'units_sold', label: 'Units sold (all time)', format: 'number' },
        { key: 'revenue', label: 'Revenue (all time)', format: 'money' },
        { key: 'tags', label: 'Tags', value: r => r.tags.join(', ') },
        { key: 'created_at', label: 'Created', format: 'date' },
      ],
    };
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Products"
        description="Catalog, drafts and publishing. Stock changes go through Inventory so every change is recorded."
        actions={
          <>
            <ExportMenu
              report="products"
              build={exportSpec}
              params={{ q, status, category, stock }}
            />
            {canWrite && (
              <Link
                to="/admin/products/new"
                data-testid="new-product-link"
                className={buttonClass('primary')}
              >
                <Plus size={15} aria-hidden /> New product
              </Link>
            )}
          </>
        }
      />

      <Tabs
        label="Product status"
        value={status}
        onChange={v => set({ status: v })}
        tabs={[
          { value: '', label: 'All' },
          { value: 'active', label: 'Active' },
          { value: 'draft', label: 'Drafts' },
          { value: 'archived', label: 'Archived' },
        ]}
      />

      <Card bodyClassName="p-3 sm:p-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
          <div className="relative md:col-span-2">
            <Search
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-admin-faint"
              aria-hidden
            />
            <Input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Name, SKU, tag or handle"
              aria-label="Search products"
              className="pl-9"
              data-testid="products-search-input"
            />
          </div>
          <Select
            aria-label="Category"
            value={category}
            onChange={e => set({ category: e.target.value })}
          >
            <option value="">All categories</option>
            {CATEGORIES.map(c => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
          <div className="grid grid-cols-2 gap-3">
            <Select aria-label="Stock" value={stock} onChange={e => set({ stock: e.target.value })}>
              <option value="">Any stock</option>
              <option value="in">In stock</option>
              <option value="low">Low stock</option>
              <option value="out">Sold out</option>
            </Select>
            <Select
              aria-label="Sort products"
              value={sort}
              onChange={e => set({ sort: e.target.value })}
            >
              {SORTS.map(s => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </Select>
          </div>
        </div>
      </Card>

      {canWrite && selected.size > 0 && (
        <div
          className="sticky top-16 z-20 flex flex-wrap items-center gap-2 rounded-xl border border-admin-accent/30 bg-admin-surface px-3 py-2 shadow-lg"
          role="region"
          aria-label="Bulk actions"
        >
          <span className="text-sm font-medium text-admin-text">{selected.size} selected</span>
          <Button size="sm" onClick={() => setBulk({ action: 'set_status', status: 'active' })}>
            Publish
          </Button>
          <Button size="sm" onClick={() => setBulk({ action: 'set_status', status: 'draft' })}>
            Move to draft
          </Button>
          <Button size="sm" onClick={() => setBulk({ action: 'set_status', status: 'archived' })}>
            Archive
          </Button>
          <Popover
            label="More bulk actions"
            align="left"
            width="w-56"
            trigger={({ toggle }) => (
              <Button size="sm" onClick={toggle} icon={<ChevronDown size={14} />}>
                More
              </Button>
            )}
          >
            {close => (
              <div>
                <MenuItem
                  onClick={() => {
                    close();
                    setBulk({ action: 'set_featured', value: true });
                  }}
                >
                  Feature on homepage
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    close();
                    setBulk({ action: 'set_featured', value: false });
                  }}
                >
                  Remove from featured
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    close();
                    setBulk({ action: 'set_category' });
                  }}
                >
                  Change category
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    close();
                    setBulk({ action: 'set_collection' });
                  }}
                >
                  Set collection
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    close();
                    setBulk({ action: 'add_tag' });
                  }}
                >
                  Add tag
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    close();
                    setBulk({ action: 'remove_tag' });
                  }}
                >
                  Remove tag
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    close();
                    setBulk({ action: 'adjust_price_percent' });
                  }}
                >
                  Adjust prices by %
                </MenuItem>
                <MenuItem
                  danger
                  onClick={() => {
                    close();
                    setBulk({ action: 'delete' });
                  }}
                >
                  Delete
                </MenuItem>
              </div>
            )}
          </Popover>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setSelected(new Set())}
            className="ml-auto"
          >
            Clear selection
          </Button>
        </div>
      )}

      <Card bodyClassName="p-0 sm:p-0">
        {list.loading && !list.data ? (
          <div className="p-4">
            <SkeletonRows rows={8} />
          </div>
        ) : list.error && !list.data ? (
          <ErrorState error={list.error} onRetry={list.reload} />
        ) : rows.length === 0 ? (
          <EmptyState
            testId="products-empty"
            title={
              q || status || category || stock
                ? 'No products match these filters'
                : 'No products yet'
            }
            action={
              canWrite && !q ? (
                <Link
                  to="/admin/products/new"
                  className="text-sm font-medium text-admin-accent hover:underline"
                >
                  Add your first product
                </Link>
              ) : undefined
            }
          />
        ) : (
          <>
            <Table testId="products-table" minWidth={1100}>
              <thead>
                <tr>
                  {canWrite && (
                    <TH className="w-10">
                      <Checkbox
                        label="Select all on this page"
                        checked={allChecked}
                        indeterminate={!allChecked && someChecked}
                        onChange={v => setSelected(v ? new Set(rows.map(r => r.id)) : new Set())}
                      />
                    </TH>
                  )}
                  <TH>Product</TH>
                  <TH>Status</TH>
                  <TH>Category</TH>
                  <TH align="right">Price</TH>
                  <TH align="right">Stock</TH>
                  <TH>Availability</TH>
                  <TH align="right">Sold</TH>
                  <TH align="right">Revenue</TH>
                  <TH>Created</TH>
                  <TH align="right">
                    <span className="sr-only">Actions</span>
                  </TH>
                </tr>
              </thead>
              <tbody>
                {rows.map(p => (
                  <tr key={p.id} className="hover:bg-admin-subtle/60">
                    {canWrite && (
                      <TD>
                        <Checkbox
                          label={`Select ${p.name}`}
                          checked={selected.has(p.id)}
                          onChange={v =>
                            setSelected(prev => {
                              const next = new Set(prev);
                              if (v) next.add(p.id);
                              else next.delete(p.id);
                              return next;
                            })
                          }
                        />
                      </TD>
                    )}
                    <TD>
                      <div className="flex items-center gap-3">
                        {p.image ? (
                          <img
                            src={p.image}
                            alt=""
                            className="h-12 w-10 shrink-0 rounded object-cover"
                            loading="lazy"
                          />
                        ) : (
                          <div className="h-12 w-10 shrink-0 rounded bg-admin-subtle" aria-hidden />
                        )}
                        <div className="min-w-0">
                          <Link
                            to={`/admin/products/${encodeURIComponent(p.id)}`}
                            className="block max-w-[260px] truncate font-medium hover:underline"
                          >
                            {p.name}
                          </Link>
                          <div className="flex flex-wrap items-center gap-1 text-xs text-admin-faint">
                            <span className="font-mono" title="Product ID">
                              {p.id}
                            </span>
                            <span aria-hidden>·</span>
                            <span>{p.sku ?? 'No SKU'}</span>
                            {p.is_featured && (
                              <Badge tone="info" icon={false}>
                                Featured
                              </Badge>
                            )}
                          </div>
                        </div>
                      </div>
                    </TD>
                    <TD>
                      <StatusBadge status={p.status} />
                    </TD>
                    <TD className="text-admin-muted">{p.category}</TD>
                    <TD align="right">
                      {money(p.price)}
                      {p.compare_at_price && p.compare_at_price > p.price ? (
                        <div className="text-xs text-admin-faint">
                          <span className="line-through">{money(p.compare_at_price)}</span>{' '}
                          <span className="text-admin-good">
                            −{Math.round((1 - p.price / p.compare_at_price) * 100)}%
                          </span>
                        </div>
                      ) : null}
                    </TD>
                    <TD align="right">{num(p.stock)}</TD>
                    <TD>
                      {p.sizes === 0 ? (
                        <Badge tone="neutral" icon={false}>
                          No sizes
                        </Badge>
                      ) : p.stock === 0 ? (
                        <Badge tone="bad">Sold out</Badge>
                      ) : p.out_sizes > 0 ? (
                        <Badge tone="warn">
                          {p.out_sizes} size{p.out_sizes === 1 ? '' : 's'} sold out
                        </Badge>
                      ) : p.low_sizes > 0 ? (
                        <Badge tone="warn">
                          {p.low_sizes} size{p.low_sizes === 1 ? '' : 's'} low
                        </Badge>
                      ) : (
                        <Badge tone="good">In stock</Badge>
                      )}
                    </TD>
                    <TD align="right">{num(p.units_sold)}</TD>
                    <TD align="right">{p.revenue === null ? '—' : money(p.revenue)}</TD>
                    <TD className="whitespace-nowrap text-admin-muted">{date(p.created_at)}</TD>
                    <TD align="right">
                      <div className="flex justify-end gap-1">
                        <Link
                          to={`/admin/products/${encodeURIComponent(p.id)}/analytics`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-admin-muted hover:bg-admin-subtle hover:text-admin-text"
                          aria-label={`Analytics for ${p.name}`}
                          title="Analytics"
                        >
                          <BarChart3 size={15} />
                        </Link>
                        <Link
                          to={`/admin/products/${encodeURIComponent(p.id)}`}
                          className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium text-admin-accent hover:bg-admin-subtle"
                        >
                          <Pencil size={13} aria-hidden /> {canWrite ? 'Edit' : 'View'}
                        </Link>
                      </div>
                    </TD>
                  </tr>
                ))}
              </tbody>
            </Table>
            <div className="px-4 pb-3">
              <Pagination
                page={page}
                pageSize={PAGE_SIZE}
                total={list.data?.total ?? 0}
                onPage={p => set({ page: p })}
              />
            </div>
          </>
        )}
      </Card>

      {bulk && (
        <BulkDialog
          kind={bulk}
          ids={[...selected]}
          names={rows.filter(r => selected.has(r.id)).map(r => r.name)}
          onClose={() => setBulk(null)}
          onDone={() => {
            setBulk(null);
            setSelected(new Set());
            list.reload();
          }}
        />
      )}
    </div>
  );
}

function BulkDialog({
  kind,
  ids,
  names,
  onClose,
  onDone,
}: {
  kind: BulkKind;
  ids: string[];
  names: string[];
  onClose: () => void;
  onDone: () => void;
}) {
  const { run, pending } = useAction();
  const { showToast } = useToast();
  const [category, setCategory] = useState<string>(CATEGORIES[0]);
  const [collection, setCollection] = useState('');
  const [tag, setTag] = useState('');
  const [percent, setPercent] = useState('');
  const [error, setError] = useState<string | null>(null);
  const collections = useAdminQuery(
    async () =>
      unwrap(await supabase.from('collections').select('id, name').order('name')) as {
        id: string;
        name: string;
      }[],
    [],
    { enabled: kind.action === 'set_collection' },
  );

  const n = ids.length;
  const plural = `${n} product${n === 1 ? '' : 's'}`;
  const preview =
    names.slice(0, 5).join(', ') + (names.length > 5 ? ` and ${names.length - 5} more` : '');

  const { title, body, confirmLabel, danger } = useMemo(() => {
    switch (kind.action) {
      case 'set_status':
        return kind.status === 'active'
          ? {
              title: `Publish ${plural}?`,
              body: 'Published products appear on the storefront. Products missing a description, a color image or a size are refused and nothing changes.',
              confirmLabel: 'Publish',
              danger: false,
            }
          : kind.status === 'draft'
          ? {
              title: `Move ${plural} to draft?`,
              body: 'Drafts are hidden from the storefront.',
              confirmLabel: 'Move to draft',
              danger: false,
            }
          : {
              title: `Archive ${plural}?`,
              body: 'Archived products are hidden from the storefront and the default lists. Order history is kept and you can restore them later.',
              confirmLabel: 'Archive',
              danger: true,
            };
      case 'set_featured':
        return {
          title: kind.value ? `Feature ${plural}?` : `Remove ${plural} from featured?`,
          body: 'Featured products show in the homepage featured section.',
          confirmLabel: 'Apply',
          danger: false,
        };
      case 'set_category':
        return {
          title: `Change category of ${plural}`,
          body: 'Category drives storefront filters and category reports.',
          confirmLabel: 'Change category',
          danger: false,
        };
      case 'set_collection':
        return {
          title: `Set collection for ${plural}`,
          body: 'Choose “No collection” to remove them from their collection.',
          confirmLabel: 'Set collection',
          danger: false,
        };
      case 'add_tag':
        return {
          title: `Add a tag to ${plural}`,
          body: 'Tags help search and merchandising.',
          confirmLabel: 'Add tag',
          danger: false,
        };
      case 'remove_tag':
        return {
          title: `Remove a tag from ${plural}`,
          body: 'Only products that have the tag change.',
          confirmLabel: 'Remove tag',
          danger: false,
        };
      case 'adjust_price_percent':
        return {
          title: `Adjust prices of ${plural}`,
          body: 'Prices are rounded to whole pounds. Compare-at prices that would no longer be above the new price are cleared. Every change is recorded in the audit log.',
          confirmLabel: 'Update prices',
          danger: true,
        };
      case 'delete':
        return {
          title: `Delete ${plural}?`,
          body: 'Products that were never ordered are deleted permanently. Products with orders are archived instead, so order history and reports stay intact.',
          confirmLabel: 'Delete',
          danger: true,
        };
    }
  }, [kind, plural]);

  const submit = async () => {
    let action: BulkProductAction | null = null;
    let value: Record<string, unknown> = {};
    switch (kind.action) {
      case 'set_status':
        action = 'set_status';
        value = { status: kind.status };
        break;
      case 'set_featured':
        action = 'set_featured';
        value = { value: kind.value };
        break;
      case 'set_category':
        action = 'set_category';
        value = { category };
        break;
      case 'set_collection':
        action = 'set_collection';
        value = { collection_id: collection || null };
        break;
      case 'add_tag':
      case 'remove_tag':
        if (!tag.trim() || tag.trim().length > 40)
          return setError('Enter a tag of up to 40 characters.');
        action = kind.action;
        value = { tag: tag.trim() };
        break;
      case 'adjust_price_percent': {
        const pctValue = Number(percent);
        if (!Number.isFinite(pctValue) || pctValue === 0 || pctValue < -90 || pctValue > 500)
          return setError('Enter a percentage between −90 and 500 (not 0).');
        action = 'adjust_price_percent';
        value = { percent: pctValue };
        break;
      }
      case 'delete': {
        const res = await run(() => catalog.remove(ids), { error: 'Delete failed' });
        if (res) {
          const parts = [
            res.deleted ? `${res.deleted} deleted` : '',
            res.archived ? `${res.archived} archived (they have orders)` : '',
          ].filter(Boolean);
          showToast(parts.join(' · ') || 'Nothing changed', 'success', 6000);
          onDone();
        }
        return;
      }
    }
    setError(null);
    if (!action) return;
    const changed = await run(() => catalog.bulk(ids, action!, value), {
      success: 'Products updated',
      error: 'Bulk update failed',
    });
    if (changed !== undefined) onDone();
  };

  return (
    <ConfirmDialog
      open
      onClose={onClose}
      onConfirm={submit}
      pending={pending}
      tone={danger ? 'danger' : 'primary'}
      title={title}
      confirmLabel={confirmLabel}
      confirmText={kind.action === 'delete' && n > 1 ? 'DELETE' : undefined}
      body={
        <>
          <p>{body}</p>
          <p className="mt-2 text-xs text-admin-faint">{preview}</p>
        </>
      }
    >
      {kind.action === 'set_category' && (
        <Field label="Category" htmlFor="bulk-category">
          <Select id="bulk-category" value={category} onChange={e => setCategory(e.target.value)}>
            {CATEGORIES.map(c => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Field>
      )}
      {kind.action === 'set_collection' && (
        <Field label="Collection" htmlFor="bulk-collection">
          <Select
            id="bulk-collection"
            value={collection}
            onChange={e => setCollection(e.target.value)}
          >
            <option value="">No collection</option>
            {(collections.data ?? []).map(c => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
      )}
      {(kind.action === 'add_tag' || kind.action === 'remove_tag') && (
        <Field label="Tag" htmlFor="bulk-tag" error={error}>
          <Input id="bulk-tag" value={tag} onChange={e => setTag(e.target.value)} maxLength={40} />
        </Field>
      )}
      {kind.action === 'adjust_price_percent' && (
        <Field
          label="Change (%)"
          htmlFor="bulk-percent"
          error={error}
          hint="e.g. −20 for a 20% reduction, 10 for a 10% increase"
        >
          <Input
            id="bulk-percent"
            type="number"
            step="1"
            value={percent}
            onChange={e => setPercent(e.target.value)}
          />
        </Field>
      )}
    </ConfirmDialog>
  );
}
