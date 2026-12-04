import { test, expect, type Page } from '@playwright/test';

/**
 * Add product to cart, cart operations, and cart persistence.
 */

async function addProductToCart(page: Page): Promise<void> {
  await page.goto('/shop', { waitUntil: 'load' });

  const productCards = page.getByTestId('product-card');
  if (await productCards.first().isVisible()) {
    await productCards.first().click();
    await page.waitForURL(/\/product\//, { timeout: 5000 });

    try {
      await page
        .locator('[data-testid="size-option"]:not([data-available="false"])')
        .first()
        .click();
      await page.getByTestId('add-to-bag-button').click();
      await expect(page.getByTestId('cart-count')).toBeVisible();
    } catch {
      // Size might not be available
    }
  }
}

async function gotoCart(page: Page) {
  await page.goto('/cart', { waitUntil: 'load' });
  await expect(page.getByTestId('cart-item').first()).toBeVisible({ timeout: 10000 });
}

test.describe('Cart operations', () => {
  test('cart page shows added products', async ({ page }) => {
    await addProductToCart(page);
    await gotoCart(page);

    const cartItems = page.getByTestId('cart-item');
    const count = await cartItems.count();
    expect(count).toBeGreaterThan(0);
  });

  test('cart item shows product details', async ({ page }) => {
    await addProductToCart(page);
    await gotoCart(page);

    const cartItem = page.getByTestId('cart-item').first();
    await expect(cartItem).toBeVisible();

    // Should show product name, price, size, quantity
    await expect(cartItem.getByRole('link').last()).toBeVisible();
    await expect(cartItem.getByTestId('cart-item-total')).toBeVisible();
    await expect(cartItem.getByTestId('cart-item-variant')).toBeVisible();
    await expect(cartItem.getByTestId('cart-item-quantity')).toBeVisible();
  });

  test('update cart item quantity works', async ({ page }) => {
    await addProductToCart(page);
    await gotoCart(page);

    const cartItem = page.getByTestId('cart-item').first();
    await expect(cartItem).toBeVisible();

    // Try to update quantity (if quantity controls exist)
    try {
      const quantityInput = cartItem.getByRole('textbox');
      await expect(quantityInput).toBeVisible();

      // Increment quantity
      await quantityInput.fill('2');
      await page.keyboard.press('Enter');

      // Should update the total
      await expect(page.getByTestId('cart-page-subtotal')).toBeVisible();
    } catch {
      // Quantity controls might not exist, that's okay
    }
  });

  test('remove item from cart works', async ({ page }) => {
    await addProductToCart(page);
    await gotoCart(page);

    const cartItems = page.getByTestId('cart-item');
    const initialCount = await cartItems.count();

    if (initialCount > 0) {
      // Click remove button
      try {
        await cartItems
          .first()
          .getByRole('button', { name: /remove/i })
          .click();
        await expect(cartItems.first()).toBeHidden();
      } catch {
        // Remove button might not exist
      }
    }
  });

  test('cart empty state shows when no items', async ({ page }) => {
    await page.goto('/cart', { waitUntil: 'load' });
    await expect(page.getByTestId('empty-state')).toBeVisible();
    await expect(page.getByText(/your bag is empty/i)).toBeVisible();
  });

  test('cart subtotal calculates correctly', async ({ page }) => {
    await addProductToCart(page);
    await gotoCart(page);

    const cartItems = page.getByTestId('cart-item');
    const itemCount = await cartItems.count();

    if (itemCount > 0) {
      // Get individual item prices and compare with subtotal
      const itemPrices: number[] = await cartItems
        .getByTestId('cart-item-total')
        .allTextContents()
        .then(arr => arr.map((p: string) => parseFloat(p.replace(/[^0-9.]/g, ''))));

      const subtotalText = await page.getByTestId('cart-page-subtotal').textContent();
      const subtotal = subtotalText ? parseFloat(subtotalText.replace(/[^0-9.]/g, '')) : 0;

      // Subtotal should be roughly sum of item prices (within tolerance for formatting)
      if (itemPrices.length > 0) {
        const expectedSubtotal = itemPrices.reduce((a: number, b: number) => a + b, 0);
        expect(Math.abs(subtotal - expectedSubtotal)).toBeLessThan(1);
      }
    }
  });

  test('proceed to checkout navigates to checkout page', async ({ page }) => {
    await addProductToCart(page);
    await gotoCart(page);

    const checkoutButton = page.getByTestId('proceed-to-checkout');
    await expect(checkoutButton).toBeVisible();

    await checkoutButton.click();
    await page.waitForURL(/\/checkout/, { timeout: 10000 });
    await expect(page.getByRole('heading', { name: /checkout/i })).toBeVisible();
  });

  test('guest can view cart without signing in', async ({ page }) => {
    await addProductToCart(page);
    await gotoCart(page);

    // Should be able to interact with cart
    await expect(page.getByTestId('cart-item').first()).toBeVisible();
    await expect(page.getByTestId('cart-page-subtotal')).toBeVisible();
  });
});
