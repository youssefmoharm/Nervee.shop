import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAccess } from '../lib/access';
import {
  customers as api,
  type CustomerRow,
  type SegmentRules,
  type SegmentSummary,
} from '../lib/api';
import { useAction, useAdminQuery, useDebounced } from '../lib/hooks';
import { date, money, num, titleCase } from '../lib/format';
import { toAdminError } from '../lib/rpc';
import type { ExportSpec } from '../lib/export';
import { ExportMenu } from '../components/ExportMenu';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  IconButton,
  Input,
  PageHeader,
  Pagination,
  Select,
  SkeletonRows,
  TD,
  TH,
  Table,
  Textarea,
  type Tone,
} from '../components/ui';

const PAGE_SIZE = 25;
const LIFECYCLE: Record<CustomerRow['lifecycle'], { label: string; tone: Tone }> = {
  no_orders: { label: 'No orders', tone: 'neutral' },
  new: { label: 'New', tone: 'info' },
  active: { label: 'Active', tone: 'good' },
  inactive: { label: 'Inactive', tone: 'warn' },
};

export default function Customers() {
  const { can } = useAccess();
  const canWrite = can('customers.write');
  const [params, setParams] = useSearchParams();
  const segment = params.get('segment') ?? '';
  const sort = params.get('sort') ?? 'last_order_desc';
  const page = Math.max(1, Number(params.get('page') ?? '1') || 1);
  const [search, setSearch] = useState(params.get('q') ?? '');
  const q = useDebounced(search.trim(), 300);
  const [editSegment, setEditSegment] = useState<Partial<SegmentSummary> | null>(null);
  const [deleteSegment, setDeleteSegment] = useState<SegmentSummary | null>(null);
  const { run, pending } = useAction();

  const set = (patch: Record<string, string>) =>
    setParams(
      prev => {
        const n = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(patch)) {
          if (v) n.set(k, v);
          else n.delete(k);
        }
        if (!('page' in patch)) n.delete('page');
        return n;
      },
      { replace: true },
    );
  useEffect(() => {
    if ((params.get('q') ?? '') !== q) set({ q });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const segments = useAdminQuery(() => api.segments(), []);
  const key = JSON.stringify({ q, segment, sort, page });
  const list = useAdminQuery(
    () => api.list({ search: q, segment, sort, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }),
    [key],
  );
  const rows = list.data?.rows ?? [];

  const exportSpec = async (): Promise<ExportSpec<CustomerRow>> => {
    const all: CustomerRow[] = [];
    for (let offset = 0; offset < 50000; offset += 200) {
      const res = await api.list({ search: q, segment, sort, limit: 200, offset });
      all.push(...res.rows);
      if (res.rows.length < 200) break;
    }
    const seg = segments.data?.find(s => s.id === segment);
    return {
      name: 'customers',
      title: 'Customers',
      subtitle:
        [seg && `segment: ${seg.name}`, q && `search: "${q}"`].filter(Boolean).join(' · ') ||
        'All customers',
      rows: all,
      columns: [
        { key: 'name', label: 'Name' },
        { key: 'email', label: 'Email' },
        { key: 'phone', label: 'Phone' },
        { key: 'governorate', label: 'Governorate' },
        { key: 'orders', label: 'Orders', format: 'number' },
        { key: 'total_spent', label: 'Total spent', format: 'money' },
        { key: 'aov', label: 'Average order', format: 'money' },
        { key: 'first_order_at', label: 'First order', format: 'date' },
        { key: 'last_order_at', label: 'Last order', format: 'date' },
        { key: 'lifecycle', label: 'Lifecycle', value: r => LIFECYCLE[r.lifecycle]?.label },
      ],
    };
  };

  const removeSegment = async () => {
    if (!deleteSegment) return;
    const ok = await run(
      async () => {
        const res = await supabase.from('customer_segments').delete().eq('id', deleteSegment.id);
        if (res.error) throw toAdminError(res.error);
        return true;
      },
      { success: 'Segment deleted', error: 'Segment not deleted' },
    );
    setDeleteSegment(null);
    if (ok) {
      if (segment === deleteSegment.id) set({ segment: '' });
      segments.reload();
    }
  };

  return (
    <div data-testid="customers-page">
      <PageHeader
        title="Customers"
        description="Everyone who has ordered or registered. Customers are matched by email, so guest and account orders count together."
        actions={
          <ExportMenu report="customers" build={exportSpec} params={{ segment, search: q }} />
        }
      />
      <div className="grid gap-4 xl:grid-cols-4">
        <Card
          title="Segments"
          className="xl:col-span-1"
          actions={
            canWrite && (
              <IconButton
                label="New segment"
                onClick={() => setEditSegment({ name: '', description: '', rules: {} })}
              >
                <Plus size={16} />
              </IconButton>
            )
          }
        >
          {segments.error ? (
            <ErrorState error={segments.error} onRetry={segments.reload} />
          ) : !segments.data ? (
            <SkeletonRows rows={5} />
          ) : (
            <ul className="space-y-1" data-testid="segment-list">
              <li>
                <button
                  type="button"
                  onClick={() => set({ segment: '' })}
                  className={`w-full rounded-lg px-2.5 py-2 text-left text-sm ${
                    !segment
                      ? 'bg-admin-subtle font-medium text-admin-text'
                      : 'text-admin-muted hover:bg-admin-subtle/60'
                  }`}
                >
                  All customers
                </button>
              </li>
              {segments.data.map(s => (
                <li key={s.id} className="group flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => set({ segment: s.id })}
                    aria-current={segment === s.id ? 'true' : undefined}
                    className={`min-w-0 flex-1 rounded-lg px-2.5 py-2 text-left text-sm ${
                      segment === s.id
                        ? 'bg-admin-subtle font-medium text-admin-text'
                        : 'text-admin-muted hover:bg-admin-subtle/60'
                    }`}
                    title={s.description}
                  >
                    <span className="flex justify-between gap-2">
                      <span className="truncate">{s.name}</span>
                      <span className="nv-num shrink-0 text-xs">{num(s.customers)}</span>
                    </span>
                  </button>
                  {canWrite && !s.is_system && (
                    <span className="flex opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                      <IconButton
                        label={`Edit ${s.name}`}
                        onClick={() => setEditSegment(s)}
                        className="h-8 w-8"
                      >
                        <Pencil size={13} />
                      </IconButton>
                      <IconButton
                        label={`Delete ${s.name}`}
                        onClick={() => setDeleteSegment(s)}
                        className="h-8 w-8 hover:text-admin-bad"
                      >
                        <Trash2 size={13} />
                      </IconButton>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="xl:col-span-3" bodyClassName="p-0">
          <div className="flex flex-wrap items-end gap-3 border-b border-admin-border p-4">
            <div className="relative min-w-[200px] flex-1">
              <Search
                size={15}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-admin-faint"
                aria-hidden
              />
              <Input
                aria-label="Search customers"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search name, email or phone"
                className="pl-9"
                data-testid="customers-search-input"
              />
            </div>
            <Select
              aria-label="Sort customers"
              value={sort}
              onChange={e => set({ sort: e.target.value })}
              className="w-auto"
            >
              <option value="last_order_desc">Recent order</option>
              <option value="spent_desc">Highest spend</option>
              <option value="orders_desc">Most orders</option>
              <option value="registered_desc">Newest account</option>
              <option value="name_asc">Name A–Z</option>
            </Select>
          </div>
          {list.error && !list.data ? (
            <div className="p-4">
              <ErrorState error={list.error} onRetry={list.reload} />
            </div>
          ) : list.loading && !list.data ? (
            <div className="p-4">
              <SkeletonRows rows={8} />
            </div>
          ) : rows.length === 0 ? (
            <EmptyState
              title={q || segment ? 'No customers match' : 'No customers yet'}
              testId="customers-empty"
            />
          ) : (
            <Table testId="customers-table" minWidth={760}>
              <thead>
                <tr>
                  <TH>Customer</TH>
                  <TH>Location</TH>
                  <TH align="right">Orders</TH>
                  <TH align="right">Total spent</TH>
                  <TH>Last order</TH>
                  <TH>Status</TH>
                </tr>
              </thead>
              <tbody>
                {rows.map(c => (
                  <tr
                    key={c.email_key}
                    className="border-t border-admin-border/70 hover:bg-admin-subtle/40"
                  >
                    <TD>
                      <Link
                        to={`/admin/customers/${encodeURIComponent(c.email_key)}`}
                        className="font-medium text-admin-text hover:underline"
                      >
                        {c.name || 'Unnamed customer'}
                      </Link>
                      <div className="text-xs text-admin-muted">
                        {c.email}
                        {c.customer_id && (
                          <Badge tone="neutral" icon={false} className="ml-2">
                            Account
                          </Badge>
                        )}
                      </div>
                    </TD>
                    <TD className="text-admin-muted">
                      {[c.city, c.governorate].filter(Boolean).join(', ') || '—'}
                    </TD>
                    <TD align="right" className="nv-num">
                      {num(c.orders)}
                      {c.cancelled_orders > 0 && (
                        <div className="text-[11px] text-admin-faint">
                          {c.cancelled_orders} cancelled
                        </div>
                      )}
                    </TD>
                    <TD align="right" className="nv-num">
                      {money(c.total_spent)}
                    </TD>
                    <TD className="text-admin-muted">{date(c.last_order_at)}</TD>
                    <TD>
                      <Badge tone={LIFECYCLE[c.lifecycle]?.tone ?? 'neutral'} icon={false}>
                        {LIFECYCLE[c.lifecycle]?.label ?? titleCase(c.lifecycle)}
                      </Badge>
                    </TD>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          {list.data && list.data.total > PAGE_SIZE && (
            <div className="border-t border-admin-border p-3">
              <Pagination
                page={page}
                pageSize={PAGE_SIZE}
                total={list.data.total}
                onPage={p => set({ page: p > 1 ? String(p) : '' })}
              />
            </div>
          )}
        </Card>
      </div>

      {editSegment && (
        <SegmentDialog
          initial={editSegment}
          onClose={() => setEditSegment(null)}
          onSaved={() => {
            setEditSegment(null);
            segments.reload();
            list.reload();
          }}
        />
      )}
      <ConfirmDialog
        open={!!deleteSegment}
        onClose={() => setDeleteSegment(null)}
        onConfirm={() => void removeSegment()}
        pending={pending}
        title={`Delete segment "${deleteSegment?.name ?? ''}"?`}
        confirmLabel="Delete segment"
        body="Only the saved filter is deleted. Customers and orders are not affected."
      />
    </div>
  );
}

const RULE_FIELDS: {
  key: keyof SegmentRules;
  label: string;
  type: 'number' | 'boolean' | 'text';
  hint?: string;
}[] = [
  { key: 'min_orders', label: 'At least N orders', type: 'number' },
  { key: 'max_orders', label: 'At most N orders', type: 'number' },
  { key: 'min_spent', label: 'Spent at least (EGP)', type: 'number' },
  { key: 'max_spent', label: 'Spent at most (EGP)', type: 'number' },
  { key: 'first_order_within_days', label: 'First order in the last N days', type: 'number' },
  { key: 'last_order_within_days', label: 'Ordered in the last N days', type: 'number' },
  { key: 'no_order_within_days', label: 'No order in the last N days', type: 'number' },
  { key: 'has_cancelled_orders', label: 'Has cancelled orders', type: 'boolean' },
  { key: 'registered', label: 'Has an account', type: 'boolean' },
  { key: 'governorate', label: 'Governorate', type: 'text' },
];

function SegmentDialog({
  initial,
  onClose,
  onSaved,
}: {
  initial: Partial<SegmentSummary>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { run, pending } = useAction();
  const [name, setName] = useState(initial.name ?? '');
  const [description, setDescription] = useState(initial.description ?? '');
  const [rules, setRules] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(initial.rules ?? {}).map(([k, v]) => [k, String(v)])),
  );
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    if (name.trim().length < 2) return setError('Name the segment (2–60 characters).');
    const out: Record<string, unknown> = {};
    for (const f of RULE_FIELDS) {
      const v = (rules[f.key] ?? '').trim();
      if (!v) continue;
      if (f.type === 'number') {
        const n = Number(v);
        if (!Number.isInteger(n) || n < 0) return setError(`"${f.label}" must be a whole number.`);
        out[f.key] = n;
      } else if (f.type === 'boolean') out[f.key] = v === 'true';
      else out[f.key] = v;
    }
    if (Object.keys(out).length === 0) return setError('Add at least one rule.');
    setError(null);
    const row = { name: name.trim(), description: description.trim(), rules: out };
    const ok = await run(
      async () => {
        const res = initial.id
          ? await supabase
              .from('customer_segments')
              .update({ ...row, updated_at: new Date().toISOString() })
              .eq('id', initial.id)
          : await supabase.from('customer_segments').insert(row);
        if (res.error) throw toAdminError(res.error);
        return true;
      },
      { success: 'Segment saved', error: 'Segment not saved' },
    );
    if (ok) onSaved();
  };

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={initial.id ? 'Edit segment' : 'New segment'}
      description="Customers matching every rule are in the segment. Membership updates automatically as orders come in."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={pending} onClick={() => void save()}>
            Save segment
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Name" htmlFor="seg-name" required error={error}>
          <Input
            id="seg-name"
            maxLength={60}
            value={name}
            onChange={e => setName(e.target.value)}
          />
        </Field>
        <Field label="Description" htmlFor="seg-desc">
          <Textarea
            id="seg-desc"
            rows={2}
            maxLength={300}
            value={description}
            onChange={e => setDescription(e.target.value)}
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          {RULE_FIELDS.map(f => (
            <Field key={f.key} label={f.label} htmlFor={`rule-${f.key}`}>
              {f.type === 'boolean' ? (
                <Select
                  id={`rule-${f.key}`}
                  value={rules[f.key] ?? ''}
                  onChange={e => setRules(r => ({ ...r, [f.key]: e.target.value }))}
                >
                  <option value="">Any</option>
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </Select>
              ) : (
                <Input
                  id={`rule-${f.key}`}
                  type={f.type === 'number' ? 'number' : 'text'}
                  min={0}
                  value={rules[f.key] ?? ''}
                  onChange={e => setRules(r => ({ ...r, [f.key]: e.target.value }))}
                />
              )}
            </Field>
          ))}
        </div>
      </div>
    </Dialog>
  );
}
