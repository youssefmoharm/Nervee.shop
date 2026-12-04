/**
 * Business formulas. The database returns raw sums for a period
 * (admin_period_metrics / admin_kpis / admin_finance_report); every derived
 * number shown in the dashboard, in exports and in the documentation comes
 * from this one module so the definitions cannot drift apart.
 *
 *   Gross sales    = product sales before discounts and refunds
 *                    (order subtotals of non-cancelled orders placed in the period)
 *   Net sales      = Gross sales − Discounts − Refunds
 *   Gross profit   = Net sales − COGS
 *   Net profit     = Gross profit + Other revenue − Operating expenses
 *                    (other revenue = shipping charged to customers)
 *   Total revenue  = what customers were charged: Σ order totals
 *                    (gross sales − discounts + shipping), non-cancelled orders
 *   Net revenue    = Total revenue − Refunds
 *   AOV            = Total revenue ÷ Orders
 *   Conversion     = sessions with a purchase ÷ tracked sessions
 *
 * Refunds count when the payment provider transfer was verified (refund
 * status "completed"), in the period of verification. COGS uses only the
 * unit costs recorded for each order item; items without a recorded cost
 * add nothing to COGS and are reported as uncovered instead of estimated.
 */

export interface PeriodMetrics {
  orders: number;
  orders_placed: number;
  gross_sales?: number;
  discounts?: number;
  shipping?: number;
  total_revenue?: number;
  refunds?: number;
  refunds_count: number;
  units: number;
  customers: number;
  new_customers: number;
  pending: number;
  completed: number;
  cancelled: number;
  refunded_orders: number;
  discounted_orders: number;
  collected?: number;
  sessions: number;
  purchase_sessions: number;
  cogs?: number | null;
  costed_units?: number | null;
  backfilled_units?: number | null;
  kept_units?: number | null;
  uncosted_sales?: number | null;
}

export interface Derived {
  grossSales: number | null;
  discounts: number | null;
  refunds: number | null;
  netSales: number | null;
  shipping: number | null;
  totalRevenue: number | null;
  netRevenue: number | null;
  cogs: number | null;
  grossProfit: number | null;
  grossMargin: number | null;
  aov: number | null;
  conversionRate: number | null;
  cancellationRate: number | null;
  refundRate: number | null;
  returningCustomers: number;
  costCoverage: number | null;
  uncostedUnits: number | null;
  uncostedSales: number | null;
  backfilledUnits: number | null;
}

const has = (v: number | null | undefined): v is number =>
  typeof v === 'number' && Number.isFinite(v);

export function ratio(
  numerator: number | null | undefined,
  denominator: number | null | undefined,
): number | null {
  if (!has(numerator) || !has(denominator) || denominator === 0) return null;
  return numerator / denominator;
}

export function netSales(grossSales: number, discounts: number, refunds: number): number {
  return grossSales - discounts - refunds;
}

export function grossProfit(netSalesValue: number, cogs: number): number {
  return netSalesValue - cogs;
}

export function netProfit(
  grossProfitValue: number,
  otherRevenue: number,
  operatingExpenses: number,
): number {
  return grossProfitValue + otherRevenue - operatingExpenses;
}

export function derive(m: PeriodMetrics | null | undefined): Derived {
  const gross = has(m?.gross_sales) ? m!.gross_sales! : null;
  const disc = has(m?.discounts) ? m!.discounts! : null;
  const refunds = has(m?.refunds) ? m!.refunds! : null;
  const ns =
    gross !== null && disc !== null && refunds !== null ? netSales(gross, disc, refunds) : null;
  const total = has(m?.total_revenue) ? m!.total_revenue! : null;
  const cogs = has(m?.cogs) ? m!.cogs! : null;
  const gp = ns !== null && cogs !== null ? grossProfit(ns, cogs) : null;
  const kept = has(m?.kept_units) ? m!.kept_units! : null;
  const costed = has(m?.costed_units) ? m!.costed_units! : null;
  return {
    grossSales: gross,
    discounts: disc,
    refunds,
    netSales: ns,
    shipping: has(m?.shipping) ? m!.shipping! : null,
    totalRevenue: total,
    netRevenue: total !== null && refunds !== null ? total - refunds : null,
    cogs,
    grossProfit: gp,
    grossMargin: ratio(gp, ns),
    aov: ratio(total, m?.orders ?? null),
    conversionRate: ratio(m?.purchase_sessions ?? null, m?.sessions ?? null),
    cancellationRate: ratio(m?.cancelled ?? null, m?.orders_placed ?? null),
    refundRate: ratio(refunds, gross),
    returningCustomers: Math.max(0, (m?.customers ?? 0) - (m?.new_customers ?? 0)),
    costCoverage: kept === null || costed === null ? null : kept === 0 ? 1 : costed / kept,
    uncostedUnits: kept !== null && costed !== null ? Math.max(0, kept - costed) : null,
    uncostedSales: has(m?.uncosted_sales) ? m!.uncosted_sales! : null,
    backfilledUnits: has(m?.backfilled_units) ? m!.backfilled_units! : null,
  };
}

