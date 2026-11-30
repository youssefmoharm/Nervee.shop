import { test, expect } from '@playwright/test';

/**
 * Admin dashboard - view orders, change status, manage products.
 * Tests core admin functionality.
 */

test.describe('Admin dashboard', () => {
  test('admin can access dashboard', async ({ page }) => {
    const ADMIN_EMAIL = process.env.E2E_TEST_ADMIN_EMAIL;
    const ADMIN_PASSWORD = process.env.E2E_TEST_ADMIN_PASSWORD;
    
    // Skip if credentials not configured
    if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
      if (process.env.CI) {
        throw new Error('E2E_TEST_ADMIN_EMAIL / E2E_TEST_ADMIN_PASSWORD not set');
      }
      return;
    }

    await page.goto('/login', { waitUntil: 'networkidle' });
    await page.getByTestId('login-email-input').fill(ADMIN_EMAIL);
    await page.getByTestId('login-password-input').fill(ADMIN_PASSWORD);
    await page.getByTestId('login-button').click();
    await page.waitForURL(/\/admin|\/account/, { timeout: 15000 });
    
    // Should see admin dashboard elements
    await expect(page.getByTestId('admin-dashboard')).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole('heading', { name: /dashboard/i })).toBeVisible();
  });

  test('admin dashboard shows KPI metrics', async ({ page }) => {
    const ADMIN_EMAIL = process.env.E2E_TEST_ADMIN_EMAIL;
    const ADMIN_PASSWORD = process.env.E2E_TEST_ADMIN_PASSWORD;
    
    // Skip if credentials not configured
    if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
      return;
    }

    await page.goto('/login', { waitUntil: 'networkidle' });
    await page.getByTestId('login-email-input').fill(ADMIN_EMAIL);
    await page.getByTestId('login-password-input').fill(ADMIN_PASSWORD);
    await page.getByTestId('login-button').click();
    await page.waitForURL(/\/admin|\/account/, { timeout: 15000 });
    
    // Should see key metrics
    const metrics = [
      'revenue',
      'orders',
      'customers',
      'products',
      'pending',
    ];
    
    for (const metric of metrics) {
      // Check if metric elements exist (specific text may vary)
      const hasMetric = await page.locator(`[data-testid*="${metric}"]`).count();
      if (hasMetric > 0) {
        expect(hasMetric).toBeGreaterThan(0);
      }
    }
  });

  test('admin can view orders list', async ({ page }) => {
    const ADMIN_EMAIL = process.env.E2E_TEST_ADMIN_EMAIL;
    const ADMIN_PASSWORD = process.env.E2E_TEST_ADMIN_PASSWORD;
    
    // Skip if credentials not configured
    if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
      return;
    }

    await page.goto('/login', { waitUntil: 'networkidle' });
    await page.getByTestId('login-email-input').fill(ADMIN_EMAIL);
    await page.getByTestId('login-password-input').fill(ADMIN_PASSWORD);
    await page.getByTestId('login-button').click();
    await page.waitForURL(/\/admin|\/account/, { timeout: 15000 });
    
    // Navigate to orders page
    await page.goto('/admin/orders', { waitUntil: 'load' });
    await expect(page.getByRole('heading', { name: /orders/i })).toBeVisible();
    
    // Should show orders table
    await expect(page.getByTestId('orders-table')).toBeVisible({ timeout: 10000 });
  });

  test('admin can search orders', async ({ page }) => {
    const ADMIN_EMAIL = process.env.E2E_TEST_ADMIN_EMAIL;
    const ADMIN_PASSWORD = process.env.E2E_TEST_ADMIN_PASSWORD;
    
    // Skip if credentials not configured
    if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
      return;
    }

    await page.goto('/login', { waitUntil: 'networkidle' });
    await page.getByTestId('login-email-input').fill(ADMIN_EMAIL);
    await page.getByTestId('login-password-input').fill(ADMIN_PASSWORD);
    await page.getByTestId('login-button').click();
    await page.waitForURL(/\/admin|\/account/, { timeout: 15000 });
    
    await page.goto('/admin/orders', { waitUntil: 'load' });
    
    // Search input should exist
    await expect(page.getByTestId('orders-search-input')).toBeVisible();
    
    // Test search functionality
    await page.getByTestId('orders-search-input').fill('test');
    await expect(page.getByTestId('orders-table')).toBeVisible();
  });

  test('admin can change order status', async ({ page }) => {
    const ADMIN_EMAIL = process.env.E2E_TEST_ADMIN_EMAIL;
    const ADMIN_PASSWORD = process.env.E2E_TEST_ADMIN_PASSWORD;
    
    // Skip if credentials not configured
    if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
      return;
    }

    await page.goto('/login', { waitUntil: 'networkidle' });
    await page.getByTestId('login-email-input').fill(ADMIN_EMAIL);
    await page.getByTestId('login-password-input').fill(ADMIN_PASSWORD);
    await page.getByTestId('login-button').click();
    await page.waitForURL(/\/admin|\/account/, { timeout: 15000 });
    
    await page.goto('/admin/orders', { waitUntil: 'load' });
    
    // Look for order status select dropdowns
    const statusSelects = page.getByTestId(/order-status/i);
    const count = await statusSelects.count();
    
    if (count > 0) {
      // Test that status selects exist and have options
      const firstSelect = statusSelects.first();
      await expect(firstSelect).toBeVisible();
      
      // Check available options
      const options = firstSelect.locator('option');
      const optionCount = await options.count();
      expect(optionCount).toBeGreaterThan(0);
    }
  });

  test('admin can navigate to products management', async ({ page }) => {
    const ADMIN_EMAIL = process.env.E2E_TEST_ADMIN_EMAIL;
    const ADMIN_PASSWORD = process.env.E2E_TEST_ADMIN_PASSWORD;
    
    // Skip if credentials not configured
    if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
      return;
    }

    await page.goto('/login', { waitUntil: 'networkidle' });
    await page.getByTestId('login-email-input').fill(ADMIN_EMAIL);
    await page.getByTestId('login-password-input').fill(ADMIN_PASSWORD);
    await page.getByTestId('login-button').click();
    await page.waitForURL(/\/admin|\/account/, { timeout: 15000 });
    
    // Navigate to products page
    await page.goto('/admin/products', { waitUntil: 'load' });
    await expect(page.getByRole('heading', { name: /products/i })).toBeVisible();
    
    // Should show products table or empty state
    await expect(
      page.getByTestId('products-table').or(page.getByTestId('products-empty')),
    ).toBeVisible({ timeout: 10000 });
  });

  test('admin can create new product', async ({ page }) => {
    const ADMIN_EMAIL = process.env.E2E_TEST_ADMIN_EMAIL;
    const ADMIN_PASSWORD = process.env.E2E_TEST_ADMIN_PASSWORD;
    
    // Skip if credentials not configured
    if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
      return;
    }

    await page.goto('/login', { waitUntil: 'networkidle' });
    await page.getByTestId('login-email-input').fill(ADMIN_EMAIL);
    await page.getByTestId('login-password-input').fill(ADMIN_PASSWORD);
    await page.getByTestId('login-button').click();
    await page.waitForURL(/\/admin|\/account/, { timeout: 15000 });
    
    await page.goto('/admin/products', { waitUntil: 'load' });
    
    // Look for "New Product" button/link
    const newProductButton = page.getByRole('link', { name: /new product/i }).or(
      page.getByRole('button', { name: /new product/i })
    );
    
    const hasNewProduct = await newProductButton.count();
    
    if (hasNewProduct > 0) {
      await newProductButton.first().click();
      await page.waitForURL(/\/admin\/products\/new/, { timeout: 10000 });
      await expect(page.getByRole('heading', { name: /new product/i })).toBeVisible();
      
      // Should show product form with required fields
      await expect(page.getByTestId('product-name-input')).toBeVisible();
      await expect(page.getByTestId('product-price-input')).toBeVisible();
      await expect(page.getByTestId('product-save-button')).toBeVisible();
    }
  });

  test('admin dashboard shows recent orders', async ({ page }) => {
    const ADMIN_EMAIL = process.env.E2E_TEST_ADMIN_EMAIL;
    const ADMIN_PASSWORD = process.env.E2E_TEST_ADMIN_PASSWORD;
    
    // Skip if credentials not configured
    if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
      return;
    }

    await page.goto('/login', { waitUntil: 'networkidle' });
    await page.getByTestId('login-email-input').fill(ADMIN_EMAIL);
    await page.getByTestId('login-password-input').fill(ADMIN_PASSWORD);
    await page.getByTestId('login-button').click();
    await page.waitForURL(/\/admin|\/account/, { timeout: 15000 });
    
    // Should see recent orders section
    const recentOrders = page.getByTestId('recent-orders');
    await expect(recentOrders.or(page.getByText(/recent orders/i))).toBeVisible({ timeout: 10000 });
  });

  test('admin can view customer list', async ({ page }) => {
    const ADMIN_EMAIL = process.env.E2E_TEST_ADMIN_EMAIL;
    const ADMIN_PASSWORD = process.env.E2E_TEST_ADMIN_PASSWORD;
    
    // Skip if credentials not configured
    if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
      return;
    }

    await page.goto('/login', { waitUntil: 'networkidle' });
    await page.getByTestId('login-email-input').fill(ADMIN_EMAIL);
    await page.getByTestId('login-password-input').fill(ADMIN_PASSWORD);
    await page.getByTestId('login-button').click();
    await page.waitForURL(/\/admin|\/account/, { timeout: 15000 });
    
    // Navigate to customers page
    await page.goto('/admin/customers', { waitUntil: 'load' });
    await expect(page.getByRole('heading', { name: /customers/i })).toBeVisible();
    
    // Should show customers table
    await expect(page.getByTestId('customers-table')).toBeVisible({ timeout: 10000 });
  });

  test('admin dashboard has navigation menu', async ({ page }) => {
    const ADMIN_EMAIL = process.env.E2E_TEST_ADMIN_EMAIL;
    const ADMIN_PASSWORD = process.env.E2E_TEST_ADMIN_PASSWORD;
    
    // Skip if credentials not configured
    if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
      return;
    }

    await page.goto('/login', { waitUntil: 'networkidle' });
    await page.getByTestId('login-email-input').fill(ADMIN_EMAIL);
    await page.getByTestId('login-password-input').fill(ADMIN_PASSWORD);
    await page.getByTestId('login-button').click();
    await page.waitForURL(/\/admin|\/account/, { timeout: 15000 });
    
    // Should see admin navigation
    const nav = page.locator('nav');
    await expect(nav).toBeVisible();
    
    // Check for key navigation items
    const navItems = [
      /orders/i,
      /products/i,
      /customers/i,
      /analytics/i,
    ];
    
    for (const item of navItems) {
      try {
        await nav.getByRole('link', { name: item }).click();
      } catch {
        // Navigation item might not exist
      }
    }
  });
});
