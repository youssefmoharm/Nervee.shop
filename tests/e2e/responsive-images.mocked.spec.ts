import { test, expect, type Page, type Route, type Request } from '@playwright/test';
import { solidPng } from './pngFixture';

/**
 * @mocked Responsive banner photos in a real browser, against a stand-in
 * Supabase backend (page.route).
 *
 * At seven screen widths (320–1920 px) it checks that the home hero and the
 * promo banner pick the right photo (portrait on phones and upright tablets,
 * landscape on wider screens), download only that one, never stretch it,
 * do not overflow the page sideways, and do not shift the layout. It also
 * checks the fallbacks: one photo standing in for a missing one, and a
 * broken photo URL.
 *
 * Run: VITE_SUPABASE_URL=https://e2e-mock.supabase.co VITE_SUPABASE_ANON_KEY=e2e-mock-anon-key \
 *      npx playwright test --project=chromium --grep @mocked
 */

const MOCK_HOST = 'e2e-mock.supabase.co';

test.skip(
  !(process.env.VITE_SUPABASE_URL ?? '').includes(MOCK_HOST),
  `Mocked suite: start the app with VITE_SUPABASE_URL=https://${MOCK_HOST}`,
);

const storage = (name: string) =>
  `https://${MOCK_HOST}/storage/v1/object/public/content-images/site/${name}.png`;

/** Photo files by name: shape matters, so each has a real size. */
const FILES: Record<string, Buffer> = {
  'hero-desktop': solidPng(320, 180, [40, 60, 110]), // 16:9 landscape
  'hero-mobile': solidPng(180, 320, [150, 60, 60]), // 9:16 portrait
  'promo-desktop': solidPng(320, 240, [60, 120, 60]), // 4:3
  'promo-mobile': solidPng(240, 300, [120, 120, 40]), // 4:5
};

const SLIDE = {
  eyebrow: 'New Season',
  description: 'The new collection.',
  cta_label: 'Shop now',
  cta_link: '/shop',
};

type Content = Record<string, unknown>;

const BOTH: Content[] = [
  {
    key: 'home_hero',
    content: {
      slides: [{ ...SLIDE, image: storage('hero-desktop'), mobile_image: storage('hero-mobile') }],
    },
  },
  {
    key: 'promo_banner',
    content: {
      enabled: true,
      title: 'The drop',
      text: 'Out now.',
      cta_label: 'Shop',
      cta_link: '/shop',
      image: storage('promo-desktop'),
      mobile_image: storage('promo-mobile'),
      image_position: 'center',
    },
  },
];

interface Backend {
  photoRequests: string[];
}

async function mockBackend(page: Page, siteContent: Content[]): Promise<Backend> {
  const backend: Backend = { photoRequests: [] };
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
      const name = path
        .split('/')
        .pop()!
        .replace(/\.png$/, '');
      backend.photoRequests.push(name);
      const file = FILES[name];
      return file
        ? route.fulfill({ status: 200, contentType: 'image/png', body: file, headers: cors })
        : route.fulfill({ status: 404, body: 'not found', headers: cors });
    }
    if (path === '/rest/v1/site_content')
      return route.fulfill({ status: 200, json: siteContent, headers: cors });
    if (path.startsWith('/rest/v1/') || path.startsWith('/functions/v1/'))
      return route.fulfill({
        status: 200,
        json: path.includes('/rpc/') ? null : [],
        headers: { ...cors, 'content-range': '*/0' },
      });
    return route.fulfill({ status: 200, json: {}, headers: cors });
  });
  // Third-party scripts never load in tests.
  await page.route(/googletagmanager|facebook\.net|crisp\.chat/, route => route.abort());
  return backend;
}

/**
 * Layout shift caused by the photo frames: shifts whose moved elements are
 * (or sit inside) a hero or promo photo frame. Text reflow when published
 * slide copy replaces the built-in copy is not about images and is left out.
 */
async function startShiftRecorder(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __cls: number };
    w.__cls = 0;
    const FRAMES = '[data-testid="hero-photo"], [data-testid="promo-image"]';
    new PerformanceObserver(list => {
      for (const e of list.getEntries() as unknown as {
        value: number;
        hadRecentInput: boolean;
        sources?: { node?: Node }[];
      }[]) {
        if (e.hadRecentInput) continue;
        const fromPhoto = (e.sources ?? []).some(src => {
          const el = src.node instanceof Element ? src.node : src.node?.parentElement;
          return !!el && (!!el.closest(FRAMES) || !!el.querySelector(FRAMES));
        });
        if (fromPhoto) w.__cls += e.value;
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });
}

async function photoState(page: Page, testId: string) {
  const frame = page.getByTestId(testId);
  const img = page.getByTestId(`${testId}-img`);
  await expect(frame).toHaveAttribute('data-fit', /cover|contain/, { timeout: 10000 });
  // Fully faded in.
  await expect(img).toHaveCSS('opacity', '1');
  return img.evaluate(el => {
    const i = el as HTMLImageElement;
    const style = getComputedStyle(i);
    return {
      currentSrc: i.currentSrc,
      fit: style.objectFit,
      opacity: style.opacity,
      natural: i.naturalWidth / i.naturalHeight,
    };
  });
}

