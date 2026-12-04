import { supabase } from '../../lib/supabase';
import { rpc, toAdminError } from './rpc';
import { rpcRange, type Grain, type Period, type ReportRange } from './dates';
import type { PeriodMetrics } from './metrics';

/**
 * Typed wrappers over the admin RPCs (migrations 078–085). Each wrapper
 * names the RPC once, so pages never pass raw strings around, and every
 * result type mirrors the jsonb the database builds.
 */

// ---------------------------------------------------------------------------
// Shared
// ---------------------------------------------------------------------------

export type OrderStatus =
  | 'placed'
  | 'processing'
  | 'shipped'
  | 'delivered'
  | 'cancelled'
  | 'refunded';
export type ProductStatus = 'draft' | 'active' | 'archived';

export const CATEGORIES = [
  'T-Shirts',
  'Cardigans',
  'Pants',
  'Denim',
  'Tops',
  'Jackets',
  'Caps',
  'Accessories',
] as const;
/** Letter sizes offered as one-click choices; any other label (e.g. 32) can be typed. */
export const STANDARD_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL'] as const;
const LETTER_ORDER = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'];
/** Same rule as admin_save_product: 1-12 letters, numbers, spaces or . / + - */
export const SIZE_LABEL_RE = /^[A-Za-z0-9]([A-Za-z0-9 ./+-]{0,10}[A-Za-z0-9.+])?$/;

/** Display order (mirrors size_sort_key): letter sizes, then numbers by value, then the rest. */
export function compareSizes(a: string, b: string): number {
  const key = (s: string): [number, number, string] => {
    const t = s.trim();
    const letter = LETTER_ORDER.indexOf(t.toUpperCase());
    if (letter >= 0) return [1, letter, ''];
    if (/^[0-9]{1,4}([.][0-9]{1,2})?$/.test(t)) return [2, Number(t), ''];
    return [3, 0, t.toLowerCase()];
  };
  const [ga, na, ta] = key(a);
  const [gb, nb, tb] = key(b);
  return ga - gb || na - nb || (ta < tb ? -1 : ta > tb ? 1 : 0);
}

/** Unique labels (case-insensitive) in display order. */
export function sortedSizes(labels: Iterable<string>): string[] {
  const seen = new Map<string, string>();
  for (const l of labels) if (l && !seen.has(l.toUpperCase())) seen.set(l.toUpperCase(), l);
  return [...seen.values()].sort(compareSizes);
}

/** Tidy a typed label: trim, single spaces, upper-case letters ("one size" -> "ONE SIZE"). */
export function normalizeSizeLabel(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toUpperCase();
}

/** Comparison window to send even when the UI hides comparisons. */
export function comparisonPeriod(range: ReportRange): Period {
  if (range.previous) return range.previous;
  const span = range.current.to.getTime() - range.current.from.getTime();
  return { from: new Date(range.current.from.getTime() - span), to: range.current.from };
}

function prevArgs(range: ReportRange) {
  const p = comparisonPeriod(range);
  return { p_prev_from: p.from.toISOString(), p_prev_to: p.to.toISOString() };
}

// ---------------------------------------------------------------------------
// Overview & analytics
// ---------------------------------------------------------------------------

export interface KpiNow {
  open_orders: number;
  awaiting_confirmation: number;
  awaiting_shipment: number;
  in_transit: number;
  unpaid_open: number;
  low_stock_skus: number;
  out_of_stock_skus: number;
  active_products: number;
  draft_products: number;
  products_added: number;
  products_added_previous: number;
  total_customers: number;
  pending_returns: number;
  pending_refunds: number;
  tracking_since: string | null;
}

export interface KpiResult {
  current: PeriodMetrics;
  previous: PeriodMetrics;
  now: KpiNow;
  can_view_revenue: boolean;
  can_view_costs: boolean;
}

export interface SeriesPoint {
  bucket: string;
  orders: number;
  units: number;
  gross_sales?: number;
  discounts?: number;
  shipping?: number;
  total_revenue?: number;
  refunds?: number;
  customers: number;
  new_customers: number;
}

export type ItemDimension = 'product' | 'category' | 'collection' | 'size' | 'color';
export type OrderDimension =
  | 'payment_method'
  | 'delivery_method'
  | 'governorate'
  | 'city'
  | 'discount_code'
  | 'status';

export interface ItemBreakdownRow {
  key: string;
  label: string;
  orders: number;
  units: number;
  revenue: number;
  cogs: number | null;
  costed_units: number | null;
  costed_revenue: number | null;
}

