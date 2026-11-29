# Console Statements Audit Report

## Summary

Found **26 console statements** across **11 production source files** (excluding tests, scripts, and node_modules). 19 statements should be replaced with `logError()` calls from `src/lib/sentry.ts` to ensure errors are sent to Sentry for monitoring.

### Distribution by File

| File                                           | console.log | console.error | console.warn | Total |
| ---------------------------------------------- | ----------- | ------------- | ------------ | ----- |
| src/lib/sentry.ts                              | 0           | 2             | 2            | 4     |
| src/context/CartContext.tsx                    | 0           | 7             | 0            | 7     |
| src/lib/checkoutSessionManager.ts              | 0           | 2             | 0            | 2     |
| src/lib/performance.ts                         | 0           | 0             | 4            | 4     |
| src/lib/supabase.ts                            | 0           | 1             | 1            | 2     |
| src/services/productService.ts                 | 0           | 0             | 2            | 2     |
| src/services/guestOrderService.ts              | 0           | 0             | 1            | 1     |
| src/components/ChatbotAI.tsx                   | 0           | 1             | 0            | 1     |
| src/components/CompleteTheLook.tsx             | 0           | 0             | 2            | 2     |
| src/components/PersonalizedRecommendations.tsx | 0           | 1             | 0            | 1     |
| src/components/SearchOverlay.tsx               | 0           | 1             | 0            | 1     |

### Files Not Listed

- `src/test/utils/testHelpers.ts` — test file, excluded per instructions

## Evidence

### src/lib/sentry.ts

**Line 35**: `console.warn('[sentry] Failed to load @sentry/react:', err);`

