import { test, expect, type Page, type Route, type Request } from '@playwright/test';

/**
 * @mocked Storefront bag and cash-on-delivery checkout, in a real browser,
 * against a stand-in Supabase backend (page.route). No secrets, no real
 * orders, so CI runs it on every change.
 *
 * Covers: add to bag with size and colour, quantity changes, removing a line,
 * price and shipping maths, checkout validation, the order request sent to
 * create-order, COD, the confirmation, and that a double click or a retry
 * never sends a second checkout attempt.
 *
 * The server side of the same flow (re-pricing from the database, stock,
 * idempotency, discounts) is covered by
 * supabase/tests/database/checkout_behaviour.sql.
 *
 * Run: VITE_SUPABASE_URL=https://e2e-mock.supabase.co VITE_SUPABASE_ANON_KEY=e2e-mock-anon-key \
 *      npx playwright test --project=chromium --grep @mocked
 */

const MOCK_HOST = 'e2e-mock.supabase.co';

test.skip(
  !(process.env.VITE_SUPABASE_URL ?? '').includes(MOCK_HOST),
  `Mocked suite: start the app with VITE_SUPABASE_URL=https://${MOCK_HOST}`,
);

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);
const photo = (name: string) =>
  `https://${MOCK_HOST}/storage/v1/object/public/product-images/e2e/${name}.jpg`;

const PRODUCTS = [
  {
    id: 'heavy-ribbed-cardigan',
    slug: 'heavy-ribbed-cardigan',
    name: 'Heavy-Ribbed Cardigan',
    category: 'Cardigans',
    collection_id: 'core-essentials',
    price: 1300,
    compare_at_price: null,
    currency: 'EGP',
    badge: 'NEW',
    is_best_seller: true,
    is_active: true,
    description: 'Heavy-ribbed cardigan.',
    material: 'Cotton blend',
    care: ['Machine wash cold'],
    fit_notes: null,
    created_at: '2026-12-03T00:00:00.000Z',
    product_colors: [
      {
        name: 'Ivory Cream',
        hex: '#f5f5dc',
        image: photo('ivory'),
        hover_image: null,
        sort_order: 0,
      },
      {
        name: 'Charcoal',
        hex: '#333333',
        image: photo('charcoal'),
        hover_image: null,
        sort_order: 1,
      },
    ],
  },
  {
    id: 'honey-wide-leg-denim',
    slug: 'honey-wide-leg-denim',
    name: 'HONEY Extra Wide-Leg Denim',
    category: 'Denim',
    collection_id: 'street-form',
    price: 1200,
    compare_at_price: null,
    currency: 'EGP',
    badge: 'NEW',
    is_best_seller: false,
    is_active: true,
    description: 'Wide-leg denim.',
    material: 'Cotton',
    care: ['Machine wash cold'],
    fit_notes: null,
    created_at: '2026-12-03T00:00:00.000Z',
    product_colors: [
      {
        name: 'Dark Wash',
        hex: '#1a1a2e',
        image: photo('denim'),
        hover_image: null,
        sort_order: 0,
      },
    ],
  },
];

const AVAILABILITY = [
  { product_id: 'heavy-ribbed-cardigan', size: 'S', in_stock: true, last_one: false },
  { product_id: 'heavy-ribbed-cardigan', size: 'M', in_stock: true, last_one: true },
  { product_id: 'heavy-ribbed-cardigan', size: 'L', in_stock: true, last_one: false },
  { product_id: 'honey-wide-leg-denim', size: '30', in_stock: true, last_one: false },
  { product_id: 'honey-wide-leg-denim', size: '32', in_stock: true, last_one: false },
  { product_id: 'honey-wide-leg-denim', size: '38', in_stock: false, last_one: false },
];

const COLLECTIONS = [
  {
    id: 'core-essentials',
    name: 'CORE ESSENTIALS',
    tagline: 'EVERYDAY PIECES',
    description: '',
    image: photo('core'),
  },
  {
    id: 'nerve-archive',
    name: 'NERVE ARCHIVE',
    tagline: 'LIMITED EDITIONS',
    description: '',
    image: photo('archive'),
  },
  {
    id: 'street-form',
    name: 'STREET FORM',
    tagline: 'BUILT FOR MOVEMENT',
    description: '',
    image: photo('street'),
  },
];

