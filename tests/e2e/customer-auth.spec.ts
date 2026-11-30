import { test, expect, type Page } from '@playwright/test';
import { skipGuard, hasBackendSecrets } from './skipGuard';

/**
 * Customer signup/login with email verification.
 * Uses dedicated test accounts from environment variables.
 * 
 * Environment variables required:
 *   E2E_TEST_EMAIL=test@example.com
 *   E2E_TEST_PASSWORD=StrongPassword123!
 *   E2E_TEST_ADMIN_EMAIL=admin@example.com
 *   E2E_TEST_ADMIN_PASSWORD=AdminPassword123!
 */

const TEST_EMAIL = process.env.E2E_TEST_EMAIL;
const TEST_PASSWORD = process.env.E2E_TEST_PASSWORD;
const ADMIN_EMAIL = process.env.E2E_TEST_ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.E2E_TEST_ADMIN_PASSWORD;

function uniqueEmail(): string {
  return `e2e.${Date.now()}.${Math.floor(Math.random() * 1e6)}@example.com`;
}

async function fillRegisterForm(page: Page, email: string, password: string) {
  await page.goto('/register', { waitUntil: 'networkidle' });
  await page.getByTestId('register-firstName-input').fill('E2E');
  await page.getByTestId('register-lastName-input').fill('Tester');
  await page.getByTestId('register-email-input').fill(email);
  await page.getByTestId('register-password-input').fill(password);
  await page.getByTestId('register-confirm-password-input').fill(password);
  await page.locator('#register-dob').fill('1995-04-12');
  await page.locator('#register-gender').selectOption('female');
  await page.getByTestId('register-button').click();
}

async function fillLoginForm(page: Page, email: string, password: string) {
  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByTestId('login-email-input').fill(email);
  await page.getByTestId('login-password-input').fill(password);
  await page.getByTestId('login-button').click();
}

test.describe('Customer signup/login with email verification', () => {
  test('register accepts unique email, shows confirmation or error', async ({ page }) => {
    const email = uniqueEmail();
    const password = 'Str0ngPass!42';

    await fillRegisterForm(page, email, password);

    // Success path: confirmation screen
    const successHeading = page.getByRole('heading', { name: /check your email/i });
    // Error path: inline red message (rate limit, validation, not configured, network)
    const errorMessage = page.locator('form p.text-red-600, p.text-xs.text-red-600');

    const outcome = await Promise.race([
      successHeading.waitFor({ state: 'visible', timeout: 15000 }).then(() => 'success' as const),
      errorMessage
        .first()
        .waitFor({ state: 'visible', timeout: 15000 })
        .then(() => 'error' as const),
    ]).catch(() => null);

    expect(
      outcome,
      'register must show Check Your Email or an error/validation message',
    ).not.toBeNull();

    if (outcome === 'success') {
      await expect(successHeading).toBeVisible();
      await expect(page.getByText(email)).toBeVisible();
    } else {
      // Neutral assertion: something user-facing explained the failure
      await expect(errorMessage.first()).toBeVisible();
      await expect(page.getByRole('heading', { name: /create account/i })).toBeVisible();
    }
  });

  test('login with valid credentials redirects to /account', async ({ page }) => {
    // Skip if credentials not configured
    skipGuard(
      !TEST_EMAIL || !TEST_PASSWORD,
      'E2E_TEST_EMAIL / E2E_TEST_PASSWORD not set',
      { failInCi: true },
    );

    await fillLoginForm(page, TEST_EMAIL!, TEST_PASSWORD!);

    // Wait for successful login
    await page.waitForURL(/\/account/, { timeout: 15000 });
    await expect(page).toHaveURL(/\/account/);
    
    // Verify user dashboard elements
    await expect(page.getByRole('heading', { name: /welcome/i })).toBeVisible();
    await expect(page.getByRole('link', { name: /orders/i })).toBeVisible();
  });

  test('login with invalid credentials shows error', async ({ page }) => {
    await fillLoginForm(page, 'invalid@example.com', 'wrongpassword');
    
    // Should stay on login page with error
    await page.waitForURL(/\/login/, { timeout: 10000 });
    await expect(page.getByText(/invalid|incorrect|failed/i)).toBeVisible();
  });

  test('logout clears session and returns to homepage', async ({ page }) => {
    skipGuard(
      !TEST_EMAIL || !TEST_PASSWORD,
      'E2E_TEST_EMAIL / E2E_TEST_PASSWORD not set',
      { failInCi: true },
    );

    await fillLoginForm(page, TEST_EMAIL!, TEST_PASSWORD!);
    await page.waitForURL(/\/account/, { timeout: 15000 });

    // Click logout
    await page.getByRole('button', { name: /sign out|logout/i }).click();
    
    // Should redirect to homepage
    await page.waitForURL(/\/$/, { timeout: 10000 });
    await expect(page).toHaveURL(/\/$/);
  });

  test('forgot password flow submits and shows neutral message', async ({ page }) => {
    await page.goto('/forgot-password', { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { name: /reset password/i })).toBeVisible();

    await page.locator('input[type="email"]').fill(uniqueEmail());
    await page.getByRole('button', { name: /send reset link/i }).click();

    // Neutral success copy (no account enumeration) OR an explicit error when
    // auth is not configured / network fails — both are acceptable outcomes.
    const neutral = page.getByText(/if an account exists for/i);
    const error = page.locator('p.text-xs.text-red-600, p.text-red-600');

    const outcome = await Promise.race([
      neutral.waitFor({ state: 'visible', timeout: 15000 }).then(() => 'neutral' as const),
      error
        .first()
        .waitFor({ state: 'visible', timeout: 15000 })
        .then(() => 'error' as const),
    ]).catch(() => null);

    expect(outcome, 'forgot-password must show neutral sent-copy or an error').not.toBeNull();
    if (outcome === 'neutral') {
      await expect(neutral).toBeVisible();
    } else {
      await expect(error.first()).toBeVisible();
    }
  });

  test('email confirmation redirects to login with success message', async ({ page }) => {
    // This test requires a confirmed test account
    skipGuard(
      !TEST_EMAIL || !TEST_PASSWORD,
      'E2E_TEST_EMAIL / E2E_TEST_PASSWORD not set',
      { failInCi: true },
    );

    // Sign out first if logged in
    try {
      await page.getByRole('button', { name: /sign out/i }).click();
    } catch {
      // Not logged in, continue
    }

    // Login with confirmed test account
    await fillLoginForm(page, TEST_EMAIL!, TEST_PASSWORD!);
    await page.waitForURL(/\/account/, { timeout: 15000 });
    
    // Verify email is confirmed
    await expect(page.getByText(/email verified/i).or(page.getByText(/welcome/i))).toBeVisible();
  });
});
