import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { change } from '../lib/metrics';
import { Sparkline } from './charts';
import { Delta, Skeleton, cx } from './ui';

export interface KpiCardProps {
  label: string;
  value: string;
  current: number | null;
  previous: number | null;
  /** Hide the comparison (compare mode "none"). */
  showComparison: boolean;
  previousDisplay?: string;
  /** Decrease is good (refunds, cancellations). */
  invert?: boolean;
  spark?: number[];
  sparkComparison?: number[];
  /** 0..1 share shown as a thin meter (for rates and shares). */
  meter?: number | null;
  /** Shown instead of the change badge for live snapshots. */
  live?: boolean;
  hint?: ReactNode;
  to?: string;
  testId?: string;
  loading?: boolean;
}

/** One KPI: value, change vs the comparison period (icon + sign + text), trend line. */
export function KpiCard({
  label,
  value,
  current,
  previous,
  showComparison,
  previousDisplay,
  invert,
  spark,
  sparkComparison,
  meter,
  live,
  hint,
  to,
  testId,
  loading,
}: KpiCardProps) {
  const delta = change(current, previous);
  const isNew = previous === 0 && (current ?? 0) !== 0;
  const body = (
    <div
      data-testid={testId}
      className={cx(
        'flex h-full flex-col justify-between rounded-xl border border-admin-border bg-admin-surface p-4 transition-colors',
        to && 'hover:border-admin-accent/50',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium text-admin-muted">{label}</p>
        {live ? (
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-admin-muted">
            <span className="h-1.5 w-1.5 rounded-full bg-admin-good" aria-hidden /> Live
          </span>
        ) : (
          showComparison && !loading && <Delta value={delta} invert={invert} isNew={isNew} />
        )}
      </div>
      {loading ? (
        <Skeleton className="mt-2 h-7 w-28" />
      ) : (
        <p
          className="nv-num mt-1.5 text-2xl font-semibold tracking-tight text-admin-text"
          data-testid={testId ? `${testId}-value` : undefined}
        >
          {value}
        </p>
      )}
      <div className="mt-2 flex items-end justify-between gap-2">
        <p className="min-w-0 truncate text-[11px] text-admin-faint">
          {hint ?? (showComparison && previousDisplay ? `Previous: ${previousDisplay}` : ' ')}
        </p>
        {spark ? (
          <Sparkline
            values={spark}
            comparison={showComparison ? sparkComparison : undefined}
            width={96}
            height={30}
          />
        ) : meter !== undefined && meter !== null ? (
          <div
            className="h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-admin-subtle"
            aria-hidden
          >
            <div
              className="h-full rounded-full bg-admin-accent"
              style={{ width: `${Math.min(100, Math.max(0, meter * 100))}%` }}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
  return to ? (
    <Link
      to={to}
      className="block h-full rounded-xl focus-visible:outline-none"
      aria-label={`${label}: ${value}`}
    >
      {body}
    </Link>
  ) : (
    body
  );
}
