import { useState } from 'react';
import { Calendar, ChevronDown } from 'lucide-react';
import {
  COMPARE_LABELS,
  PRESETS,
  PRESET_LABELS,
  addDays,
  toLocalDateInput,
  useReportRange,
  type CompareMode,
} from '../lib/dates';
import { Button, Field, Input, Popover, Select, cx } from './ui';

/** The dashboard-wide reporting period (shared by every report, kept in the URL). */
export function DateRangeControl({ compare = true }: { compare?: boolean }) {
  const { range, state, setPreset, setCustom, setCompare } = useReportRange();
  const [from, setFrom] = useState(state.customFrom ?? toLocalDateInput(range.current.from));
  const [to, setTo] = useState(state.customTo ?? toLocalDateInput(addDays(range.current.to, -1)));
  const [error, setError] = useState<string | null>(null);

  const applyCustom = (close: () => void) => {
    if (!from || !to) return setError('Choose both dates.');
    if (to < from) return setError('The end date is before the start date.');
    const days = (new Date(to).getTime() - new Date(from).getTime()) / 86_400_000;
    if (days > 3650) return setError('Choose a range of 10 years or less.');
    setError(null);
    setCustom(from, to);
    close();
  };

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="date-range-control">
      <Popover
        label="Reporting period"
        align="right"
        width="w-[19rem]"
        trigger={({ toggle, open }) => (
          <button
            type="button"
            onClick={toggle}
            aria-expanded={open}
            aria-haspopup="dialog"
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-admin-border bg-admin-surface px-3 text-sm text-admin-text hover:bg-admin-subtle"
          >
            <Calendar size={15} className="text-admin-muted" aria-hidden />
            <span className="font-medium">{range.label}</span>
            {range.preset !== 'custom' && (
              <span className="hidden text-xs text-admin-muted md:inline">
                {new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(
                  range.current.from,
                )}{' '}
                –{' '}
                {new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(
                  new Date(range.current.to.getTime() - 1),
                )}
              </span>
            )}
            <ChevronDown size={14} className="text-admin-muted" aria-hidden />
          </button>
        )}
      >
        {close => (
          <div className="p-1">
            <ul className="grid grid-cols-2 gap-0.5">
              {PRESETS.filter(p => p !== 'custom').map(p => (
                <li key={p}>
                  <button
                    type="button"
                    onClick={() => {
                      setPreset(p);
                      close();
                    }}
                    className={cx(
                      'w-full rounded-md px-2.5 py-1.5 text-left text-sm',
                      state.preset === p
                        ? 'bg-admin-subtle font-medium text-admin-text'
                        : 'text-admin-muted hover:bg-admin-subtle hover:text-admin-text',
                    )}
                  >
                    {PRESET_LABELS[p]}
                  </button>
                </li>
              ))}
            </ul>
            <div className="mt-1 border-t border-admin-border p-2">
              <p className="mb-2 text-xs font-medium text-admin-muted">Custom range</p>
              <div className="grid grid-cols-2 gap-2">
                <Field label="From" htmlFor="range-from">
                  <Input
                    id="range-from"
                    type="date"
                    value={from}
                    max={to || undefined}
                    onChange={e => setFrom(e.target.value)}
                  />
                </Field>
                <Field label="To" htmlFor="range-to">
                  <Input
                    id="range-to"
                    type="date"
                    value={to}
                    min={from || undefined}
                    onChange={e => setTo(e.target.value)}
                  />
                </Field>
              </div>
              {error && (
                <p className="mt-1 text-xs text-admin-bad" role="alert">
                  {error}
                </p>
              )}
              <Button
                size="sm"
                variant="primary"
                className="mt-2 w-full"
                onClick={() => applyCustom(close)}
              >
                Apply range
              </Button>
            </div>
          </div>
        )}
      </Popover>
      {compare && (
        <Select
          aria-label="Compare to"
          value={state.compare}
          onChange={e => setCompare(e.target.value as CompareMode)}
          className="w-auto"
        >
          {(Object.keys(COMPARE_LABELS) as CompareMode[]).map(c => (
            <option key={c} value={c}>
              {c === 'none' ? COMPARE_LABELS[c] : `vs ${COMPARE_LABELS[c].toLowerCase()}`}
            </option>
          ))}
        </Select>
      )}
    </div>
  );
}
