import { useId, useMemo, useState, type ReactNode } from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3, Table2 } from 'lucide-react';
import { useAdminTheme, type ResolvedTheme } from '../lib/theme';
import { Card, EmptyState, IconButton, TD, TH, Table, cx } from './ui';

/**
 * Chart kit. Palette validated with the dataviz validator against each
 * theme's chart surface (light #ffffff, dark #0e1729): categorical hues in
 * fixed order, comparison periods in neutral gray, status colors never used
 * for series. Every chart can flip to a table of the same numbers.
 */

const CATEGORICAL: Record<ResolvedTheme, string[]> = {
  light: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
  dark: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'],
};

const NEUTRAL: Record<
  ResolvedTheme,
  { comparison: string; grid: string; axis: string; surface: string; cursor: string }
> = {
  light: {
    comparison: '#a3acb9',
    grid: '#e1e5eb',
    axis: '#525e73',
    surface: '#ffffff',
    cursor: '#c5ccd6',
  },
  dark: {
    comparison: '#5b6884',
    grid: '#222f48',
    axis: '#9eaabd',
    surface: '#0e1729',
    cursor: '#3a4865',
  },
};

export function useChartColors() {
  const { resolved } = useAdminTheme();
  return useMemo(() => ({ series: CATEGORICAL[resolved], ...NEUTRAL[resolved] }), [resolved]);
}

export interface SeriesDef {
  key: string;
  label: string;
  /** Index into the categorical palette (stable per entity) or 'comparison'. */
  color?: number | 'comparison';
  kind?: 'line' | 'area' | 'bar';
  format?: (value: number) => string;
}

export interface TableColumn<Row> {
  key: string;
  label: string;
  align?: 'left' | 'right';
  render: (row: Row) => ReactNode;
}

// ---------------------------------------------------------------------------
// Frame: title, legend, chart/table toggle
// ---------------------------------------------------------------------------

export function Legend({
  items,
}: {
  items: { label: string; color: string; kind?: 'line' | 'area' | 'bar' }[];
}) {
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-admin-muted">
      {items.map(item => (
        <li key={item.label} className="inline-flex items-center gap-1.5">
          <span
            aria-hidden
            className={cx(
              'inline-block',
              item.kind === 'bar' ? 'h-2.5 w-2.5 rounded-sm' : 'h-0.5 w-3.5 rounded-full',
            )}
            style={{ background: item.color }}
          />
          {item.label}
        </li>
      ))}
    </ul>
  );
}