export interface OrderBreakdownRow {
  key: string;
  label: string;
  orders: number;
  orders_placed: number;
  cancelled: number;
  revenue: number;
  gross_sales: number;
  discounts: number;
  customers: number;
  collected: number;
}

export interface ProductPerformanceRow {
  id: string;
  name: string;
  category: string;
  status: ProductStatus;
  price: number;
  image: string | null;
  created_at: string;
  units: number;
  revenue: number;
  orders: number;
  prev_units: number;
  prev_revenue: number;
  views: number;
  view_sessions: number;
  cart_sessions: number;
  purchase_sessions: number;
  return_orders: number;
  available: number;
  cogs: number | null;
  costed_units: number | null;
  costed_revenue: number | null;
}

export interface ProductAnalytics {
  product: {
    id: string;
    name: string;
    sku: string | null;
    category: string;
    price: number;
    status: ProductStatus;
    created_at: string;
    unit_cost: number | null;
  };
  totals: {
    units: number;
    revenue: number;
    orders: number;
    cogs: number | null;
    costed_units: number | null;
  };
  lifetime: { units: number; revenue: number; orders: number };
  events: { views: number; view_sessions: number; cart_sessions: number };
  purchase_sessions: number;
  returns: { orders_with_product: number; return_requests: number; completed_returns: number };
  inventory: { size: string; available: number; threshold: number; reserved: number }[];
  series: { bucket: string; units: number; revenue: number }[];
  by_size: { key: string; units: number; revenue: number }[];
  by_color: { key: string; units: number; revenue: number }[];
  category_average: { products: number; units: number; revenue: number };
}

export interface CustomerAnalytics {
  buyers: number;
  new_buyers: number;
  returning_buyers: number;
  previous_buyers: number;
  retained_buyers: number;
  customers_with_orders: number;
  repeat_customers: number;
  lifetime_revenue: number;
  lifetime_orders: number;
  registered_accounts: number;
  new_accounts: number;
  series: { bucket: string; new: number; returning: number }[];
  ltv_distribution: { band: string; customers: number }[];
  top_customers:
    | {
        email_key: string;
        name: string | null;
        orders: number;
        total_spent: number;
        last_order_at: string | null;
      }[]
    | null;
  acquisition: { source: string; orders: number; revenue: number }[];
}

export interface FunnelResult {
  tracking_since: string | null;
  sessions: number;
  product_view_sessions: number;
  add_to_cart_sessions: number;
  checkout_sessions: number;
  purchase_sessions: number;
  product_views: number;
  add_to_carts: number;
  by_device: { device: string; sessions: number; purchase_sessions: number }[];
  by_source: { source: string; sessions: number; purchase_sessions: number }[];
  abandoned_carts: {
    carts: number;
    value: number;
    emails_sent: number;
    recovered: number;
    recovered_value: number;
  };
}

export interface GeoResult {
  governorates: {
    governorate: string;
    orders: number;
    orders_placed: number;
    cancelled: number;
    revenue: number;
    customers: number;
    avg_delivery_days: number | null;
  }[];
  cities: {
    city: string;
    governorate: string;
    orders: number;
    revenue: number;
    customers: number;
  }[];
}

export interface FinanceSeriesPoint {
  bucket: string;
  orders: number;
  gross_sales: number;
  discounts: number;
  refunds: number;
  shipping: number;
  total_revenue: number;
  cogs: number;
  costed_units: number;
  kept_units: number;
  expenses: number;
  payment_fees: number;
}

export interface FinanceReport {
  summary: PeriodMetrics;
  expenses_total: number;
  expenses_by_category: { category: string; amount: number; entries: number }[];
  series: FinanceSeriesPoint[];
  /** Active products with no recorded unit cost. */
  products_without_cost: number;
}

export interface RefundReportRow {
  id: string;
  order_id: string;
  order_number: string;
  amount: number;
  status: string;
  method: string | null;
  reason: string | null;
  reference: string | null;
  created_at: string;
  verified_at: string | null;
  created_by: string | null;
  verified_by: string | null;
  failure_reason: string | null;
}

export interface DiscountCode {
  id: string;
  code: string;
  description: string | null;
  discount_type: 'percentage' | 'fixed';
  discount_value: number;
  minimum_purchase: number | null;
  usage_limit: number | null;
  usage_count: number | null;
  valid_from: string | null;
  valid_until: string | null;
  is_active: boolean | null;
  applies_to: 'all' | 'products' | 'categories';
  product_ids: string[];
  categories: string[];
  campaign: string | null;
  created_at: string | null;
}

