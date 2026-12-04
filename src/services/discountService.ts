import { logError } from '../lib/sentry';
import { supabase, isSupabaseConfigured } from '../lib/supabase';

export interface DiscountCode {
  id: string;
  code: string;
  discount_type: 'percentage' | 'fixed';
  discount_value: number;
  discount_amount?: number;
  minimum_purchase: number | null;
  usage_limit: number | null;
  usage_count: number;
  valid_from: string | null;
  valid_until: string | null;
  is_active: boolean;
  /** 'all' or a restriction (categories / products); set by validate_cart_discount. */
  applies_to?: string;
  /** Cart subtotal of the lines the code applies to, when it was validated. */
  eligible_subtotal?: number;
  /** Whole-cart subtotal the server saw when it validated the code. */
  basis_subtotal?: number;
}

/** A cart line as the server validator needs it (prices are read server-side). */
export interface DiscountCartItem {
  productId: string;
  quantity: number;
}

export interface DiscountResult {
  valid: boolean;
  discount?: DiscountCode;
  error?: string;
}

interface DiscountRow {
  valid: boolean;
  discount_type: 'percentage' | 'fixed';
  discount_value: number;
  discount_amount?: number;
  minimum_purchase?: number | null;
  message?: string | null;
  applies_to?: string | null;
  eligible_subtotal?: number | null;
  subtotal?: number | null;
}

/** PostgREST / Postgres "function does not exist": migration 079 not applied yet. */
function isMissingFunction(error: { code?: string } | null): boolean {
  return !!error && (error.code === 'PGRST202' || error.code === '42883');
}

/** Same rounding as compute_discount_amount() in the database. */
function amountFor(type: DiscountCode['discount_type'], value: number, eligible: number): number {
  if (eligible <= 0) return 0;
  if (type === 'percentage') return Math.min(Math.round((eligible * value) / 100), eligible);
  return Math.min(value, eligible);
}

/** True when the code only covers some products or categories. */
export function isRestrictedDiscount(discount: DiscountCode | undefined | null): boolean {
  return !!discount?.applies_to && discount.applies_to !== 'all';
}

function toDiscount(code: string, row: DiscountRow): DiscountCode {
  return {
    id: '',
    code,
    discount_type: row.discount_type,
    discount_value: row.discount_value,
    discount_amount: row.discount_amount,
    minimum_purchase: row.minimum_purchase ?? null,
    usage_limit: null,
    usage_count: 0,
    valid_from: null,
    valid_until: null,
    is_active: true,
    applies_to: row.applies_to ?? undefined,
    eligible_subtotal:
      typeof row.eligible_subtotal === 'number' ? row.eligible_subtotal : undefined,
    basis_subtotal: typeof row.subtotal === 'number' ? row.subtotal : undefined,
  };
}

export const discountService = {
  /**
   * Validate a discount code. With cart lines it uses validate_cart_discount,
   * which prices the lines server-side and honours category/product
   * restrictions; without them (or before migration 079) it falls back to the
   * subtotal-only validate_discount_code. place_order re-checks either way.
   */
  async validate(
    code: string,
    subtotal: number,
    items?: DiscountCartItem[],
  ): Promise<DiscountResult> {
    if (!isSupabaseConfigured) {
      return { valid: false, error: 'Supabase not configured' };
    }

    if (!code || code.trim() === '') {
      return { valid: false, error: 'Please enter a discount code' };
    }

    try {
      const lines = (items ?? []).filter(i => i.productId && i.quantity > 0).slice(0, 50);
      if (lines.length > 0) {
        const cart = await supabase.rpc('validate_cart_discount', {
          p_code: code.toUpperCase().trim(),
          p_items: lines.map(i => ({
            product_id: i.productId,
            quantity: Math.min(Math.round(i.quantity), 10),
          })),
        });
        if (!cart.error) {
          const row = (Array.isArray(cart.data) ? cart.data[0] : cart.data) as
            | DiscountRow
            | undefined;
          if (!row || row.valid !== true) {
            return { valid: false, error: row?.message?.trim() || 'Invalid discount code' };
          }
          return { valid: true, discount: toDiscount(code.toUpperCase().trim(), row) };
        }
        if (!isMissingFunction(cart.error)) {
          logError('discountService.validate cart rpc failed:', cart.error);
          return { valid: false, error: 'Could not validate the discount code. Please try again.' };
        }
      }

      const { data, error } = await supabase.rpc('validate_discount_code', {
        p_code: code.toUpperCase().trim(),
        p_subtotal: Math.round(subtotal),
      });

      if (error) {
        logError('discountService.validate rpc failed:', error);
        return { valid: false, error: 'Could not validate the discount code. Please try again.' };
      }

      const row = (Array.isArray(data) ? data[0] : data) as DiscountRow | undefined;
      if (!row || row.valid !== true) {
        return {
          valid: false,
          error: row?.message?.trim() || 'Invalid discount code',
        };
      }

      return { valid: true, discount: toDiscount(code.toUpperCase().trim(), row) };
    } catch (err) {
      logError('discountService.validate failed:', err);
      return { valid: false, error: 'Network error. Please try again.' };
    }
  },

  /**
   * Calculate the discount amount
   */
  calculateDiscount(discount: DiscountCode, subtotal: number): number {
    // Restricted codes only discount the eligible lines; the eligible amount is
    // re-fetched whenever the cart changes (see Cart / Checkout), and capped by
    // the current subtotal so a shrinking cart never over-discounts.
    const eligible = isRestrictedDiscount(discount)
      ? Math.min(discount.eligible_subtotal ?? 0, subtotal)
      : subtotal;
    return amountFor(discount.discount_type, discount.discount_value, eligible);
  },

  /** Cart lines in the shape validate() expects. */
  toItems(lines: { productId: string; quantity: number }[]): DiscountCartItem[] {
    return lines.map(l => ({ productId: l.productId, quantity: l.quantity }));
  },

  /**
   * Apply the discount code to subtotal and get final amount
   */
  calculateFinalAmount(
    discount: DiscountCode,
    subtotal: number,
  ): {
    discountAmount: number;
    finalAmount: number;
  } {
    const discountAmount = this.calculateDiscount(discount, subtotal);
    const finalAmount = subtotal - discountAmount;
    return { discountAmount, finalAmount };
  },
};
