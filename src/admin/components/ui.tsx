import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import FocusTrap from 'focus-trap-react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Database,
  Info,
  Loader2,
  Lock,
  Minus,
  RefreshCw,
  X,
  XCircle,
} from 'lucide-react';
import type { AdminRequestError } from '../lib/rpc';
import type { QueryState } from '../lib/hooks';
import { pct } from '../lib/format';

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

// ---------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-admin-primary text-admin-primary-fg hover:opacity-90 border border-transparent',
  secondary: 'bg-admin-surface text-admin-text border border-admin-border hover:bg-admin-subtle',
  ghost:
    'bg-transparent text-admin-muted hover:text-admin-text hover:bg-admin-subtle border border-transparent',
  danger: 'bg-admin-bad text-white hover:opacity-90 border border-transparent',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: 'sm' | 'md';
  loading?: boolean;
  icon?: ReactNode;
}

/** Button look for router links (navigation stays a real link). */
export function buttonClass(
  variant: ButtonVariant = 'secondary',
  size: 'sm' | 'md' = 'md',
  className?: string,
): string {
  return cx(
    'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors whitespace-nowrap',
    'disabled:opacity-50 disabled:cursor-not-allowed',
    size === 'sm' ? 'h-8 px-2.5 text-xs' : 'h-9 px-3.5 text-sm',
    VARIANTS[variant],
    className,
  );
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'secondary',
    size = 'md',
    loading,
    icon,
    className,
    children,
    disabled,
    type = 'button',
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      className={buttonClass(variant, size, className)}
      {...rest}
    >
      {loading ? <Loader2 size={14} className="animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
});