export interface DiscountPerformance {
  codes: (DiscountCode & {
    orders: number;
    revenue: number;
    gross_sales: number;
    discount_given: number;
    customers: number;
    new_customers: number;
  })[];
  totals: {
    orders: number;
    discounted_orders: number;
    attributed_orders: number;
    discount_given: number;
    revenue: number;
  };
  recovery: {
    carts: number;
    value: number;
    emails_sent: number;
    recovered: number;
    recovered_value: number;
  };
  newsletter: { active: number; new: number; unsubscribed: number };
}

export interface ActivityItem {
  type: string;
  at: string;
  title: string;
  detail: string | null;
  link: string | null;
  actor: string | null;
}

export interface SearchResults {
  orders: {
    id: string;
    order_number: string;
    status: string;
    payment_status: string | null;
    total: number;
    placed_at: string;
    customer: string;
  }[];
  products: {
    id: string;
    name: string;
    sku: string | null;
    category: string;
    status: string;
    price: number;
    image: string | null;
  }[];
  customers: {
    email_key: string;
    name: string | null;
    email: string;
    orders: number;
    total_spent: number;
  }[];
  discounts: {
    id: string;
    code: string;
    discount_type: string;
    discount_value: number;
    is_active: boolean | null;
    campaign: string | null;
  }[];
  categories: { category: string; products: number }[];
}

export interface SystemHealth {
  checked_at: string;
  email: {
    sent_7d: number;
    failed_7d: number;
    by_type: { type: string; sent: number; failed: number }[];
    last_failure: { at: string; type: string; error: string } | null;
  };
  jobs:
    | {
        name: string;
        schedule: string;
        active: boolean;
        last_run?: string | null;
        last_status?: string | null;
        last_message?: string | null;
        failures_7d?: number;
      }[]
    | null;
  payments: { captured_30d: number; failed_30d: number; pending_30d: number };
  orders: {
    stale_placed: number;
    stale_shipped: number;
    delivered_unpaid: number;
    last_order_at: string | null;
  };
  tracking: { events_24h: number; last_event_at: string | null; tracking_since: string | null };
  inventory: {
    movements_24h: number;
    last_movement_at: string | null;
    skus_without_ledger: number;
    ledger_mismatches: number;
  };
  notifications_24h: number;
  audit_entries_24h: number;
}

export const analytics = {
  kpis: (range: ReportRange) =>
    rpc<KpiResult>('admin_kpis', { ...rpcRange(range.current), ...prevArgs(range) }),
  timeseries: (p: Period, grain: Grain, tz: string) =>
    rpc<SeriesPoint[]>('admin_sales_timeseries', { ...rpcRange(p), p_grain: grain, p_tz: tz }),
  itemBreakdown: (p: Period, dimension: ItemDimension, limit = 10) =>
    rpc<ItemBreakdownRow[]>('admin_sales_breakdown', {
      ...rpcRange(p),
      p_dimension: dimension,
      p_limit: limit,
    }),
  orderBreakdown: (p: Period, dimension: OrderDimension, limit = 10) =>
    rpc<OrderBreakdownRow[]>('admin_sales_breakdown', {
      ...rpcRange(p),
      p_dimension: dimension,
      p_limit: limit,
    }),
  productPerformance: (range: ReportRange) =>
    rpc<ProductPerformanceRow[]>('admin_product_performance', {
      ...rpcRange(range.current),
      ...prevArgs(range),
    }),
  productAnalytics: (productId: string, p: Period, tz: string) =>
    rpc<ProductAnalytics | null>('admin_product_analytics', {
      p_product_id: productId,
      ...rpcRange(p),
      p_tz: tz,
    }),
  customers: (p: Period, grain: Grain, tz: string) =>
    rpc<CustomerAnalytics>('admin_customer_analytics', {
      ...rpcRange(p),
      p_grain: grain,
      p_tz: tz,
    }),
  funnel: (p: Period) => rpc<FunnelResult>('admin_conversion_funnel', rpcRange(p)),
  geo: (p: Period) => rpc<GeoResult>('admin_geo_breakdown', rpcRange(p)),
  finance: (p: Period, grain: Grain, tz: string) =>
    rpc<FinanceReport>('admin_finance_report', {
      ...rpcRange(p),
      p_grain: grain === 'hour' ? 'day' : grain,
      p_tz: tz,
    }),
  refunds: (p: Period) => rpc<RefundReportRow[]>('admin_refund_report', rpcRange(p)),
  discounts: (p: Period) => rpc<DiscountPerformance>('admin_discount_performance', rpcRange(p)),
  activity: (limit = 30) => rpc<ActivityItem[]>('admin_activity_feed', { p_limit: limit }),
  search: (query: string) => rpc<SearchResults>('admin_global_search', { p_query: query }),
  health: () => rpc<SystemHealth>('admin_system_health'),
};

