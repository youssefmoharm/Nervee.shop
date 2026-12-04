# Sentry Error Tracking Setup Guide

This guide explains how to configure Sentry for production error tracking in NERVE.

## Overview

Sentry captures JavaScript errors, performance metrics, and user sessions for the NERVE e-commerce platform. Errors are logged in development for debugging, and sent to Sentry in production only when explicitly configured.

## Setup Steps

### 1. Create a Sentry Project

1. Sign up or log in at [sentry.io](https://sentry.io)
2. Create a new organization (if needed) or select existing one
3. Create a new project:
   - **Platform:** React
   - **Organization:** Your NERVE organization
   - **Project name:** nerve-ecommerce
   - **Team:** Your team

4. Copy the **DSN** (looks like `https://[public]@[org].ingest.sentry.io/[project]`)

### 2. Configure GitHub Secrets for CI/CD

In your GitHub repository settings (**Settings → Secrets and variables → Actions**), add:

```
SENTRY_AUTH_TOKEN = [from Sentry → Settings → Auth Tokens → Create new token]
SENTRY_ORG = [your Sentry organization slug]
SENTRY_PROJECT = nerve-ecommerce
```

The CI/CD workflow will use these to upload sourcemaps after each production build.

### 3. Configure Vercel Environment Variables

In Vercel project settings (**Settings → Environment Variables**), add for production:

```
VITE_SENTRY_DSN = https://[public]@[org].ingest.sentry.io/[project]
```

**Important:** Set this only for Production and Preview environments, NOT local development.

### 4. Test the Configuration

#### Local Testing (Development)

```bash
# In development, Sentry DSN is undefined, so error logging is local only
npm run dev
```

Errors print to browser console but do NOT send to Sentry.

#### Production Testing (After Deploy)

1. Deploy the application to production (Vercel will rebuild)
2. Open the production site
3. Open browser DevTools → Console
4. Throw a test error:

```javascript
throw new Error('Test Sentry error');
```

5. Wait 10-30 seconds
6. Check [sentry.io dashboard](https://sentry.io) for the error

**Expected result:** Error appears in Sentry dashboard with:
- Stack trace
- Browser info
- Release version
- Source map symbolication (if configured)

#### Production Testing (Advanced)

Trigger an actual application error:

1. Navigate to a product page
2. Open Console and run:

```javascript
// Simulate a network error
fetch('https://invalid-host-12345.com/api')
  .catch(e => { throw e; });
```

This should appear in Sentry within seconds.

### 5. Enable Source Maps (Optional but Recommended)

Source maps help Sentry show the original TypeScript/JSX code instead of minified JavaScript.

#### Enable in Build

Set in Vercel project environment:

```
SENTRY_UPLOAD = 1
```

The CI workflow will automatically:
1. Build with hidden source maps (`.map` files)
2. Upload source maps to Sentry using the auth token
3. Remove `.map` files from the dist/ folder (never deployed)

#### Verify Source Maps

In Sentry dashboard:
1. Go to **Issues**
2. Click on any error
3. Check the **Stack Trace** tab
4. Original source code should be visible (not minified `$e$=...`)

### 6. Configure Release Tracking

The CI workflow automatically sets the release version from `package.json`:

```bash
# In GitHub Actions CI
APP_VERSION=$(node -p "require('./package.json').version")
npx @sentry/cli@2 sourcemaps upload --release "@nerve@${APP_VERSION}" dist
```

This allows you to:
- Track which version an error first appeared in
- Monitor error trends across releases
- Correlate fixes with version deployments

## Configuration Reference

### Environment Variables

| Variable | Purpose | Required | Example |
|----------|---------|----------|---------|
| `VITE_SENTRY_DSN` | Frontend error tracking DSN | Production only | `https://...@ingest.sentry.io/...` |
| `SENTRY_DSN` | Backend/Edge Functions error tracking | Optional | Same as `VITE_SENTRY_DSN` |
| `SENTRY_ENVIRONMENT` | Environment label in Sentry | Optional | `production`, `staging` |
| `SENTRY_RELEASE` | Release version | Auto-set by CI | `v1.0.0` |
| `SENTRY_AUTH_TOKEN` | GitHub Actions CI token | CI only | `sntrys_...` |
| `SENTRY_ORG` | Sentry organization | CI only | `your-org` |
| `SENTRY_PROJECT` | Sentry project | CI only | `nerve-ecommerce` |

### Implementation in Code

The Sentry client is initialized automatically on app load:

```typescript
// src/app.tsx or main entry point
import { initSentry } from '../lib/sentry';

// Initialize Sentry with error-only mode (no performance tracking pre-consent)
initSentry();

// After user grants analytics consent:
initSentry({ consent: true });
```

Errors are automatically captured, but you can also manually report:

```typescript
import { trackError, logError } from '../lib/sentry';

// Report an error
try {
  await riskyOperation();
} catch (err) {
  trackError(err as Error, { operation: 'riskyOperation' });
}

// Log with context
logError('Payment failed', paymentError, {
  orderId: order.id,
  amount: order.total,
});
```

## Privacy & Consent

**Sentry respects user privacy:**

- **Pre-consent:** Only errors are captured (no behavioral data)
- **Post-consent:** Performance monitoring and breadcrumbs are enabled
- **Sensitive data:** PII is stripped from all events before transmission

No user identifying information (email, names, addresses) is ever sent to Sentry.

## Monitoring & Alerts

### Set Up Email Alerts

In Sentry dashboard:
1. Go to **Alerts → Create Alert Rule**
2. Configure trigger: "An issue is seen 10 times in 1 hour"
3. Configure action: "Send email to [team@nerveey.shop]"

### Key Metrics to Monitor

- **New Issues:** First-time errors (usually indicate regressions)
- **Regressed Issues:** Previously fixed errors appearing again
- **High-Frequency Errors:** Errors happening 100+ times per release
- **Affected Users:** How many unique users hit each error

## Troubleshooting

### Sentry DSN not configured

**Problem:** Errors not appearing in Sentry dashboard

**Solution:**
1. Verify `VITE_SENTRY_DSN` is set in Vercel Production environment
2. Redeploy after setting the variable
3. Check browser console for Sentry initialization logs

### Source maps not uploading

**Problem:** Errors show minified code instead of original

**Solution:**
1. Verify `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` are set in GitHub Secrets
2. Check GitHub Actions workflow logs for upload errors
3. Verify release version matches between build and upload

### Events not arriving

**Problem:** No events showing in Sentry, even when errors occur

**Solution:**
1. Check browser console for JavaScript errors preventing Sentry init
2. Verify DSN format is valid (contains both `@` and `/` sections)
3. Check browser privacy/firewall settings blocking requests to `ingest.sentry.io`
4. Whitelist `*.sentry.io` in CSP policy if strict

### Quota exceeded

**Problem:** "Quota exceeded" error in Sentry dashboard

**Solution:**
1. Upgrade Sentry plan to increase monthly quota
2. Configure error sampling to reduce noise (see Sentry docs)
3. Filter out low-priority errors (e.g., network timeouts, ad blockers)

## Support

- **Sentry Documentation:** https://docs.sentry.io/product/releases/
- **Support Email:** support@sentry.io
- **Internal Team:** [platform-team@nerveey.shop]

---

**Last Updated:** [Date]
**Maintained By:** [Your team]
