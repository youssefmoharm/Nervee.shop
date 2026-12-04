/**
 * First-party storefront events for the admin conversion analytics
 * (storefront_events table, track_storefront_events RPC, migration 074).
 *
 * Privacy: events are only queued after the visitor accepted analytics cookies
 * (the same consent that loads GA4 / Meta Pixel). Nothing personal is sent:
 * a random per-tab session id, the path without query string, the referrer's
 * host, UTM tags and a device class. The server attaches the signed-in user
 * itself, prices add_to_cart from the catalogue, and accepts a purchase only
 * for a real order placed in the last two hours, once per order.
 */
import { supabase, isSupabaseConfigured } from './supabase';

export type StorefrontEventType =
  | 'page_view'
  | 'product_view'
  | 'add_to_cart'
  | 'begin_checkout'
  | 'purchase';

interface QueuedEvent {
  type: StorefrontEventType;
  session_id: string;
  path?: string;
  product_id?: string;
  quantity?: number;
  order_id?: string;
  referrer_host?: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  device?: 'mobile' | 'tablet' | 'desktop';
}

const CONSENT_KEY = 'nerve.cookieConsent';
const SESSION_KEY = 'nerve.sf_session';
const ATTRIBUTION_KEY = 'nerve.sf_attribution';
const BATCH_MAX = 20;
const FLUSH_DELAY_MS = 4000;

let queue: QueuedEvent[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let disabled = false;
let listenersAttached = false;

function hasConsent(): boolean {
  try {
    return localStorage.getItem(CONSENT_KEY) === 'granted';
  } catch {
    return false;
  }
}

function uuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
    return crypto.randomUUID();
  // RFC 4122 v4 from getRandomValues (older Safari).
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Per-tab id (sessionStorage), so sessions end when the tab closes. */
function sessionId(): string {
  try {
    const existing = sessionStorage.getItem(SESSION_KEY);
    if (existing && /^[0-9a-f-]{36}$/i.test(existing)) return existing;
    const id = uuid();
    sessionStorage.setItem(SESSION_KEY, id);
    return id;
  } catch {
    return uuid();
  }
}

function device(): QueuedEvent['device'] {
  const w = typeof window !== 'undefined' ? window.innerWidth : 1024;
  if (w < 768) return 'mobile';
  if (w < 1024) return 'tablet';
  return 'desktop';
}

/** Referrer host and UTM tags of the landing page, kept for the tab's session. */
function attribution(): Pick<
  QueuedEvent,
  'referrer_host' | 'utm_source' | 'utm_medium' | 'utm_campaign'
> {
  try {
    const saved = sessionStorage.getItem(ATTRIBUTION_KEY);
    if (saved) return JSON.parse(saved) as ReturnType<typeof attribution>;
  } catch {
    /* fall through */
  }
  const out: ReturnType<typeof attribution> = {};
  try {
    const ref = document.referrer ? new URL(document.referrer).hostname : '';
    if (ref && ref !== window.location.hostname) out.referrer_host = ref.slice(0, 120);
    const q = new URLSearchParams(window.location.search);
    for (const k of ['utm_source', 'utm_medium', 'utm_campaign'] as const) {
      const v = q.get(k);
      if (v) out[k] = v.slice(0, 80);
    }
    sessionStorage.setItem(ATTRIBUTION_KEY, JSON.stringify(out));
  } catch {
    /* storage or URL unavailable */
  }
  return out;
}

function attachListeners() {
  if (listenersAttached || typeof window === 'undefined') return;
  listenersAttached = true;
  // Send what is queued when the tab is hidden or closed.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flushStorefrontEvents();
  });
  window.addEventListener('pagehide', () => void flushStorefrontEvents());
}

/** Send queued events now (batches of 20). Failures are dropped, never retried in a loop. */
export async function flushStorefrontEvents(): Promise<void> {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (!queue.length || disabled || !isSupabaseConfigured) {
    queue = [];
    return;
  }
  const batch = queue.splice(0, BATCH_MAX);
  try {
    const { error } = await supabase.rpc('track_storefront_events', { p_events: batch });
    // Migration 074 not applied: stop collecting for this page load.
    if (error && (error.code === 'PGRST202' || error.code === '42883')) disabled = true;
  } catch {
    /* network errors: analytics must never affect shopping */
  }
  if (queue.length) await flushStorefrontEvents();
}

function enqueue(event: Omit<QueuedEvent, 'session_id' | 'device' | 'path'> & { path?: string }) {
  if (disabled || typeof window === 'undefined' || !hasConsent()) return;
  attachListeners();
  queue.push({
    ...attribution(),
    ...event,
    session_id: sessionId(),
    device: device(),
    path: (event.path ?? window.location.pathname).split(/[?#]/)[0].slice(0, 300),
  });
  // Purchases are sent at once (the order id is only accepted for 2 hours).
  if (event.type === 'purchase' || queue.length >= BATCH_MAX) {
    void flushStorefrontEvents();
  } else if (!timer) {
    timer = setTimeout(() => void flushStorefrontEvents(), FLUSH_DELAY_MS);
  }
}

let lastPath = '';

export const storefrontEvents = {
  pageView(path: string) {
    // Admin pages are not shop traffic; repeated renders of one path count once.
    if (path.startsWith('/admin') || path === lastPath) return;
    lastPath = path;
    enqueue({ type: 'page_view', path });
  },
  productView(productId: string) {
    if (productId) enqueue({ type: 'product_view', product_id: productId });
  },
  addToCart(productId: string, quantity = 1) {
    if (productId)
      enqueue({
        type: 'add_to_cart',
        product_id: productId,
        quantity: Math.max(1, Math.min(100, Math.round(quantity))),
      });
  },
  beginCheckout() {
    enqueue({ type: 'begin_checkout' });
  },
  purchase(orderId: string) {
    if (orderId) enqueue({ type: 'purchase', order_id: orderId });
  },
};

/** Test hook. */
export function resetStorefrontEvents() {
  queue = [];
  disabled = false;
  lastPath = '';
  if (timer) clearTimeout(timer);
  timer = null;
}
