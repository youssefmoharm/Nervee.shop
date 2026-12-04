import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { useAccess } from '../lib/access';
import { analytics, orders as ordersApi, type RefundReportRow } from '../lib/api';
import { useReportRange } from '../lib/dates';
import { useAction, useAdminQuery } from '../lib/hooks';
import { dateTime, money, titleCase } from '../lib/format';
import { toAdminError } from '../lib/rpc';
import type { ExportSpec } from '../lib/export';
import { DateRangeControl } from '../components/DateRangeControl';
import { ExportMenu } from '../components/ExportMenu';
import { NotesPanel } from '../components/NotesPanel';
import { FailRefundDialog, VerifyRefundDialog } from './OrderDetail';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Drawer,
  EmptyState,
  ErrorState,
  Field,
  Notice,
  PageHeader,
  SkeletonRows,
  StatusBadge,
  TD,
  TH,
  Table,
  Tabs,
  Textarea,
} from '../components/ui';

interface ReturnRow {
  id: string;
  order_id: string;
  type: 'cancellation' | 'return';
  reason: string;
  status: 'pending' | 'approved' | 'rejected' | 'completed';
  requested_at: string;
  resolved_at: string | null;
  resolution_note: string | null;
  orders: {
    order_number: string;
    first_name: string;
    last_name: string;
    email: string;
    total: number;
    status: string;
    payment_status: string | null;
  } | null;
}

const STATUS_TABS = ['pending', 'approved', 'completed', 'rejected', ''] as const;

export default function Returns() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'refunds' ? 'refunds' : 'requests';
  return (
    <div data-testid="returns-page">
      <PageHeader
        title="Returns & refunds"
        description="Customer return and cancellation requests, and every refund with its verification status. A refund only counts once it is verified with a payment reference."
        actions={tab === 'refunds' ? <DateRangeControl /> : undefined}
      />
      <div className="mb-4">
        <Tabs
          label="Returns views"
          value={tab}
          onChange={v =>
            setParams(prev => {
              const n = new URLSearchParams(prev);
              if (v === 'refunds') n.set('tab', 'refunds');
              else n.delete('tab');
              n.delete('request');
              return n;
            })
          }
          tabs={[
            { value: 'requests', label: 'Return requests' },
            { value: 'refunds', label: 'Refunds' },
          ]}
        />
      </div>
      {tab === 'refunds' ? <Refunds /> : <Requests />}
    </div>
  );
}

