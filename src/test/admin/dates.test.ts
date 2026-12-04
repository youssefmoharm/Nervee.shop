import { describe, expect, it } from 'vitest';
import {
  buildRange,
  defaultGrain,
  grainOptions,
  parseLocalDate,
  presetPeriod,
  toLocalDateInput,
} from '../../admin/lib/dates';

const now = new Date(2026, 10, 15, 14, 30); // 15 Nov 2026, 14:30 local

describe('presetPeriod', () => {
  it('last 30 days includes today', () => {
    const p = presetPeriod('last_30_days', now);
    expect(p.from).toEqual(new Date(2026, 9, 17));
    expect(p.to).toEqual(new Date(2026, 10, 16));
  });

  it('last month is the full calendar month', () => {
    const p = presetPeriod('last_month', now);
    expect(p.from).toEqual(new Date(2026, 9, 1));
    expect(p.to).toEqual(new Date(2026, 10, 1));
  });

  it('custom ranges are inclusive and order-independent', () => {
    const p = presetPeriod('custom', now, {
      from: new Date(2026, 10, 10),
      to: new Date(2026, 10, 5),
    });
    expect(p.from).toEqual(new Date(2026, 10, 5));
    expect(p.to).toEqual(new Date(2026, 10, 11));
  });
});

describe('buildRange', () => {
  it('compares to-date presets like for like', () => {
    const r = buildRange('this_month', 'previous_period', now);
    expect(r.current.from).toEqual(new Date(2026, 10, 1));
    expect(r.current.to.getTime()).toBeLessThanOrEqual(now.getTime() + 60_000);
    const span = r.current.to.getTime() - r.current.from.getTime();
    expect(r.previous!.from).toEqual(new Date(2026, 9, 1));
    expect(r.previous!.to.getTime() - r.previous!.from.getTime()).toBe(span);
  });

  it('previous period of a rolling window is the same length right before it', () => {
    const r = buildRange('last_7_days', 'previous_period', now);
    expect(r.previous!.to).toEqual(r.current.from);
    expect(r.current.to.getTime() - r.current.from.getTime()).toBe(
      r.previous!.to.getTime() - r.previous!.from.getTime(),
    );
  });

  it('previous year shifts by a year, and none has no comparison', () => {
    expect(buildRange('last_month', 'previous_year', now).previous!.from).toEqual(
      new Date(2025, 9, 1),
    );
    expect(buildRange('last_month', 'none', now).previous).toBeNull();
  });
});

describe('grains and date inputs', () => {
  it('picks sensible grains', () => {
    expect(defaultGrain(presetPeriod('today', now))).toBe('hour');
    expect(defaultGrain(presetPeriod('last_30_days', now))).toBe('day');
    expect(grainOptions(presetPeriod('this_year', now))).toContain('month');
  });

  it('round-trips local dates and rejects impossible ones', () => {
    expect(toLocalDateInput(parseLocalDate('2026-02-28')!)).toBe('2026-02-28');
    expect(parseLocalDate('2026-02-30')).toBeNull();
    expect(parseLocalDate('nope')).toBeNull();
  });
});