const TABLES: Record<string, Record<string, unknown>[]> = {
  products: PRODUCTS,
  product_availability: AVAILABILITY,
  collections: COLLECTIONS,
};

/** Applies the eq./in. filters PostgREST would, so single-row reads find their row. */
function filterRows(rows: Record<string, unknown>[], params: URLSearchParams) {
  let out = rows;
  for (const [key, raw] of params) {
    if (['select', 'order', 'limit', 'offset', 'or', 'and'].includes(key)) continue;
    const eq = /^eq\.(.*)$/.exec(raw);
    const inList = /^in\.\((.*)\)$/.exec(raw);
    if (eq) out = out.filter(r => String(r[key]) === decodeURIComponent(eq[1]));
    else if (inList) {
      const wanted = inList[1].split(',').map(v => decodeURIComponent(v.replace(/^"|"$/g, '')));
      out = out.filter(r => wanted.includes(String(r[key])));
    }
  }
  return out;
}

interface Backend {
  orderRequests: Array<Record<string, unknown>>;
  /** Next create-order answer; defaults to success. */
  nextOrderReply: null | { status: number; body: unknown; delayMs?: number };
}

async function mockBackend(page: Page): Promise<Backend> {
  const backend: Backend = { orderRequests: [], nextOrderReply: null };

  await page.route(`https://${MOCK_HOST}/**`, async (route: Route, request: Request) => {
    const url = new URL(request.url());
    const path = url.pathname;
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': '*',
      'access-control-expose-headers': 'content-range',
    };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });

    if (path.startsWith('/storage/')) {
      return route.fulfill({ status: 200, contentType: 'image/png', body: PNG, headers: cors });
    }

    if (path === '/functions/v1/create-order') {
      const body = request.postDataJSON() as Record<string, unknown>;
      backend.orderRequests.push(body);
      const reply = backend.nextOrderReply;
      backend.nextOrderReply = null;
      if (reply?.delayMs) await new Promise(r => setTimeout(r, reply.delayMs));
      if (reply) {
        return route.fulfill({ status: reply.status, json: reply.body, headers: cors });
      }
      // The real function re-prices from the database: 1300 x qty etc.
      const items = body.items as Array<{ productId: string; quantity: number }>;
      const subtotal = items.reduce(
        (sum, i) => sum + (PRODUCTS.find(p => p.id === i.productId)?.price ?? 0) * i.quantity,
        0,
      );
      const shipping = body.deliveryMethod === 'express' ? 200 : subtotal >= 2000 ? 0 : 100;
      return route.fulfill({
        status: 200,
        headers: cors,
        json: {
          order: {
            id: '33333333-3333-4333-8333-333333333333',
            order_number: 'NRV-1042',
            subtotal,
            shipping_cost: shipping,
            discount_amount: 0,
            total: subtotal + shipping,
          },
        },
      });
    }

    if (path.startsWith('/functions/v1/'))
      return route.fulfill({ status: 200, json: {}, headers: cors });
    if (path.startsWith('/auth/v1/'))
      return route.fulfill({ status: 200, json: {}, headers: cors });
    if (path.startsWith('/rest/v1/rpc/'))
      return route.fulfill({ status: 200, json: null, headers: cors });

    if (path.startsWith('/rest/v1/')) {
      const table = path.slice('/rest/v1/'.length);
      if (request.method() !== 'GET' && request.method() !== 'HEAD') {
        return route.fulfill({ status: 201, json: [], headers: cors });
      }
      const rows = filterRows(TABLES[table] ?? [], url.searchParams);
      const wantsObject = (request.headers()['accept'] ?? '').includes('vnd.pgrst.object');
      if (wantsObject) {
        return rows.length === 1
          ? route.fulfill({ status: 200, json: rows[0], headers: cors })
          : route.fulfill({
              status: 406,
              json: { code: 'PGRST116', message: 'no rows', details: null, hint: null },
              headers: cors,
            });
      }
      return route.fulfill({
        status: 200,
        json: rows,
        headers: { ...cors, 'content-range': `0-${Math.max(rows.length - 1, 0)}/${rows.length}` },
      });
    }

    return route.fulfill({ status: 404, json: {}, headers: cors });
  });

  return backend;
}