- **Recommendation**: Keep this. This logs the initial Sentry load failure before `logError` can be used (Sentry isn't initialized yet).

**Line 55**: `console.warn('Sentry DSN not configured. Error tracking disabled.');`

- **Recommendation**: Keep this. This is a configuration warning shown once during initialization.

**Lines 140, 142**: `console.error(message, error);` / `console.error(message);`

- **Note**: These are inside the `logError` function itself — the central error logger that should be used everywhere else.

### src/context/CartContext.tsx

**Line 127**: `console.error('Cart sync failed:', error);`

- **Recommendation**: Replace with `logError('Cart sync failed:', error)`.

**Line 171**: `console.error('Cart DB sync failed after addLine:', err);`

- **Recommendation**: Replace with `logError('Cart DB sync failed after addLine:', err)`.

**Line 208**: `console.error('Cart DB sync failed after removeLine:', err);`

- **Recommendation**: Replace with `logError('Cart DB sync failed after removeLine:', err)`.

**Line 231**: `console.error('Cart DB sync failed after updateQuantity:', err);`

- **Recommendation**: Replace with `logError('Cart DB sync failed after updateQuantity:', err)`.

**Line 241**: `console.error('Cart DB sync failed after clear:', err);`

- **Recommendation**: Replace with `logError('Cart DB sync failed after clear:', err)`.

**Line 287**: `console.error('Cart restore sync failed:', err);`

- **Recommendation**: Replace with `logError('Cart restore sync failed:', err)`.

### src/lib/checkoutSessionManager.ts

**Line 79**: `console.error('Failed to save checkout session:', error);`

- **Recommendation**: Replace with `logError('Failed to save checkout session:', error)`.

**Line 103**: `console.error('Failed to load checkout session:', error);`

- **Recommendation**: Replace with `logError('Failed to load checkout session:', error)`.

### src/lib/performance.ts

**Line 111**: `console.warn('LCP observer failed:', error);`

- **Recommendation**: Replace with `logError('LCP observer failed:', error)`.

**Line 133**: `console.warn('FID observer failed:', error);`

- **Recommendation**: Replace with `logError('FID observer failed:', error)`.

**Line 160**: `console.warn('CLS observer failed:', error);`

- **Recommendation**: Replace with `logError('CLS observer failed:', error)`.

**Line 182**: `console.warn('FCP observer failed:', error);`

- **Recommendation**: Replace with `logError('FCP observer failed:', error)`.

### src/lib/supabase.ts

**Line 13**: `console.error('[supabase] Missing required build-time env: VITE_SUPABASE_URL and/or VITE_SUPABASE_ANON_KEY...');`

- **Recommendation**: Keep this. This is a critical startup configuration error in production that prevents app functionality.

**Line 19**: `console.warn('[supabase] VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY not set...');`

- **Recommendation**: Keep this. This is a development-mode warning for missing environment variables.

### src/services/productService.ts

**Line 216**: `console.warn('Supabase not configured, using mock data');`

- **Recommendation**: Replace with `logError('Supabase not configured, using mock data')`. This is used in development but still represents an environmental issue.

**Line 414**: `console.warn('[productService] getNewDrop: Supabase returned 0 active products, using mock data');`

- **Recommendation**: Replace with `logError('[productService] getNewDrop: Supabase returned 0 active products, using mock data')`.

### src/services/guestOrderService.ts

**Line 63**: `console.warn('guestOrderService.create is deprecated — orders are created via the create-order edge function.');`

- **Recommendation**: Keep this. This is a development-only deprecation warning that should remain visible in development.

### src/components/ChatbotAI.tsx

**Line 131**: `console.error('Chatbot error:', error);`

- **Recommendation**: Replace with `logError('Chatbot error:', error)`. Note that line 134 already calls `logError('Chat error:', error)` — this duplicate should be removed.

### src/components/CompleteTheLook.tsx

**Line 102**: `console.warn('BUNDLE10 validation failed:', result.error);`

- **Recommendation**: Replace with `logError('BUNDLE10 validation failed:', result.error)`.

**Line 112**: `console.warn('Could not apply bundle discount:', err);`

- **Recommendation**: Replace with `logError('Could not apply bundle discount:', err)`.

### src/components/PersonalizedRecommendations.tsx

**Line 62**: `console.error('Failed to load recommendations:', error);`

- **Recommendation**: Replace with `logError('Failed to load recommendations:', error)`.

### src/components/SearchOverlay.tsx

**Line 54**: `console.error('Failed to load products for search:', err);`

- **Recommendation**: Replace with `logError('Failed to load products for search:', err)`.

### src/context/AuthContext.tsx

No console statements found in the main AuthContext file.

### src/pages/CollectionDetail.tsx

No console statements found in the main CollectionDetail file.

### src/pages/Cart.tsx

No console statements found in the main Cart page file.

### src/pages/ProductDetail.tsx

No console statements found in the main ProductDetail file.

## Conclusions

1. **Total console statements**: 26 across 11 files.
2. **19 statements should be replaced** with `logError()` to ensure errors are captured by Sentry for monitoring and debugging.
3. **7 statements should be kept** because they represent critical configuration warnings or development-only information that should remain visible in the console.
4. The `logError()` function in `src/lib/sentry.ts` already exists and centralizes console logging with Sentry error tracking, so using it ensures both local debugging visibility and remote error reporting.

## Recommendations

1. Replace all 19 console.error/console.warn calls listed above with `logError()`.
2. Remove the duplicate `console.error('Chatbot error:', error)` in ChatbotAI.tsx since line 134 already calls `logError('Chat error:', error)`.
3. Add TypeScript linting rules (e.g., `no-console` with exceptions for the 保留 statements) to prevent future console statements from being added to production code.
4. Consider adding a pre-commit hook that runs `grep -E 'console\.(log|error|warn)' src/` and fails the commit if unexpected console statements are found.

## Verification Steps

1. Run `npm run build` or `bun run build` to confirm no compilation errors.
2. Run `npm run test` or `bun run test` to confirm tests still pass.
3. Manually test the affected functionality (cart operations, checkout session, recommendations, search, chatbot) to ensure error messages still appear correctly in development and errors are captured in Sentry in production.
