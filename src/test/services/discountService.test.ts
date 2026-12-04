import { beforeEach, describe, expect, it, vi } from 'vitest';

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('../../lib/supabase', () => ({ supabase: { rpc }, isSupabaseConfigured: true }));
vi.mock('../../lib/sentry', () => ({ logError: vi.fn() }));

import { discountService, isRestrictedDiscount } from '../../services/discountService';

const items = [
  { productId: 'tee', quantity: 2 },
  { productId: 'cardigan', quantity: 1 },
];

describe('discountService.validate', () => {
  beforeEach(() => rpc.mockReset());

  it('validates against the cart lines when they are given', async () => {
    rpc.mockResolvedValueOnce({
      data: [
        {
          valid: true,
          discount_type: 'percentage',
          discount_value: 10,
          discount_amount: 100,
          minimum_purchase: null,
          message: 'ok',
          applies_to: 'categories',
          eligible_subtotal: 1000,
          subtotal: 2500,
        },
      ],
      error: null,
    });
    const r = await discountService.validate(' save10 ', 2500, items);
    expect(rpc).toHaveBeenCalledWith('validate_cart_discount', {
      p_code: 'SAVE10',
      p_items: [
        { product_id: 'tee', quantity: 2 },
        { product_id: 'cardigan', quantity: 1 },
      ],
    });
    expect(r.valid).toBe(true);
    expect(r.discount).toMatchObject({
      code: 'SAVE10',
      applies_to: 'categories',
      eligible_subtotal: 1000,
      basis_subtotal: 2500,
    });
    // Restricted: only the eligible 1,000 is discounted, not the 2,500 cart.
    expect(discountService.calculateDiscount(r.discount!, 2500)).toBe(100);
  });

  it('falls back to the subtotal validator before migration 080', async () => {
    rpc
      .mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'not found' } })
      .mockResolvedValueOnce({
        data: [{ valid: true, discount_type: 'fixed', discount_value: 200 }],
        error: null,
      });
    const r = await discountService.validate('FLAT', 1500, items);
    expect(rpc.mock.calls[1][0]).toBe('validate_discount_code');
    expect(r.valid).toBe(true);
    expect(isRestrictedDiscount(r.discount)).toBe(false);
    expect(discountService.calculateDiscount(r.discount!, 1500)).toBe(200);
  });

  it('does not fall back on other errors', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: '500', message: 'boom' } });
    const r = await discountService.validate('X', 100, items);
    expect(r.valid).toBe(false);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('passes on the server message for an invalid code', async () => {
    rpc.mockResolvedValueOnce({
      data: [{ valid: false, message: 'This code does not apply to the items in your cart' }],
      error: null,
    });
    const r = await discountService.validate('CAT', 900, items);
    expect(r).toEqual({
      valid: false,
      error: 'This code does not apply to the items in your cart',
    });
  });
});

describe('discountService.calculateDiscount', () => {
  const base = {
    id: '',
    code: 'X',
    minimum_purchase: null,
    usage_limit: null,
    usage_count: 0,
    valid_from: null,
    valid_until: null,
    is_active: true,
  };

  it('rounds percentages like the database and caps fixed amounts', () => {
    expect(
      discountService.calculateDiscount(
        { ...base, discount_type: 'percentage', discount_value: 15 },
        999,
      ),
    ).toBe(150);
    expect(
      discountService.calculateDiscount(
        { ...base, discount_type: 'fixed', discount_value: 500 },
        300,
      ),
    ).toBe(300);
  });

  it('caps a restricted discount by the current subtotal', () => {
    const d = {
      ...base,
      discount_type: 'fixed' as const,
      discount_value: 400,
      applies_to: 'products',
      eligible_subtotal: 1000,
    };
    expect(discountService.calculateDiscount(d, 250)).toBe(250);
  });
});
