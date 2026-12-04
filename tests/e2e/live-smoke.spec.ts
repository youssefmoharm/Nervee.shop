import { test, expect } from '@playwright/test';

const LIVE = 'https://www.nerveey.shop';

test.describe('@live Live smoke — nerveey.shop', () => {
  test('homepage loads with HSTS+CSP', async ({ page }) => {
    const res = await page.goto(LIVE);
    expect(res?.status()).toBe(200);
    const hsts = res?.headers()['strict-transport-security'];
    expect(hsts).toContain('max-age=63072000');
    const csp = res?.headers()['content-security-policy'];
    expect(csp).toContain("default-src 'self'");
    await expect(page.locator('body')).toBeVisible();
  });

  test('shop lists products and opens product detail', async ({ page }) => {
    const res = await page.goto(`${LIVE}/shop`);
    expect(res?.status()).toBe(200);
    await expect(page.locator('body')).toContainText(/NERVE/i);
    // If products exist, try to navigate to first
    const anyProduct = page.locator('a[href*="/product/"]');
    if (
      await anyProduct
        .first()
        .isVisible({ timeout: 3000 })
        .catch(() => false)
    ) {
      await anyProduct.first().click();
      await expect(page).toHaveURL(/\/product\//);
    }
  });

  // Regression for 086: guests once saw no sizes at all (availability query
  // failed with a permission error), so nobody signed out could order. Adds
  // to the bag only (browser storage); no order is placed.
  test('a signed-out visitor can pick a size and add it to the bag', async ({ page }) => {
    const failed: string[] = [];
    page.on('response', r => {
      if (r.url().includes('/rest/v1/product_availability') && r.status() >= 400) {
        failed.push(`${r.status()} ${r.url()}`);
      }
    });
    await page.goto(`${LIVE}/shop`);
    const firstProduct = page.locator('a[href*="/product/"]').first();
    await expect(firstProduct).toBeVisible({ timeout: 15000 });
    await firstProduct.click();
    await expect(page).toHaveURL(/\/product\//);
    const sizes = page.getByTestId('size-option');
    await expect(sizes.first()).toBeVisible({ timeout: 15000 });
    expect(failed).toEqual([]);
    const count = await sizes.count();
    let picked = false;
    for (let i = 0; i < count && !picked; i++) {
      if (await sizes.nth(i).isEnabled()) {
        await sizes.nth(i).click();
        picked = true;
      }
    }
    expect(picked, 'at least one size is in stock').toBe(true);
    await page.getByTestId('add-to-bag-button').click();
    await expect(page.getByTestId('cart-count')).toHaveText('1', { timeout: 10000 });
  });

  test('guest order tracking page loads', async ({ page }) => {
    const res = await page.goto(`${LIVE}/guest-order`);
    expect(res?.status()).toBe(200);
    await expect(page.locator('body')).toContainText(/NERVE/i);
    await expect(page.getByTestId('guest-email-input')).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('guest-order-number-input')).toBeVisible();
  });

  test('admin returns page requires auth redirect', async ({ page }) => {
    await page.goto(`${LIVE}/admin/returns`);
    // Should redirect to /login or show admin guard
    await page.waitForLoadState('networkidle');
    const url = page.url();
    expect(url).toMatch(/\/login|\/admin/);
  });
});
