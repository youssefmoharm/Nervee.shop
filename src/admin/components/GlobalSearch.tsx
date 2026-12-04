import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import FocusTrap from 'focus-trap-react';
import { CornerDownLeft, Loader2, Search } from 'lucide-react';
import { analytics, type SearchResults } from '../lib/api';
import { useAccess } from '../lib/access';
import { useDebounced } from '../lib/hooks';
import { toAdminError } from '../lib/rpc';
import { money } from '../lib/format';
import { NAV } from '../nav';
import { StatusBadge, cx } from './ui';

interface Result {
  id: string;
  group: string;
  title: ReactNode;
  subtitle?: ReactNode;
  right?: ReactNode;
  to: string;
}

const EMPTY: SearchResults = {
  orders: [],
  products: [],
  customers: [],
  discounts: [],
  categories: [],
};

/** Command palette: pages the role can open plus server-side, permission-filtered records. */
export function GlobalSearch() {
  const [open, setOpen] = useState(false);
  const isMac = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(o => !o);
      } else if (e.key === '/' && !open) {
        const t = e.target as HTMLElement | null;
        if (
          t &&
          (t.tagName === 'INPUT' ||
            t.tagName === 'TEXTAREA' ||
            t.tagName === 'SELECT' ||
            t.isContentEditable)
        )
          return;
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-9 w-full max-w-md items-center gap-2 rounded-lg border border-admin-border bg-admin-subtle px-3 text-sm text-admin-faint hover:text-admin-muted"
        data-testid="admin-search-button"
      >
        <Search size={15} aria-hidden />
        <span className="flex-1 truncate text-left">Search orders, products, customers…</span>
        <kbd className="hidden rounded border border-admin-border bg-admin-surface px-1.5 text-[10px] font-medium text-admin-muted sm:inline">
          {isMac ? '⌘' : 'Ctrl'} K
        </kbd>
      </button>
      {open && <Palette onClose={() => setOpen(false)} />}
    </>
  );
}

