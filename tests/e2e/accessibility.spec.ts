import { test, expect } from '@playwright/test';
import { injectAxe, checkA11y } from 'axe-playwright';

test.describe('Accessibility Audit', () => {
  test('home page should not have accessibility violations', async ({ page }) => {
    await page.goto('/');
    await injectAxe(page);
    
    // Check for accessibility violations
    const violations = await checkA11y(page, null, {
      detailedReport: true,
      detailedReportOptions: {
        html: true,
      },
    });

    expect(violations).toBeNull();
  });

  test('shop page should not have accessibility violations', async ({ page }) => {
    await page.goto('/shop');
    await injectAxe(page);
    
    const violations = await checkA11y(page);
    expect(violations).toBeNull();
  });

  test('product page should not have accessibility violations', async ({ page }) => {
    // This test assumes at least one product exists
    await page.goto('/shop');
    
    // Click on first product
    const firstProduct = page.locator('[data-testid^="product-card"]:first-child a');
    if (await firstProduct.isVisible()) {
      await firstProduct.click();
      await page.waitForURL('**/product/**');
      
      await injectAxe(page);
      const violations = await checkA11y(page);
      expect(violations).toBeNull();
    }
  });

  test('contact page should not have accessibility violations', async ({ page }) => {
    await page.goto('/contact');
    await injectAxe(page);
    
    const violations = await checkA11y(page);
    expect(violations).toBeNull();
  });

  test('forms should have proper labels and ARIA attributes', async ({ page }) => {
    await page.goto('/contact');
    
    // Check for form labels
    const formInputs = page.locator('input, textarea, select');
    const count = await formInputs.count();
    
    for (let i = 0; i < count; i++) {
      const input = formInputs.nth(i);
      const ariaLabel = await input.getAttribute('aria-label');
      const id = await input.getAttribute('id');
      
      // Either has aria-label or is associated with a label
      if (!ariaLabel && id) {
        const label = page.locator(`label[for="${id}"]`);
        expect(await label.count()).toBeGreaterThan(0);
      }
    }
  });

  test('keyboard navigation should be functional', async ({ page }) => {
    await page.goto('/');
    
    // Tab through interactive elements
    let tabCount = 0;
    while (tabCount < 10) {
      await page.keyboard.press('Tab');
      const focused = await page.evaluate(() => document.activeElement?.tagName);
      
      // Should have focusable elements
      expect(focused).toBeTruthy();
      tabCount++;
    }
  });
});
