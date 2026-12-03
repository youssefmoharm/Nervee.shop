// supabase/functions/payment-webhook/handler.ts
//
// Retired. The store takes cash on delivery only, so nothing outside the
// admin dashboard may change an order's payment status.
//
// Until 2026-12-03 production ran a payment-webhook that was never in this
// repository. It skipped its HMAC check whenever the caller sent an
// `x-payment-provider` header other than "paymob", and it took the order id
// and status from fields the signature did not cover. Anyone who knew an
// order's id (every customer knows their own) could mark it paid or failed:
// the admin list then showed an unpaid cash order as paid, and the order no
// longer counted toward the cap on open cash-on-delivery orders.
//
// This file replaces that code on the next deploy. Delete the function in
// Supabase (Edge Functions -> payment-webhook) when convenient. If card
// payments are added later, write a new webhook that verifies the provider's
// signature over every field it acts on, with no header that turns it off.

const BODY = JSON.stringify({
  error: 'This endpoint is retired. The store takes cash on delivery only.',
});

export function handlePaymentWebhook(_req: Request): Response {
  // No request details are logged: the body may hold customer data.
  console.warn('payment-webhook is retired; request refused');
  return new Response(BODY, {
    status: 410,
    headers: { 'Content-Type': 'application/json' },
  });
}
