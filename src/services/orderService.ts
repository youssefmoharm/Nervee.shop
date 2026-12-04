import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { logError } from '../lib/sentry';
import type { CartLine } from '../types';

export interface CheckoutInfo {
  email: string;
  firstName: string;
  lastName: string;
  phone: string;
  address: string;
  city: string;
  governorate: string;
  postalCode?: string;
  deliveryMethod: 'standard' | 'express';
  paymentMethod: 'cod';
  discountCode?: string;
}

export interface PlaceOrderResult {
  order: {
    id: string;
    order_number: string;
    subtotal: number;
    shipping_cost: number;
    discount_amount: number;
    total: number;
  } | null;
  error: string | null;
  /** Field-level validation messages from the edge function, when present. */
  details?: string[];
}

/** The JSON body of a non-2xx edge-function reply, if there is one. */
async function readErrorBody(error: unknown): Promise<unknown> {
  const context = (error as { context?: unknown } | null)?.context;
  if (!context || typeof (context as Response).json !== 'function') return null;
  try {
    return await (context as Response).clone().json();
  } catch {
    return null;
  }
}

let currentIdempotencyKey: string | null = null;

function getIdempotencyKey(): string {
  if (!currentIdempotencyKey) {
    currentIdempotencyKey = crypto.randomUUID();
  }
  return currentIdempotencyKey;
}

export function resetIdempotencyKey() {
  currentIdempotencyKey = null;
}

/**
 * The order server's `details` may be plain strings or `{ field, message }`
 * objects. Checkout renders them as text, and React crashes on an object, so
 * everything is turned into a string here.
 */
export function toDetailMessages(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const messages = raw
    .map(d => {
      if (typeof d === 'string') return d;
      if (d && typeof d === 'object' && typeof (d as { message?: unknown }).message === 'string') {
        return (d as { message: string }).message;
      }
      return null;
    })
    .filter((m): m is string => Boolean(m));
  return messages.length > 0 ? messages : undefined;
}

export const orderService = {
  /**
   * Places an order. This calls the `create-order` Supabase Edge Function,
   * which re-validates stock and re-prices every line server-side — nothing
   * about totals or availability is trusted from the client.
   *
   * Uses idempotency key to prevent duplicate orders on retry/double-click.
   * The key is generated once and reused across retries for the same checkout attempt.
   */
  async placeOrder(info: CheckoutInfo, lines: CartLine[]): Promise<PlaceOrderResult> {
    if (!isSupabaseConfigured) {
      return {
        order: null,
        error: 'Checkout is temporarily unavailable. Please try again in a few minutes.',
      };
    }

    if (!lines || lines.length === 0) {
      return { order: null, error: 'Your bag is empty. Add a piece before checking out.' };
    }

    try {
      const idempotencyKey = getIdempotencyKey();

      const { data, error } = await supabase.functions.invoke('create-order', {
        body: {
          ...info,
          idempotencyKey,
          items: lines.map(l => ({
            productId: l.productId,
            color: l.color,
            size: l.size,
            quantity: l.quantity,
            image: l.image,
          })),
        },
      });

      if (error) {
        // On a 4xx, supabase-js returns data = null and keeps the function's
        // reply on error.context. Read it, so the shopper sees "only 1 in
        // stock" or "invalid discount code" instead of a generic failure.
        const body = (await readErrorBody(error)) ?? data;
        const bodyError =
          typeof body === 'object' && body && 'error' in body
            ? (body as Record<string, unknown>).error
            : null;
        const details = toDetailMessages(
          typeof body === 'object' && body ? (body as { details?: unknown }).details : undefined,
        );
        const message =
          toDetailMessages([bodyError])?.[0] ||
          error.message ||
          'We could not place your order. Please check your connection and try again.';
        return { order: null, error: message, details };
      }

      if (data?.error) {
        const details = toDetailMessages((data as { details?: unknown }).details);
        return {
          order: null,
          error: toDetailMessages([data.error])?.[0] ?? 'We could not place your order.',
          details,
        };
      }

      // Reset idempotency key on success so next order gets a new one
      resetIdempotencyKey();
      return { order: data.order, error: null };
    } catch (err) {
      logError('placeOrder failed:', err);
      return {
        order: null,
        error: 'We could not reach the store. Please check your internet connection and try again.',
      };
    }
  },

  /** Order history for the currently signed-in customer */
  async listMine() {
    const { data, error } = await supabase
      .from('orders')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) {
      logError('Error fetching orders:', error);
      return [];
    }
    return data ?? [];
  },

  async getById(id: string) {
    const { data: order, error } = await supabase.from('orders').select('*').eq('id', id).single();
    if (error) {
      // PGRST116 = zero rows -> genuine "not found". Anything else
      // (network failure, RLS, outage) is transient: throw so callers
      // show a retry UI instead of "Order not found" (AUDIT BUG-13).
      if (error.code === 'PGRST116') return null;
      logError('Error fetching order:', error);
      throw error;
    }
    if (!order) return null;
    const { data: items, error: itemsError } = await supabase
      .from('order_items')
      .select('*')
      .eq('order_id', id);
    if (itemsError) {
      logError('Error fetching order items:', itemsError);
      throw itemsError;
    }
    return { ...order, items: items ?? [] };
  },
};
