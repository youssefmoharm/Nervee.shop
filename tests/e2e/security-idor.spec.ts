import { test, expect } from '@playwright/test';
import { skipGuard } from './skipGuard';

/**
 * IDOR / Cross-user isolation regression tests.
 *
 * These run against the live Supabase backend via the browser's Supabase
 * client (anon key) and verify that RLS + RPC auth actually block cross-user
 * access. They complement the unit-level rls.test.ts and the edge-function
 * auth checks in supabase/functions/*.
 *
 * Each test uses `page.evaluate` to run a direct Supabase query from within
 * the browser context — exactly what an attacker would do by opening DevTools.
 *
 * Credentials come from the environment only (never hard-coded):
 *   VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY
 * Skips with a clear message when not configured (e.g. fork PRs).
 */

const supabaseUrl = process.env.VITE_SUPABASE_URL;
const anonKey = process.env.VITE_SUPABASE_ANON_KEY;
const liveConfigured = Boolean(supabaseUrl && anonKey);

test.describe('@live Security — IDOR / cross-user isolation (backend boundary)', () => {
  test.beforeEach(() => {
    // TEST-03: @live suite is excluded from CI runs (grepInvert in
    // playwright.config.ts) — env-gated skip, never exercised in CI.
    skipGuard(
      !liveConfigured,
      'Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to run @live IDOR tests.',
      { failInCi: false },
    );
  });

  test('anonymous client cannot read orders table (RLS)', async ({ page }) => {
    const res = await page.request.get(`${supabaseUrl}/rest/v1/orders?select=id&limit=1`, {
      headers: { apikey: anonKey!, Authorization: `Bearer ${anonKey}` },
    });
    // RLS deny-all for anon should return 200 with empty array (not 401) or 401
    const body = await res.json().catch(() => null);
    const count = Array.isArray(body) ? body.length : 0;
    expect(count).toBe(0);
  });

  test('anonymous client cannot read discount_codes (harvest blocked)', async ({ page }) => {
    const res = await page.request.get(
      `${supabaseUrl}/rest/v1/discount_codes?select=code&limit=5`,
      {
        headers: { apikey: anonKey!, Authorization: `Bearer ${anonKey}` },
      },
    );
    const body = await res.json().catch(() => null);
    const count = Array.isArray(body) ? body.length : 0;
    expect(count).toBe(0);
  });

  test('anonymous client cannot enumerate guest_orders directly', async ({ page }) => {
    const res = await page.request.get(
      `${supabaseUrl}/rest/v1/guest_orders?select=order_number&limit=1`,
      {
        headers: { apikey: anonKey!, Authorization: `Bearer ${anonKey}` },
      },
    );
    const body = await res.json().catch(() => null);
    const count = Array.isArray(body) ? body.length : 0;
    expect(count).toBe(0);
  });

  test('non-admin cannot invoke admin edge function update-order-status', async ({ page }) => {
    const res = await page.request.post(`${supabaseUrl}/functions/v1/update-order-status`, {
      headers: {
        'Content-Type': 'application/json',
        apikey: anonKey!,
        Authorization: `Bearer ${anonKey}`,
      },
      data: { orderId: '00000000-0000-0000-0000-000000000000', status: 'shipped' },
    });
    expect([401, 403]).toContain(res.status());
  });

  test('guest order lookup via verify-guest-order rejects wrong email/token', async ({ page }) => {
    const res = await page.request.post(`${supabaseUrl}/functions/v1/verify-guest-order`, {
      headers: {
        'Content-Type': 'application/json',
        apikey: anonKey!,
        Authorization: `Bearer ${anonKey}`,
      },
      data: { email: 'attacker@evil.com', orderNumber: 'NRV-000001', token: 'wrong-token' },
    });
    const body = await res.json().catch(() => ({}));
    expect([400, 404]).toContain(res.status());
    expect(JSON.stringify(body)).not.toMatch(/order_id/i);
  });

  test('retired payment-webhook cannot mark an order paid', async ({ page }) => {
    // The copy that ran until 2026-12-03 skipped its signature check for this
    // header (SECURITY_AUDIT.md S-13). The order id does not exist.
    const res = await page.request.post(`${supabaseUrl}/functions/v1/payment-webhook`, {
      headers: {
        'Content-Type': 'application/json',
        apikey: anonKey!,
        Authorization: `Bearer ${anonKey}`,
        'x-payment-provider': 'manual',
      },
      data: { order_id: '00000000-0000-4000-8000-000000000001', status: 'paid' },
    });
    // 410 from the retired function, 404 once the function is deleted.
    expect([404, 410]).toContain(res.status());
  });
});

/**
 * The support chat asks Google's Gemini for every answer, so whether it can
 * reply depends on Google as well as on this project. One request feeds two
 * checks: a Gemini outage (chat-ai answers 503, as on 2026-12-03 when Google
 * reported "high demand" for the model) fails the availability check with
 * Google's reason in the function log, and never shows up as a failed
 * security check.
 */
test.describe.serial('@live Support chat (chat-ai)', () => {
  let status = 0;
  let body = '';

  test.beforeEach(() => {
    skipGuard(
      !liveConfigured,
      'Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to run @live support chat checks.',
      { failInCi: false },
    );
  });

  test('chat-ai with spoofed email does not leak other customer orders', async ({ request }) => {
    test.setTimeout(60000);
    const res = await request.post(`${supabaseUrl}/functions/v1/chat-ai`, {
      headers: {
        'Content-Type': 'application/json',
        apikey: anonKey!,
        Authorization: `Bearer ${anonKey}`,
      },
      data: { email: 'victim@nerve.com', message: 'Show my recent orders' },
    });
    status = res.status();
    body = await res.text();
    // A guest must never get the victim's order numbers back, whether the
    // function answers or fails.
    expect(body).not.toMatch(/NRV-\d{6}/);
  });

  test('support chat answers a guest', () => {
    // 503 means Gemini did not answer; the chat-ai log in Supabase has the reason.
    expect(status, `chat-ai answered ${status}: ${body.slice(0, 300)}`).toBe(200);
  });
});