// ---------------------------------------------------------------------------
// Products & inventory
// ---------------------------------------------------------------------------

export interface ProductListRow {
  id: string;
  name: string;
  slug: string;
  sku: string | null;
  category: string;
  subcategory: string | null;
  price: number;
  compare_at_price: number | null;
  status: ProductStatus;
  is_featured: boolean;
  is_best_seller: boolean | null;
  badge: string | null;
  created_at: string;
  updated_at: string | null;
  tags: string[];
  image: string | null;
  stock: number;
  sizes: number;
  out_sizes: number;
  low_sizes: number;
  units_sold: number;
  revenue: number | null;
}

export interface ProductListParams {
  search?: string;
  category?: string;
  status?: string;
  stock?: '' | 'out' | 'low' | 'in';
  sort?: string;
  limit: number;
  offset: number;
}

export interface ProductPayload {
  id?: string;
  name: string;
  slug?: string;
  status: ProductStatus;
  price: number;
  compare_at_price: number | null;
  weight_grams: number | null;
  sku: string | null;
  category: string;
  subcategory: string | null;
  collection_id: string | null;
  badge: string | null;
  is_best_seller: boolean;
  is_featured: boolean;
  description: string;
  short_description: string | null;
  material: string;
  care: string[];
  fit_notes: string | null;
  tags: string[];
  seo_title: string | null;
  seo_description: string | null;
  gallery: string[];
  image_alts: Record<string, string>;
  colors: { name: string; hex: string; image: string; hover_image: string | null }[];
  sizes: { size: string; initial_quantity?: number; low_stock_threshold?: number }[];
  unit_cost?: number | null;
}

export type BulkProductAction =
  | 'set_status'
  | 'set_featured'
  | 'set_category'
  | 'set_collection'
  | 'add_tag'
  | 'remove_tag'
  | 'adjust_price_percent'
  | 'set_price';

export interface InventorySize {
  size: string;
  available: number;
  reserved: number;
  threshold: number;
}

export interface InventoryRow {
  id: string;
  name: string;
  slug: string;
  sku: string | null;
  category: string;
  status: ProductStatus;
  price: number;
  image: string | null;
  sizes: InventorySize[];
  available: number;
  reserved: number;
  any_out: boolean;
  any_low: boolean;
  unit_cost: number | null;
}

export interface InventoryOverview {
  summary: {
    skus: number;
    products: number;
    available_units: number;
    reserved_units: number;
    on_hand_units: number;
    out_of_stock_skus: number;
    low_stock_skus: number;
    retail_value: number;
    cost_value: number | null;
    cost_coverage_units: number | null;
  };
  total: number;
  rows: InventoryRow[];
}

export type StockMode = 'set' | 'add' | 'remove';

export const INVENTORY_REASONS = [
  { value: 'restock', label: 'Restock / received' },
  { value: 'correction', label: 'Stock count correction' },
  { value: 'damaged', label: 'Damaged' },
  { value: 'lost', label: 'Lost / missing' },
  { value: 'return_restock', label: 'Customer return restocked' },
  { value: 'manual_adjustment', label: 'Other adjustment' },
] as const;

/** Every reason the ledger records (manual reasons above plus automatic ones). */
export const MOVEMENT_REASON_LABEL: Record<string, string> = {
  initial: 'Opening stock',
  restock: 'Restock',
  correction: 'Count correction',
  damaged: 'Damaged',
  lost: 'Lost',
  return_restock: 'Return restocked',
  manual_adjustment: 'Manual adjustment',
  order_placed: 'Order placed',
  order_cancelled: 'Order cancelled',
  order_refunded: 'Order refunded',
  product_deleted: 'Product deleted',
};