function Requests() {
  const [params, setParams] = useSearchParams();
  const rawStatus = params.get('status') ?? 'pending';
  const status = (
    rawStatus === 'all' ? '' : STATUS_TABS.includes(rawStatus as never) ? rawStatus : 'pending'
  ) as (typeof STATUS_TABS)[number];
  const openId = params.get('request');
  const query = useAdminQuery(async () => {
    let q = supabase
      .from('order_return_requests')
      .select(
        'id, order_id, type, reason, status, requested_at, resolved_at, resolution_note, orders(order_number, first_name, last_name, email, total, status, payment_status)',
      )
      .order('requested_at', { ascending: false })
      .limit(200);
    if (status) q = q.eq('status', status);
    const res = await q;
    if (res.error) throw toAdminError(res.error);
    return (res.data ?? []) as unknown as ReturnRow[];
  }, [status]);

  const setParam = (k: string, v: string | null) =>
    setParams(prev => {
      const n = new URLSearchParams(prev);
      if (v) n.set(k, v);
      else n.delete(k);
      return n;
    });

  const rows = query.data ?? [];
  const exportSpec = (): ExportSpec<ReturnRow> => ({
    name: 'return-requests',
    title: 'Return requests',
    subtitle: status ? `Status: ${status}` : 'All statuses',
    rows,
    columns: [
      { key: 'requested_at', label: 'Requested', format: 'datetime' },
      { key: 'order', label: 'Order', value: r => r.orders?.order_number },
      { key: 'type', label: 'Type' },
      { key: 'status', label: 'Status' },
      { key: 'reason', label: 'Reason' },
      { key: 'total', label: 'Order total', format: 'money', value: r => r.orders?.total },
      { key: 'resolved_at', label: 'Resolved', format: 'datetime' },
      { key: 'resolution_note', label: 'Resolution note' },
    ],
  });

  return (
    <Card bodyClassName="p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-admin-border p-4">
        <Tabs
          label="Request status"
          value={status}
          onChange={v => setParam('status', v === 'pending' ? null : v || 'all')}
          tabs={STATUS_TABS.map(s => ({ value: s, label: s ? titleCase(s) : 'All' }))}
        />
        <ExportMenu report="return_requests" build={exportSpec} params={{ status }} />
      </div>
      {query.error && !query.data ? (
        <div className="p-4">
          <ErrorState error={query.error} onRetry={query.reload} />
        </div>
      ) : query.loading && !query.data ? (
        <div className="p-4">
          <SkeletonRows rows={6} />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState
          title={status === 'pending' ? 'No requests waiting' : 'No requests here'}
          testId="returns-empty"
        />
      ) : (
        <Table testId="returns-table" minWidth={760}>
          <thead>
            <tr>
              <TH>Requested</TH>
              <TH>Order</TH>
              <TH>Customer</TH>
              <TH>Type</TH>
              <TH>Reason</TH>
              <TH>Status</TH>
              <TH align="right">Order total</TH>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr
                key={r.id}
                className="cursor-pointer border-t border-admin-border/70 hover:bg-admin-subtle/40"
                onClick={() => setParam('request', r.id)}
              >
                <TD className="whitespace-nowrap text-admin-muted">{dateTime(r.requested_at)}</TD>
                <TD>
                  <button
                    type="button"
                    className="font-medium text-admin-accent hover:underline"
                    onClick={() => setParam('request', r.id)}
                  >
                    {r.orders?.order_number ?? 'Order'}
                  </button>
                </TD>
                <TD>{r.orders ? `${r.orders.first_name} ${r.orders.last_name}` : '—'}</TD>
                <TD>{titleCase(r.type)}</TD>
                <TD className="max-w-[260px] truncate text-admin-muted">{r.reason}</TD>
                <TD>
                  <StatusBadge status={r.status} />
                </TD>
                <TD align="right" className="nv-num">
                  {money(r.orders?.total)}
                </TD>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <RequestDrawer
        id={openId}
        onClose={() => setParam('request', null)}
        onChanged={query.reload}
      />
    </Card>
  );
}

function RequestDrawer({
  id,
  onClose,
  onChanged,
}: {
  id: string | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { can } = useAccess();
  const canWrite = can('returns.write');
  const { run, pending } = useAction();
  const [action, setAction] = useState<'approved' | 'rejected' | 'completed' | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const query = useAdminQuery(
    async () => {
      const res = await supabase
        .from('order_return_requests')
        .select(
          'id, order_id, type, reason, status, requested_at, resolved_at, resolution_note, orders(order_number, first_name, last_name, email, total, status, payment_status)',
        )
        .eq('id', id!)
        .maybeSingle();
      if (res.error) throw toAdminError(res.error);
      return res.data as unknown as ReturnRow | null;
    },
    [id],
    { enabled: !!id },
  );
  const r = query.data;

  const submit = async () => {
    if (!r || !action) return;
    if (action === 'rejected' && note.trim().length < 5) {
      setError('Give the customer a reason (5+ characters).');
      return;
    }
    const ok = await run(
      () => ordersApi.resolveReturn(r.id, action, r.status, note.trim() || null),
      {
        success: `Request ${action}`,
        error: 'Request not updated',
      },
    );
    if (ok !== undefined) {
      setAction(null);
      setNote('');
      query.reload();
      onChanged();
    }
  };

  return (
    <Drawer
      open={!!id}
      onClose={onClose}
      title={r?.orders ? `Request · ${r.orders.order_number}` : 'Return request'}
    >
      {query.error ? (
        <ErrorState error={query.error} onRetry={query.reload} />
      ) : !r ? (
        query.loading ? (
          <SkeletonRows rows={5} />
        ) : (
          <EmptyState title="Request not found" />
        )
      ) : (
        <div className="space-y-4" data-testid="return-request-detail">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={r.status} />
            <Badge tone="neutral" icon={false}>
              {titleCase(r.type)}
            </Badge>
            <span className="text-xs text-admin-muted">Requested {dateTime(r.requested_at)}</span>
          </div>
          <div>
            <p className="mb-1 text-xs font-medium text-admin-muted">Customer&apos;s reason</p>
            <p className="whitespace-pre-wrap rounded-lg bg-admin-subtle p-3 text-sm text-admin-text">
              {r.reason}
            </p>
          </div>
          {r.orders && (
            <dl className="space-y-1 text-sm">
              <div className="flex justify-between">
                <dt className="text-admin-muted">Order</dt>
                <dd>
                  <Link
                    to={`/admin/orders/${r.order_id}`}
                    className="text-admin-accent hover:underline"
                  >
                    {r.orders.order_number}
                  </Link>
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-admin-muted">Order status</dt>
                <dd>
                  <StatusBadge status={r.orders.status} />
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-admin-muted">Payment</dt>
                <dd>
                  <StatusBadge status={r.orders.payment_status} />
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-admin-muted">Total</dt>
                <dd className="nv-num">{money(r.orders.total)}</dd>
              </div>
            </dl>
          )}
          {r.resolution_note && (
            <Notice tone="info" title={`Resolved ${dateTime(r.resolved_at)}`}>
              {r.resolution_note}
            </Notice>
          )}
          {canWrite && (r.status === 'pending' || r.status === 'approved') && (
            <div className="flex flex-wrap gap-2">
              {r.status === 'pending' && (
                <Button
                  variant="primary"
                  onClick={() => setAction('approved')}
                  data-testid="approve-return"
                >
                  Approve
                </Button>
              )}
              {r.status === 'approved' && (
                <Button
                  variant="primary"
                  onClick={() => setAction('completed')}
                  data-testid="complete-return"
                >
                  Mark completed
                </Button>
              )}
              <Button
                variant="danger"
                onClick={() => setAction('rejected')}
                data-testid="reject-return"
              >
                Reject
              </Button>
            </div>
          )}
          {r.status === 'approved' && (
            <Notice tone="info">
              To complete a return, record the refund on the{' '}
              <Link to={`/admin/orders/${r.order_id}#refunds`} className="underline">
                order page
              </Link>{' '}
              and verify it with the payment reference first.
            </Notice>
          )}
          <NotesPanel entity="return" entityId={r.id} canWrite={canWrite} title="Internal notes" />
        </div>
      )}
      <ConfirmDialog
        open={!!action}
        onClose={() => {
          setAction(null);
          setError(null);
        }}
        onConfirm={() => void submit()}
        pending={pending}
        tone={action === 'rejected' ? 'danger' : 'primary'}
        title={
          action === 'approved'
            ? 'Approve this request?'
            : action === 'completed'
            ? 'Mark the return completed?'
            : 'Reject this request?'
        }
        confirmLabel={
          action === 'approved' ? 'Approve' : action === 'completed' ? 'Mark completed' : 'Reject'
        }
        body={
          action === 'completed'
            ? 'Completing needs verified refunds covering what the customer paid. The database checks this.'
            : action === 'rejected'
            ? 'The reason is saved with the request.'
            : 'The customer can then send the items back or the cancellation proceeds.'
        }
      >
        <Field
          label={action === 'rejected' ? 'Reason for rejection' : 'Note (optional)'}
          htmlFor="return-note"
          error={error}
          required={action === 'rejected'}
        >
          <Textarea
            id="return-note"
            rows={3}
            maxLength={1000}
            value={note}
            onChange={e => setNote(e.target.value)}
          />
        </Field>
      </ConfirmDialog>
    </Drawer>
  );
}

function Refunds() {
  const { range } = useReportRange();
  const { can } = useAccess();
  const canRefund = can('orders.refund');
  const [verify, setVerify] = useState<RefundReportRow | null>(null);
  const [fail, setFail] = useState<RefundReportRow | null>(null);
  const key = `${range.current.from.getTime()}:${range.current.to.getTime()}`;
  const query = useAdminQuery(() => analytics.refunds(range.current), [key]);
  const rows = query.data ?? [];
  const sum = (s: string) => rows.filter(r => r.status === s).reduce((t, r) => t + r.amount, 0);

  const exportSpec = (): ExportSpec<RefundReportRow> => ({
    name: 'refunds',
    title: 'Refunds',
    subtitle: range.label,
    rows,
    columns: [
      { key: 'created_at', label: 'Recorded', format: 'datetime' },
      { key: 'order_number', label: 'Order' },
      { key: 'amount', label: 'Amount', format: 'money' },
      { key: 'status', label: 'Status' },
      { key: 'method', label: 'Method' },
      { key: 'reference', label: 'Reference' },
      { key: 'reason', label: 'Reason' },
      { key: 'verified_at', label: 'Verified', format: 'datetime' },
      { key: 'failure_reason', label: 'Failure reason' },
    ],
  });

  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Card>
          <p className="text-xs text-admin-muted">Verified</p>
          <p className="nv-num text-xl font-semibold text-admin-text">{money(sum('completed'))}</p>
        </Card>
        <Card>
          <p className="text-xs text-admin-muted">Waiting for verification</p>
          <p className="nv-num text-xl font-semibold text-admin-text">
            {money(sum('pending') + sum('processing'))}
          </p>
        </Card>
        <Card>
          <p className="text-xs text-admin-muted">Failed</p>
          <p className="nv-num text-xl font-semibold text-admin-text">{money(sum('failed'))}</p>
        </Card>
        <Card>
          <p className="text-xs text-admin-muted">Refund records</p>
          <p className="nv-num text-xl font-semibold text-admin-text">{rows.length}</p>
        </Card>
      </div>
      <Card
        title="Refunds"
        description={`Recorded or verified in ${range.label.toLowerCase()}`}
        actions={<ExportMenu report="refunds" build={exportSpec} params={{ range: range.label }} />}
        bodyClassName="p-0"
      >
        {query.error && !query.data ? (
          <div className="p-4">
            <ErrorState error={query.error} onRetry={query.reload} />
          </div>
        ) : query.loading && !query.data ? (
          <div className="p-4">
            <SkeletonRows rows={6} />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState title="No refunds in this period" testId="refunds-empty" />
        ) : (
          <Table testId="refunds-table" minWidth={820}>
            <thead>
              <tr>
                <TH>Recorded</TH>
                <TH>Order</TH>
                <TH align="right">Amount</TH>
                <TH>Status</TH>
                <TH>Method</TH>
                <TH>Reference</TH>
                <TH>Reason</TH>
                <TH align="right">
                  <span className="sr-only">Actions</span>
                </TH>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.id} className="border-t border-admin-border/70">
                  <TD className="whitespace-nowrap text-admin-muted">{dateTime(r.created_at)}</TD>
                  <TD>
                    <Link
                      to={`/admin/orders/${r.order_id}#refunds`}
                      className="text-admin-accent hover:underline"
                    >
                      {r.order_number}
                    </Link>
                  </TD>
                  <TD align="right" className="nv-num">
                    {money(r.amount)}
                  </TD>
                  <TD>
                    <StatusBadge
                      status={r.status}
                      label={r.status === 'completed' ? 'Verified' : undefined}
                    />
                  </TD>
                  <TD>{titleCase(r.method)}</TD>
                  <TD className="font-mono text-xs">{r.reference ?? '—'}</TD>
                  <TD className="max-w-[200px] truncate text-admin-muted">
                    {r.failure_reason ?? r.reason ?? '—'}
                  </TD>
                  <TD align="right">
                    {canRefund && (r.status === 'pending' || r.status === 'processing') && (
                      <div className="flex justify-end gap-1">
                        <Button size="sm" variant="primary" onClick={() => setVerify(r)}>
                          Verify
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setFail(r)}>
                          Failed
                        </Button>
                      </div>
                    )}
                  </TD>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {verify && (
        <VerifyRefundDialog
          refund={verify}
          onClose={() => setVerify(null)}
          onDone={() => {
            setVerify(null);
            query.reload();
          }}
        />
      )}
      {fail && (
        <FailRefundDialog
          refund={fail}
          onClose={() => setFail(null)}
          onDone={() => {
            setFail(null);
            query.reload();
          }}
        />
      )}
    </>
  );
}
