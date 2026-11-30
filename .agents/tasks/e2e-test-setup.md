# End-to-End Test Setup

## Overview

This document explains how to set up and run Playwright end-to-end tests for the NERVE e-commerce application. The tests cover core user flows (signup/login, cart, checkout) and admin dashboard operations.

## Required Test Accounts

You must create **real accounts** in your staging environment for these roles:

| Account Type | Role | Required For | Notes |
|--------------|------|--------------|-------|
| `TEST_CUSTOMER_EMAIL` | Registered customer | Login, add to cart, checkout | Must have a verified email |
| `TEST_ADMIN_EMAIL` | Admin user | Admin dashboard access | Must have admin role in Supabase |
| `GUEST_CHECKOUT` | Guest user | Guest checkout flow | No account required |

### How to Create Test Accounts

1. Go to your staging environment (e.g., `staging.nerveey.shop`)
2. Create accounts using the test email addresses you've chosen
3. For the admin account, update the `role` claim in the `auth.users` table in Supabase:
   ```sql
   UPDATE auth.users 
   SET raw_user_meta_data = jsonb_set(raw_user_meta_data, '{role}', '"admin"'::jsonb)
   WHERE email = 'your-admin-test-email@example.com';
   ```

## Environment Variables

Create a `.env.test` file in the project root with the following variables:

```bash
# Test Account Credentials
TEST_CUSTOMER_EMAIL="your-customer-test-email@example.com"
TEST_CUSTOMER_PASSWORD="strong-password-here"
TEST_ADMIN_EMAIL="your-admin-test-email@example.com"
TEST_ADMIN_PASSWORD="strong-password-here"

# Admin Credentials (for dashboard tests)
ADMIN_EMAIL="your-admin-test-email@example.com"
ADMIN_PASSWORD="strong-password-here"

# Staging Environment URL
VITE_APP_BASE_URL="https://staging.nerveey.shop"

# Supabase (staging credentials)
VITE_SUPABASE_URL="https://your-staging-supabase-url.supabase.co"
VITE_SUPABASE_ANON_KEY="your-staging-anon-key"

# Optional: Debug mode (default: false)
PLAYWRIGHT_DEBUG=false
```

**Important:** Never commit `.env.test` to the repository. It is listed in `.gitignore`.

## Running Tests Locally

### Prerequisites

1. Ensure you have Node.js 18+ installed
2. Install dependencies:
   ```bash
   npm install
   npx playwright install chromium
   ```

### Configuration

1. Copy `.env.example` to `.env.test` and fill in the test account credentials
2. Ensure your staging environment is accessible and the test accounts exist

### Commands

| Command | Description |
|---------|-------------|
| `npm run test:e2e` | Run all E2E tests |
| `npm run test:e2e:ui` | Run tests in Playwright UI mode |
| `npm run test:e2e:headed` | Run tests with visible browser (debug mode) |
| `npm run test:e2e -- --grep "checkout"` | Run tests matching pattern |
| `npm run test:e2e -- --project=chromium` | Run tests in specific browser |

### Test Output

- HTML report: `playwright-report/index.html`
- Traces: `test-results/`
- Video recordings: `test-results/` (for failing tests)

## CI/CD Integration

### GitHub Actions Workflow

The E2E tests run in the `.github/workflows/ci.yml` workflow:

```yaml
- name: Run E2E Tests
  run: npm run test:e2e
  env:
    TEST_CUSTOMER_EMAIL: ${{ secrets.TEST_CUSTOMER_EMAIL }}
    TEST_CUSTOMER_PASSWORD: ${{ secrets.TEST_CUSTOMER_PASSWORD }}
    TEST_ADMIN_EMAIL: ${{ secrets.TEST_ADMIN_EMAIL }}
    TEST_ADMIN_PASSWORD: ${{ secrets.TEST_ADMIN_PASSWORD }}
    VITE_APP_BASE_URL: https://staging.nerveey.shop
    VITE_SUPABASE_URL: ${{ secrets.STAGING_SUPABASE_URL }}
    VITE_SUPABASE_ANON_KEY: ${{ secrets.STAGING_SUPABASE_ANON_KEY }}
```

### Required GitHub Secrets

Add these secrets to your GitHub repository settings:

| Secret | Description |
|--------|-------------|
| `TEST_CUSTOMER_EMAIL` | Email for test customer account |
| `TEST_CUSTOMER_PASSWORD` | Password for test customer account |
| `TEST_ADMIN_EMAIL` | Email for test admin account |
| `TEST_ADMIN_PASSWORD` | Password for test admin account |
| `STAGING_SUPABASE_URL` | Supabase URL for staging |
| `STAGING_SUPABASE_ANON_KEY` | Supabase anon key for staging |

### Local CI Testing

Before committing, run:
```bash
npm run test:e2e
```

## Test Coverage

### User Flows

1. **Signup/Login**
   - Register new customer account
   - Login with existing credentials
   - Logout flow

2. **Shopping Cart**
   - Add product to cart
   - Update cart quantity
   - Remove item from cart
   - Persist cart across sessions

3. **Checkout (Cash on Delivery)**
   - Guest checkout flow
   - Registered user checkout
   - Enter shipping address
   - Select COD payment
   - Place order
   - View order confirmation

### Admin Dashboard

1. **Admin Login**
   - Login with admin credentials
   - Access restricted routes
   - Redirect on unauthorized access

2. **Order Management**
   - View all orders
   - View order details
   - Change order status (pending → processing → shipped → delivered)
   - Filter orders by status

3. **Product Management**
   - View all products
   - Edit product details
   - Update stock quantity
   - Add new product

## Troubleshooting

### Common Issues

| Issue | Solution |
|-------|----------|
| "Cannot find module" | Run `npm install` and `npx playwright install chromium` |
| "Timeout waiting for selector" | Increase `PLAYWRIGHT_DEFAULT_TIMEOUT` in `.env.test` |
| "Test account not found" | Verify credentials in `.env.test` and that accounts exist in staging |
| "Network error" | Ensure staging environment is accessible and VPN is connected if needed |

### Debug Mode

Enable debug mode in `.env.test`:
```bash
PLAYWRIGHT_DEBUG=true
```

Run tests in headed mode to see the browser:
```bash
npm run test:e2e:headed
```

## Notes

- Tests use a clean database state: orders and user data created during tests are cleaned up
- Test accounts should be dedicated and not used for manual testing
- Always run tests against staging, never production
- For admin tests, ensure the admin account has the correct role set in Supabase