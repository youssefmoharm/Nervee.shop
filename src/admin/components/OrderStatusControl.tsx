import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ORDER_STATUSES, canTransition } from '../../lib/adminOrders';
import { orders as ordersApi, type OrderStatus } from '../lib/api';
import { useAction } from '../lib/hooks';
import { money } from '../lib/format';
import { ConfirmDialog, Field, Input, Notice, Select, Textarea } from './ui';

export const STATUS_LABEL: Record<OrderStatus, string> = {
  placed: 'Placed',
  processing: 'Processing',
  shipped: 'Shipped',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
};

/** Verb shown on buttons for each target status. */
export const STATUS_ACTION: Record<OrderStatus, string> = {
  placed: 'Placed',
  processing: 'Confirm order',
  shipped: 'Mark shipped',
  delivered: 'Mark delivered',
  cancelled: 'Cancel order',
  refunded: 'Mark refunded',
};

export interface StatusTarget {
  id: string;
  order_number: string;
  status: OrderStatus;
  total: number;
  payment_provider: string | null;
}

/**
 * Status changes run through the update-order-status edge function, which
 * checks the admin's role and the transition map server-side, restocks on
 * cancellation and emails the customer. Irreversible or money-affecting
 * moves are confirmed first.
 */
export function useOrderStatusChange(onChanged: (status: OrderStatus) => void) {
  const { run, pending } = useAction();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<{ order: StatusTarget; to: OrderStatus } | null>(null);
  const [reason, setReason] = useState('');
  const [tracking, setTracking] = useState({ number: '', url: '' });
  const [error, setError] = useState<string | null>(null);

  const submit = async (
    order: StatusTarget,
    to: OrderStatus,
    extra: { reason?: string; trackingNumber?: string; trackingUrl?: string } = {},
  ) => {
    const result = await run(() => ordersApi.setStatus(order.id, to, extra), {
      error: `Could not update ${order.order_number}`,
    });
    if (result) {
      onChanged(to);
      setDialog(null);
    }
    return result;
  };

  const request = (order: StatusTarget, to: OrderStatus) => {
    if (to === order.status || !canTransition(order.status, to)) return;
    setReason('');
    setTracking({ number: '', url: '' });
    setError(null);
    if (to === 'processing') {
      void submit(order, to);
      return;
    }
    if (to === 'refunded') {
      // Refunds need a verified refund record first; the order page has that flow.
      navigate(`/admin/orders/${order.id}#refunds`);
      return;
    }
    setDialog({ order, to });
  };

  const confirm = () => {
    if (!dialog) return;
    const { order, to } = dialog;
    if (to === 'cancelled') {
      if (reason.trim().length < 3) {
        setError('Give a short reason (it is recorded in the order timeline).');
        return;
      }
      void submit(order, to, { reason: reason.trim() });
    } else if (to === 'shipped') {
      if (tracking.url && !/^https:\/\//i.test(tracking.url.trim())) {
        setError('Tracking link must start with https://');
        return;
      }
      void submit(order, to, {
        trackingNumber: tracking.number.trim() || undefined,
        trackingUrl: tracking.url.trim() || undefined,
      });
    } else {
      void submit(order, to);
    }
  };

  const element = dialog ? (
    <ConfirmDialog
      open
      onClose={() => setDialog(null)}
      onConfirm={confirm}
      pending={pending}
      tone={dialog.to === 'cancelled' ? 'danger' : 'primary'}
      title={`${STATUS_ACTION[dialog.to]} · ${dialog.order.order_number}`}
      confirmLabel={STATUS_ACTION[dialog.to]}
      body={
        dialog.to === 'cancelled' ? (
          <>
            Cancelling returns every item to stock and emails the customer.{' '}
            <strong className="text-admin-text">This cannot be undone.</strong>
          </>
        ) : dialog.to === 'delivered' ? (
          dialog.order.payment_provider === 'cod' ? (
            <>
              Confirm the courier delivered this order and collected{' '}
              <strong className="text-admin-text">{money(dialog.order.total)}</strong> cash on
              delivery. This records the cash payment and cannot be undone.
            </>
          ) : (
            <>Confirm the customer received this order. Delivery cannot be undone.</>
          )
        ) : (
          <>The customer is emailed that the order is on its way.</>
        )
      }
    >
      {dialog.to === 'cancelled' && (
        <Field label="Reason" htmlFor="status-reason" error={error} required>
          <Textarea
            id="status-reason"
            value={reason}
            onChange={e => setReason(e.target.value)}
            maxLength={500}
            rows={3}
            placeholder="e.g. Customer asked to cancel by phone"
          />
        </Field>
      )}
      {dialog.to === 'shipped' && (
        <div className="space-y-3">
          <Field label="Tracking number (optional)" htmlFor="tracking-number">
            <Input
              id="tracking-number"
              value={tracking.number}
              maxLength={100}
              onChange={e => setTracking(t => ({ ...t, number: e.target.value }))}
            />
          </Field>
          <Field label="Tracking link (optional)" htmlFor="tracking-url" error={error}>
            <Input
              id="tracking-url"
              type="url"
              value={tracking.url}
              placeholder="https://"
              onChange={e => setTracking(t => ({ ...t, url: e.target.value }))}
            />
          </Field>
        </div>
      )}
      {dialog.to === 'delivered' && dialog.order.payment_provider !== 'cod' && (
        <Notice tone="info">
          Online payments are confirmed by the payment provider, not by this action.
        </Notice>
      )}
    </ConfirmDialog>
  ) : null;

  return { request, element, pending };
}

/** Compact status select for tables; options outside the transition map are disabled. */
export function OrderStatusSelect({
  order,
  disabled,
  onChanged,
}: {
  order: StatusTarget;
  disabled?: boolean;
  onChanged: (status: OrderStatus) => void;
}) {
  const { request, element, pending } = useOrderStatusChange(onChanged);
  return (
    <>
      <Select
        aria-label={`Status of order ${order.order_number}`}
        data-testid={`order-status-${order.order_number}`}
        value={order.status}
        disabled={disabled || pending}
        onChange={e => request(order, e.target.value as OrderStatus)}
        className="h-8 w-[136px] text-xs"
      >
        {ORDER_STATUSES.map(s => (
          <option
            key={s}
            value={s}
            disabled={s !== order.status && !canTransition(order.status, s)}
          >
            {STATUS_LABEL[s]}
          </option>
        ))}
      </Select>
      {element}
    </>
  );
}