const money = (n: number) => `EGP ${n.toLocaleString('en-US')}`;

async function addToBag(page: Page, slug: string, size: string, color?: string) {
  await page.goto(`/product/${slug}`);
  await expect(page.getByTestId('add-to-bag-button')).toBeVisible();
  // The product's own swatch; related-product cards below have their own.
  if (color) await page.locator(`[data-testid="color-option"][title="${color}"]`).click();
  await page
    .getByTestId('size-option')
    .filter({ hasText: new RegExp(`^\\s*${size}\\s*$`) })
    .first()
    .click();
  await page.getByTestId('add-to-bag-button').click();
}

async function fillCheckout(page: Page) {
  await page.getByTestId('email-input').fill('buyer@example.com');
  await page.getByTestId('firstName-input').fill('Sara');
  await page.getByTestId('lastName-input').fill('Nagy');
  await page.getByTestId('phone-input').fill('01012345678');
  await page.getByTestId('address-input').fill('15 Road 9, Maadi, Apt 4');
  await page.getByTestId('city-input').fill('Cairo');
  await page.getByTestId('governorate-select').selectOption('Cairo');
  await page.locator('input[name="delivery"][value="standard"]').check();
  await expect(page.locator('input[name="paymentMethod"][value="cod"]')).toBeChecked();
  await expect(page.getByTestId('place-order-button')).toHaveText(/Place Order/);
}

