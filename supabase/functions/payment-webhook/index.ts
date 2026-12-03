// supabase/functions/payment-webhook/index.ts
//
// Retired endpoint: refuses every request with 410. See handler.ts for why.

import { handlePaymentWebhook } from './handler.ts';

Deno.serve(handlePaymentWebhook);
