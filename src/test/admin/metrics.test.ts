import { describe, expect, it } from 'vitest';
import {
  change,
  derive,
  funnelRates,
  profitAndLoss,
  ratio,
  trend,
  type PeriodMetrics,
} from '../../admin/lib/metrics';

const base: PeriodMetrics = {
  orders: 10,
  orders_placed: 12,
  gross_sales: 10_000,
  discounts: 500,
  shipping: 600,
  total_revenue: 10_100,
  refunds: 1_000,
  refunds_count: 1,
  units: 20,
  customers: 8,
  new_customers: 5,
  pending: 2,
  completed: 7,
  cancelled: 2,
  refunded_orders: 1,
  discounted_orders: 3,
  sessions: 200,
  purchase_sessions: 10,
  cogs: 3_000,
  costed_units: 15,
  kept_units: 20,
  uncosted_sales: 2_000,
};

describe('derive', () => {
  it('applies the documented formulas', () => {
    const d = derive(base);
    expect(d.netSales).toBe(8_500); // 10,000 − 500 − 1,000
    expect(d.netRevenue).toBe(9_100); // 10,100 − 1,000
    expect(d.grossProfit).toBe(5_500); // 8,500 − 3,000
    expect(d.grossMargin).toBeCloseTo(5_500 / 8_500);
    expect(d.aov).toBe(1_010);
    expect(d.conversionRate).toBe(0.05);
    expect(d.cancellationRate).toBeCloseTo(2 / 12);
    expect(d.returningCustomers).toBe(3);
    expect(d.costCoverage).toBe(0.75);
    expect(d.uncostedUnits).toBe(5);
  });

  it('never invents numbers when inputs are missing', () => {
    const d = derive({ ...base, gross_sales: undefined, cogs: null, sessions: 0 });
    expect(d.netSales).toBeNull();
    expect(d.grossProfit).toBeNull();
    expect(d.conversionRate).toBeNull();
    expect(derive(null).aov).toBeNull();
  });
});

describe('comparisons', () => {
  it('change is null when there is no base', () => {
    expect(change(150, 100)).toBe(0.5);
    expect(change(5, 0)).toBeNull();
    expect(change(0, 0)).toBe(0);
    expect(change(null, 3)).toBeNull();
  });

  it('trend labels direction', () => {
    expect(trend(110, 100)).toBe('up');
    expect(trend(90, 100)).toBe('down');
    expect(trend(100.2, 100)).toBe('flat');
    expect(trend(5, 0)).toBe('new');
    expect(trend(undefined, 1)).toBe('none');
  });

  it('ratio guards division by zero', () => {
    expect(ratio(1, 0)).toBeNull();
    expect(ratio(1, 4)).toBe(0.25);
  });
});

describe('profitAndLoss', () => {
  it('uses recorded costs and expenses only', () => {
    const pl = profitAndLoss({
      summary: base,
      expenses_total: 1_500,
      expenses_by_category: [
        { category: 'payment_fees', amount: 200, entries: 2 },
        { category: 'marketing', amount: 1_300, entries: 1 },
      ],
    });
    expect(pl.netSales).toBe(8_500);
    expect(pl.grossProfit).toBe(5_500);
    expect(pl.netProfit).toBe(5_500 + 600 - 1_500);
    expect(pl.paymentFees).toBe(200);
    expect(pl.costCoverage).toBe(0.75);
    expect(pl.uncostedSales).toBe(2_000);
  });
});

describe('funnelRates', () => {
  it('computes step and overall rates', () => {
    const r = funnelRates([
      { label: 'Sessions', value: 100 },
      { label: 'Product views', value: 50 },
      { label: 'Purchases', value: 5 },
    ]);
    expect(r[0].ofPrevious).toBeNull();
    expect(r[1].ofPrevious).toBe(0.5);
    expect(r[2].ofTotal).toBe(0.05);
    expect(r[2].ofPrevious).toBe(0.1);
  });
});
