import { describe, expect, it } from 'vitest';
import { MISSING_MIGRATION_MESSAGE, toAdminError } from '../../admin/lib/rpc';
import { alignSeries, metricValue } from '../../admin/lib/series';
import type { SeriesPoint } from '../../admin/lib/api';

describe('toAdminError', () => {
  it('maps missing functions and tables to a migration message', () => {
    for (const code of ['PGRST202', '42883', 'PGRST205', '42P01']) {
      const e = toAdminError({ code, message: 'x' });
      expect(e.kind).toBe('missing_migration');
      expect(e.message).toBe(MISSING_MIGRATION_MESSAGE);
    }
  });

  it('maps permission failures without leaking internals', () => {
    expect(
      toAdminError({ code: '42501', message: 'new row violates row-level security policy' }).kind,
    ).toBe('forbidden');
    expect(
      toAdminError({ code: '42501', message: 'permission denied: orders.write required' }).message,
    ).toBe('permission denied: orders.write required');
  });

  it('keeps validation messages and recognises network errors', () => {
    expect(toAdminError({ code: 'P0001', message: 'Price must be positive' })).toMatchObject({
      kind: 'validation',
      message: 'Price must be positive',
    });
    expect(toAdminError(new TypeError('Failed to fetch')).kind).toBe('network');
  });
});

describe('series', () => {
  const p = (bucket: string, total: number, orders: number, refunds = 0): SeriesPoint =>
    ({
      bucket,
      total_revenue: total,
      orders,
      refunds,
      units: orders,
      customers: orders,
    } as SeriesPoint);

  it('derives AOV and net revenue per bucket', () => {
    expect(metricValue(p('a', 1000, 4, 100), 'aov')).toBe(250);
    expect(metricValue(p('a', 1000, 0), 'aov')).toBeNull();
    expect(metricValue(p('a', 1000, 4, 100), 'net_revenue')).toBe(900);
  });

  it('aligns comparison buckets by position', () => {
    const rows = alignSeries([p('d1', 10, 1), p('d2', 20, 1)], [p('c1', 5, 1)], 'total_revenue');
    expect(rows).toEqual([
      { bucket: 'd1', previousBucket: 'c1', current: 10, previous: 5 },
      { bucket: 'd2', previousBucket: null, current: 20, previous: null },
    ]);
  });
});