export function IconButton({
  label,
  children,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cx(
        'inline-flex h-9 w-9 items-center justify-center rounded-lg text-admin-muted hover:bg-admin-subtle hover:text-admin-text transition-colors disabled:opacity-40',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
  testId,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  eyebrow?: ReactNode;
  testId?: string;
}) {
  return (
    <div
      className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between"
      data-testid={testId}
    >
      <div className="min-w-0">
        {eyebrow && <div className="mb-1 text-xs font-medium text-admin-muted">{eyebrow}</div>}
        <h1 className="text-2xl font-semibold tracking-tight text-admin-text">{title}</h1>
        {description && <p className="mt-1 max-w-3xl text-sm text-admin-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({
  title,
  description,
  actions,
  children,
  className,
  bodyClassName,
  testId,
  id,
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  testId?: string;
  id?: string;
}) {
  return (
    <section
      id={id}
      data-testid={testId}
      className={cx(
        'rounded-xl border border-admin-border bg-admin-surface shadow-[0_1px_2px_rgba(6,23,53,0.04)]',
        className,
      )}
    >
      {(title || actions) && (
        <header className="flex flex-wrap items-start justify-between gap-2 border-b border-admin-border px-4 py-3 sm:px-5">
          <div className="min-w-0">
            {title && <h2 className="text-sm font-semibold text-admin-text">{title}</h2>}
            {description && <p className="mt-0.5 text-xs text-admin-muted">{description}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cx('p-4 sm:p-5', bodyClassName)}>{children}</div>
    </section>
  );
}

export function Stat({
  label,
  value,
  hint,
  tone,
}: {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  tone?: 'good' | 'warn' | 'bad';
}) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-admin-muted">{label}</div>
      <div
        className={cx(
          'nv-num mt-0.5 text-lg font-semibold',
          tone === 'good'
            ? 'text-admin-good'
            : tone === 'warn'
            ? 'text-admin-warn'
            : tone === 'bad'
            ? 'text-admin-bad'
            : 'text-admin-text',
        )}
      >
        {value}
      </div>
      {hint && <div className="mt-0.5 text-xs text-admin-faint">{hint}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Badges & status
// ---------------------------------------------------------------------------

export type Tone = 'neutral' | 'good' | 'warn' | 'bad' | 'info' | 'accent';

const TONES: Record<Tone, string> = {
  neutral: 'bg-admin-subtle text-admin-muted border-admin-border',
  good: 'bg-admin-good/10 text-admin-good border-admin-good/25',
  warn: 'bg-admin-warn/10 text-admin-warn border-admin-warn/30',
  bad: 'bg-admin-bad/10 text-admin-bad border-admin-bad/25',
  info: 'bg-admin-accent/10 text-admin-accent border-admin-accent/25',
  accent: 'bg-admin-primary text-admin-primary-fg border-transparent',
};

const TONE_ICON: Partial<Record<Tone, ReactNode>> = {
  good: <CheckCircle2 size={12} aria-hidden />,
  warn: <AlertTriangle size={12} aria-hidden />,
  bad: <XCircle size={12} aria-hidden />,
};

export function Badge({
  tone = 'neutral',
  children,
  icon = true,
  className,
}: {
  tone?: Tone;
  children: ReactNode;
  icon?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4 whitespace-nowrap',
        TONES[tone],
        className,
      )}
    >
      {icon && TONE_ICON[tone]}
      {children}
    </span>
  );
}

const STATUS_TONES: Record<string, Tone> = {
  placed: 'warn',
  processing: 'info',
  shipped: 'info',
  delivered: 'good',
  cancelled: 'neutral',
  refunded: 'bad',
  pending: 'warn',
  paid: 'good',
  captured: 'good',
  voided: 'neutral',
  failed: 'bad',
  partially_refunded: 'warn',
  completed: 'good',
  approved: 'info',
  rejected: 'neutral',
  active: 'good',
  draft: 'neutral',
  archived: 'neutral',
  open: 'warn',
  in_progress: 'info',
  waiting_customer: 'neutral',
  resolved: 'good',
  closed: 'neutral',
  new: 'warn',
  read: 'neutral',
  replied: 'good',
  sent: 'good',
};

export function StatusBadge({
  status,
  label,
}: {
  status: string | null | undefined;
  label?: string;
}) {
  const s = status ?? 'unknown';
  return <Badge tone={STATUS_TONES[s] ?? 'neutral'}>{label ?? s.replace(/_/g, ' ')}</Badge>;
}

/** Change vs comparison period with icon + sign (never color alone). */
export function Delta({
  value,
  invert = false,
  isNew = false,
  className,
}: {
  value: number | null;
  /** For metrics where a decrease is good (refunds, cancellations). */
  invert?: boolean;
  isNew?: boolean;
  className?: string;
}) {
  if (isNew) {
    return <span className={cx('text-xs font-medium text-admin-accent', className)}>New</span>;
  }
  if (value === null || !Number.isFinite(value)) {
    return <span className={cx('text-xs text-admin-faint', className)}>—</span>;
  }
  const flat = Math.abs(value) < 0.005;
  const up = value > 0;
  const good = flat ? null : invert ? !up : up;
  const Icon = flat ? Minus : up ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cx(
        'nv-num inline-flex items-center gap-0.5 text-xs font-medium',
        good === null ? 'text-admin-muted' : good ? 'text-admin-good' : 'text-admin-bad',
        className,
      )}
    >
      <Icon size={13} aria-hidden />
      {flat ? '0%' : `${up ? '+' : '−'}${pct(Math.abs(value))}`}
      <span className="sr-only">{flat ? 'no change' : up ? 'increase' : 'decrease'}</span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// Form controls
// ---------------------------------------------------------------------------

const control =
  'w-full rounded-lg border border-admin-border bg-admin-surface px-3 text-sm text-admin-text placeholder:text-admin-faint focus:border-admin-accent focus:outline-none focus:ring-2 focus:ring-admin-accent/20 disabled:opacity-60';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, ...rest }, ref) {
    return <input ref={ref} className={cx(control, 'h-9', className)} {...rest} />;
  },
);

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(
  function Select({ className, children, ...rest }, ref) {
    return (
      <select ref={ref} className={cx(control, 'h-9 pr-8', className)} {...rest}>
        {children}
      </select>
    );
  },
);

export const Textarea = forwardRef<
  HTMLTextAreaElement,
  TextareaHTMLAttributes<HTMLTextAreaElement>
>(function Textarea({ className, ...rest }, ref) {
  return <textarea ref={ref} className={cx(control, 'py-2 min-h-[80px]', className)} {...rest} />;
});

export function Field({
  label,
  hint,
  error,
  children,
  htmlFor,
  required,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: string | null;
  children: ReactNode;
  htmlFor?: string;
  required?: boolean;
  className?: string;
}) {
  return (
    <div className={className}>
      <label htmlFor={htmlFor} className="mb-1 block text-xs font-medium text-admin-text">
        {label}
        {required && <span className="text-admin-bad"> *</span>}
      </label>
      {children}
      {error ? (
        <p className="mt-1 text-xs text-admin-bad" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="mt-1 text-xs text-admin-faint">{hint}</p>
      ) : null}
    </div>
  );
}

