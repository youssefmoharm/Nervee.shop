/**
 * The payment-webhook Edge Function is retired. The copy that ran in
 * production skipped its HMAC check when the caller sent any
 * `x-payment-provider` other than "paymob", so anyone who knew an order id
 * could mark that order paid or failed. These tests keep the replacement
 * inert: every request is refused, and the function has no way to reach the
 * database.
 *
 * Run: npm run test:deno
 */

import { handlePaymentWebhook } from '../../supabase/functions/payment-webhook/handler.ts';

const FUNCTION_DIR = new URL('../../supabase/functions/payment-webhook/', import.meta.url);
const URL_ = 'https://example.test/functions/v1/payment-webhook';

Deno.test('payment-webhook refuses the request that used to mark an order paid', async () => {
  const res = handlePaymentWebhook(
    new Request(URL_, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-payment-provider': 'manual' },
      body: JSON.stringify({
        order_id: '00000000-0000-4000-8000-000000000001',
        transaction_id: 'tx-1',
        status: 'paid',
      }),
    }),
  );
  if (res.status !== 410) throw new Error(`expected 410, got ${res.status}`);
  const body = await res.json();
  if (typeof body.error !== 'string') throw new Error('expected an error message');
});

Deno.test('payment-webhook refuses every method, signed or not', () => {
  const requests = [
    new Request(URL_, { method: 'POST', body: '{}' }),
    new Request(URL_, {
      method: 'POST',
      headers: { 'x-paymob-hmac': 'a'.repeat(128) },
      body: '{}',
    }),
    new Request(URL_, { method: 'GET' }),
    new Request(URL_, { method: 'OPTIONS' }),
  ];
  for (const req of requests) {
    const res = handlePaymentWebhook(req);
    if (res.status !== 410) throw new Error(`${req.method}: expected 410, got ${res.status}`);
  }
});

Deno.test('payment-webhook has no database access', async () => {
  let scanned = 0;
  for await (const entry of Deno.readDir(FUNCTION_DIR)) {
    if (!entry.isFile || !entry.name.endsWith('.ts')) continue;
    scanned++;
    const source = await Deno.readTextFile(new URL(entry.name, FUNCTION_DIR));
    for (const forbidden of [
      'createClient',
      'SUPABASE_SERVICE_ROLE_KEY',
      'supabase-js',
      '../_shared/',
    ]) {
      if (source.includes(forbidden)) {
        throw new Error(`payment-webhook/${entry.name} must stay inert but uses ${forbidden}`);
      }
    }
  }
  if (scanned < 2) throw new Error(`expected index.ts and handler.ts, scanned ${scanned}`);
});