function Palette({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const { canAny } = useAccess();
  const [query, setQuery] = useState('');
  const debounced = useDebounced(query.trim(), 220);
  const [data, setData] = useState<SearchResults>(EMPTY);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (debounced.length < 2) {
      setData(EMPTY);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    analytics
      .search(debounced)
      .then(r => {
        if (!cancelled) {
          setData(r ?? EMPTY);
          setError(null);
        }
      })
      .catch(err => {
        if (!cancelled) setError(toAdminError(err).message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [debounced]);

  const results = useMemo<Result[]>(() => {
    const q = query.trim().toLowerCase();
    const pages: Result[] = NAV.flatMap(g => g.items)
      .filter(i => i.any.length === 0 || canAny(i.any))
      .filter(i => !q || i.label.toLowerCase().includes(q))
      .slice(0, q ? 5 : 8)
      .map(i => ({ id: `page:${i.to}`, group: 'Go to', title: i.label, to: i.to }));
    const out: Result[] = [...pages];
    for (const o of data.orders) {
      out.push({
        id: `order:${o.id}`,
        group: 'Orders',
        title: o.order_number,
        subtitle: o.customer,
        right: (
          <span className="flex items-center gap-2">
            <span className="nv-num text-xs text-admin-muted">{money(o.total)}</span>
            <StatusBadge status={o.status} />
          </span>
        ),
        to: `/admin/orders/${o.id}`,
      });
    }
    for (const p of data.products) {
      out.push({
        id: `product:${p.id}`,
        group: 'Products',
        title: p.name,
        subtitle: [p.sku, p.category].filter(Boolean).join(' · '),
        right: <StatusBadge status={p.status} />,
        to: `/admin/products/${encodeURIComponent(p.id)}`,
      });
    }
    for (const c of data.customers) {
      out.push({
        id: `customer:${c.email_key}`,
        group: 'Customers',
        title: c.name || c.email,
        subtitle: `${c.email} · ${c.orders} order${c.orders === 1 ? '' : 's'}`,
        to: `/admin/customers/${encodeURIComponent(c.email_key)}`,
      });
    }
    for (const d of data.discounts) {
      out.push({
        id: `discount:${d.id}`,
        group: 'Discount codes',
        title: d.code,
        subtitle: d.campaign ?? undefined,
        right: (
          <StatusBadge
            status={d.is_active ? 'active' : 'archived'}
            label={d.is_active ? 'active' : 'inactive'}
          />
        ),
        to: `/admin/promotions?code=${encodeURIComponent(d.code)}`,
      });
    }
    for (const c of data.categories) {
      out.push({
        id: `category:${c.category}`,
        group: 'Categories',
        title: c.category,
        subtitle: `${c.products} product${c.products === 1 ? '' : 's'}`,
        to: `/admin/products?category=${encodeURIComponent(c.category)}`,
      });
    }
    return out;
  }, [data, query, canAny]);

  useEffect(() => setActive(0), [results.length, debounced]);

  const go = (r: Result | undefined) => {
    if (!r) return;
    onClose();
    navigate(r.to);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive(a => Math.min(results.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(a => Math.max(0, a - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      go(results[active]);
    } else if (e.key === 'Escape') {
      onClose();
    }
  };

  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  let lastGroup = '';
  const root = document.querySelector('.nv-admin') ?? document.body;
  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-start justify-center p-3 pt-[10vh]">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} aria-hidden />
      <FocusTrap
        focusTrapOptions={{
          allowOutsideClick: true,
          escapeDeactivates: false,
          fallbackFocus: () => document.body,
        }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Search"
          className="relative w-full max-w-xl overflow-hidden rounded-2xl border border-admin-border bg-admin-surface text-admin-text shadow-2xl"
        >
          <div className="flex items-center gap-2 border-b border-admin-border px-4">
            {loading ? (
              <Loader2 size={16} className="animate-spin text-admin-faint" aria-hidden />
            ) : (
              <Search size={16} className="text-admin-faint" aria-hidden />
            )}
            <input
              value={query}
              onChange={e => setQuery(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder="Order number, product, SKU, customer email or phone…"
              className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-admin-faint"
              role="combobox"
              aria-expanded="true"
              aria-controls="admin-search-results"
              aria-activedescendant={results[active] ? `search-${active}` : undefined}
              data-testid="admin-search-input"
            />
            <kbd className="rounded border border-admin-border px-1.5 text-[10px] text-admin-muted">
              Esc
            </kbd>
          </div>
          <ul
            id="admin-search-results"
            role="listbox"
            ref={listRef}
            className="max-h-[60vh] overflow-y-auto p-2 nv-scrollbar"
          >
            {error && <li className="px-3 py-6 text-center text-sm text-admin-bad">{error}</li>}
            {!error &&
              debounced.length >= 2 &&
              !loading &&
              results.filter(r => r.group !== 'Go to').length === 0 && (
                <li className="px-3 py-6 text-center text-sm text-admin-muted">
                  No orders, products or customers match “{debounced}”.
                </li>
              )}
            {results.map((r, i) => {
              const header = r.group !== lastGroup;
              lastGroup = r.group;
              return (
                <li key={r.id} role="presentation">
                  {header && (
                    <div className="px-2.5 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-admin-faint">
                      {r.group}
                    </div>
                  )}
                  {/* Keyboard selection is handled by the combobox input (arrow keys + Enter, aria-activedescendant). */}
                  {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events */}
                  <div
                    id={`search-${i}`}
                    tabIndex={-1}
                    role="option"
                    aria-selected={i === active}
                    data-index={i}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => go(r)}
                    className={cx(
                      'flex cursor-pointer items-center justify-between gap-3 rounded-lg px-2.5 py-2',
                      i === active ? 'bg-admin-subtle' : '',
                    )}
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm">{r.title}</div>
                      {r.subtitle && (
                        <div className="truncate text-xs text-admin-muted">{r.subtitle}</div>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {r.right}
                      {i === active && (
                        <CornerDownLeft size={14} className="text-admin-faint" aria-hidden />
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </FocusTrap>
    </div>,
    root,
  );
}
