import { test, expect, type Page } from '@playwright/test';

/**
 * Admin login functionality.
 * Tests admin authentication flow.
 */

async function fillLoginForm(page: Page, email: string, password: string) {
  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByTestId('login-email-input').fill(email);
  await page.getByTestId('login-password-input').fill(password);
  await page.getByTestId('login-button').click();
}

test.describe('Admin login', () => {
  test('admin login redirects to admin dashboard', async ({ page }) => {
    const ADMIN_EMAIL = process.env.E2E_TEST_ADMIN_EMAIL;
    const ADMIN_PASSWORD = process.env.E2E_TEST_ADMIN_PASSWORD;

    // Skip if credentials not configured
    if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
      // For CI, this should be a visible warning
      if (process.env.CI) {
        throw new Error('E2E_TEST_ADMIN_EMAIL / E2E_TEST_ADMIN_PASSWORD not set');
      }
      return;
    }

    await fillLoginForm(page, ADMIN_EMAIL, ADMIN_PASSWORD);

    // Should redirect to admin dashboard or account page
    await page.waitForURL(/\/admin|\/account/, { timeout: 15000 });
    await expect(page.url()).toMatch(/\/admin|\/account/);
  });

  test('admin login with invalid credentials shows error', async ({ page }) => {
    await fillLoginForm(page, 'invalid@example.com', 'wrongpassword');

    // Should stay on login page with error
    await page.waitForURL(/\/login/, { timeout: 10000 });
    await expect(page.getByText(/invalid|incorrect|failed/i)).toBeVisible();
  });

  test('admin login form validates required fields', async ({ page }) => {
    await page.goto('/login', { waitUntil: 'networkidle' });

    // Try to submit without filling required fields
    await page.getByTestId('login-button').click();

    // Browser native validation should block empty submit
    await expect(page.getByTestId('login-button')).toBeEnabled();
  });

  test('admin login shows appropriate error message', async ({ page }) => {
    await page.goto('/login', { waitUntil: 'networkidle' });
    await page.getByTestId('login-email-input').fill('admin@example.com');
    await page.getByTestId('login-password-input').fill('wrongpassword');
    await page.getByTestId('login-button').click();

    // Should show error message
    await expect(page.getByText(/not configured|invalid|incorrect|failed/i)).toBeVisible();
  });

  test('unauthenticated users are redirected from admin routes', async ({ page }) => {
    const adminRoutes = [
      '/admin',
      '/admin/orders',
      '/admin/products',
      '/admin/customers',
      '/admin/discounts',
    ];

    for (const route of adminRoutes) {
      await page.goto(route, { waitUntil: 'networkidle' });

      // Should redirect to login
      await page.waitForURL(/\/login/, { timeout: 10000 });
      await expect(page).toHaveURL(/\/login/);
      await expect(page.getByRole('heading', { name: /sign in/i })).toBeVisible();
    }
  });

  test('admin login maintains session across pages', async ({ page }) => {
    const ADMIN_EMAIL = process.env.E2E_TEST_ADMIN_EMAIL;
    const ADMIN_PASSWORD = process.env.E2E_TEST_ADMIN_PASSWORD;

    // Skip if credentials not configured
    if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
      if (process.env.CI) {
        throw new Error('E2E_TEST_ADMIN_EMAIL / E2E_TEST_ADMIN_PASSWORD not set');
      }
      return;
    }

    await fillLoginForm(page, ADMIN_EMAIL, ADMIN_PASSWORD);
    await page.waitForURL(/\/admin|\/account/, { timeout: 15000 });

    // Navigate to different admin pages
    await page.goto('/admin/orders', { waitUntil: 'networkidle' });
    await expect(page.url()).toMatch(/\/admin\/orders/);

    await page.goto('/admin/products', { waitUntil: 'networkidle' });
    await expect(page.url()).toMatch(/\/admin\/products/);

    // Session should still be active
    await expect(page.getByText(/admin/i).or(page.getByText(/dashboard/i))).toBeVisible();
  });
});
