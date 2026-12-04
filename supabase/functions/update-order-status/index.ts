// supabase/functions/update-order-status/index.ts
//
// The admin dashboard's status dropdown calls this instead of writing to
// `orders` directly. It delegates the actual state change to the
// `update_order_status` Postgres function (migration 003) — a single locked
// transaction that updates status/timestamps and restocks inventory exactly
// once if the order is being cancelled/refunded — then sends the matching
// customer email. "Change the status" and "tell the customer" can't drift
// apart because they always happen from this one call.
//
// Deploy:
//   supabase functions deploy update-order-status
//
// Admin-only: requireAdmin() checks the role grants orders.write (moving an
// order to 'refunded' needs orders.refund; the database additionally
// requires verified refunds covering the amount collected).

import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { getCorsHeaders } from '../_shared/cors.ts';
import { requireAdmin } from '../_shared/admin.ts';
import {
  sendEmail,
  orderShippedEmail,
  orderDeliveredEmail,
  orderCancelledEmail,
  orderRefundedEmail,
} from '../_shared/email.ts';

const VALID_STATUSES = ['placed', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded'];

serve(async req => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  try {
    const { orderId, status, trackingNumber, trackingUrl, reason } = await req.json();
    if (!orderId || !VALID_STATUSES.includes(status)) {
      return json({ error: 'orderId and a valid status are required.' }, 400, corsHeaders);
    }

    const admin = await requireAdmin(
      req,
      supabase,
      status === 'refunded' ? 'orders.refund' : 'orders.write',
    );
    if (!admin) {
      return json(
        { error: 'Your role does not allow changing order status.' },
        403,
        corsHeaders,
      );
    }

    const { data: before } = await supabase
      .from('orders')
      .select('status')
      .eq('id', orderId)
      .maybeSingle();

    const { data: order, error } = await supabase.rpc('update_order_status', {
      p_order_id: orderId,
      p_status: status,
      p_tracking_number: trackingNumber ?? null,
      p_tracking_url: trackingUrl ?? null,
      p_reason: typeof reason === 'string' && reason.trim() ? reason.trim() : null,
      p_changed_by: admin.id,
    });

    if (error || !order) {
      return json({ error: error?.message ?? 'Could not update this order.' }, 400, corsHeaders);
    }

    // Re-saving the same status (e.g. to add a tracking number) must not
    // email the customer a second time.
    if (before?.status === status) {
      return json({ order, emailed: false }, 200, corsHeaders);
    }

    const { data: items } = await supabase
      .from('order_items')
      .select('product_name, color, size, quantity, subtotal')
      .eq('order_id', orderId);

    switch (status) {
      case 'shipped': {
        const r = await sendEmail(
          order.email,
          `Order Shipped — #${order.order_number}`,
          orderShippedEmail(order, items ?? []),
          'order_shipped',
        );
        if (!r.success) console.error('Shipped email failed:', r.error);
        break;
      }
      case 'delivered': {
        const r = await sendEmail(
          order.email,
          `Order Delivered — #${order.order_number}`,
          orderDeliveredEmail(order),
          'order_delivered',
        );
        if (!r.success) console.error('Delivered email failed:', r.error);
        break;
      }
      case 'cancelled': {
        const r = await sendEmail(
          order.email,
          `Order Cancelled — #${order.order_number}`,
          orderCancelledEmail(order),
          'transactional',
        );
        if (!r.success) console.error('Cancelled email failed:', r.error);
        break;
      }
      case 'refunded': {
        const r = await sendEmail(
          order.email,
          `Order Refunded — #${order.order_number}`,
          orderRefundedEmail(order),
          'transactional',
        );
        if (!r.success) console.error('Refunded email failed:', r.error);
        break;
      }
      // 'placed' and 'processing' get no email: 'placed' already triggered
      // the order-received email at checkout, and 'processing' is a
      // low-signal internal step.
    }

    return json({ order }, 200, corsHeaders);
  } catch (err) {
    console.error('update-order-status error:', err);
    return json({ error: 'Something went wrong updating this order.' }, 500, getCorsHeaders(req));
  }
});

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json' },
  });
}
