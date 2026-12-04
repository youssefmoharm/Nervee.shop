import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * Global reporting period for the dashboard. Ranges are half-open
 * [from, to) in the admin's local time zone; the same zone is passed to the
 * database for day/week/month buckets so charts and totals agree.
 */

export const PRESETS = [
  'today',
  'yesterday',
  'last_7_days',
  'last_30_days',
  'last_90_days',
  'this_month',
  'last_month',
  'this_year',
  'last_year',
  'custom',
] as const;
export type Preset = (typeof PRESETS)[number];

export const PRESET_LABELS: Record<Preset, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  last_7_days: 'Last 7 days',
  last_30_days: 'Last 30 days',
  last_90_days: 'Last 90 days',
  this_month: 'This month',
  last_month: 'Previous month',
  this_year: 'This year',
  last_year: 'Previous year',
  custom: 'Custom range',
};

export type CompareMode = 'previous_period' | 'previous_year' | 'none';
export const COMPARE_LABELS: Record<CompareMode, string> = {
  previous_period: 'Previous period',
  previous_year: 'Same period last year',
  none: 'No comparison',
};

export type Grain = 'hour' | 'day' | 'week' | 'month' | 'year';

export interface Period {
  from: Date;
  to: Date;
}

export interface ReportRange {
  preset: Preset;
  compare: CompareMode;
  current: Period;
  /** Comparison window (same length as current) — absent when compare = none. */
  previous: Period | null;
  label: string;
  compareLabel: string | null;
  /** IANA zone used for bucketing (the admin's browser zone). */
  tz: string;
}

const DAY = 86_400_000;

export function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

export function addDays(d: Date, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

function addMonths(d: Date, n: number): Date {
  const x = new Date(d);
  const day = x.getDate();
  x.setDate(1);
  x.setMonth(x.getMonth() + n);
  const last = new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate();
  x.setDate(Math.min(day, last));
  return x;
}

function addYears(d: Date, n: number): Date {
  return addMonths(d, n * 12);
}

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Africa/Cairo';
  } catch {
    return 'Africa/Cairo';
  }
}

/** Parse yyyy-mm-dd as a local date (not UTC). */
export function parseLocalDate(value: string | null | undefined): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return Number.isNaN(date.getTime()) || date.getMonth() !== m - 1 ? null : date;
}

export function toLocalDateInput(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Nominal [from, to) of a preset; `to` may be in the future for to-date presets. */
export function presetPeriod(preset: Preset, now: Date, custom?: { from: Date; to: Date }): Period {
  const today = startOfDay(now);
  switch (preset) {
    case 'today':
      return { from: today, to: addDays(today, 1) };
    case 'yesterday':
      return { from: addDays(today, -1), to: today };
    case 'last_7_days':
      return { from: addDays(today, -6), to: addDays(today, 1) };
    case 'last_30_days':
      return { from: addDays(today, -29), to: addDays(today, 1) };
    case 'last_90_days':
      return { from: addDays(today, -89), to: addDays(today, 1) };
    case 'this_month': {
      const from = new Date(today.getFullYear(), today.getMonth(), 1);
      return { from, to: addMonths(from, 1) };
    }
    case 'last_month': {
      const to = new Date(today.getFullYear(), today.getMonth(), 1);
      return { from: addMonths(to, -1), to };
    }
    case 'this_year': {
      const from = new Date(today.getFullYear(), 0, 1);
      return { from, to: new Date(today.getFullYear() + 1, 0, 1) };
    }
    case 'last_year':
      return {
        from: new Date(today.getFullYear() - 1, 0, 1),
        to: new Date(today.getFullYear(), 0, 1),
      };
    case 'custom': {
      const from = startOfDay(custom?.from ?? addDays(today, -29));
      const toDay = startOfDay(custom?.to ?? today);
      return toDay < from ? { from: toDay, to: addDays(from, 1) } : { from, to: addDays(toDay, 1) };
    }
  }
}

const TO_DATE: ReadonlySet<Preset> = new Set(['today', 'this_month', 'this_year']);

/**
 * Builds the current and comparison windows. To-date presets (today, this
 * month, this year) end "now", and their comparison covers the same elapsed
 * span of the previous day/month/year — a like-for-like comparison instead
 * of a partial period against a full one.
 */
export function buildRange(
  preset: Preset,
  compare: CompareMode,
  now: Date = new Date(),
  custom?: { from: Date; to: Date },
): ReportRange {
  const nominal = presetPeriod(preset, now, custom);
  const current: Period = {
    from: nominal.from,
    to: TO_DATE.has(preset) && nominal.to > now ? new Date(now.getTime() + 60_000) : nominal.to,
  };
  const span = current.to.getTime() - current.from.getTime();

  let previous: Period | null = null;
  if (compare === 'previous_year') {
    previous = { from: addYears(current.from, -1), to: addYears(current.to, -1) };
  } else if (compare === 'previous_period') {
    if (preset === 'today') {
      previous = { from: addDays(current.from, -1), to: new Date(current.to.getTime() - DAY) };
    } else if (preset === 'this_month' || preset === 'last_month') {
      const from = addMonths(current.from, -1);
      previous = {
        from,
        to:
          preset === 'last_month'
            ? current.from
            : new Date(Math.min(from.getTime() + span, current.from.getTime())),
      };
    } else if (preset === 'this_year' || preset === 'last_year') {
      const from = addYears(current.from, -1);
      previous = { from, to: new Date(Math.min(from.getTime() + span, current.from.getTime())) };
    } else {
      previous = { from: new Date(current.from.getTime() - span), to: current.from };
    }
  }

  return {
    preset,
    compare,
    current,
    previous,
    label: preset === 'custom' ? formatPeriod(current) : PRESET_LABELS[preset],
    compareLabel: previous ? `vs ${formatPeriod(previous)}` : null,
    tz: browserTimeZone(),
  };
}

const shortDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const shortDateYear = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

/** "1 Nov – 30 Nov 2026" (inclusive end date). */
export function formatPeriod(p: Period): string {
  const lastMoment = new Date(p.to.getTime() - 1);
  const sameYear = p.from.getFullYear() === lastMoment.getFullYear();
  const sameDay = startOfDay(p.from).getTime() === startOfDay(lastMoment).getTime();
  if (sameDay) return shortDateYear.format(p.from);
  return `${(sameYear ? shortDate : shortDateYear).format(p.from)} – ${shortDateYear.format(
    lastMoment,
  )}`;
}

/** Sensible default bucket size for a window. */
export function defaultGrain(p: Period): Grain {
  const days = (p.to.getTime() - p.from.getTime()) / DAY;
  if (days <= 2) return 'hour';
  if (days <= 92) return 'day';
  if (days <= 400) return 'week';
  return 'month';
}

export function grainOptions(p: Period): Grain[] {
  const days = (p.to.getTime() - p.from.getTime()) / DAY;
  const out: Grain[] = [];
  if (days <= 8) out.push('hour');
  if (days <= 400) out.push('day');
  if (days >= 14) out.push('week');
  if (days >= 60) out.push('month');
  if (days >= 730) out.push('year');
  return out.length ? out : ['day'];
}

export function rpcRange(p: Period): { p_from: string; p_to: string } {
  return { p_from: p.from.toISOString(), p_to: p.to.toISOString() };
}

// ---------------------------------------------------------------------------
// Context (persisted per browser tab, mirrored to the URL for sharing)
// ---------------------------------------------------------------------------

interface RangeState {
  preset: Preset;
  compare: CompareMode;
  customFrom?: string;
  customTo?: string;
}

const STORAGE_KEY = 'nv-admin-range';

function readStored(): RangeState {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as RangeState;
      if (PRESETS.includes(parsed.preset)) return parsed;
    }
  } catch {
    /* ignore */
  }
  return { preset: 'last_30_days', compare: 'previous_period' };
}