export function Checkbox({
  checked,
  onChange,
  label,
  disabled,
  indeterminate,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
  indeterminate?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = !!indeterminate;
  }, [indeterminate]);
  return (
    <input
      ref={ref}
      type="checkbox"
      aria-label={label}
      checked={checked}
      disabled={disabled}
      onChange={e => onChange(e.target.checked)}
      className="h-4 w-4 cursor-pointer rounded border-admin-border accent-[rgb(var(--a-accent))]"
    />
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  disabled,
  description,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
  description?: string;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <label htmlFor={id} className="text-sm font-medium text-admin-text">
          {label}
        </label>
        {description && <p className="text-xs text-admin-muted">{description}</p>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cx(
          'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-50',
          checked ? 'bg-admin-accent' : 'bg-admin-border',
        )}
      >
        <span
          className={cx(
            'inline-block h-4 w-4 rounded-full bg-white shadow transition-transform',
            checked ? 'translate-x-4' : 'translate-x-0.5',
          )}
        />
      </button>
    </div>
  );
}

export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  label,
  size = 'sm',
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
  size?: 'sm' | 'md';
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex rounded-lg border border-admin-border bg-admin-subtle p-0.5"
    >
      {options.map(o => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            'rounded-md px-2.5 font-medium transition-colors',
            size === 'sm' ? 'h-7 text-xs' : 'h-8 text-sm',
            value === o.value
              ? 'bg-admin-surface text-admin-text shadow-sm'
              : 'text-admin-muted hover:text-admin-text',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Tabs<T extends string>({
  value,
  tabs,
  onChange,
  label,
}: {
  value: T;
  tabs: { value: T; label: string; count?: number | null }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="flex gap-1 overflow-x-auto border-b border-admin-border nv-scrollbar"
    >
      {tabs.map(t => (
        <button
          key={t.value}
          type="button"
          role="tab"
          aria-selected={value === t.value}
          onClick={() => onChange(t.value)}
          className={cx(
            '-mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition-colors',
            value === t.value
              ? 'border-admin-primary text-admin-text'
              : 'border-transparent text-admin-muted hover:text-admin-text',
          )}
        >
          {t.label}
          {typeof t.count === 'number' && (
            <span className="nv-num rounded-full bg-admin-subtle px-1.5 text-[11px] text-admin-muted">
              {t.count}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------

export function Table({
  children,
  testId,
  minWidth = 640,
}: {
  children: ReactNode;
  testId?: string;
  minWidth?: number;
}) {
  return (
    <div className="overflow-x-auto nv-scrollbar">
      <table data-testid={testId} className="w-full text-sm" style={{ minWidth }}>
        {children}
      </table>
    </div>
  );
}

export function TH({
  children,
  align = 'left',
  className,
  sort,
}: {
  children?: ReactNode;
  align?: 'left' | 'right' | 'center';
  className?: string;
  sort?: { active: boolean; dir: 'asc' | 'desc'; onClick: () => void };
}) {
  const content = sort ? (
    <button
      type="button"
      onClick={sort.onClick}
      className="inline-flex items-center gap-1 hover:text-admin-text"
    >
      {children}
      <span aria-hidden className={sort.active ? 'text-admin-text' : 'text-admin-faint'}>
        {sort.active ? (sort.dir === 'asc' ? '↑' : '↓') : '↕'}
      </span>
    </button>
  ) : (
    children
  );
  return (
    <th
      scope="col"
      aria-sort={sort?.active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
      className={cx(
        'border-b border-admin-border px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-admin-muted whitespace-nowrap',
        align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left',
        className,
      )}
    >
      {content}
    </th>
  );
}

export function TD({
  children,
  align = 'left',
  className,
  colSpan,
}: {
  children?: ReactNode;
  align?: 'left' | 'right' | 'center';
  className?: string;
  colSpan?: number;
}) {
  return (
    <td
      colSpan={colSpan}
      className={cx(
        'border-b border-admin-border/70 px-3 py-2.5 align-middle text-admin-text',
        align === 'right' ? 'text-right nv-num' : align === 'center' ? 'text-center' : 'text-left',
        className,
      )}
    >
      {children}
    </td>
  );
}

export function Pagination({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total === 0) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="flex items-center justify-between gap-3 pt-3 text-xs text-admin-muted">
      <span className="nv-num">
        {from.toLocaleString()}–{to.toLocaleString()} of {total.toLocaleString()}
      </span>
      <div className="flex items-center gap-1">
        <IconButton label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft size={16} />
        </IconButton>
        <span className="nv-num px-1">
          {page} / {pages}
        </span>
        <IconButton label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          <ChevronRight size={16} />
        </IconButton>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// States
// ---------------------------------------------------------------------------

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cx('animate-pulse rounded-md bg-admin-subtle', className)} />;
}

export function SkeletonRows({ rows = 6 }: { rows?: number }) {
  return (
    <div className="space-y-2" role="status" aria-label="Loading">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-9 w-full" />
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
  icon,
  testId,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  icon?: ReactNode;
  testId?: string;
}) {
  return (
    <div
      data-testid={testId}
      className="flex flex-col items-center justify-center px-4 py-10 text-center"
    >
      <div className="mb-3 rounded-full bg-admin-subtle p-3 text-admin-faint">
        {icon ?? <Info size={20} aria-hidden />}
      </div>
      <p className="text-sm font-medium text-admin-text">{title}</p>
      {description && <p className="mt-1 max-w-md text-xs text-admin-muted">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({
  error,
  onRetry,
}: {
  error: AdminRequestError | Error;
  onRetry?: () => void;
}) {
  const kind = (error as AdminRequestError).kind;
  if (kind === 'missing_migration') {
    return (
      <EmptyState
        icon={<Database size={20} aria-hidden />}
        title="Database update pending"
        description={error.message}
        action={
          onRetry && (
            <Button size="sm" icon={<RefreshCw size={14} />} onClick={onRetry}>
              Check again
            </Button>
          )
        }
      />
    );
  }
  if (kind === 'forbidden') {
    return (
      <EmptyState
        icon={<Lock size={20} aria-hidden />}
        title="Not available for your role"
        description={error.message}
      />
    );
  }
  return (
    <div role="alert" className="flex flex-col items-center px-4 py-10 text-center">
      <div className="mb-3 rounded-full bg-admin-bad/10 p-3 text-admin-bad">
        <AlertTriangle size={20} aria-hidden />
      </div>
      <p className="text-sm font-medium text-admin-text">Could not load this data</p>
      <p className="mt-1 max-w-md text-xs text-admin-muted">{error.message}</p>
      {onRetry && (
        <Button size="sm" className="mt-4" icon={<RefreshCw size={14} />} onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

/** Renders loading / error / content for a query. */
export function QueryView<T>({
  query,
  children,
  skeleton,
}: {
  query: QueryState<T>;
  children: (data: T) => ReactNode;
  skeleton?: ReactNode;
}) {
  if (query.loading && query.data === undefined) return <>{skeleton ?? <SkeletonRows />}</>;
  if (query.error && query.data === undefined)
    return <ErrorState error={query.error} onRetry={query.reload} />;
  if (query.data === undefined) return null;
  return <>{children(query.data)}</>;
}

export function Notice({
  tone = 'info',
  title,
  children,
  action,
}: {
  tone?: 'info' | 'warn' | 'bad' | 'good';
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
}) {
  const Icon = tone === 'good' ? CheckCircle2 : tone === 'info' ? Info : AlertTriangle;
  return (
    <div
      role={tone === 'bad' ? 'alert' : 'status'}
      className={cx(
        'flex items-start gap-3 rounded-lg border px-3 py-2.5 text-sm',
        tone === 'info' && 'border-admin-accent/25 bg-admin-accent/5',
        tone === 'warn' && 'border-admin-warn/30 bg-admin-warn/5',
        tone === 'bad' && 'border-admin-bad/30 bg-admin-bad/5',
        tone === 'good' && 'border-admin-good/30 bg-admin-good/5',
      )}
    >
      <Icon
        size={16}
        aria-hidden
        className={cx(
          'mt-0.5 shrink-0',
          tone === 'info' && 'text-admin-accent',
          tone === 'warn' && 'text-admin-warn',
          tone === 'bad' && 'text-admin-bad',
          tone === 'good' && 'text-admin-good',
        )}
      />
      <div className="min-w-0 flex-1">
        {title && <p className="font-medium text-admin-text">{title}</p>}
        {children && <div className="text-xs text-admin-muted">{children}</div>}
      </div>
      {action}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Overlays
// ---------------------------------------------------------------------------

export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
}) {
  const titleId = useId();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  const root = document.querySelector('.nv-admin') ?? document.body;
  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-end justify-center p-0 sm:items-center sm:p-4">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} role="presentation" />
      <FocusTrap
        focusTrapOptions={{
          allowOutsideClick: true,
          fallbackFocus: () => document.body,
          escapeDeactivates: false,
        }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          className={cx(
            'relative flex max-h-[92vh] w-full flex-col rounded-t-2xl border border-admin-border bg-admin-surface text-admin-text shadow-2xl sm:rounded-2xl',
            size === 'sm' ? 'sm:max-w-md' : size === 'lg' ? 'sm:max-w-3xl' : 'sm:max-w-xl',
          )}
        >
          <div className="flex items-start justify-between gap-4 border-b border-admin-border px-5 py-4">
            <div>
              <h2 id={titleId} className="text-base font-semibold">
                {title}
              </h2>
              {description && <div className="mt-1 text-sm text-admin-muted">{description}</div>}
            </div>
            <IconButton label="Close" onClick={onClose} className="-mr-2 -mt-1">
              <X size={16} />
            </IconButton>
          </div>
          {children && <div className="overflow-y-auto px-5 py-4 nv-scrollbar">{children}</div>}
          {footer && (
            <div className="flex flex-wrap justify-end gap-2 border-t border-admin-border px-5 py-3">
              {footer}
            </div>
          )}
        </div>
      </FocusTrap>
    </div>,
    root,
  );
}

/**
 * Confirmation for destructive or irreversible operations. With
 * `confirmText`, the admin must type it before the button enables.
 */
export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  body,
  confirmLabel = 'Confirm',
  tone = 'danger',
  confirmText,
  pending,
  children,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  body: ReactNode;
  confirmLabel?: string;
  tone?: 'danger' | 'primary';
  confirmText?: string;
  pending?: boolean;
  children?: ReactNode;
}) {
  const [typed, setTyped] = useState('');
  useEffect(() => {
    if (open) setTyped('');
  }, [open]);
  const blocked = !!confirmText && typed.trim() !== confirmText;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <>
          <Button onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            variant={tone === 'danger' ? 'danger' : 'primary'}
            onClick={onConfirm}
            disabled={blocked}
            loading={pending}
            data-testid="confirm-dialog-confirm"
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm text-admin-muted">
        <div>{body}</div>
        {children}
        {confirmText && (
          <Field
            label={
              <>
                Type <span className="font-mono text-admin-text">{confirmText}</span> to confirm
              </>
            }
          >
            <Input
              value={typed}
              onChange={e => setTyped(e.target.value)}
              autoComplete="off"
              aria-label="Confirmation text"
            />
          </Field>
        )}
      </div>
    </Dialog>
  );
}

/** Click-to-open menu anchored to a trigger. */
export function Popover({
  trigger,
  children,
  align = 'right',
  width = 'w-64',
  label,
}: {
  trigger: (props: { open: boolean; toggle: () => void }) => ReactNode;
  children: (close: () => void) => ReactNode;
  align?: 'left' | 'right';
  width?: string;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      {trigger({ open, toggle: () => setOpen(o => !o) })}
      {open && (
        <div
          role="dialog"
          aria-label={label}
          className={cx(
            'absolute z-[70] mt-2 rounded-xl border border-admin-border bg-admin-surface p-1 shadow-xl',
            align === 'right' ? 'right-0' : 'left-0',
            width,
          )}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

export function MenuItem({
  children,
  onClick,
  icon,
  danger,
  disabled,
}: {
  children: ReactNode;
  onClick: () => void;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cx(
        'flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors disabled:opacity-40',
        danger ? 'text-admin-bad hover:bg-admin-bad/10' : 'text-admin-text hover:bg-admin-subtle',
      )}
    >
      {icon && <span className="text-admin-muted">{icon}</span>}
      {children}
    </button>
  );
}

export function Drawer({
  open,
  onClose,
  title,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const titleId = useId();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  const root = document.querySelector('.nv-admin') ?? document.body;
  return createPortal(
    <div className="fixed inset-0 z-[80]">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} role="presentation" />
      <FocusTrap
        focusTrapOptions={{
          allowOutsideClick: true,
          fallbackFocus: () => document.body,
          escapeDeactivates: false,
        }}
      >
        <aside
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          className="absolute right-0 top-0 flex h-full w-full max-w-lg flex-col border-l border-admin-border bg-admin-surface text-admin-text shadow-2xl"
        >
          <div className="flex items-center justify-between border-b border-admin-border px-5 py-4">
            <h2 id={titleId} className="text-base font-semibold">
              {title}
            </h2>
            <IconButton label="Close" onClick={onClose}>
              <X size={16} />
            </IconButton>
          </div>
          <div className="flex-1 overflow-y-auto px-5 py-4 nv-scrollbar">{children}</div>
          {footer && (
            <div className="flex justify-end gap-2 border-t border-admin-border px-5 py-3">
              {footer}
            </div>
          )}
        </aside>
      </FocusTrap>
    </div>,
    root,
  );
}
