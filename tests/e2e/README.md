# E2E Tests

This directory contains Playwright end-to-end tests for the Nerve shop application.

## Test Coverage

The E2E tests cover the following scenarios:

1. **Customer Signup/Login** (`customer-auth.spec.ts`)

   - User registration with email
   - Login with valid/invalid credentials
   - Password reset flow
   - Logout

2. **Product Browsing** (`product-browsing.spec.ts`)

   - Shop page loading
   - Search functionality
   - Category filtering
   - Price sorting
   - Product detail pages
   - Add to cart without size validation

3. **Cart Operations** (`cart-operations.spec.ts`)

   - Adding products to cart
   - Cart item display
   - Quantity updates
   - Item removal
   - Cart subtotal calculation
   - Empty cart state

4. **Checkout (COD)** (`checkout-cod.spec.ts`)

   - Complete checkout flow
   - Customer information form
   - Shipping address form
   - Delivery method selection
   - Cash on delivery payment
   - Order confirmation
   - Guest order tracking

5. **Order Confirmation** (`order-confirmation.spec.ts`)

   - Order number display
   - Order summary
   - Email notifications

6. **Admin Login** (`admin-login.spec.ts`)

   - Admin authentication
   - Invalid credential handling
   - Session persistence
   - Route protection

7. **Admin Dashboard** (`admin-dashboard.spec.ts`)
   - Dashboard access
   - View orders
   - Search orders
   - Change order status
   - Manage products
   - View customers
   - Navigate admin panel

## Running Tests

### Prerequisites

1. Install Playwright:

```bash
npx playwright install
```

2. Set up environment variables (see below)

### Running Locally

```bash
# Run all E2E tests
npm run test:e2e

# Run in headed mode (visible browser)
npm run test:e2e:ui

# Run specific test file
npx playwright test tests/e2e/customer-auth.spec.ts

# Run with specific tags
npx playwright test --grep "@smoke"
```

### Running in CI

The tests are configured to run in CI environments. Set the following environment variables:

```bash
# Customer test account (for signup/login/checkout tests)
E2E_TEST_EMAIL=test@example.com
E2E_TEST_PASSWORD=StrongPassword123!

# Admin test account (for admin dashboard tests)
E2E_TEST_ADMIN_EMAIL=admin@example.com
E2E_TEST_ADMIN_PASSWORD=AdminPassword123!

# Supabase credentials (required for backend tests)
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-key
```

## Creating Test Accounts

### Customer Account

1. Sign up at your test environment: `https://test.nerveey.shop/register`
2. Use a dedicated email for E2E tests (e.g., `e2e-test@nerveey.shop`)
3. Note the credentials for the environment variables above

### Admin Account

1. Ensure the user exists in the `admin_users` table in Supabase
2. Set the `role` column to `admin`
3. Use the same credentials as the customer account or create a separate admin account

## Test Account Setup Checklist

- [ ] Customer account created with verified email
- [ ] Admin account created and added to `admin_users` table
- [ ] Supabase credentials configured
- [ ] Environment variables set for local development
- [ ] Tests pass locally before committing

## Environment Variables

### Required for All Tests

- `VITE_SUPABASE_URL` - Your Supabase project URL
- `VITE_SUPABASE_ANON_KEY` - Your Supabase anon key

### Optional (Recommended for Full Test Coverage)

- `E2E_TEST_EMAIL` - Customer test account email
- `E2E_TEST_PASSWORD` - Customer test account password
- `E2E_TEST_ADMIN_EMAIL` - Admin test account email
- `E2E_TEST_ADMIN_PASSWORD` - Admin test account password

### Optional (For Advanced Tests)

- `E2E_SENTRY_DSN` - Sentry DSN for error tracking
- `E2E_GA_ID` - Google Analytics ID for testing
- `E2E_RESEND_API_KEY` - Resend API key for email testing

## CI/CD Integration

The tests are configured to run as part of the CI pipeline:

```yaml
# .github/workflows/e2e-tests.yml
name: E2E Tests

on:
  push:
    branches: [main, develop]
  pull_request:
    branches: [main, develop]

jobs:
  e2e-tests:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3
      - uses: actions/setup-node@v3
        with:
          node-version: '22'
      - run: npm ci
      - run: npx playwright install --with-deps
      - run: npm run test:e2e
        env:
          E2E_TEST_EMAIL: ${{ secrets.E2E_TEST_EMAIL }}
          E2E_TEST_PASSWORD: ${{ secrets.E2E_TEST_PASSWORD }}
          E2E_TEST_ADMIN_EMAIL: ${{ secrets.E2E_TEST_ADMIN_EMAIL }}
          E2E_TEST_ADMIN_PASSWORD: ${{ secrets.E2E_TEST_ADMIN_PASSWORD }}
          VITE_SUPABASE_URL: ${{ secrets.VITE_SUPABASE_URL }}
          VITE_SUPABASE_ANON_KEY: ${{ secrets.VITE_SUPABASE_ANON_KEY }}
```

## Debugging Tests

### Playwright Inspector

```bash
npx playwright test --debug
```

### Video and Screenshot Recording

Tests automatically capture videos and screenshots on failure. Find them in `playwright-report/`.

### Running Tests in Headless Mode

```bash
npx playwright test --headless
```

## Contributing

When adding new tests:

1. Create a new spec file in this directory
2. Follow the naming convention: `*.spec.ts`
3. Use descriptive test names
4. Add comments explaining the test purpose
5. Update this README with new test coverage

## Troubleshooting

### Common Issues

1. **Tests fail with "element not found"**

   - Check if the element ID is correct
   - Verify the page has loaded before assertions
   - Add waits if necessary: `await page.waitForTimeout(1000)`

2. **Tests fail due to timeout**

   - Increase timeout: `{ timeout: 20000 }`
   - Check network requests with Playwright Inspector

3. **Backend not configured**

   - Tests that require backend operations will skip
   - Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`

4. **Test accounts not found**
   - Set `E2E_TEST_EMAIL` and `E2E_TEST_PASSWORD`
   - Ensure the account exists and credentials are correct

### Getting Help

If you encounter issues:

1. Check Playwright documentation: https://playwright.dev/
2. Review test logs for specific errors
3. Run tests in headed mode to see the browser interaction
4. Use Playwright Inspector to debug test execution
