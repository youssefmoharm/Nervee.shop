import { test, expect, type Page, type Route, type Request } from '@playwright/test';
import { solidPng } from './pngFixture';

/**
 * @mocked Home page sections show the items picked in Admin → Content →
 * Home page sections (products with their own thumbnails, photo tiles,
 * Instagram photos), and keep their automatic content when none are picked.
 *
 * Run: VITE_SUPABASE_URL=https://e2e-mock.supabase.co VITE_SUPABASE_ANON_KEY=e2e-mock-anon-key \
 *      npx playwright test --project=chromium tests/e2e/home-section-items.mocked.spec.ts
 */

const MOCK_HOST = 'e2e-mock.supabase.co';

test.skip(
  !(process.env.VITE_SUPABASE_URL ?? '').includes(MOCK_HOST),
  `Mocked suite: start the app with VITE_SUPABASE_URL=https://${MOCK_HOST}`,
);

const storage = (name: string) =>
  `https://${MOCK_HOST}/storage/v1/object/public/content-images/site/${name}.png`;
const PHOTO = solidPng(240, 300, [40, 60, 110]);

const productRow = (id: string, name: string, slug: string) => ({
  id,
  name,
  slug,
  category: 'T-Shirts',
  price: 900,
  is_active: true,
  is_best_seller: false,
  created_at: '2026-11-01T00:00:00Z',
  description: '',
  details: [],
  gallery: [],
  product_colors: [
    { name: 'Black', hex: '#000000', image: storage(`${slug}-photo`), sort_order: 0 },
  ],
});

interface Seen {
  productQueries: string[];
}

async function mockBackend(page: Page, homeSections: Record<string, unknown> | null) {
  const seen: Seen = { productQueries: [] };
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
    if (path.startsWith('/storage/'))
      return route.fulfill({ status: 200, contentType: 'image/png', body: PHOTO, headers: cors });
    if (path === '/rest/v1/site_content')
      return route.fulfill({
        status: 200,
        json: homeSections ? [{ key: 'home_sections', content: homeSections }] : [],
        headers: cors,
      });
    if (path === '/rest/v1/products') {
      seen.productQueries.push(url.search);
      const slugFilter = url.searchParams.get('slug');
      const rows = [
        productRow('p1', 'Black Tee', 'black-tee'),
        productRow('p2', 'Grey Cardigan', 'grey-cardigan'),
      ];
      const json = slugFilter
        ? rows.filter(r => slugFilter.includes(r.slug))
        : url.searchParams.get('is_best_seller')
        ? []
        : rows;
      return route.fulfill({ status: 200, json, headers: { ...cors, 'content-range': '*/*' } });
    }
    if (path.startsWith('/rest/v1/') || path.startsWith('/functions/v1/'))
      return route.fulfill({
        status: 200,
        json: path.includes('/rpc/') ? null : [],
        headers: { ...cors, 'content-range': '*/0' },
      });
    return route.fulfill({ status: 200, json: {}, headers: cors });
  });
  await page.route(/googletagmanager|facebook\.net|crisp\.chat/, route => route.abort());
  return seen;
}

test.describe('Home page section items @mocked', () => {
  test('shows the picked products, thumbnails, tiles and Instagram photos', async ({ page }) => {
    const seen = await mockBackend(page, {
      new_drop_items: [{ product: 'grey-cardigan', image: storage('cardigan-thumb') }],
      collection_items: [
        { title: 'Winter Edit', subtitle: 'Heavy layers', link: '/collections/winter' },
      ],
      category_items: [
        { title: 'Cardigans', link: '/shop?category=Cardigans', image: storage('cat-cardigans') },
      ],
      in_the_wild_items: [
        { image: storage('ig-1'), caption: 'Fit check', link: 'https://www.instagram.com/p/abc/' },
        { image: 'javascript:alert(1)', caption: 'unsafe' },
      ],
    });
    await page.goto('/', { waitUntil: 'load' });

    const newDrop = page.locator('section[aria-labelledby="new-drop-heading"]');
    await expect(newDrop.getByTestId('product-card')).toHaveCount(1, { timeout: 15000 });
    await expect(newDrop.getByRole('link', { name: 'Grey Cardigan' }).first()).toBeVisible();
    await expect(newDrop.locator('img').first()).toHaveAttribute('src', /cardigan-thumb/);
    // The picked slug was requested; the automatic newest list was not.
    expect(seen.productQueries.some(q => q.includes('grey-cardigan'))).toBe(true);

    const collections = page.getByTestId('home-collection-tiles');
    await expect(collections.getByRole('link', { name: /Winter Edit/ })).toHaveAttribute(
      'href',
      '/collections/winter',
    );
    await expect(page.getByTestId('collection-panels')).toHaveCount(0);

    const categories = page.getByTestId('home-category-tiles');
    await expect(categories.getByRole('link', { name: /Cardigans/ })).toBeVisible();

    const wild = page.getByTestId('in-the-wild-photos');
    await expect(wild.locator('li')).toHaveCount(1);
    await expect(wild.getByRole('link', { name: /Fit check/ })).toHaveAttribute(
      'href',
      'https://www.instagram.com/p/abc/',
    );
  });

  test('keeps the automatic content when nothing was picked', async ({ page }) => {
    await mockBackend(page, null);
    await page.goto('/', { waitUntil: 'load' });
    const newDrop = page.locator('section[aria-labelledby="new-drop-heading"]');
    await expect(newDrop.getByTestId('product-card')).toHaveCount(2, { timeout: 15000 });
    await expect(page.getByTestId('collection-panels')).toBeVisible();
    await expect(page.getByTestId('home-collection-tiles')).toHaveCount(0);
    await expect(page.getByTestId('in-the-wild-photos')).toHaveCount(0);
  });
});
