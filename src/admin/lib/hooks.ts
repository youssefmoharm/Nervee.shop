import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '../../context/ToastContext';
import { AdminRequestError, toAdminError } from './rpc';

export interface QueryState<T> {
  data: T | undefined;
  error: AdminRequestError | null;
  /** True until the first response (or error) arrives. */
  loading: boolean;
  /** True while a reload runs with earlier data still on screen. */
  refreshing: boolean;
  reload: () => void;
  setData: (updater: T | ((prev: T | undefined) => T)) => void;
}

/**
 * Minimal data hook: runs `fn` whenever `deps` change, keeps the previous
 * data on screen while reloading and ignores out-of-order responses.
 */
export function useAdminQuery<T>(
  fn: () => Promise<T>,
  deps: readonly unknown[],
  options: { enabled?: boolean; refreshMs?: number } = {},
): QueryState<T> {
  const { enabled = true, refreshMs } = options;
  const [data, setDataState] = useState<T | undefined>(undefined);
  const [error, setError] = useState<AdminRequestError | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [refreshing, setRefreshing] = useState(false);
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const hasData = useRef(false);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    const id = ++seq.current;
    if (hasData.current) setRefreshing(true);
    else setLoading(true);
    fnRef
      .current()
      .then(result => {
        if (id !== seq.current) return;
        hasData.current = true;
        setDataState(result);
        setError(null);
      })
      .catch(err => {
        if (id !== seq.current) return;
        setError(toAdminError(err));
      })
      .finally(() => {
        if (id !== seq.current) return;
        setLoading(false);
        setRefreshing(false);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick, enabled]);

  useEffect(() => {
    if (!refreshMs || !enabled) return;
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible') setTick(x => x + 1);
    }, refreshMs);
    return () => window.clearInterval(t);
  }, [refreshMs, enabled]);

  const reload = useCallback(() => setTick(x => x + 1), []);
  const setData = useCallback((updater: T | ((prev: T | undefined) => T)) => {
    setDataState(prev =>
      typeof updater === 'function' ? (updater as (p: T | undefined) => T)(prev) : updater,
    );
  }, []);

  return { data, error, loading, refreshing, reload, setData };
}

/**
 * Wraps writes: tracks a pending flag, shows a success toast and turns
 * failures into a readable error toast. Returns the result, or undefined
 * when the action failed.
 */
export function useAction() {
  const { showToast } = useToast();
  const [pending, setPending] = useState(false);

  const run = useCallback(
    async <R>(
      action: () => Promise<R>,
      messages: { success?: string; error?: string } = {},
    ): Promise<R | undefined> => {
      setPending(true);
      try {
        const result = await action();
        if (messages.success) showToast(messages.success, 'success');
        return result;
      } catch (err) {
        const e = toAdminError(err);
        showToast(messages.error ? `${messages.error}: ${e.message}` : e.message, 'error', 6000);
        return undefined;
      } finally {
        setPending(false);
      }
    },
    [showToast],
  );

  return { run, pending };
}

/** Debounce a fast-changing value (search boxes). */
export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return v;
}
