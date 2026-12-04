import type { SeriesPoint } from './api';
import { money, moneyCompact, num, numCompact } from './format';
import { ratio } from './metrics';

/** Metrics the revenue chart can switch between (definitions: metrics.ts). */
export type SeriesMetric =
  | 'total_revenue'
  | 'net_revenue'
  | 'orders'
  | 'aov'
  | 'units'
  | 'customers';

export const SERIES_METRICS: { value: SeriesMetric; label: string; money: boolean }[] = [
  { value: 'total_revenue', label: 'Revenue', money: true },
  { value: 'net_revenue', label: 'Net revenue', money: true },
  { value: 'orders', label: 'Orders', money: false },
  { value: 'aov', label: 'AOV', money: true },
  { value: 'units', label: 'Units', money: false },
  { value: 'customers', label: 'Customers', money: false },
];

export function metricValue(p: SeriesPoint | undefined, metric: SeriesMetric): number | null {
  if (!p) return null;
  switch (metric) {
    case 'total_revenue':
      return p.total_revenue ?? null;
    case 'net_revenue':
      return p.total_revenue === undefined || p.refunds === undefined
        ? null
        : p.total_revenue - p.refunds;
    case 'orders':
      return p.orders;
    case 'aov':
      // AOV = total revenue ÷ orders; a bucket with no orders has no AOV.
      return ratio(p.total_revenue ?? null, p.orders);
    case 'units':
      return p.units;
    case 'customers':
      return p.customers;
  }
}

export function metricFormat(metric: SeriesMetric, compact = false): (v: number) => string {
  const isMoney = SERIES_METRICS.find(m => m.value === metric)?.money;
  if (isMoney) return compact ? moneyCompact : money;
  return compact ? numCompact : num;
}

export interface AlignedRow extends Record<string, unknown> {
  bucket: string;
  previousBucket: string | null;
  current: number | null;
  previous: number | null;
}

/** Pairs each bucket with the same-position bucket of the comparison period. */
export function alignSeries(
  current: SeriesPoint[],
  previous: SeriesPoint[] | undefined,
  metric: SeriesMetric,
): AlignedRow[] {
  return current.map((p, i) => ({
    bucket: p.bucket,
    previousBucket: previous?.[i]?.bucket ?? null,
    current: metricValue(p, metric),
    previous: previous ? metricValue(previous[i], metric) : null,
  }));
}
