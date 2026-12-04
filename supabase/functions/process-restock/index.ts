// supabase/functions/process-restock/index.ts
//
// Called by the admin Product form right after saving inventory. For any
// size that now has stock > 0, emails everyone who asked to be notified
// (back_in_stock_requests) and marks them notified so they aren't emailed
// again next time stock is topped up.
//
// Deploy:
//   supabase functions deploy process-restock
//
// Admin-only: requireAdmin() checks the role grants inventory.write or
// marketing.write.

import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { getCorsHeaders } from '../_shared/cors.ts';
import { requireAdmin } from '../_shared/admin.ts';
import { sendEmail, backInStockEmail } from '../_shared/email.ts';

const STORE_URL = Deno.env.get('STORE_URL') || 'https://www.nerveey.shop';

serve(async req => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  try {
    const admin = await requireAdmin(req, supabase, ['inventory.write', 'marketing.write']);
    if (!admin) {
      return json({ error: 'Your role does not allow sending restock emails.' }, 403, corsHeaders);
    }

    const { productId, size } = await req.json();
    if (!productId || !size)
      return json({ error: 'productId and size are required.' }, 400, corsHeaders);

    const { data: inventory } = await supabase
      .from('product_inventory')
      .select('stock_quantity')
      .eq('product_id', productId)
      .eq('size', size)
      .maybeSingle();

    if (!inventory || inventory.stock_quantity <= 0) {
      return json(
        { notified: 0, message: 'This size has no stock — nothing to notify.' },
        200,
        corsHeaders,
      );
    }

    const { data: requests } = await supabase
      .from('back_in_stock_requests')
      .select('id, email')
      .eq('product_id', productId)
      .eq('size', size)
      .eq('notified', false);

    if (!requests?.length) {
      return json({ notified: 0, message: 'No one is waiting on this size.' }, 200, corsHeaders);
    }

    const { data: product } = await supabase
      .from('products')
      .select('name, slug')
      .eq('id', productId)
      .single();

    if (!product) return json({ error: 'Product not found.' }, 404, corsHeaders);

    let notified = 0;
    for (const request of requests) {
      // Respect per-type unsubscribe opt-outs before spending a send.
      const { data: allowed } = await supabase.rpc('should_send_email', {
        p_email: request.email,
        p_email_type: 'back_in_stock',
      });
      if (allowed === false) {
        await supabase
          .from('back_in_stock_requests')
          .update({ notified: true, notified_at: new Date().toISOString() })
          .eq('id', request.id);
        continue;
      }

      const sendResult = await sendEmail(
        request.email,
        `Back in Stock: ${product.name}`,
        backInStockEmail(product.name, size, `${STORE_URL}/product/${product.slug}`),
        'back_in_stock',
      );
      // Only mark notified when the email actually went out — otherwise a
      // transient Resend failure would permanently skip the waitlist member.
      if (sendResult.success) {
        await supabase
          .from('back_in_stock_requests')
          .update({ notified: true, notified_at: new Date().toISOString() })
          .eq('id', request.id);
        notified++;
      } else {
        console.error(`Back-in-stock email failed for ${request.email}:`, sendResult.error);
      }
    }

    return json({ notified }, 200, corsHeaders);
  } catch (err) {
    console.error('process-restock error:', err);
    return json(
      { error: 'Something went wrong processing restock notifications.' },
      500,
      getCorsHeaders(req),
    );
  }
});

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json' },
  });
}
