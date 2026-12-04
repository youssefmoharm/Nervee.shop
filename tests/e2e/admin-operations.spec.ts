import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { solidPng } from './pngFixture';

/**
 * Admin dashboard operations — fully mocked (no live backend, no secrets).
 *
 * A fake Supabase session is injected straight into localStorage under the
 * same storage key supabase-js uses, and every `rest/v1` / `functions/v1`
 * call is intercepted with page.route, so these tests run everywhere:
 *
 *   1. admin access: the dashboard renders the KPI numbers the database
 *      returns (admin_kpis / admin_order_queue_counts), nothing invented
 *   2. unauthorized access: non-admins get Access Denied; a role without a
 *      permission sees neither the link nor the page
 *   3. order status transitions: invalid options disabled, valid change
 *      posts the expected edge-function payload
 *   4. server-side search: list searches hit PostgREST (not client filter)
 *   5. product form validation: price/compare-at rejected before any write,
 *      a valid draft is saved through admin_save_product
 *   6. navigation: every sidebar link opens a real page (no dead links)
 *   7. responsive: 375px layout with a working hamburger drawer
 */

const USER_ID = '11111111-1111-4111-8111-111111111111';

function supabaseUrl(): string | null {
  if (process.env.VITE_SUPABASE_URL) return process.env.VITE_SUPABASE_URL;
  try {
    const env = readFileSync(resolve(process.cwd(), '.env'), 'utf8');
    const match = env.match(/^VITE_SUPABASE_URL=(.+)$/m);
    if (match) return match[1].trim();
  } catch {
    /* no .env — structural skip below */
  }
  return null;
}

const SUPABASE_URL = supabaseUrl();
const STORAGE_KEY = SUPABASE_URL
  ? `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`
  : null;