export function ChartFrame<Row>({
  title,
  description,
  actions,
  legend,
  rows,
  columns,
  children,
  empty,
  emptyText = 'No data for this period.',
  testId,
  footer,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  legend?: ReactNode;
  rows: Row[];
  columns: TableColumn<Row>[];
  children: ReactNode;
  empty?: boolean;
  emptyText?: string;
  testId?: string;
  footer?: ReactNode;
}) {
  const [view, setView] = useState<'chart' | 'table'>('chart');
  return (
    <Card
      testId={testId}
      title={title}
      description={description}
      actions={
        <>
          {actions}
          <IconButton
            label={view === 'chart' ? 'Show as table' : 'Show as chart'}
            onClick={() => setView(v => (v === 'chart' ? 'table' : 'chart'))}
            aria-pressed={view === 'table'}
          >
            {view === 'chart' ? <Table2 size={16} /> : <BarChart3 size={16} />}
          </IconButton>
        </>
      }
    >
      {empty ? (
        <EmptyState title={emptyText} />
      ) : view === 'chart' ? (
        <>
          {legend && <div className="mb-3">{legend}</div>}
          {children}
        </>
      ) : (
        <div className="max-h-[420px] overflow-y-auto nv-scrollbar">
          <Table minWidth={320}>
            <thead>
              <tr>
                {columns.map(c => (
                  <TH key={c.key} align={c.align}>
                    {c.label}
                  </TH>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  {columns.map(c => (
                    <TD key={c.key} align={c.align}>
                      {c.render(r)}
                    </TD>
                  ))}
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
      {footer && <div className="mt-3 text-xs text-admin-faint">{footer}</div>}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Tooltip
// ---------------------------------------------------------------------------

interface TooltipEntry {
  dataKey?: string | number | ((obj: unknown) => unknown);
  name?: string | number;
  value?: unknown;
  color?: string;
  stroke?: string;
  fill?: string;
  payload?: Record<string, unknown>;
}

function ChartTooltip({
  active,
  payload,
  label,
  series,
  labelFor,
}: {
  active?: boolean;
  payload?: readonly TooltipEntry[];
  label?: string | number;
  series: SeriesDef[];
  labelFor?: (
    row: Record<string, unknown>,
    label: string | number | undefined,
    key: string,
  ) => ReactNode;
}) {
  const colors = useChartColors();
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload ?? {};
  return (
    <div className="min-w-[160px] rounded-lg border border-admin-border bg-admin-surface px-3 py-2 text-xs shadow-lg">
      {!labelFor && <div className="mb-1 font-medium text-admin-text">{label}</div>}
      <ul className="space-y-1">
        {series.map(s => {
          const entry = payload.find(p => p.dataKey === s.key);
          const raw = entry?.value ?? row[s.key];
          const value = typeof raw === 'number' ? raw : null;
          const color =
            s.color === 'comparison'
              ? colors.comparison
              : colors.series[(s.color ?? 0) % colors.series.length];
          return (
            <li key={s.key} className="flex items-center justify-between gap-4">
              <span className="inline-flex items-center gap-1.5 text-admin-muted">
                <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: color }} />
                {labelFor ? labelFor(row, label, s.key) : s.label}
              </span>
              <span className="nv-num font-medium text-admin-text">
                {value === null ? '—' : s.format ? s.format(value) : value.toLocaleString()}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Trend (lines/areas/bars over time, one axis)
// ---------------------------------------------------------------------------

export function TrendChart<Row extends Record<string, unknown>>({
  data,
  xKey,
  series,
  height = 260,
  formatX,
  formatY,
  tooltipLabel,
  ariaLabel,
}: {
  data: Row[];
  xKey: string;
  series: SeriesDef[];
  height?: number;
  formatX?: (value: string) => string;
  formatY?: (value: number) => string;
  /** Per-series tooltip label (e.g. each period's own date). */
  tooltipLabel?: (
    row: Record<string, unknown>,
    label: string | number | undefined,
    key: string,
  ) => ReactNode;
  ariaLabel: string;
}) {
  const colors = useChartColors();
  const gradientId = useId().replace(/:/g, '');
  const colorOf = (s: SeriesDef) =>
    s.color === 'comparison'
      ? colors.comparison
      : colors.series[(s.color ?? 0) % colors.series.length];
  // Draw the comparison first so the current period sits on top.
  const ordered = [...series].sort(
    (a, b) => (a.color === 'comparison' ? -1 : 0) - (b.color === 'comparison' ? -1 : 0),
  );
  return (
    <div role="img" aria-label={ariaLabel} style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 6, right: 8, bottom: 0, left: 0 }}>
          <defs>
            {series.map(s => (
              <linearGradient key={s.key} id={`${gradientId}-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={colorOf(s)} stopOpacity={0.18} />
                <stop offset="100%" stopColor={colorOf(s)} stopOpacity={0} />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid vertical={false} stroke={colors.grid} strokeWidth={1} />
          <XAxis
            dataKey={xKey}
            tickFormatter={formatX}
            tick={{ fill: colors.axis, fontSize: 11 }}
            axisLine={false}
            tickLine={false}
            minTickGap={24}
            interval="preserveStartEnd"
          />
          <YAxis
            tickFormatter={formatY}
            tick={{ fill: colors.axis, fontSize: 11 }}
            axisLine={false}
            tickLine={false}
            width={56}
            allowDecimals={false}
          />
          <Tooltip
            cursor={{ stroke: colors.cursor, strokeWidth: 1 }}
            isAnimationActive={false}
            content={props => (
              <ChartTooltip
                active={props.active}
                payload={props.payload as readonly TooltipEntry[] | undefined}
                label={
                  formatX && props.label !== undefined
                    ? formatX(String(props.label))
                    : (props.label as string | number | undefined)
                }
                series={series}
                labelFor={tooltipLabel}
              />
            )}
          />
          {ordered.map(s => {
            const color = colorOf(s);
            if (s.kind === 'bar') {
              return (
                <Bar
                  key={s.key}
                  dataKey={s.key}
                  name={s.label}
                  fill={color}
                  radius={[4, 4, 0, 0]}
                  maxBarSize={28}
                  isAnimationActive={false}
                />
              );
            }
            if (s.kind === 'area') {
              return (
                <Area
                  key={s.key}
                  type="monotone"
                  dataKey={s.key}
                  name={s.label}
                  stroke={color}
                  strokeWidth={2}
                  fill={`url(#${gradientId}-${s.key})`}
                  dot={false}
                  activeDot={{ r: 4, strokeWidth: 2, stroke: colors.surface }}
                  isAnimationActive={false}
                />
              );
            }
            return (
              <Line
                key={s.key}
                type="monotone"
                dataKey={s.key}
                name={s.label}
                stroke={color}
                strokeWidth={s.color === 'comparison' ? 1.5 : 2}
                dot={false}
                activeDot={{ r: 4, strokeWidth: 2, stroke: colors.surface }}
                isAnimationActive={false}
                connectNulls
              />
            );
          })}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Vertical bars (grouped or stacked categories over time)
// ---------------------------------------------------------------------------

export function StackedBars<Row extends Record<string, unknown>>({
  data,
  xKey,
  series,
  height = 240,
  formatX,
  formatY,
  ariaLabel,
  stacked = true,
}: {
  data: Row[];
  xKey: string;
  series: SeriesDef[];
  height?: number;
  formatX?: (value: string) => string;
  formatY?: (value: number) => string;
  ariaLabel: string;
  stacked?: boolean;
}) {
  const colors = useChartColors();
  return (
    <div role="img" aria-label={ariaLabel} style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 6, right: 8, bottom: 0, left: 0 }} barGap={2}>
          <CartesianGrid vertical={false} stroke={colors.grid} />
          <XAxis
            dataKey={xKey}
            tickFormatter={formatX}
            tick={{ fill: colors.axis, fontSize: 11 }}
            axisLine={false}
            tickLine={false}
            minTickGap={16}
          />
          <YAxis
            tickFormatter={formatY}
            tick={{ fill: colors.axis, fontSize: 11 }}
            axisLine={false}
            tickLine={false}
            width={48}
            allowDecimals={false}
          />
          <Tooltip
            cursor={{ fill: colors.grid, opacity: 0.5 }}
            isAnimationActive={false}
            content={props => (
              <ChartTooltip
                active={props.active}
                payload={props.payload as readonly TooltipEntry[] | undefined}
                label={
                  formatX && props.label !== undefined
                    ? formatX(String(props.label))
                    : (props.label as string | number | undefined)
                }
                series={series}
              />
            )}
          />
          {series.map((s, i) => (
            <Bar
              key={s.key}
              dataKey={s.key}
              name={s.label}
              stackId={stacked ? 'stack' : undefined}
              fill={
                s.color === 'comparison'
                  ? colors.comparison
                  : colors.series[(s.color ?? i) % colors.series.length]
              }
              stroke={stacked ? colors.surface : undefined}
              strokeWidth={stacked ? 1 : 0}
              radius={!stacked || i === series.length - 1 ? [4, 4, 0, 0] : 0}
              maxBarSize={32}
              isAnimationActive={false}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Ranked horizontal bars (plain HTML: every value is printed as text)
// ---------------------------------------------------------------------------

export interface BarListItem {
  key: string;
  label: ReactNode;
  value: number;
  display: string;
  secondary?: ReactNode;
  href?: string;
}

export function BarList({
  items,
  color = 0,
  emptyText = 'Nothing to show for this period.',
  testId,
}: {
  items: BarListItem[];
  color?: number;
  emptyText?: string;
  testId?: string;
}) {
  const colors = useChartColors();
  const max = Math.max(0, ...items.map(i => i.value));
  if (items.length === 0)
    return <EmptyState title={emptyText} testId={testId ? `${testId}-empty` : undefined} />;
  return (
    <ol className="space-y-2.5" data-testid={testId}>
      {items.map(item => (
        <li key={item.key} className="min-w-0">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate text-admin-text">{item.label}</span>
            <span className="nv-num shrink-0 font-medium text-admin-text">{item.display}</span>
          </div>
          <div className="mt-1 flex items-center gap-2">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-admin-subtle">
              <div
                className="h-full rounded-full"
                style={{
                  width: `${max > 0 ? Math.max(2, (item.value / max) * 100) : 0}%`,
                  background: colors.series[color % colors.series.length],
                }}
              />
            </div>
            {item.secondary && (
              <span className="shrink-0 text-[11px] text-admin-faint">{item.secondary}</span>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

// ---------------------------------------------------------------------------
// Sparkline (decorative; the KPI value is the text next to it)
// ---------------------------------------------------------------------------

export function Sparkline({
  values,
  comparison,
  width = 120,
  height = 36,
}: {
  values: number[];
  comparison?: number[];
  width?: number;
  height?: number;
}) {
  const colors = useChartColors();
  const all = [...values, ...(comparison ?? [])];
  if (values.length < 2 || all.every(v => v === 0)) {
    return (
      <div aria-hidden style={{ width, height }} className="flex items-end">
        <div className="h-px w-full bg-admin-border" />
      </div>
    );
  }
  const max = Math.max(...all);
  const min = Math.min(0, ...all);
  const span = max - min || 1;
  const path = (vals: number[]) =>
    vals
      .map((v, i) => {
        const x = (i / Math.max(1, vals.length - 1)) * (width - 4) + 2;
        const y = height - 3 - ((v - min) / span) * (height - 6);
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  return (
    <svg
      aria-hidden
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="overflow-visible"
    >
      {comparison && comparison.length > 1 && (
        <path
          d={path(comparison)}
          fill="none"
          stroke={colors.comparison}
          strokeWidth={1.25}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      <path
        d={path(values)}
        fill="none"
        stroke={colors.series[0]}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Funnel (horizontal steps with share of first step and step conversion)
// ---------------------------------------------------------------------------

export function FunnelBars({
  steps,
}: {
  steps: { label: string; value: number; ofTotal: number | null; ofPrevious: number | null }[];
}) {
  const colors = useChartColors();
  const first = steps[0]?.value ?? 0;
  return (
    <ol className="space-y-3">
      {steps.map((s, i) => (
        <li key={s.label}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="text-admin-text">
              <span className="mr-2 text-xs text-admin-faint">{i + 1}</span>
              {s.label}
            </span>
            <span className="nv-num text-admin-text">
              {s.value.toLocaleString()}
              <span className="ml-2 text-xs text-admin-muted">
                {s.ofTotal === null ? '—' : `${(s.ofTotal * 100).toFixed(1).replace(/\.0$/, '')}%`}
              </span>
            </span>
          </div>
          <div className="mt-1 h-2.5 overflow-hidden rounded bg-admin-subtle">
            <div
              className="h-full rounded"
              style={{
                width: `${first > 0 ? Math.max(1, (s.value / first) * 100) : 0}%`,
                background: colors.series[0],
              }}
            />
          </div>
          {i > 0 && (
            <div className="mt-0.5 text-[11px] text-admin-faint">
              {s.ofPrevious === null
                ? 'No sessions reached the previous step'
                : `${(s.ofPrevious * 100).toFixed(1).replace(/\.0$/, '')}% of previous step`}
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}