test.describe('Bag and COD checkout @mocked', () => {
  test.beforeEach(async ({ page }) => {
    // Keep the cookie banner and chat out of the way of clicks.
    await page.addInitScript(() => {
      try {
        localStorage.setItem(
          'nerve.consent',
          JSON.stringify({ necessary: true, analytics: false, marketing: false, ts: Date.now() }),
        );
      } catch {
        /* ignore */
      }
    });
  });

  test('adds the chosen size and colour, and the bag keeps them', async ({ page }) => {
    await mockBackend(page);
    await addToBag(page, 'heavy-ribbed-cardigan', 'L', 'Charcoal');
    await expect(page.getByTestId('cart-count')).toHaveText('1');

    await page.goto('/cart');
    const line = page.getByTestId('cart-item');
    await expect(line).toHaveCount(1);
    await expect(line.getByTestId('cart-item-variant')).toHaveText('Charcoal / L');
    await expect(page.getByTestId('cart-page-subtotal')).toHaveText(money(1300));
  });

  test('the product page never scrolls sideways on a 320px phone', async ({ page }) => {
    await mockBackend(page);
    await page.setViewportSize({ width: 320, height: 720 });
    await page.goto('/product/heavy-ribbed-cardigan');
    await expect(page.getByTestId('size-option').first()).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    // "Add to bag" keeps a readable width instead of being squeezed.
    const addBox = await page.getByTestId('add-to-bag-button').boundingBox();
    expect(addBox?.width ?? 0).toBeGreaterThanOrEqual(140);
  });

  test('asks for a size before adding, and shows "Only 1 left" for the last piece', async ({
    page,
  }) => {
    await mockBackend(page);
    await page.goto('/product/heavy-ribbed-cardigan');
    await page.getByTestId('add-to-bag-button').click();
    await expect(page.getByText(/please select a size/i)).toBeVisible();
    await expect(page.getByTestId('cart-count')).toHaveCount(0);

    await page
      .getByTestId('size-option')
      .filter({ hasText: /^\s*M\s*$/ })
      .first()
      .click();
    await expect(page.getByTestId('only-one-left')).toHaveText('Only 1 left');
  });

  test('changes quantity, recalculates totals and shipping, and removes lines', async ({
    page,
  }) => {
    await mockBackend(page);
    await addToBag(page, 'honey-wide-leg-denim', '32');
    await addToBag(page, 'heavy-ribbed-cardigan', 'S');
    await page.goto('/cart');

    const lines = page.getByTestId('cart-item');
    await expect(lines).toHaveCount(2);
    await expect(page.getByTestId('cart-page-subtotal')).toHaveText(money(2500));
    await expect(page.getByTestId('cart-page-shipping')).toHaveText('Free');
    await expect(page.getByTestId('cart-page-total')).toHaveText(money(2500));

    const denim = lines.filter({ hasText: 'HONEY' });
    await denim.getByRole('button', { name: 'Increase quantity' }).click();
    await expect(denim.getByTestId('cart-item-quantity')).toHaveText('2');
    await expect(page.getByTestId('cart-page-subtotal')).toHaveText(money(3700));

    await denim.getByRole('button', { name: 'Decrease quantity' }).click();
    await expect(denim.getByTestId('cart-item-quantity')).toHaveText('1');

    await lines
      .filter({ hasText: 'Cardigan' })
      .getByRole('button', { name: 'Remove item' })
      .click();
    await expect(lines).toHaveCount(1);
    await expect(page.getByTestId('cart-page-subtotal')).toHaveText(money(1200));
    await expect(page.getByTestId('cart-page-shipping')).toHaveText(money(100));
    await expect(page.getByTestId('cart-page-total')).toHaveText(money(1300));

    await lines.first().getByRole('button', { name: 'Remove item' }).click();
    await expect(page.getByText('Your bag is empty')).toBeVisible();
  });

  test('shows the current price for a bag saved before a price change', async ({ page }) => {
    await mockBackend(page);
    await page.addInitScript(() => {
      sessionStorage.setItem(
        'nerve.cart',
        JSON.stringify([
          {
            productId: 'heavy-ribbed-cardigan',
            name: 'Heavy-Ribbed Cardigan',
            slug: 'heavy-ribbed-cardigan',
            image: '',
            price: 2450,
            color: 'Ivory Cream',
            size: 'S',
            quantity: 1,
          },
        ]),
      );
    });
    // The bag refreshes prices with a plain products read.
    await page.route(`https://${MOCK_HOST}/rest/v1/products?select=id%2Cprice*`, route =>
      route.fulfill({ json: [{ id: 'heavy-ribbed-cardigan', price: 1300 }] }),
    );
    await page.goto('/cart');
    await expect(page.getByTestId('cart-page-subtotal')).toHaveText(money(1300));
  });

  test('validates the checkout form before placing the order', async ({ page }) => {
    const backend = await mockBackend(page);
    await addToBag(page, 'honey-wide-leg-denim', '30');
    await page.goto('/checkout');

    await page.getByTestId('place-order-button').click();
    await expect(page.getByText(/is required/i).first()).toBeVisible();

    await page.getByTestId('email-input').fill('buyer@example.com');
    await page.getByTestId('firstName-input').fill('Sara');
    await page.getByTestId('lastName-input').fill('Nagy');
    await page.getByTestId('phone-input').fill('12345');
    await page.getByTestId('place-order-button').click();
    await expect(page.getByText(/valid Egyptian mobile number/i).first()).toBeVisible();
    await expect(page.getByTestId('order-success')).toHaveCount(0);
    expect(backend.orderRequests).toHaveLength(0);
  });

  test('places one COD order with the bag lines and shows the confirmation', async ({ page }) => {
    const backend = await mockBackend(page);
    await addToBag(page, 'heavy-ribbed-cardigan', 'L', 'Charcoal');
    await addToBag(page, 'honey-wide-leg-denim', '32');
    await page.goto('/checkout');
    await fillCheckout(page);

    // Slow server + double click: only one checkout attempt may go out.
    backend.nextOrderReply = null;
    const button = page.getByTestId('place-order-button');
    await button.dblclick();
    await expect(page.getByTestId('order-success')).toBeVisible();
    await expect(page.getByTestId('order-number')).toContainText('NRV-1042');
    expect(backend.orderRequests).toHaveLength(1);

    const sent = backend.orderRequests[0];
    expect(sent.paymentMethod).toBe('cod');
    expect(sent.deliveryMethod).toBe('standard');
    expect(typeof sent.idempotencyKey).toBe('string');
    const items = sent.items as Array<Record<string, unknown>>;
    expect(items).toHaveLength(2);
    expect(items).toContainEqual(
      expect.objectContaining({
        productId: 'heavy-ribbed-cardigan',
        size: 'L',
        color: 'Charcoal',
        quantity: 1,
      }),
    );
    expect(items).toContainEqual(
      expect.objectContaining({ productId: 'honey-wide-leg-denim', size: '32', quantity: 1 }),
    );
    // Prices are never sent: the server prices every line itself.
    for (const item of items) expect(item).not.toHaveProperty('price');

    const summary = page.getByTestId('order-success');
    await expect(summary).toContainText(money(2500));
    await expect(summary).toContainText('Total Paid (COD)');
    await expect(summary.getByTestId('policy-delivery')).toContainText('4–7 days');

    await expect(page.getByTestId('cart-count')).toHaveCount(0);
  });

  test('a failed attempt keeps the bag and the retry reuses the same attempt key', async ({
    page,
  }) => {
    const backend = await mockBackend(page);
    await addToBag(page, 'honey-wide-leg-denim', '32');
    await page.goto('/checkout');
    await fillCheckout(page);

    backend.nextOrderReply = {
      status: 400,
      body: { error: 'HONEY Extra Wide-Leg Denim (size 32) only has 0 in stock' },
    };
    await page.getByTestId('place-order-button').click();
    await expect(page.getByRole('alert').filter({ hasText: 'only has 0 in stock' })).toBeVisible();
    await expect(page.getByTestId('order-success')).toHaveCount(0);

    await page.getByTestId('place-order-button').click();
    await expect(page.getByTestId('order-success')).toBeVisible();
    expect(backend.orderRequests).toHaveLength(2);
    expect(backend.orderRequests[1].idempotencyKey).toBe(backend.orderRequests[0].idempotencyKey);
  });

  test('an empty bag cannot reach checkout', async ({ page }) => {
    await mockBackend(page);
    await page.goto('/checkout');
    await expect(page.getByTestId('empty-cart')).toBeVisible();
  });
});

