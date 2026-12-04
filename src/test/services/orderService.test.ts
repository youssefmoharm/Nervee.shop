import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * create-order answers 400 with { error } for out-of-stock lines, bad codes
 * and the COD limit. supabase-js hides that body on error.context, so the
 * shopper used to see a generic failure instead of the reason.
 */

const invoke = vi.hoisted(() => vi.fn());
vi.mock('../../lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: { functions: { invoke } },
}));
vi.mock('../../lib/sentry', () => ({ logError: vi.fn() }));

import { orderService, resetIdempotencyKey } from '../../services/orderService';

const info = {
  email: 'buyer@example.com',
  firstName: 'Sara',
  lastName: 'Nagy',
  phone: '01012345678',
  address: '15 Road 9, Maadi',
  city: 'Cairo',
  governorate: 'Cairo',
  deliveryMethod: 'standard' as const,
  paymentMethod: 'cod' as const,
};
const lines = [
  {
    productId: 'honey-wide-leg-denim',
    name: 'HONEY',
    slug: 'honey-wide-leg-denim',
    image: '',
    price: 1200,
    color: 'Dark Wash',
    size: '32' as never,
    quantity: 1,
  },
];

function httpError(body: unknown) {
  const err = new Error('Edge Function returned a non-2xx status code') as Error & {
    context: Response;
  };
  err.context = new Response(JSON.stringify(body), {
    status: 400,
    headers: { 'content-type': 'application/json' },
  });
  return err;
}

beforeEach(() => {
  invoke.mockReset();
  resetIdempotencyKey();
});

describe('orderService.placeOrder', () => {
  it("shows the server's reason when an order is refused", async () => {
    invoke.mockResolvedValue({
      data: null,
      error: httpError({ error: 'HONEY (size 32) only has 0 in stock', details: ['x'] }),
    });
    const result = await orderService.placeOrder(info, lines);
    expect(result.error).toBe('HONEY (size 32) only has 0 in stock');
    expect(result.details).toEqual(['x']);
  });

  it('turns { field, message } details into text so checkout cannot crash', async () => {
    invoke.mockResolvedValue({
      data: null,
      error: httpError({
        error: { field: 'size', message: 'Invalid size' },
        details: [{ field: 'size', message: 'Invalid size' }],
      }),
    });
    const result = await orderService.placeOrder(info, lines);
    expect(result.error).toBe('Invalid size');
    expect(result.details).toEqual(['Invalid size']);
  });

  it('keeps one attempt key across retries and starts a new one after success', async () => {
    invoke.mockResolvedValueOnce({ data: null, error: httpError({ error: 'busy' }) });
    invoke.mockResolvedValueOnce({ data: { order: { id: 'o1' } }, error: null });
    invoke.mockResolvedValueOnce({ data: { order: { id: 'o2' } }, error: null });

    await orderService.placeOrder(info, lines);
    await orderService.placeOrder(info, lines);
    await orderService.placeOrder(info, lines);

    const keys = invoke.mock.calls.map(c => c[1].body.idempotencyKey);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[1]);
  });

  it('never sends prices; the server prices every line', async () => {
    invoke.mockResolvedValue({ data: { order: { id: 'o1' } }, error: null });
    await orderService.placeOrder(info, lines);
    const sent = invoke.mock.calls[0][1].body;
    expect(sent.items[0]).toEqual({
      productId: 'honey-wide-leg-denim',
      color: 'Dark Wash',
      size: '32',
      quantity: 1,
      image: '',
    });
  });
});