export const catalog = {
  list: (p: ProductListParams) =>
    rpc<{ total: number; rows: ProductListRow[] }>('admin_product_list', {
      p_search: p.search || null,
      p_category: p.category || null,
      p_status: p.status || null,
      p_stock: p.stock || null,
      p_sort: p.sort || null,
      p_limit: p.limit,
      p_offset: p.offset,
    }),
  save: (payload: ProductPayload) =>
    rpc<{ id: string; slug: string; created: boolean }>('admin_save_product', { p: payload }),
  /** Returns the number of products changed. */
  bulk: (ids: string[], action: BulkProductAction, value: Record<string, unknown>) =>
    rpc<number>('admin_bulk_update_products', { p_ids: ids, p_action: action, p_value: value }),
  remove: (ids: string[]) =>
    rpc<{ deleted: number; archived: number }>('admin_delete_products', { p_ids: ids }),
  inventory: (p: {
    search?: string;
    category?: string;
    stock?: string;
    limit: number;
    offset: number;
  }) =>
    rpc<InventoryOverview>('admin_inventory_overview', {
      p_search: p.search || null,
      p_category: p.category || null,
      p_stock: p.stock || null,
      p_limit: p.limit,
      p_offset: p.offset,
    }),
  adjust: (args: {
    productId: string;
    size: string;
    mode: StockMode;
    quantity: number;
    reason: string;
    note: string | null;
  }) =>
    rpc<unknown>('admin_adjust_inventory', {
      p_product_id: args.productId,
      p_size: args.size,
      p_mode: args.mode,
      p_quantity: args.quantity,
      p_reason: args.reason,
      p_note: args.note,
    }),
  bulkAdjust: (
    changes: { product_id: string; size: string; mode: StockMode; quantity: number }[],
    reason: string,
    note: string | null,
  ) =>
    rpc<number>('admin_bulk_adjust_inventory', {
      p_changes: changes,
      p_reason: reason,
      p_note: note,
    }),
  /** size null = every size of the product. Returns rows changed. */
  setThreshold: (productId: string, size: string | null, threshold: number) =>
    rpc<number>('admin_set_low_stock_threshold', {
      p_product_id: productId,
      p_size: size,
      p_threshold: threshold,
    }),
  /** Returns the number of order items that received a cost. */
  backfillCosts: (p: Period) => rpc<number>('admin_backfill_order_costs', rpcRange(p)),
};

// ---------------------------------------------------------------------------
// Orders, refunds, returns
// ---------------------------------------------------------------------------

export interface OrderRow {
  id: string;
  order_number: string;
  email: string;
  first_name: string;
  last_name: string;
  phone?: string;
  total: number;
  status: OrderStatus;
  payment_status: string | null;
  payment_provider: string | null;
  governorate?: string;
  city?: string;
  delivery_method?: string;
  discount_code?: string | null;
  placed_at?: string | null;
  created_at: string;
}

export interface OrderDetail {
  order: OrderRow & {
    customer_id: string | null;
    address: string;
    postal_code: string | null;
    subtotal: number;
    shipping_cost: number;
    discount_amount: number | null;
    tracking_number: string | null;
    tracking_url: string | null;
    shipped_at: string | null;
    delivered_at: string | null;
    cancelled_at: string | null;
    paid_at: string | null;
    refunded_at: string | null;
  };
  items: {
    id: string;
    product_id: string | null;
    product_name: string;
    product_slug: string;
    color: string;
    size: string;
    image: string;
    price: number;
    quantity: number;
    subtotal: number;
    unit_cost: number | null;
    cost_source: string | null;
    sku: string | null;
    product_status: string | null;
  }[];
  history: {
    from_status: string | null;
    to_status: string;
    reason: string | null;
    created_at: string;
    changed_by_email: string | null;
  }[];
  payments: {
    id: string;
    provider: string;
    amount: number;
    status: string;
    transaction_id: string | null;
    created_at: string;
    source: string | null;
  }[];
  refunds: {
    id: string;
    amount: number;
    status: string;
    reason: string | null;
    method: string | null;
    reference: string | null;
    created_at: string;
    verified_at: string | null;
    verification_note: string | null;
    failure_reason: string | null;
    created_by_email: string | null;
    verified_by_email: string | null;
    return_request_id: string | null;
  }[];
  returns: {
    id: string;
    type: string;
    reason: string;
    status: string;
    requested_at: string;
    resolved_at: string | null;
    resolution_note: string | null;
  }[];
  notes: AdminNote[];
  customer: {
    registered: boolean;
    orders_count: number;
    lifetime_value: number;
    first_order_at: string | null;
  };
  payment_summary: { paid: number; refunded: number; refund_pending: number; refundable: number };
  allowed_transitions: OrderStatus[];
  can_view_costs: boolean;
}

export interface QueueCounts {
  placed: number;
  processing: number;
  shipped: number;
  delivered: number;
  cancelled: number;
  refunded: number;
  unpaid_open: number;
  stale_placed: number;
  stale_shipped: number;
  pending_returns: number;
  approved_returns: number;
  pending_refunds: number;
}

export const REFUND_METHODS = [
  { value: 'cash', label: 'Cash' },
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'instapay', label: 'InstaPay' },
  { value: 'mobile_wallet', label: 'Mobile wallet' },
  { value: 'card', label: 'Card reversal' },
  { value: 'other', label: 'Other' },
] as const;

