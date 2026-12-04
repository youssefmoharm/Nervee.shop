import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('../../lib/supabase', () => ({ supabase: { rpc }, isSupabaseConfigured: true }));

import {
  flushStorefrontEvents,
  resetStorefrontEvents,
  storefrontEvents,
} from '../../lib/firstPartyEvents';

describe('first-party storefront events', () => {
  beforeEach(() => {
    rpc.mockReset();
    rpc.mockResolvedValue({ data: 1, error: null });
    resetStorefrontEvents();
    localStorage.clear();
    sessionStorage.clear();
  });
  afterEach(() => localStorage.clear());

  it('sends nothing without analytics consent', async () => {
    storefrontEvents.pageView('/shop');
    storefrontEvents.productView('tee');
    await flushStorefrontEvents();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('batches events with a session id and no personal data', async () => {
    localStorage.setItem('nerve.cookieConsent', 'granted');
    storefrontEvents.pageView('/product/tee?ref=email');
    storefrontEvents.addToCart('tee', 3);
    await flushStorefrontEvents();
    expect(rpc).toHaveBeenCalledTimes(1);
    const [fn, args] = rpc.mock.calls[0] as [string, { p_events: Record<string, unknown>[] }];
    expect(fn).toBe('track_storefront_events');
    const [view, add] = args.p_events;
    expect(view).toMatchObject({ type: 'page_view', path: '/product/tee' });
    expect(add).toMatchObject({ type: 'add_to_cart', product_id: 'tee', quantity: 3 });
    expect(view.session_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(add.session_id).toBe(view.session_id);
    for (const e of args.p_events) {
      expect(Object.keys(e)).not.toContain('email');
      expect(Object.keys(e)).not.toContain('customer_id');
    }
  });

  it('skips admin pages and repeated renders of the same page', async () => {
    localStorage.setItem('nerve.cookieConsent', 'granted');
    storefrontEvents.pageView('/admin/orders');
    storefrontEvents.pageView('/shop');
    storefrontEvents.pageView('/shop');
    await flushStorefrontEvents();
    expect((rpc.mock.calls[0][1] as { p_events: unknown[] }).p_events).toHaveLength(1);
  });

  it('sends purchases immediately and stops after a missing-function error', async () => {
    localStorage.setItem('nerve.cookieConsent', 'granted');
    rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202' } });
    storefrontEvents.purchase('9b2d6c1e-0000-4000-8000-000000000000');
    await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
    storefrontEvents.pageView('/shop');
    await flushStorefrontEvents();
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