const SCREENS = [
  { name: 'small mobile', width: 320, height: 568, variant: 'mobile' },
  { name: 'standard mobile', width: 375, height: 667, variant: 'mobile' },
  { name: 'large mobile', width: 430, height: 932, variant: 'mobile' },
  { name: 'tablet (upright)', width: 768, height: 1024, variant: 'mobile' },
  { name: 'laptop', width: 1024, height: 768, variant: 'desktop' },
  { name: 'desktop', width: 1440, height: 900, variant: 'desktop' },
  { name: 'large desktop', width: 1920, height: 1080, variant: 'desktop' },
] as const;

test.describe('Responsive banner photos @mocked', () => {
  for (const screen of SCREENS) {
    test(`${screen.name} ${screen.width}px gets the ${screen.variant} photo, unstretched`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: screen.width, height: screen.height });
      await startShiftRecorder(page);
      const backend = await mockBackend(page, BOTH);
      await page.goto('/');
      // Frame size before the photo arrives (it must not change when it does).
      const heroFrame = page.getByTestId('hero-photo');
      await expect(heroFrame).toBeAttached();
      await page.evaluate(() => ((window as unknown as { __cls: number }).__cls = 0));
      const heroBefore = await heroFrame.boundingBox();

      const hero = await photoState(page, 'hero-photo');
      expect(await heroFrame.boundingBox()).toEqual(heroBefore);
      expect(hero.currentSrc).toContain(`hero-${screen.variant}`);
      expect(['cover', 'contain']).toContain(hero.fit);
      expect(hero.opacity).toBe('1');
      await expect(page.getByTestId('hero-photo')).toHaveAttribute('data-variant', screen.variant);

      // Only the photo this screen shows is downloaded.
      const other = screen.variant === 'mobile' ? 'desktop' : 'mobile';
      expect(backend.photoRequests).toContain(`hero-${screen.variant}`);
      expect(backend.photoRequests).not.toContain(`hero-${other}`);

      // A matching photo fills the hero; a 9:16 photo on a long phone is shown whole.
      const heroBox = (await page.getByTestId('hero-photo').boundingBox())!;
      const frameRatio = heroBox.width / heroBox.height;
      const crop = 1 - Math.min(hero.natural, frameRatio) / Math.max(hero.natural, frameRatio);
      expect(hero.fit).toBe(crop <= 0.15 ? 'cover' : 'contain');

      // Promo banner further down: lazy, same rules.
      await page.getByTestId('promo-banner').scrollIntoViewIfNeeded();
      const promoFrame = page.getByTestId('promo-image');
      const promoBefore = (await promoFrame.boundingBox())!;
      const promo = await photoState(page, 'promo-image');
      const promoAfter = (await promoFrame.boundingBox())!;
      expect([promoAfter.width, promoAfter.height]).toEqual([
        promoBefore.width,
        promoBefore.height,
      ]);
      expect(promo.currentSrc).toContain(`promo-${screen.variant}`);
      expect(['cover', 'contain']).toContain(promo.fit);

      // No sideways scroll, no layout shift from the photos.
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
      const cls = await page.evaluate(() => (window as unknown as { __cls: number }).__cls);
      expect(cls).toBeLessThan(0.1);

      if (process.env.RESPONSIVE_SHOTS) {
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({
          path: `${process.env.RESPONSIVE_SHOTS}/hero-${screen.width}.png`,
        });
      }
    });
  }

  test('one portrait photo serves every screen; on desktop it is shown whole beside the text', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const backend = await mockBackend(page, [
      {
        key: 'home_hero',
        content: { slides: [{ ...SLIDE, mobile_image: storage('hero-mobile') }] },
      },
    ]);
    await page.goto('/');
    const hero = await photoState(page, 'hero-photo');
    expect(hero.currentSrc).toContain('hero-mobile');
    expect(hero.fit).toBe('contain');
    await expect(page.getByTestId('hero-photo-backdrop')).toBeVisible();
    const position = await page
      .getByTestId('hero-photo-img')
      .evaluate(el => getComputedStyle(el).objectPosition);
    expect(position).toBe('100% 50%');
    expect(backend.photoRequests.filter(n => n === 'hero-desktop')).toHaveLength(0);
  });

  test('one landscape photo also serves phones without stretching', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await mockBackend(page, [
      { key: 'home_hero', content: { slides: [{ ...SLIDE, image: storage('hero-desktop') }] } },
    ]);
    await page.goto('/');
    const hero = await photoState(page, 'hero-photo');
    expect(hero.currentSrc).toContain('hero-desktop');
    expect(hero.fit).toBe('contain');
  });

  test('a broken photo URL leaves the plain hero, never a broken image', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockBackend(page, [
      {
        key: 'home_hero',
        content: {
          slides: [{ ...SLIDE, image: storage('missing'), mobile_image: storage('gone') }],
        },
      },
    ]);
    await page.goto('/');
    await expect(page.getByTestId('hero-photo-fallback')).toBeAttached({ timeout: 10000 });
    await expect(page.getByTestId('hero-photo-img')).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });

  test('switching from phone to desktop width swaps to the landscape photo', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await mockBackend(page, BOTH);
    await page.goto('/');
    expect((await photoState(page, 'hero-photo')).currentSrc).toContain('hero-mobile');
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect
      .poll(() =>
        page.getByTestId('hero-photo-img').evaluate(el => (el as HTMLImageElement).currentSrc),
      )
      .toContain('hero-desktop');
    await expect(page.getByTestId('hero-photo')).toHaveAttribute('data-variant', 'desktop');
  });
});