interface RangeContextValue {
  range: ReportRange;
  state: RangeState;
  setPreset: (preset: Preset) => void;
  setCustom: (from: string, to: string) => void;
  setCompare: (compare: CompareMode) => void;
}

const RangeContext = createContext<RangeContextValue | null>(null);

export function ReportRangeProvider({ children }: { children: ReactNode }) {
  const [params, setParams] = useSearchParams();
  const [state, setState] = useState<RangeState>(() => {
    const preset = params.get('range') as Preset | null;
    const compare = params.get('compare') as CompareMode | null;
    const stored = readStored();
    if (preset && PRESETS.includes(preset)) {
      return {
        preset,
        compare: compare && compare in COMPARE_LABELS ? compare : stored.compare,
        customFrom: params.get('from') ?? undefined,
        customTo: params.get('to') ?? undefined,
      };
    }
    return stored;
  });
  const [now, setNow] = useState(() => new Date());

  // Roll "today"-relative ranges forward if the tab stays open overnight.
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 5 * 60_000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* ignore */
    }
  }, [state]);

  const writeUrl = useCallback(
    (next: RangeState) => {
      setParams(
        prev => {
          const p = new URLSearchParams(prev);
          p.set('range', next.preset);
          p.set('compare', next.compare);
          if (next.preset === 'custom' && next.customFrom && next.customTo) {
            p.set('from', next.customFrom);
            p.set('to', next.customTo);
          } else {
            p.delete('from');
            p.delete('to');
          }
          return p;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  // Read the latest state from a ref so the URL write happens outside the
  // state updater (updaters must stay pure).
  const stateRef = useRef(state);
  stateRef.current = state;
  const update = useCallback(
    (patch: Partial<RangeState>) => {
      const next = { ...stateRef.current, ...patch };
      setState(next);
      writeUrl(next);
    },
    [writeUrl],
  );

  const range = useMemo(() => {
    const from = parseLocalDate(state.customFrom);
    const to = parseLocalDate(state.customTo);
    return buildRange(state.preset, state.compare, now, from && to ? { from, to } : undefined);
  }, [state, now]);

  const value = useMemo<RangeContextValue>(
    () => ({
      range,
      state,
      setPreset: preset => update({ preset }),
      setCustom: (customFrom, customTo) => update({ preset: 'custom', customFrom, customTo }),
      setCompare: compare => update({ compare }),
    }),
    [range, state, update],
  );

  return <RangeContext.Provider value={value}>{children}</RangeContext.Provider>;
}

export function useReportRange(): RangeContextValue {
  const ctx = useContext(RangeContext);
  if (!ctx) throw new Error('useReportRange must be used inside ReportRangeProvider');
  return ctx;
}