export const orders = {
  detail: (id: string) => rpc<OrderDetail | null>('admin_order_detail', { p_order_id: id }),
  queue: () => rpc<QueueCounts>('admin_order_queue_counts'),
  /** Status changes go through the edge function (it also emails the customer). */
  async setStatus(
    orderId: string,
    status: OrderStatus,
    extra: { trackingNumber?: string; trackingUrl?: string; reason?: string } = {},
  ) {
    const { data, error } = await supabase.functions.invoke('update-order-status', {
      body: { orderId, status, ...extra },
    });
    if (error) {
      // FunctionsHttpError carries the response; surface the server's message.
      let message = error.message;
      const ctx = (error as { context?: Response }).context;
      if (ctx && typeof ctx.json === 'function') {
        try {
          const body = await ctx.json();
          if (body?.error) message = String(body.error);
        } catch {
          /* keep generic message */
        }
      }
      throw toAdminError({
        code: /role does not allow/i.test(message) ? '42501' : 'P0001',
        message,
      });
    }
    if (data?.error) throw toAdminError({ code: 'P0001', message: String(data.error) });
    return data as { order: OrderRow; emailed?: boolean };
  },
  createRefund: (args: {
    orderId: string;
    amount: number;
    method: string;
    reason: string;
    returnRequestId?: string | null;
  }) =>
    rpc<{ id: string; status: string }>('admin_create_refund', {
      p_order_id: args.orderId,
      p_amount: args.amount,
      p_method: args.method,
      p_reason: args.reason,
      p_return_request_id: args.returnRequestId ?? null,
    }),
  completeRefund: (refundId: string, reference: string, note: string | null) =>
    rpc<unknown>('admin_complete_refund', {
      p_refund_id: refundId,
      p_reference: reference,
      p_note: note,
    }),
  failRefund: (refundId: string, reason: string) =>
    rpc<unknown>('admin_fail_refund', { p_refund_id: refundId, p_reason: reason }),
  resolveReturn: (
    id: string,
    status: 'approved' | 'rejected' | 'completed',
    expected: string,
    note: string | null,
  ) =>
    rpc<void>('resolve_return_request', {
      p_id: id,
      p_status: status,
      p_expected_status: expected,
      p_note: note,
    }),
};

// ---------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------

export type NoteEntity = 'order' | 'customer' | 'return' | 'product' | 'support_ticket';

export interface AdminNote {
  id: string;
  body: string;
  author_email: string | null;
  created_at: string;
}

export const notes = {
  async list(entity: NoteEntity, entityId: string): Promise<AdminNote[]> {
    const { data, error } = await supabase
      .from('admin_notes')
      .select('id, body, author_email, created_at')
      .eq('entity_type', entity)
      .eq('entity_id', entityId)
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) throw toAdminError(error);
    return (data ?? []) as AdminNote[];
  },
  add: (entity: NoteEntity, entityId: string, body: string) =>
    rpc<AdminNote>('admin_add_note', {
      p_entity_type: entity,
      p_entity_id: entityId,
      p_body: body,
    }),
};

// ---------------------------------------------------------------------------
// Customers
// ---------------------------------------------------------------------------

export type Lifecycle = 'no_orders' | 'new' | 'active' | 'inactive';

export interface CustomerRow {
  email_key: string;
  customer_id: string | null;
  name: string | null;
  email: string;
  phone: string | null;
  governorate: string | null;
  city: string | null;
  registered_at: string | null;
  orders: number;
  kept_orders: number;
  cancelled_orders: number;
  total_spent: number;
  first_order_at: string | null;
  last_order_at: string | null;
  aov: number | null;
  lifecycle: Lifecycle;
}

export interface SegmentRules {
  min_orders?: number;
  max_orders?: number;
  min_spent?: number;
  max_spent?: number;
  first_order_within_days?: number;
  last_order_within_days?: number;
  no_order_within_days?: number;
  has_cancelled_orders?: boolean;
  registered?: boolean;
  governorate?: string;
}

export interface SegmentSummary {
  id: string;
  name: string;
  description: string;
  rules: SegmentRules;
  is_system: boolean;
  customers: number;
  total_spent: number;
}