/**
 * Relative change vs the comparison period. Returns null when there is no
 * meaningful base (previous = 0): the UI shows "new" instead of a made-up
 * percentage.
 */
export function change(
  current: number | null | undefined,
  previous: number | null | undefined,
): number | null {
  if (!has(current) || !has(previous)) return null;
  if (previous === 0) return current === 0 ? 0 : null;
  return (current - previous) / Math.abs(previous);
}

export type Trend = 'up' | 'down' | 'flat' | 'new' | 'none';

export function trend(
  current: number | null | undefined,
  previous: number | null | undefined,
): Trend {
  if (!has(current) || !has(previous)) return 'none';
  if (previous === 0) return current === 0 ? 'flat' : 'new';
  const c = (current - previous) / Math.abs(previous);
  if (Math.abs(c) < 0.005) return 'flat';
  return c > 0 ? 'up' : 'down';
}

export interface FinanceSummaryInput {
  summary: PeriodMetrics;
  expenses_total: number;
  expenses_by_category: { category: string; amount: number; entries: number }[];
}

export interface ProfitAndLoss {
  grossSales: number;
  discounts: number;
  refunds: number;
  netSales: number;
  shippingRevenue: number;
  paymentFees: number;
  cogs: number;
  grossProfit: number;
  otherRevenue: number;
  operatingExpenses: number;
  netProfit: number;
  grossMargin: number | null;
  netMargin: number | null;
  costCoverage: number | null;
  uncostedSales: number;
}

/** Profit & loss for a period from admin_finance_report. Payment fees are the recorded payment_fees expenses. */
export function profitAndLoss(input: FinanceSummaryInput): ProfitAndLoss {
  const s = input.summary;
  const gross = s.gross_sales ?? 0;
  const discounts = s.discounts ?? 0;
  const refunds = s.refunds ?? 0;
  const ns = netSales(gross, discounts, refunds);
  const cogs = s.cogs ?? 0;
  const gp = grossProfit(ns, cogs);
  const shipping = s.shipping ?? 0;
  const opex = input.expenses_total ?? 0;
  const np = netProfit(gp, shipping, opex);
  const fees = input.expenses_by_category.find(e => e.category === 'payment_fees')?.amount ?? 0;
  const kept = s.kept_units ?? 0;
  return {
    grossSales: gross,
    discounts,
    refunds,
    netSales: ns,
    shippingRevenue: shipping,
    paymentFees: fees,
    cogs,
    grossProfit: gp,
    otherRevenue: shipping,
    operatingExpenses: opex,
    netProfit: np,
    grossMargin: ratio(gp, ns),
    netMargin: ratio(np, ns + shipping),
    costCoverage: kept === 0 ? 1 : (s.costed_units ?? 0) / kept,
    uncostedSales: s.uncosted_sales ?? 0,
  };
}

/** Funnel step rates; each step is a share of the sessions that reached the step before. */
export function funnelRates(
  steps: { label: string; value: number }[],
): { label: string; value: number; ofTotal: number | null; ofPrevious: number | null }[] {
  const first = steps[0]?.value ?? 0;
  return steps.map((s, i) => ({
    ...s,
    ofTotal: ratio(s.value, first),
    ofPrevious: i === 0 ? null : ratio(s.value, steps[i - 1].value),
  }));
}