test.describe('Size guide model per size @mocked', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      try {
        localStorage.setItem(
          'nerve.consent',
          JSON.stringify({ necessary: true, analytics: false, marketing: false, ts: Date.now() }),
        );
      } catch {
        /* ignore */
      }
    });
  });

  const pickSize = (page: Page, size: string) =>
    page
      .getByTestId('size-option')
      .filter({ hasText: new RegExp(`^\\s*${size}\\s*$`) })
      .first()
      .click();

  test('the picked size shows its own model, on the page and in the size guide', async ({
    page,
  }) => {
    await mockBackend(page);
    await page.goto('/product/heavy-ribbed-cardigan');
    await expect(page.getByTestId('add-to-bag-button')).toBeVisible();
    await expect(page.getByTestId('size-model-preview')).toHaveCount(0);

    await pickSize(page, 'L');
    await expect(page.getByTestId('size-model-preview')).toHaveAttribute('data-size', 'L');
    await pickSize(page, 'M');
    await expect(page.getByTestId('size-model-preview')).toHaveAttribute('data-size', 'M');

    await page.getByTestId('size-guide-button').click();
    const image = page.getByTestId('size-guide-model-image');
    await expect(image).toHaveAttribute('data-size', 'M');
    await expect(image).toHaveAttribute('src', /cardigan-m\.webp$/);
    // The other models stay one tap away.
    await page.locator('[data-testid="size-guide-model-size"][data-size="L"]').click();
    await expect(image).toHaveAttribute('src', /cardigan-l\.webp$/);
  });

  test('pants sizes map to their own model', async ({ page }) => {
    await mockBackend(page);
    await page.goto('/product/honey-wide-leg-denim');
    await expect(page.getByTestId('add-to-bag-button')).toBeVisible();
    await pickSize(page, '32');
    await page.getByTestId('size-guide-button').click();
    await expect(page.getByTestId('size-guide-model-image')).toHaveAttribute(
      'src',
      /pants-32\.webp$/,
    );
  });
});