export interface CustomerProfile {
  customer: CustomerRow & {
    purchase_interval_days: number | null;
    profile: { gender: string | null; date_of_birth: string | null; city: string | null } | null;
  };
  addresses: {
    label: string | null;
    address: string | null;
    city: string | null;
    governorate: string | null;
    postal_code: string | null;
    is_default: boolean | null;
  }[];
  orders: {
    id: string;
    order_number: string;
    placed_at: string;
    status: OrderStatus;
    payment_status: string | null;
    total: number;
    discount_code: string | null;
    items: number;
  }[];
  favorite_categories: { category: string; units: number }[];
  recent_products: {
    product_id: string | null;
    name: string;
    image: string | null;
    units: number;
    last_bought: string;
  }[];
  refunds: {
    id: string;
    order_number: string;
    order_id: string;
    amount: number;
    status: string;
    reason: string | null;
    created_at: string;
  }[];
  returns: {
    id: string;
    order_number: string;
    type: string;
    status: string;
    reason: string;
    requested_at: string;
  }[];
  support: {
    tickets: {
      id: string;
      ticket_number: string;
      subject: string;
      status: string;
      priority: string | null;
      created_at: string;
    }[];
    messages: { id: string; subject: string; status: string | null; created_at: string }[];
  } | null;
  notes: AdminNote[];
  segments: string[];
}

export const customers = {
  list: (p: { search?: string; segment?: string; sort?: string; limit: number; offset: number }) =>
    rpc<{ total: number; rows: CustomerRow[] }>('admin_customer_list', {
      p_search: p.search || null,
      p_segment: p.segment || null,
      p_sort: p.sort || null,
      p_limit: p.limit,
      p_offset: p.offset,
    }),
  segments: () => rpc<SegmentSummary[]>('admin_segment_summary'),
  profile: (key: string) => rpc<CustomerProfile | null>('admin_customer_profile', { p_key: key }),
};

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

export const NOTIFICATION_CATEGORIES = [
  'orders',
  'payments',
  'inventory',
  'returns',
  'support',
  'sales',
  'system',
] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export interface AdminNotification {
  id: string;
  category: NotificationCategory;
  severity: 'info' | 'warning' | 'critical' | 'success';
  title: string;
  body: string | null;
  link: string | null;
  entity_type: string | null;
  entity_id: string | null;
  created_at: string;
  read: boolean;
}

export const notifications = {
  list: (
    p: {
      limit?: number;
      before?: string | null;
      category?: string | null;
      unreadOnly?: boolean;
    } = {},
  ) =>
    rpc<{ items: AdminNotification[]; unread: number }>('admin_list_notifications', {
      p_limit: p.limit ?? 30,
      p_before: p.before ?? null,
      p_category: p.category ?? null,
      p_unread_only: p.unreadOnly ?? false,
    }),
  /** ids null = mark everything visible as read. Returns rows marked. */
  markRead: (ids: string[] | null) => rpc<number>('admin_mark_notifications_read', { p_ids: ids }),
  setPreference: (category: NotificationCategory, enabled: boolean) =>
    rpc<unknown>('admin_set_notification_preference', { p_category: category, p_enabled: enabled }),
  async preferences(): Promise<Record<string, boolean>> {
    const { data, error } = await supabase
      .from('admin_notification_preferences')
      .select('category, enabled');
    if (error) throw toAdminError(error);
    const out: Record<string, boolean> = {};
    for (const row of (data ?? []) as { category: string; enabled: boolean }[])
      out[row.category] = row.enabled;
    return out;
  },
};

// ---------------------------------------------------------------------------
// Content
// ---------------------------------------------------------------------------

export const CONTENT_KEYS = [
  'announcement_bar',
  'home_hero',
  'promo_banner',
  'home_sections',
  'footer',
  'contact',
  'social',
  'faq',
] as const;
export type ContentKey = (typeof CONTENT_KEYS)[number];

export interface ContentState {
  key: ContentKey;
  published: { content: Record<string, unknown>; version: number; published_at: string } | null;
  draft: { content: Record<string, unknown>; updated_at: string } | null;
}

