import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Ban,
  CheckCircle2,
  CircleDollarSign,
  Clock,
  CreditCard,
  ExternalLink,
  PackageCheck,
  Printer,
  ReceiptText,
  RotateCcw,
  Truck,
  XCircle,
} from 'lucide-react';
import { useAccess } from '../lib/access';
import {
  REFUND_METHODS,
  orders as ordersApi,
  type OrderDetail as Detail,
  type OrderStatus,
} from '../lib/api';
import { useAction, useAdminQuery } from '../lib/hooks';
import { dateTime, money, pct, titleCase } from '../lib/format';
import { escapeHtml, printHtml, type ExportSpec } from '../lib/export';
import { ExportMenu } from '../components/ExportMenu';
import { NotesPanel } from '../components/NotesPanel';
import { STATUS_ACTION, useOrderStatusChange } from '../components/OrderStatusControl';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Notice,
  PageHeader,
  Select,
  SkeletonRows,
  StatusBadge,
  TD,
  TH,
  Table,
  Textarea,
} from '../components/ui';

type Refund = Detail['refunds'][number];

export default function OrderDetail() {
  const { id = '' } = useParams();
  const { hash } = useLocation();
  const detail = useAdminQuery(() => ordersApi.detail(id), [id]);

  useEffect(() => {
    if (hash && detail.data)
      document
        .getElementById(hash.slice(1))
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [hash, detail.data]);

  if (detail.loading && !detail.data) return <SkeletonRows rows={10} />;
  if (detail.error && !detail.data)
    return <ErrorState error={detail.error} onRetry={detail.reload} />;
  if (!detail.data) {
    return (
      <EmptyState
        title="Order not found"
        description="It may have been removed, or the link is wrong."
        action={
          <Link to="/admin/orders" className="text-sm text-admin-accent hover:underline">
            Back to orders
          </Link>
        }
      />
    );
  }
  return <OrderView data={detail.data} reload={detail.reload} />;
}

function OrderView({ data, reload }: { data: Detail; reload: () => void }) {
  const { can } = useAccess();
  const o = data.order;
  const status = o.status as OrderStatus;
  const change = useOrderStatusChange(() => reload());
  const canWrite = can('orders.write');
  const canRefund = can('orders.refund');
  const [refundOpen, setRefundOpen] = useState(false);

  const actions = data.allowed_transitions.filter(t => (t === 'refunded' ? canRefund : canWrite));
  const customerName = `${o.first_name} ${o.last_name}`.trim();
  const summary = data.payment_summary;

  const exportSpec = (): ExportSpec<Detail['items'][number]> => ({
    name: `order-${o.order_number}`,
    title: `Order ${o.order_number}`,
    subtitle: `${customerName} · ${dateTime(o.placed_at ?? o.created_at)} · ${titleCase(o.status)}`,
    rows: data.items,
    columns: [
      { key: 'product_name', label: 'Product' },
      { key: 'sku', label: 'SKU' },
      { key: 'color', label: 'Color' },
      { key: 'size', label: 'Size' },
      { key: 'quantity', label: 'Qty', format: 'number' },
      { key: 'price', label: 'Unit price', format: 'money' },
      { key: 'subtotal', label: 'Line total', format: 'money' },
    ],
  });

  return (
    <div className="space-y-5">
      <Link
        to="/admin/orders"
        className="inline-flex items-center gap-1 text-sm text-admin-muted hover:text-admin-text"
      >
        <ArrowLeft size={14} aria-hidden /> Orders
      </Link>
      <PageHeader
        title={`Order ${o.order_number}`}
        eyebrow={
          <span className="inline-flex flex-wrap items-center gap-2">
            <StatusBadge status={o.status} />
            <StatusBadge
              status={o.payment_status ?? 'pending'}
              label={`payment ${(o.payment_status ?? 'pending').replace(/_/g, ' ')}`}
            />
            <span>Placed {dateTime(o.placed_at ?? o.created_at)}</span>
          </span>
        }
        actions={
          <>
            {actions
              .filter(t => t !== 'refunded')
              .map(t => (
                <Button
                  key={t}
                  variant={t === 'cancelled' ? 'danger' : 'primary'}
                  onClick={() =>
                    change.request(
                      {
                        id: o.id,
                        order_number: o.order_number,
                        status,
                        total: o.total,
                        payment_provider: o.payment_provider,
                      },
                      t,
                    )
                  }
                  loading={change.pending}
                  icon={
                    t === 'cancelled' ? (
                      <Ban size={14} />
                    ) : t === 'shipped' ? (
                      <Truck size={14} />
                    ) : (
                      <PackageCheck size={14} />
                    )
                  }
                  data-testid={`order-action-${t}`}
                >
                  {STATUS_ACTION[t]}
                </Button>
              ))}
            {actions.includes('refunded') && (
              <Button
                variant="danger"
                onClick={() =>
                  change.request(
                    {
                      id: o.id,
                      order_number: o.order_number,
                      status,
                      total: o.total,
                      payment_provider: o.payment_provider,
                    },
                    'refunded',
                  )
                }
              >
                Mark refunded
              </Button>
            )}
            <Button
              icon={<Printer size={14} />}
              onClick={() => printHtml(invoiceHtml(data))}
              data-testid="print-invoice"
            >
              Invoice
            </Button>
            <ExportMenu report="order_detail" build={exportSpec} params={{ order_id: o.id }} />
          </>
        }
      />
      {change.element}

      {status === 'delivered' &&
        summary.paid > 0 &&
        summary.refunded >= summary.paid &&
        canRefund && (
          <Notice tone="info" title="Refund verified in full">
            The collected amount has been refunded and verified. Mark the order refunded to close
            it.
          </Notice>
        )}

      <div className="grid gap-5 xl:grid-cols-3">
        <div className="space-y-5 xl:col-span-2">
          <ItemsCard data={data} />
          <PaymentsCard
            data={data}
            canRefund={canRefund}
            onCreate={() => setRefundOpen(true)}
            reload={reload}
          />
          {data.returns.length > 0 && <ReturnsCard data={data} />}
          <TimelineCard data={data} />
        </div>
        <div className="space-y-5">
          <CustomerCard data={data} />
          <DeliveryCard data={data} />
          <NotesPanel
            entity="order"
            entityId={o.id}
            initial={data.notes}
            canWrite={canWrite || can('returns.write')}
          />
        </div>
      </div>

      {refundOpen && (
        <CreateRefundDialog data={data} onClose={() => setRefundOpen(false)} onDone={reload} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------

function ItemsCard({ data }: { data: Detail }) {
  const o = data.order;
  const showCosts = data.can_view_costs;
  const totalCost = data.items.reduce((s, i) => s + (i.unit_cost ?? 0) * i.quantity, 0);
  const costed = data.items.every(i => i.unit_cost !== null);
  return (
    <Card title="Items" bodyClassName="p-0 sm:p-0" testId="order-items">
      <Table minWidth={showCosts ? 760 : 600}>
        <thead>
          <tr>
            <TH>Product</TH>
            <TH>Variant</TH>
            <TH align="right">Qty</TH>
            <TH align="right">Price</TH>
            <TH align="right">Total</TH>
            {showCosts && <TH align="right">Unit cost</TH>}
          </tr>
        </thead>
        <tbody>
          {data.items.map(i => (
            <tr key={i.id}>
              <TD>
                <div className="flex items-center gap-3">
                  {i.image ? (
                    <img
                      src={i.image}
                      alt=""
                      className="h-11 w-9 shrink-0 rounded object-cover"
                      loading="lazy"
                    />
                  ) : (
                    <div className="h-11 w-9 shrink-0 rounded bg-admin-subtle" />
                  )}
                  <div className="min-w-0">
                    {i.product_id ? (
                      <Link
                        to={`/admin/products/${encodeURIComponent(i.product_id)}`}
                        className="block truncate font-medium hover:underline"
                      >
                        {i.product_name}
                      </Link>
                    ) : (
                      <span className="block truncate font-medium">{i.product_name}</span>
                    )}
                    <span className="text-xs text-admin-faint">{i.sku ?? 'No SKU'}</span>
                  </div>
                </div>
              </TD>
              <TD className="text-admin-muted">
                {i.color} · {i.size}
              </TD>
              <TD align="right">{i.quantity}</TD>
              <TD align="right">{money(i.price)}</TD>
              <TD align="right">{money(i.subtotal)}</TD>
              {showCosts && (
                <TD align="right" className="text-admin-muted">
                  {i.unit_cost === null ? (
                    <span title="No cost recorded for this item">—</span>
                  ) : (
                    <span
                      title={
                        i.cost_source === 'backfill_current_cost'
                          ? 'Backfilled from the product’s current cost'
                          : 'Recorded at order time'
                      }
                    >
                      {money(i.unit_cost)}
                      {i.cost_source === 'backfill_current_cost' ? '*' : ''}
                    </span>
                  )}
                </TD>
              )}
            </tr>
          ))}
        </tbody>
      </Table>
      <dl className="space-y-1.5 border-t border-admin-border px-4 py-3 text-sm sm:px-5">
        <Row label="Subtotal" value={money(o.subtotal)} />
        <Row
          label={o.discount_code ? `Discount (${o.discount_code})` : 'Discount'}
          value={o.discount_amount ? `−${money(o.discount_amount)}` : money(0)}
        />
        <Row label={`Shipping (${titleCase(o.delivery_method)})`} value={money(o.shipping_cost)} />
        <Row label="Total" value={money(o.total)} strong />
        {showCosts && costed && data.items.length > 0 && (
          <Row
            label="Gross margin on items"
            value={`${money(o.subtotal - (o.discount_amount ?? 0) - totalCost)} (${pct(
              o.subtotal - (o.discount_amount ?? 0) > 0
                ? (o.subtotal - (o.discount_amount ?? 0) - totalCost) /
                    (o.subtotal - (o.discount_amount ?? 0))
                : null,
            )})`}
          />
        )}
      </dl>
    </Card>
  );
}

function Row({ label, value, strong }: { label: ReactNode; value: ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <dt className={strong ? 'font-semibold text-admin-text' : 'text-admin-muted'}>{label}</dt>
      <dd className={`nv-num ${strong ? 'font-semibold text-admin-text' : 'text-admin-text'}`}>
        {value}
      </dd>
    </div>
  );
}

// ---------------------------------------------------------------------------

function PaymentsCard({
  data,
  canRefund,
  onCreate,
  reload,
}: {
  data: Detail;
  canRefund: boolean;
  onCreate: () => void;
  reload: () => void;
}) {
  const s = data.payment_summary;
  const [verify, setVerify] = useState<Refund | null>(null);
  const [fail, setFail] = useState<Refund | null>(null);
  return (
    <Card
      id="refunds"
      title="Payments & refunds"
      description="Payment status follows recorded payments; refunds count once their transfer reference is verified."
      actions={
        canRefund && s.refundable > 0 ? (
          <Button
            size="sm"
            icon={<RotateCcw size={14} />}
            onClick={onCreate}
            data-testid="create-refund"
          >
            Record refund
          </Button>
        ) : undefined
      }
      testId="order-payments"
    >
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Summary label="Collected" value={money(s.paid)} />
        <Summary label="Refunded (verified)" value={money(s.refunded)} />
        <Summary label="Refund pending" value={money(s.refund_pending)} />
        <Summary label="Refundable" value={money(s.refundable)} />
      </dl>

      <h3 className="mb-2 mt-5 text-xs font-semibold uppercase tracking-wider text-admin-faint">
        Payment records
      </h3>
      {data.payments.length === 0 ? (
        <p className="text-sm text-admin-muted">
          {data.order.payment_provider === 'cod'
            ? 'Cash on delivery: payment is recorded when the order is delivered.'
            : 'No payment recorded.'}
        </p>
      ) : (
        <ul className="divide-y divide-admin-border rounded-lg border border-admin-border">
          {data.payments.map(p => (
            <li
              key={p.id}
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
            >
              <span className="inline-flex items-center gap-2">
                <CreditCard size={14} className="text-admin-muted" aria-hidden />
                {p.provider.toUpperCase()} · {money(p.amount)}
              </span>
              <span className="inline-flex items-center gap-2 text-xs text-admin-muted">
                {p.transaction_id && <span className="font-mono">{p.transaction_id}</span>}
                {dateTime(p.created_at)}
                <StatusBadge status={p.status} />
              </span>
            </li>
          ))}
        </ul>
      )}

      <h3 className="mb-2 mt-5 text-xs font-semibold uppercase tracking-wider text-admin-faint">
        Refunds
      </h3>
      {data.refunds.length === 0 ? (
        <p className="text-sm text-admin-muted">No refunds.</p>
      ) : (
        <ul className="space-y-2">
          {data.refunds.map(r => (
            <li key={r.id} className="rounded-lg border border-admin-border p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-admin-text">
                  {money(r.amount)} ·{' '}
                  {REFUND_METHODS.find(m => m.value === r.method)?.label ?? titleCase(r.method)}
                </span>
                <StatusBadge
                  status={r.status}
                  label={r.status === 'completed' ? 'verified' : r.status}
                />
              </div>
              {r.reason && <p className="mt-1 text-xs text-admin-muted">{r.reason}</p>}
              <p className="mt-1 text-[11px] text-admin-faint">
                Created {dateTime(r.created_at)} by {r.created_by_email ?? '—'}
                {r.verified_at &&
                  ` · verified ${dateTime(r.verified_at)} by ${r.verified_by_email ?? '—'} · ref ${
                    r.reference ?? '—'
                  }`}
                {r.failure_reason && ` · failed: ${r.failure_reason}`}
              </p>
              {canRefund && (r.status === 'pending' || r.status === 'processing') && (
                <div className="mt-2 flex gap-2">
                  <Button
                    size="sm"
                    variant="primary"
                    icon={<CheckCircle2 size={14} />}
                    onClick={() => setVerify(r)}
                  >
                    Verify transfer
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<XCircle size={14} />}
                    onClick={() => setFail(r)}
                  >
                    Mark failed
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {verify && (
        <VerifyRefundDialog refund={verify} onClose={() => setVerify(null)} onDone={reload} />
      )}
      {fail && <FailRefundDialog refund={fail} onClose={() => setFail(null)} onDone={reload} />}
    </Card>
  );
}

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-admin-subtle px-3 py-2">
      <dt className="text-[11px] text-admin-muted">{label}</dt>
      <dd className="nv-num text-sm font-semibold text-admin-text">{value}</dd>
    </div>
  );
}

function CreateRefundDialog({
  data,
  onClose,
  onDone,
}: {
  data: Detail;
  onClose: () => void;
  onDone: () => void;
}) {
  const { run, pending } = useAction();
  const refundable = data.payment_summary.refundable;
  const openReturns = data.returns.filter(
    r => r.type === 'return' && (r.status === 'approved' || r.status === 'pending'),
  );
  const [amount, setAmount] = useState(String(refundable));
  const [method, setMethod] = useState<string>('instapay');
  const [reason, setReason] = useState('');
  const [returnId, setReturnId] = useState(openReturns[0]?.id ?? '');
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    const value = Math.round(Number(amount));
    if (!Number.isFinite(value) || value <= 0) return setError('Enter an amount above zero.');
    if (value > refundable) return setError(`At most ${money(refundable)} can be refunded.`);
    if (reason.trim().length < 3) return setError('Give a reason (3+ characters).');
    setError(null);
    const ok = await run(
      () =>
        ordersApi.createRefund({
          orderId: data.order.id,
          amount: value,
          method,
          reason: reason.trim(),
          returnRequestId: returnId || null,
        }),
      {
        success: 'Refund recorded — verify it once the transfer is made',
        error: 'Could not record refund',
      },
    );
    if (ok) {
      onClose();
      onDone();
    }
  };

  return (
    <ConfirmDialog
      open
      onClose={onClose}
      onConfirm={submit}
      pending={pending}
      tone="primary"
      title={`Record a refund · ${data.order.order_number}`}
      confirmLabel="Record refund"
      body={
        <>
          The refund starts as <strong className="text-admin-text">pending</strong>. It only counts
          as refunded once you verify it with the transfer reference from the bank, wallet or
          courier.
        </>
      }
    >
      <div className="space-y-3">
        <Field label={`Amount (max ${money(refundable)})`} htmlFor="refund-amount" required>
          <Input
            id="refund-amount"
            type="number"
            min={1}
            max={refundable}
            value={amount}
            onChange={e => setAmount(e.target.value)}
          />
        </Field>
        <Field label="How the money is returned" htmlFor="refund-method" required>
          <Select id="refund-method" value={method} onChange={e => setMethod(e.target.value)}>
            {REFUND_METHODS.map(m => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </Select>
        </Field>
        {openReturns.length > 0 && (
          <Field label="Linked return request" htmlFor="refund-return">
            <Select id="refund-return" value={returnId} onChange={e => setReturnId(e.target.value)}>
              <option value="">Not linked</option>
              {openReturns.map(r => (
                <option key={r.id} value={r.id}>
                  {titleCase(r.type)} · {r.status} · {dateTime(r.requested_at)}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Reason" htmlFor="refund-reason" error={error} required>
          <Textarea
            id="refund-reason"
            value={reason}
            onChange={e => setReason(e.target.value)}
            maxLength={500}
            rows={3}
          />
        </Field>
      </div>
    </ConfirmDialog>
  );
}

export function VerifyRefundDialog({
  refund,
  onClose,
  onDone,
}: {
  refund: { id: string; amount: number };
  onClose: () => void;
  onDone: () => void;
}) {
  const { run, pending } = useAction();
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    const ref = reference.trim();
    if (ref.length < 4 || ref.length > 120)
      return setError('Enter the transfer reference (4–120 characters).');
    setError(null);
    const ok = await run(() => ordersApi.completeRefund(refund.id, ref, note.trim() || null), {
      success: 'Refund verified',
      error: 'Could not verify refund',
    });
    if (ok !== undefined) {
      onClose();
      onDone();
    }
  };
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      onConfirm={submit}
      pending={pending}
      tone="primary"
      title={`Verify ${money(refund.amount)} refund`}
      confirmLabel="Verify refund"
      body="Only verify after the money has actually left your account. The reference is stored with the refund and in the audit log; verification cannot be undone."
    >
      <div className="space-y-3">
        <Field
          label="Transfer reference"
          htmlFor="refund-reference"
          error={error}
          required
          hint="Bank / InstaPay / wallet transaction ID or courier receipt number"
        >
          <Input
            id="refund-reference"
            value={reference}
            onChange={e => setReference(e.target.value)}
            maxLength={120}
            autoComplete="off"
          />
        </Field>
        <Field label="Note (optional)" htmlFor="refund-note">
          <Textarea
            id="refund-note"
            value={note}
            onChange={e => setNote(e.target.value)}
            maxLength={500}
            rows={2}
          />
        </Field>
      </div>
    </ConfirmDialog>
  );
}

export function FailRefundDialog({
  refund,
  onClose,
  onDone,
}: {
  refund: { id: string; amount: number };
  onClose: () => void;
  onDone: () => void;
}) {
  const { run, pending } = useAction();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (reason.trim().length < 3) return setError('Say why the refund failed (3+ characters).');
    const ok = await run(() => ordersApi.failRefund(refund.id, reason.trim()), {
      success: 'Refund marked as failed',
      error: 'Could not update refund',
    });
    if (ok !== undefined) {
      onClose();
      onDone();
    }
  };
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      onConfirm={submit}
      pending={pending}
      title={`Mark ${money(refund.amount)} refund as failed`}
      confirmLabel="Mark failed"
      body="The refund amount becomes refundable again so a new refund can be recorded."
    >
      <Field label="Reason" htmlFor="refund-fail-reason" error={error} required>
        <Textarea
          id="refund-fail-reason"
          value={reason}
          onChange={e => setReason(e.target.value)}
          maxLength={500}
          rows={3}
        />
      </Field>
    </ConfirmDialog>
  );
}

// ---------------------------------------------------------------------------

function ReturnsCard({ data }: { data: Detail }) {
  return (
    <Card title="Return & cancellation requests" testId="order-returns">
      <ul className="space-y-2">
        {data.returns.map(r => (
          <li key={r.id} className="rounded-lg border border-admin-border p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">{titleCase(r.type)} request</span>
              <StatusBadge status={r.status} />
            </div>
            <p className="mt-1 text-xs text-admin-muted">{r.reason}</p>
            {r.resolution_note && (
              <p className="mt-1 text-xs text-admin-text">Resolution: {r.resolution_note}</p>
            )}
            <div className="mt-1 flex items-center justify-between text-[11px] text-admin-faint">
              <span>
                Requested {dateTime(r.requested_at)}
                {r.resolved_at && ` · resolved ${dateTime(r.resolved_at)}`}
              </span>
              <Link
                to={`/admin/returns?request=${r.id}`}
                className="text-admin-accent hover:underline"
              >
                Open in returns
              </Link>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function TimelineCard({ data }: { data: Detail }) {
  const events = useMemo(() => {
    const out: {
      at: string;
      icon: ReactNode;
      title: string;
      detail?: string | null;
      actor?: string | null;
    }[] = [];
    out.push({
      at: data.order.placed_at ?? data.order.created_at,
      icon: <ReceiptText size={14} />,
      title: 'Order placed',
      detail: `${money(data.order.total)} · ${(data.order.payment_provider ?? '').toUpperCase()}`,
    });
    for (const h of data.history) {
      if (h.to_status === 'placed') continue;
      out.push({
        at: h.created_at,
        icon:
          h.to_status === 'cancelled' ? (
            <Ban size={14} />
          ) : h.to_status === 'shipped' ? (
            <Truck size={14} />
          ) : (
            <PackageCheck size={14} />
          ),
        title: `Status: ${h.from_status ?? '—'} → ${h.to_status}`,
        detail: h.reason,
        actor: h.changed_by_email,
      });
    }
    for (const p of data.payments) {
      out.push({
        at: p.created_at,
        icon: <CircleDollarSign size={14} />,
        title: `Payment ${p.status} · ${money(p.amount)}`,
        detail: p.source ? `Source: ${p.source}` : null,
      });
    }
    for (const r of data.refunds) {
      out.push({
        at: r.created_at,
        icon: <RotateCcw size={14} />,
        title: `Refund recorded · ${money(r.amount)}`,
        detail: r.reason,
        actor: r.created_by_email,
      });
      if (r.verified_at)
        out.push({
          at: r.verified_at,
          icon: <CheckCircle2 size={14} />,
          title: `Refund verified · ${money(r.amount)}`,
          detail: r.reference ? `Ref ${r.reference}` : null,
          actor: r.verified_by_email,
        });
    }
    for (const r of data.returns) {
      out.push({
        at: r.requested_at,
        icon: <RotateCcw size={14} />,
        title: `${titleCase(r.type)} requested`,
        detail: r.reason,
      });
      if (r.resolved_at)
        out.push({
          at: r.resolved_at,
          icon: <Clock size={14} />,
          title: `${titleCase(r.type)} ${r.status}`,
          detail: r.resolution_note,
        });
    }
    return out.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
  }, [data]);
  return (
    <Card title="Timeline" testId="order-timeline">
      <ol className="relative space-y-4 border-l border-admin-border pl-5">
        {events.map((e, i) => (
          <li key={i} className="relative">
            <span
              className="absolute -left-[29px] top-0 flex h-5 w-5 items-center justify-center rounded-full border border-admin-border bg-admin-surface text-admin-muted"
              aria-hidden
            >
              {e.icon}
            </span>
            <p className="text-sm text-admin-text">{e.title}</p>
            {e.detail && <p className="text-xs text-admin-muted">{e.detail}</p>}
            <p className="text-[11px] text-admin-faint">
              {dateTime(e.at)}
              {e.actor ? ` · ${e.actor}` : ''}
            </p>
          </li>
        ))}
      </ol>
    </Card>
  );
}

function CustomerCard({ data }: { data: Detail }) {
  const { can } = useAccess();
  const o = data.order;
  const c = data.customer;
  return (
    <Card
      title="Customer"
      actions={
        can('customers.view') ? (
          <Link
            to={`/admin/customers/${encodeURIComponent(o.email.trim().toLowerCase())}`}
            className="text-xs font-medium text-admin-accent hover:underline"
          >
            View profile
          </Link>
        ) : undefined
      }
      testId="order-customer"
    >
      <p className="font-medium text-admin-text">{`${o.first_name} ${o.last_name}`.trim()}</p>
      <p className="break-all text-sm text-admin-muted">{o.email}</p>
      {o.phone && <p className="text-sm text-admin-muted">{o.phone}</p>}
      <div className="mt-3 flex flex-wrap gap-1.5">
        <Badge tone={c.registered ? 'info' : 'neutral'} icon={false}>
          {c.registered ? 'Registered' : 'Guest checkout'}
        </Badge>
        <Badge icon={false}>
          {c.orders_count} order{c.orders_count === 1 ? '' : 's'}
        </Badge>
        <Badge icon={false}>Lifetime {money(c.lifetime_value)}</Badge>
      </div>
      {c.first_order_at && (
        <p className="mt-2 text-xs text-admin-faint">Customer since {dateTime(c.first_order_at)}</p>
      )}
    </Card>
  );
}

function DeliveryCard({ data }: { data: Detail }) {
  const o = data.order;
  return (
    <Card title="Delivery" testId="order-delivery">
      <address className="not-italic text-sm text-admin-text">
        {o.address}
        <br />
        {[o.city, o.governorate].filter(Boolean).join(', ')}
        {o.postal_code ? ` ${o.postal_code}` : ''}
      </address>
      <dl className="mt-3 space-y-1 text-sm">
        <Row label="Method" value={titleCase(o.delivery_method)} />
        {o.tracking_number && <Row label="Tracking" value={o.tracking_number} />}
        {o.shipped_at && <Row label="Shipped" value={dateTime(o.shipped_at)} />}
        {o.delivered_at && <Row label="Delivered" value={dateTime(o.delivered_at)} />}
        {o.cancelled_at && <Row label="Cancelled" value={dateTime(o.cancelled_at)} />}
      </dl>
      {o.tracking_url && /^https:\/\//i.test(o.tracking_url) && (
        <a
          href={o.tracking_url}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-2 inline-flex items-center gap-1 text-sm text-admin-accent hover:underline"
        >
          Track shipment <ExternalLink size={12} aria-hidden />
        </a>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------

function invoiceHtml(data: Detail): string {
  const o = data.order;
  const e = escapeHtml;
  const egp = (n: number | null | undefined) => `EGP ${Math.round(n ?? 0).toLocaleString('en-US')}`;
  const rows = data.items
    .map(
      i => `<tr><td>${e(i.product_name)}<div class="muted">${e(i.color)} · ${e(i.size)}${
        i.sku ? ` · ${e(i.sku)}` : ''
      }</div></td>
<td class="n">${i.quantity}</td><td class="n">${egp(i.price)}</td><td class="n">${egp(
        i.subtotal,
      )}</td></tr>`,
    )
    .join('');
  const paid = data.payment_summary.paid;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Invoice ${e(
    o.order_number,
  )}</title>
<style>
@page { size: A4; margin: 16mm; }
body { font-family: Inter, Arial, sans-serif; color: #061735; font-size: 12px; }
.top { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 24px; }
.brand { font-size: 26px; letter-spacing: .12em; font-weight: 800; }
h1 { font-size: 14px; letter-spacing: .14em; text-transform: uppercase; margin: 0 0 6px; text-align: right; }
.muted { color: #525e73; font-size: 11px; }
.cols { display: flex; gap: 32px; margin-bottom: 20px; }
.cols div { flex: 1; }
h2 { font-size: 10px; text-transform: uppercase; letter-spacing: .1em; color: #525e73; margin: 0 0 4px; }
table { width: 100%; border-collapse: collapse; }
th { text-align: left; border-bottom: 1.5px solid #061735; padding: 6px 4px; font-size: 10px; text-transform: uppercase; letter-spacing: .08em; }
td { border-bottom: 1px solid #e1e5eb; padding: 7px 4px; vertical-align: top; }
.n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.totals { margin-left: auto; width: 280px; margin-top: 12px; }
.totals div { display: flex; justify-content: space-between; padding: 3px 0; }
.totals .grand { border-top: 1.5px solid #061735; margin-top: 4px; padding-top: 6px; font-weight: 700; font-size: 14px; }
footer { margin-top: 32px; color: #7c879a; font-size: 10px; }
</style></head><body>
<div class="top"><div><div class="brand">NERVE</div><div class="muted">www.nerveey.shop</div></div>
<div><h1>Invoice</h1><div class="muted" style="text-align:right">Order ${e(o.order_number)}<br>${e(
    new Date(o.placed_at ?? o.created_at).toLocaleDateString('en-GB'),
  )}</div></div></div>
<div class="cols">
<div><h2>Billed to</h2>${e(`${o.first_name} ${o.last_name}`.trim())}<br>${e(o.email)}${
    o.phone ? `<br>${e(o.phone)}` : ''
  }</div>
<div><h2>Delivered to</h2>${e(o.address)}<br>${e(
    [o.city, o.governorate].filter(Boolean).join(', '),
  )}${o.postal_code ? ` ${e(o.postal_code)}` : ''}</div>
<div><h2>Payment</h2>${e(
    o.payment_provider === 'cod' ? 'Cash on delivery' : (o.payment_provider ?? '—').toUpperCase(),
  )}<br>Status: ${e((o.payment_status ?? 'pending').replace(/_/g, ' '))}</div>
</div>
<table><thead><tr><th>Item</th><th class="n">Qty</th><th class="n">Price</th><th class="n">Total</th></tr></thead><tbody>${rows}</tbody></table>
<div class="totals">
<div><span>Subtotal</span><span>${egp(o.subtotal)}</span></div>
${
  o.discount_amount
    ? `<div><span>Discount${o.discount_code ? ` (${e(o.discount_code)})` : ''}</span><span>−${egp(
        o.discount_amount,
      )}</span></div>`
    : ''
}
<div><span>Shipping</span><span>${egp(o.shipping_cost)}</span></div>
<div class="grand"><span>Total</span><span>${egp(o.total)}</span></div>
${paid > 0 ? `<div><span>Paid</span><span>${egp(paid)}</span></div>` : ''}
${
  data.payment_summary.refunded > 0
    ? `<div><span>Refunded</span><span>−${egp(data.payment_summary.refunded)}</span></div>`
    : ''
}
</div>
<footer>Thank you for shopping with NERVE.</footer>
</body></html>`;
}