function base64Url(value: unknown): string {
  return Buffer.from(JSON.stringify(value))
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function fakeSession(): string {
  const jwt = [
    base64Url({ alg: 'HS256', typ: 'JWT' }),
    base64Url({
      sub: USER_ID,
      aud: 'authenticated',
      role: 'authenticated',
      exp: 4102444800, // 2100-01-01 — never triggers a refresh round-trip
      iat: 1758960000,
      session_id: 'e2e-fake',
    }),
    'e2e-signature',
  ].join('.');

  return JSON.stringify({
    access_token: jwt,
    refresh_token: 'e2e-fake-refresh-token',
    expires_at: 4102444800,
    expires_in: 31536000,
    token_type: 'bearer',
    user: {
      id: USER_ID,
      aud: 'authenticated',
      role: 'authenticated',
      email: 'e2e-admin@nerve.test',
      email_confirmed_at: '2026-01-01T00:00:00.000Z',
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      app_metadata: { provider: 'email' },
      user_metadata: {},
      is_super_admin: null,
    },
  });
}

const ORDER = {
  id: '22222222-2222-4222-8222-222222222222',
  order_number: 'NV-1001',
  email: 'buyer@example.com',
  first_name: 'Sara',
  last_name: 'Nagy',
  phone: null,
  total: 1299,
  status: 'placed',
  payment_status: 'pending',
  payment_provider: 'cod',
  delivery_method: 'standard',
  governorate: 'Alexandria',
  city: 'Alexandria',
  tracking_number: null,
  shipped_at: null,
  delivered_at: null,
  placed_at: '2026-09-20T10:00:00.000Z',
  created_at: '2026-09-20T10:00:00.000Z',
  discount_code: null,
  order_items: [{ product_name: 'Oversized Tee', quantity: 1 }],
};

const ALL_PERMISSIONS = [
  'dashboard.view',
  'analytics.view',
  'finance.view',
  'finance.write',
  'products.view',
  'products.write',
  'inventory.view',
  'inventory.write',
  'orders.view',
  'orders.write',
  'orders.refund',
  'returns.view',
  'returns.write',
  'customers.view',
  'customers.write',
  'marketing.view',
  'marketing.write',
  'content.write',
  'content.publish',
  'support.view',
  'support.write',
  'reports.export',
  'audit.view',
  'system.view',
  'team.manage',
];

function period(orders: number, revenue: number) {
  return {
    orders,
    orders_placed: orders,
    gross_sales: revenue,
    discounts: 0,
    shipping: 0,
    total_revenue: revenue,
    refunds: 0,
    refunds_count: 0,
    units: orders,
    customers: orders,
    new_customers: orders,
    pending: 3,
    completed: orders - 3,
    cancelled: 0,
    refunded_orders: 0,
    discounted_orders: 0,
    sessions: 0,
    purchase_sessions: 0,
    cogs: null,
    costed_units: 0,
    kept_units: orders,
  };
}

const KPIS = {
  current: period(12, 12000),
  previous: period(10, 10000),
  now: {
    open_orders: 5,
    awaiting_confirmation: 3,
    awaiting_shipment: 2,
    in_transit: 1,
    unpaid_open: 5,
    low_stock_skus: 4,
    out_of_stock_skus: 1,
    active_products: 25,
    draft_products: 2,
    products_added: 1,
    products_added_previous: 0,
    total_customers: 40,
    pending_returns: 1,
    pending_refunds: 0,
    tracking_since: null,
  },
  can_view_revenue: true,
  can_view_costs: true,
};

const QUEUE = {
  placed: 3,
  processing: 2,
  shipped: 1,
  delivered: 6,
  cancelled: 0,
  refunded: 0,
  unpaid_open: 5,
  stale_placed: 1,
  stale_shipped: 0,
  pending_returns: 1,
  approved_returns: 0,
  pending_refunds: 0,
};

const jsonHeaders = {
  'content-type': 'application/json; charset=utf-8',
  'content-range': '0-0/1',
};

type RpcHandler = (body: Record<string, unknown>) => unknown;

/** Default answers for admin RPCs; tests override what they assert on. */
function defaultRpcs(permissions: string[]): Record<string, RpcHandler> {
  return {
    admin_my_access: () => ({
      user_id: USER_ID,
      email: 'e2e-admin@nerve.test',
      display_name: 'E2E Admin',
      role: permissions.length === ALL_PERMISSIONS.length ? 'super_admin' : 'support_agent',
      role_name: permissions.length === ALL_PERMISSIONS.length ? 'Super Admin' : 'Support',
      permissions,
    }),
    admin_kpis: () => KPIS,
    admin_order_queue_counts: () => QUEUE,
    admin_sales_timeseries: () => [],
    admin_sales_breakdown: () => [],
    admin_product_performance: () => [],
    admin_activity_feed: () => [],
    admin_list_notifications: () => ({ items: [], unread: 0 }),
    admin_global_search: () => ({ orders: [], products: [], customers: [] }),
    admin_product_list: () => ({ total: 0, rows: [] }),
    admin_inventory_overview: () => ({
      total: 0,
      rows: [],
      summary: {
        skus: 0,
        products: 0,
        available_units: 0,
        reserved_units: 0,
        on_hand_units: 0,
        out_of_stock_skus: 0,
        low_stock_skus: 0,
        retail_value: 0,
        cost_value: null,
        cost_coverage_units: null,
      },
    }),
    admin_customer_list: () => ({ total: 0, rows: [] }),
    admin_segment_summary: () => [],
    admin_list_team: () => [],
    admin_system_health: () => ({
      checked_at: '2026-09-20T10:00:00.000Z',
      email: { sent_7d: 0, failed_7d: 0, by_type: [], last_failure: null },
      jobs: [],
      payments: { captured_30d: 0, failed_30d: 0, pending_30d: 0 },
      orders: { stale_placed: 0, stale_shipped: 0, delivered_unpaid: 0, last_order_at: null },
      tracking: { events_24h: 0, last_event_at: null, tracking_since: null },
      inventory: {
        movements_24h: 0,
        last_movement_at: null,
        skus_without_ledger: 0,
        ledger_mismatches: 0,
      },
      notifications_24h: 0,
      audit_entries_24h: 0,
    }),
    admin_discount_performance: () => ({
      codes: [],
      totals: {
        orders: 0,
        discounted_orders: 0,
        attributed_orders: 0,
        discount_given: 0,
        revenue: 0,
      },
      recovery: { carts: 0, value: 0, emails_sent: 0, recovered: 0, recovered_value: 0 },
      newsletter: { active: 0, new: 0, unsubscribed: 0 },
    }),
    admin_refund_report: () => [],
    admin_finance_report: () => ({
      summary: period(0, 0),
      expenses_total: 0,
      expenses_by_category: [],
      series: [],
      products_without_cost: 0,
    }),
    admin_customer_analytics: () => ({
      buyers: 0,
      new_buyers: 0,
      returning_buyers: 0,
      previous_buyers: 0,
      retained_buyers: 0,
      customers_with_orders: 0,
      repeat_customers: 0,
      lifetime_revenue: 0,
      lifetime_orders: 0,
      registered_accounts: 0,
      new_accounts: 0,
      series: [],
      ltv_distribution: [],
      top_customers: [],
      acquisition: [],
    }),
    admin_conversion_funnel: () => ({
      tracking_since: null,
      sessions: 0,
      product_view_sessions: 0,
      add_to_cart_sessions: 0,
      checkout_sessions: 0,
      purchase_sessions: 0,
      product_views: 0,
      add_to_carts: 0,
      by_device: [],
      by_source: [],
      abandoned_carts: { carts: 0, value: 0, emails_sent: 0, recovered: 0, recovered_value: 0 },
    }),
    admin_geo_breakdown: () => ({ governorates: [], cities: [] }),
  };
}

async function seedAdminSession(
  page: Page,
  isAdmin: boolean,
  opts: { permissions?: string[]; rpcs?: Record<string, RpcHandler> } = {},
) {
  test.skip(!STORAGE_KEY, 'VITE_SUPABASE_URL unavailable — Supabase client not configured');
  await page.addInitScript(
    ({ key, value }: { key: string; value: string }) => window.localStorage.setItem(key, value),
    { key: STORAGE_KEY!, value: fakeSession() },
  );

  // Fallback for any table read the test does not care about: an empty list.
  await page.route('**/rest/v1/**', route =>
    route.fulfill({ status: 200, headers: { ...jsonHeaders, 'content-range': '*/0' }, json: [] }),
  );

  // Role gate: admin_users membership decides isAdmin in AuthContext.
  await page.route('**/rest/v1/admin_users**', route =>
    route.fulfill({
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' },
      json: isAdmin ? [{ user_id: USER_ID }] : [],
    }),
  );

  // Permissions and data come from SECURITY DEFINER RPCs.
  const handlers = { ...defaultRpcs(opts.permissions ?? ALL_PERMISSIONS), ...(opts.rpcs ?? {}) };
  await page.route('**/rest/v1/rpc/**', route => {
    const name = new URL(route.request().url()).pathname.split('/').pop() ?? '';
    const handler = handlers[name];
    const body = (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
    return route.fulfill({
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' },
      json: handler ? handler(body) : null,
    });
  });

  // Safety nets so nothing ever reaches the live auth backend.
  await page.route('**/auth/v1/**', route =>
    route.fulfill({
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' },
      json: { id: USER_ID, aud: 'authenticated', email: 'e2e-admin@nerve.test' },
    }),
  );

  // External scripts (GTM, Meta Pixel, Crisp) never load in tests.
  await page.route('https://**/*.js', route => {
    const url = route.request().url();
    if (url.includes('localhost') || url.includes('127.0.0.1')) return route.continue();
    return route.fulfill({
      status: 200,
      headers: { 'content-type': 'application/javascript; charset=utf-8' },
      body: '// mocked external script',
    });
  });
}

async function mockOrders(page: Page, orders: unknown[] = [ORDER]) {
  await page.route('**/rest/v1/orders**', route =>
    route.fulfill({ status: 200, headers: jsonHeaders, json: orders }),
  );
}

test.describe('Admin — access control @mocked', () => {
  test('signed-in admin sees the dashboard with the database KPIs', async ({ page }) => {
    await seedAdminSession(page, true);
    await mockOrders(page);

    await page.goto('/admin', { waitUntil: 'load' });
    await expect(page.getByTestId('admin-dashboard')).toBeVisible({ timeout: 15000 });

    // Needs-attention tiles carry the RPC's operational counts.
    await expect(page.getByTestId('attention-pending-orders-count')).toHaveText('3');
    await expect(page.getByTestId('attention-awaiting-shipment-count')).toHaveText('2');
    await expect(page.getByTestId('attention-stale-orders-count')).toHaveText('1');
    await expect(page.getByTestId('attention-low-stock-count')).toHaveText('4');
    await expect(page.getByTestId('attention-pending-returns-count')).toHaveText('1');

    // KPI cards show the period values and a comparison (12 vs 10 orders).
    await expect(page.getByTestId('kpi-orders')).toContainText('12');
    await expect(page.getByTestId('kpi-total-revenue')).toContainText('12,000');
    await expect(page.getByTestId('recent-orders')).toContainText('NV-1001');
  });

  test('signed-in non-admin is denied with a visible Access Denied screen', async ({ page }) => {
    await seedAdminSession(page, false);
    await page.goto('/admin/orders', { waitUntil: 'load' });

    await expect(page.getByTestId('admin-access-denied')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Access Denied' })).toBeVisible();
    await expect(page.getByTestId('orders-table')).toHaveCount(0);
    await expect(page).toHaveURL(/\/admin\/orders/);
  });

  test('a role without finance access sees neither the link nor the page', async ({ page }) => {
    await seedAdminSession(page, true, { permissions: ['orders.view', 'support.view'] });
    await mockOrders(page);

    await page.goto('/admin/finance', { waitUntil: 'load' });
    await expect(page.getByTestId('admin-forbidden')).toBeVisible({ timeout: 15000 });
    const nav = page.getByRole('navigation', { name: 'Admin' });
    await expect(nav.getByRole('link', { name: 'Finance' })).toHaveCount(0);
    await expect(nav.getByRole('link', { name: 'Orders' })).toBeVisible();
  });
});

test.describe('Admin — order operations @mocked', () => {
  test('invalid transitions are disabled and a valid change posts the right payload', async ({
    page,
  }) => {
    await seedAdminSession(page, true);
    await mockOrders(page);

    const functionCalls: { orderId?: string; status?: string }[] = [];
    await page.route('**/functions/v1/update-order-status', async route => {
      functionCalls.push((route.request().postDataJSON() ?? {}) as { orderId?: string });
      await route.fulfill({
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8' },
        json: { order: { ...ORDER, status: 'processing' } },
      });
    });

    await page.goto('/admin/orders', { waitUntil: 'load' });
    await expect(page.getByTestId('orders-table')).toBeVisible({ timeout: 15000 });

    const select = page.getByTestId('order-status-NV-1001');
    await expect(select).toBeVisible();

    // From "placed": processing/cancelled allowed, everything else disabled.
    await expect(select.locator('option[value="processing"]')).toBeEnabled();
    await expect(select.locator('option[value="cancelled"]')).toBeEnabled();
    await expect(select.locator('option[value="shipped"]')).toBeDisabled();
    await expect(select.locator('option[value="delivered"]')).toBeDisabled();
    await expect(select.locator('option[value="refunded"]')).toBeDisabled();

    // A valid change goes through the edge function (server-side enforced).
    await select.selectOption('processing');
    await expect.poll(() => functionCalls.length, { timeout: 10000 }).toBeGreaterThan(0);
    expect(functionCalls[0].status).toBe('processing');
    expect(functionCalls[0].orderId).toBe(ORDER.id);
  });

  test('cancelling asks for confirmation and a reason first', async ({ page }) => {
    await seedAdminSession(page, true);
    await mockOrders(page);
    const functionCalls: unknown[] = [];
    await page.route('**/functions/v1/update-order-status', async route => {
      functionCalls.push(route.request().postDataJSON());
      await route.fulfill({ status: 200, json: { order: { ...ORDER, status: 'cancelled' } } });
    });

    await page.goto('/admin/orders', { waitUntil: 'load' });
    await page.getByTestId('order-status-NV-1001').selectOption('cancelled');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: /cancel order/i }).click();
    await expect(dialog.getByText(/give a short reason/i)).toBeVisible();
    expect(functionCalls).toHaveLength(0);
  });

  test('list search is a server-side query, not a client filter', async ({ page }) => {
    await seedAdminSession(page, true);
    await mockOrders(page);

    await page.goto('/admin/orders', { waitUntil: 'load' });
    await expect(page.getByTestId('orders-table')).toBeVisible({ timeout: 15000 });

    const searchPromise = page.waitForRequest(
      req =>
        req.url().includes('/rest/v1/orders') && decodeURIComponent(req.url()).includes('buyer'),
    );
    await page.getByTestId('orders-search-input').fill('buyer');
    const req = await searchPromise;
    const url = decodeURIComponent(req.url());
    expect(url).toContain('ilike'); // PostgREST or=(...) server-side filter
    expect(url).toContain('order_number'); // searches order number + email + name
  });
});

test.describe('Admin — product form validation @mocked', () => {
  async function openNewProductForm(page: Page) {
    const saves: Record<string, unknown>[] = [];
    await seedAdminSession(page, true, {
      rpcs: {
        admin_save_product: body => {
          saves.push(body);
          return { id: 'e2e-tee', slug: 'e2e-tee', created: true };
        },
      },
    });
    await page.goto('/admin/products/new', { waitUntil: 'load' });
    await expect(page.getByRole('heading', { name: 'New Product' })).toBeVisible({
      timeout: 15000,
    });
    return saves;
  }

  test('price of 0 cannot be saved', async ({ page }) => {
    const saves = await openNewProductForm(page);

    await page.getByTestId('product-name-input').fill('Zero Price Product');
    await page.getByTestId('product-price-input').fill('0');
    await page.getByTestId('product-description-input').fill('Validation fixture.');
    await page.getByTestId('product-material-input').fill('Cotton');
    await page.getByTestId('product-save-button').click();

    const priceValid = await page
      .getByTestId('product-price-input')
      .evaluate((el: HTMLInputElement) => el.checkValidity());
    expect(priceValid).toBe(false);
    await page.waitForTimeout(300);
    expect(saves).toHaveLength(0);
    await expect(page).toHaveURL(/\/admin\/products\/new/);
  });

  test('compare-at price below the selling price is rejected before any write', async ({
    page,
  }) => {
    const saves = await openNewProductForm(page);

    await page.getByTestId('product-name-input').fill('Compare At Product');
    await page.getByTestId('product-price-input').fill('399');
    await page.getByTestId('product-compare-at-input').fill('200');
    await page.getByTestId('product-description-input').fill('Validation fixture.');
    await page.getByTestId('product-material-input').fill('Cotton');
    await page.getByTestId('product-save-button').click();

    await expect(
      page.getByText('Compare-at price must be higher than the selling price.'),
    ).toBeVisible();
    await page.waitForTimeout(300);
    expect(saves).toHaveLength(0);
    await expect(page).toHaveURL(/\/admin\/products\/new/);
  });

  test('a valid draft is saved through admin_save_product', async ({ page }) => {
    const saves = await openNewProductForm(page);

    await page.getByTestId('product-name-input').fill('E2E Tee');
    await page.getByTestId('product-price-input').fill('650');
    await page.getByTestId('product-description-input').fill('Heavyweight cotton tee.');
    await page.getByTestId('product-material-input').fill('Cotton');
    await page.getByTestId('product-save-button').click();

    await expect.poll(() => saves.length, { timeout: 10000 }).toBe(1);
    const p = saves[0].p as Record<string, unknown>;
    expect(p).toMatchObject({ name: 'E2E Tee', slug: 'e2e-tee', price: 650, status: 'draft' });
    await page.waitForURL(/\/admin\/products(\?|$)/);
  });
});

test.describe('Admin — navigation @mocked', () => {
  test('every sidebar link opens a real page', async ({ page }) => {
    test.setTimeout(120_000);
    await seedAdminSession(page, true);
    await mockOrders(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.goto('/admin', { waitUntil: 'load' });
    const nav = page.getByRole('navigation', { name: 'Admin' });
    await expect(nav).toBeVisible({ timeout: 15000 });
    const hrefs = await nav
      .getByRole('link')
      .evaluateAll(links => links.map(l => (l as HTMLAnchorElement).getAttribute('href') ?? ''));
    expect(hrefs.length).toBeGreaterThan(10);

    for (const href of hrefs) {
      await nav.locator(`a[href="${href}"]`).first().click();
      await page.waitForURL(url => url.pathname === href.split('?')[0]);
      await expect(page.getByTestId('admin-not-found')).toHaveCount(0);
      await expect(page.getByTestId('admin-forbidden')).toHaveCount(0);
      await expect(page.locator('main h1').first()).toBeVisible({ timeout: 10000 });
      await expect(page.getByText('This page hit an unexpected problem')).toHaveCount(0);
    }
  });
});

test.describe('Admin — responsive dashboard @mocked', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('orders page works at 375px with a hamburger drawer', async ({ page }) => {
    await seedAdminSession(page, true);
    await mockOrders(page);

    await page.goto('/admin/orders', { waitUntil: 'load' });
    await expect(page.getByTestId('orders-table')).toBeVisible({ timeout: 15000 });

    // Hamburger opens the off-canvas sidebar…
    const sidebar = page.getByRole('navigation', { name: 'Admin' });
    await expect(sidebar).not.toHaveClass(/(^|\s)translate-x-0(\s|$)/);
    await page.getByTestId('admin-menu-button').click();
    await expect(sidebar).toHaveClass(/(^|\s)translate-x-0(\s|$)/);
    await expect(page.locator('[role="presentation"]')).toHaveCount(1);

    // …and navigating from it lands on the target page with the drawer closed.
    await sidebar.getByRole('link', { name: 'Products' }).click();
    await page.waitForURL(/\/admin\/products/);
    await expect(sidebar).not.toHaveClass(/(^|\s)translate-x-0(\s|$)/);
    await expect(
      page.getByTestId('products-table').or(page.getByTestId('products-empty')),
    ).toBeVisible();
  });
});

test.describe('Admin — responsive banner photos @mocked', () => {
  test('upload, preview, remove and save a desktop photo beside the mobile one', async ({
    page,
  }) => {
    await seedAdminSession(page, true);
    await page.setViewportSize({ width: 1440, height: 900 });

    const uploads: string[] = [];
    const LANDSCAPE = solidPng(320, 180, [40, 60, 110]);
    const PORTRAIT = solidPng(180, 320, [150, 60, 60]);
    await page.route('**/storage/v1/object/**', route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (req.method() === 'POST') {
        uploads.push(path);
        return route.fulfill({
          status: 200,
          headers: { 'content-type': 'application/json' },
          json: { Key: path.replace('/storage/v1/object/', '') },
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'image/png',
        body: path.includes('/slider/') ? PORTRAIT : LANDSCAPE,
      });
    });
    let savedDraft: Record<string, unknown> | null = null;
    await page.route('**/rest/v1/rpc/admin_save_content_draft', route => {
      savedDraft = route.request().postDataJSON() as Record<string, unknown>;
      return route.fulfill({ status: 200, headers: jsonHeaders, json: null });
    });

    await page.goto('/admin/content?key=home_hero', { waitUntil: 'load' });
    await expect(page.getByTestId('content-editor-home_hero')).toBeVisible({ timeout: 15000 });

    // Built-in slides: the portrait slider photo stands in on desktop.
    const slide1 = page.getByRole('group', { name: 'Slide 1 on phone and desktop' });
    await expect(slide1.getByText('Laptop / desktop · using the mobile image')).toBeVisible();
    await expect(page.getByTestId('c-slides-0-mobile_image-size')).toHaveText(
      '180 × 320 px · portrait',
    );

    // Upload a landscape desktop photo for slide 1.
    await page
      .locator('input[type="file"]')
      .first()
      .setInputFiles({ name: 'wide.png', mimeType: 'image/png', buffer: LANDSCAPE });
    await expect(page.getByTestId('c-slides-0-image-size')).toHaveText('320 × 180 px · landscape');
    expect(uploads).toHaveLength(1);
    expect(uploads[0]).toMatch(/^\/storage\/v1\/object\/content-images\/site\/.+\.png$/);
    await expect(slide1.getByText('Laptop / desktop', { exact: true })).toBeVisible();
    // Previews load lazily, like the store.
    await slide1.scrollIntoViewIfNeeded();
    await expect(slide1.getByTestId('preview-desktop')).toHaveAttribute('data-fit', 'cover');
    await expect(slide1.getByTestId('preview-mobile')).toHaveAttribute('data-variant', 'mobile');

    // Remove it again: back to the fallback.
    await page
      .locator('#c-slides-0-image')
      .locator('..')
      .getByRole('button', { name: 'Remove' })
      .click();
    await expect(slide1.getByText('Laptop / desktop · using the mobile image')).toBeVisible();

    // Upload once more, pick a focus point and save the draft.
    await page
      .locator('input[type="file"]')
      .first()
      .setInputFiles({ name: 'wide.png', mimeType: 'image/png', buffer: LANDSCAPE });
    await expect(page.getByTestId('c-slides-0-image-size')).toBeVisible();
    await page.locator('#c-slides-0-image_position').selectOption('top');
    await page.getByTestId('content-save-draft').click();
    await expect.poll(() => savedDraft).not.toBeNull();
    const slides = (savedDraft!.p_content as { slides: Record<string, string>[] }).slides;
    expect(slides[0].image).toContain('/storage/v1/object/public/content-images/site/');
    expect(slides[0].mobile_image).toContain('/product-images/slider/slide%201.jpeg');
    expect(slides[0].image_position).toBe('top');
    expect(slides[1].image ?? '').toBe('');
  });
});

test.describe('Admin — home page section items @mocked', () => {
  test('add a product with its own thumbnail, add and remove tiles, save the draft', async ({
    page,
  }) => {
    const product = (id: string, name: string, slug: string) => ({
      id,
      name,
      slug,
      sku: null,
      category: 'T-Shirts',
      subcategory: null,
      price: 900,
      compare_at_price: null,
      status: 'active',
      is_featured: false,
      is_best_seller: false,
      badge: null,
      created_at: '2026-11-01T00:00:00Z',
      updated_at: null,
      tags: [],
      image: null,
      stock: 5,
      sizes: 3,
    });
    let listArgs: Record<string, unknown> | null = null;
    await seedAdminSession(page, true, {
      rpcs: {
        admin_product_list: body => {
          listArgs = body;
          return {
            total: 2,
            rows: [
              product('p1', 'Black Tee', 'black-tee'),
              product('p2', 'Grey Cardigan', 'grey-cardigan'),
            ],
          };
        },
      },
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    const PORTRAIT = solidPng(240, 300, [40, 60, 110]);
    await page.route('**/storage/v1/object/**', route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (req.method() === 'POST')
        return route.fulfill({
          status: 200,
          headers: { 'content-type': 'application/json' },
          json: { Key: path.replace('/storage/v1/object/', '') },
        });
      return route.fulfill({ status: 200, contentType: 'image/png', body: PORTRAIT });
    });
    let savedDraft: Record<string, unknown> | null = null;
    await page.route('**/rest/v1/rpc/admin_save_content_draft', route => {
      savedDraft = route.request().postDataJSON() as Record<string, unknown>;
      return route.fulfill({ status: 200, headers: jsonHeaders, json: null });
    });

    await page.goto('/admin/content?key=home_sections', { waitUntil: 'load' });
    await expect(page.getByTestId('content-editor-home_sections')).toBeVisible({
      timeout: 15000,
    });
    // The product picker's list call can land just after the editor paints.
    await expect.poll(() => listArgs, { timeout: 10000 }).toMatchObject({ p_status: 'active' });

    // New drop: pick a product and give it its own thumbnail.
    await expect(page.getByText('No products picked: the 8 newest products show.')).toBeVisible();
    await page.getByTestId('content-add-new_drop_items').click();
    await page.locator('#c-new_drop_items-0-product').selectOption('grey-cardigan');
    await page
      .getByTestId('content-list-new_drop_items')
      .locator('input[type="file"]')
      .setInputFiles({ name: 'thumb.png', mimeType: 'image/png', buffer: PORTRAIT });
    await expect(page.getByTestId('c-new_drop_items-0-image-size')).toBeVisible();

    // Shop by category: add two tiles, remove the first.
    await page.getByTestId('content-add-category_items').click();
    await page.getByTestId('content-add-category_items').click();
    await page.locator('#c-category_items-1-title').fill('Cardigans');
    await page.locator('#c-category_items-1-link').fill('/shop?category=Cardigans');
    await page.getByRole('button', { name: 'Remove tile 1' }).click();
    await expect(page.locator('#c-category_items-0-title')).toHaveValue('Cardigans');
    await expect(page.locator('#c-category_items-1-title')).toHaveCount(0);

    await page.getByTestId('content-save-draft').click();
    await expect.poll(() => savedDraft).not.toBeNull();
    const content = savedDraft!.p_content as Record<string, Record<string, string>[]>;
    expect(content.new_drop_items).toHaveLength(1);
    expect(content.new_drop_items[0].product).toBe('grey-cardigan');
    expect(content.new_drop_items[0].image).toContain(
      '/storage/v1/object/public/content-images/site/',
    );
    expect(content.category_items).toEqual([
      expect.objectContaining({ title: 'Cardigans', link: '/shop?category=Cardigans' }),
    ]);
    expect(content.best_seller_items).toEqual([]);
  });

  test('an incomplete tile blocks saving and opens its section', async ({ page }) => {
    await seedAdminSession(page, true);
    let saved = false;
    await page.route('**/rest/v1/rpc/admin_save_content_draft', route => {
      saved = true;
      return route.fulfill({ status: 200, headers: jsonHeaders, json: null });
    });
    await page.goto('/admin/content?key=home_sections', { waitUntil: 'load' });
    await expect(page.getByTestId('content-editor-home_sections')).toBeVisible({
      timeout: 15000,
    });
    await page.getByTestId('content-add-collection_items').click();
    // Close the section, then try to save the empty tile.
    await page.getByTestId('content-section-show_collections-items').click();
    await page.getByTestId('content-save-draft').click();
    await expect(page.getByText('Title is required.')).toBeVisible();
    expect(saved).toBe(false);
  });

  test('shows what the store shows now and copies it in for editing', async ({ page }) => {
    await seedAdminSession(page, true);
    const color = (slug: string) => [
      { name: 'Black', hex: '#000', image: `/${slug}.png`, hover_image: null, sort_order: 0 },
    ];
    await page.route('**/rest/v1/products**', route => {
      const url = new URL(route.request().url());
      const rows = [
        { id: 'p1', name: 'Black Tee', slug: 'black-tee', category: 'T-Shirts', price: 900 },
        {
          id: 'p2',
          name: 'Grey Cardigan',
          slug: 'grey-cardigan',
          category: 'Cardigans',
          price: 1500,
        },
      ].map(r => ({
        ...r,
        is_active: true,
        is_best_seller: url.searchParams.has('is_best_seller'),
        created_at: '2026-11-01T00:00:00Z',
        product_colors: color(r.slug),
      }));
      return route.fulfill({
        status: 200,
        headers: { ...jsonHeaders, 'content-range': '0-1/2' },
        json: rows,
      });
    });
    let savedDraft: Record<string, unknown> | null = null;
    await page.route('**/rest/v1/rpc/admin_save_content_draft', route => {
      savedDraft = route.request().postDataJSON() as Record<string, unknown>;
      return route.fulfill({ status: 200, headers: jsonHeaders, json: null });
    });
    await page.goto('/admin/content?key=home_sections', { waitUntil: 'load' });
    const current = page.getByTestId('content-current-new_drop_items');
    await expect(current.getByText('On the store now')).toBeVisible({ timeout: 15000 });
    await expect(current.getByText('Black Tee')).toBeVisible();
    await expect(current.getByText('Grey Cardigan')).toBeVisible();
    // Collections: the built-in three show while the table is empty.
    await expect(page.getByTestId('content-current-collection_items').locator('li')).toHaveCount(3);

    await page.getByTestId('content-edit-current-new_drop_items').click();
    await expect(page.locator('#c-new_drop_items-0-product')).toBeVisible();
    await expect(page.locator('#c-new_drop_items-1-product')).toBeVisible();
    await page.getByRole('button', { name: 'Remove product 1' }).click();
    await page.getByTestId('content-save-draft').click();
    await expect.poll(() => savedDraft).not.toBeNull();
    const content = savedDraft!.p_content as Record<string, Record<string, string>[]>;
    expect(content.new_drop_items).toEqual([{ product: 'grey-cardigan', image: '' }]);
  });
});