export const content = {
  async all(): Promise<Record<ContentKey, ContentState>> {
    const [pub, drafts] = await Promise.all([
      supabase.from('site_content').select('key, content, version, published_at'),
      supabase.from('site_content_drafts').select('key, content, updated_at'),
    ]);
    if (pub.error) throw toAdminError(pub.error);
    if (drafts.error) throw toAdminError(drafts.error);
    const out = {} as Record<ContentKey, ContentState>;
    for (const key of CONTENT_KEYS) out[key] = { key, published: null, draft: null };
    for (const row of (pub.data ?? []) as {
      key: ContentKey;
      content: Record<string, unknown>;
      version: number;
      published_at: string;
    }[]) {
      if (out[row.key])
        out[row.key].published = {
          content: row.content,
          version: row.version,
          published_at: row.published_at,
        };
    }
    for (const row of (drafts.data ?? []) as {
      key: ContentKey;
      content: Record<string, unknown>;
      updated_at: string;
    }[]) {
      if (out[row.key]) out[row.key].draft = { content: row.content, updated_at: row.updated_at };
    }
    return out;
  },
  async versions(key: ContentKey) {
    const { data, error } = await supabase
      .from('site_content_versions')
      .select('version, content, published_at, published_by_email')
      .eq('key', key)
      .order('version', { ascending: false })
      .limit(25);
    if (error) throw toAdminError(error);
    return (data ?? []) as {
      version: number;
      content: Record<string, unknown>;
      published_at: string;
      published_by_email: string | null;
    }[];
  },
  saveDraft: (key: ContentKey, value: Record<string, unknown>) =>
    rpc<unknown>('admin_save_content_draft', { p_key: key, p_content: value }),
  publish: (key: ContentKey) => rpc<unknown>('admin_publish_content', { p_key: key }),
  restore: (key: ContentKey, version: number) =>
    rpc<unknown>('admin_restore_content_version', { p_key: key, p_version: version }),
  discard: (key: ContentKey) => rpc<unknown>('admin_discard_content_draft', { p_key: key }),
};

// ---------------------------------------------------------------------------
// Team
// ---------------------------------------------------------------------------

export interface TeamMember {
  user_id: string;
  email: string | null;
  display_name: string | null;
  role: string;
  role_name: string | null;
  created_at: string | null;
  last_sign_in_at: string | null;
  is_self: boolean;
}

export interface RoleRow {
  key: string;
  name: string;
  description: string;
  is_system: boolean;
  sort_order: number;
  permissions: string[];
}

export interface PermissionRow {
  key: string;
  module: string;
  label: string;
  description: string;
  sort_order: number;
}

export const team = {
  members: () => rpc<TeamMember[]>('admin_list_team'),
  /** Roles and the permission catalog are readable by every admin (078). */
  async roles(): Promise<{ roles: RoleRow[]; permissions: PermissionRow[] }> {
    const [roles, links, perms] = await Promise.all([
      supabase
        .from('admin_roles')
        .select('key, name, description, is_system, sort_order')
        .order('sort_order'),
      supabase.from('admin_role_permissions').select('role_key, permission'),
      supabase
        .from('admin_permissions')
        .select('key, module, label, description, sort_order')
        .order('sort_order'),
    ]);
    for (const r of [roles, links, perms]) if (r.error) throw toAdminError(r.error);
    const byRole = new Map<string, string[]>();
    for (const l of (links.data ?? []) as { role_key: string; permission: string }[]) {
      byRole.set(l.role_key, [...(byRole.get(l.role_key) ?? []), l.permission]);
    }
    return {
      roles: ((roles.data ?? []) as Omit<RoleRow, 'permissions'>[]).map(r => ({
        ...r,
        permissions: byRole.get(r.key) ?? [],
      })),
      permissions: (perms.data ?? []) as PermissionRow[],
    };
  },
  add: (email: string, role: string, displayName: string | null) =>
    rpc<unknown>('admin_add_member', { p_email: email, p_role: role, p_display_name: displayName }),
  update: (userId: string, role: string, displayName: string | null) =>
    rpc<unknown>('admin_update_member', {
      p_user_id: userId,
      p_role: role,
      p_display_name: displayName,
    }),
  remove: (userId: string) => rpc<unknown>('admin_remove_member', { p_user_id: userId }),
  saveRole: (key: string, name: string, description: string, permissions: string[]) =>
    rpc<unknown>('admin_save_role', {
      p_key: key,
      p_name: name,
      p_description: description,
      p_permissions: permissions,
    }),
  deleteRole: (key: string) => rpc<unknown>('admin_delete_role', { p_key: key }),
};

// ---------------------------------------------------------------------------
// Support
// ---------------------------------------------------------------------------

export const support = {
  updateTicket: (id: string, status: string, priority: string | null, assignedTo: string | null) =>
    rpc<unknown>('admin_update_support_ticket', {
      p_id: id,
      p_status: status,
      p_priority: priority,
      p_assigned_to: assignedTo,
    }),
  reply: (id: string, message: string) =>
    rpc<unknown>('admin_reply_support_ticket', { p_id: id, p_message: message }),
};

// ---------------------------------------------------------------------------
// Export logging
// ---------------------------------------------------------------------------

export function logExport(
  report: string,
  format: string,
  rows: number,
  params: Record<string, unknown>,
) {
  return rpc<unknown>('admin_log_export', {
    p_report: report,
    p_format: format,
    p_rows: rows,
    p_params: params,
  });
}
