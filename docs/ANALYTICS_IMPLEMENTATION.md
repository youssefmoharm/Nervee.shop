# Analytics Event Tracking Implementation Guide

This document describes how to integrate GA4 and Meta Pixel event tracking into NERVE e-commerce components.

## Setup

Analytics providers are initialized in `src/lib/analytics.ts` and must be imported where needed.

```typescript
import { ecommerce, trackEvent, trackSearch } from '../../lib/analytics';
```

## Event Types

### Product Views

Track when a customer views a product detail page:

```typescript
import { useEffect } from 'react';
import { ecommerce } from '../../lib/analytics';

export function ProductPage() {
  useEffect(() => {
    ecommerce.viewProduct(
      productId,        // string
      productName,      // string
      category,         // string
      price,           // number
      itemListName     // optional: "search results", "category", etc.
    );
  }, [productId]);
  
  // ...
}
```

### Add to Cart

Track when items are added to the shopping cart:

```typescript
import { ecommerce } from '../../lib/analytics';

function handleAddToCart() {
  ecommerce.addToCart(
    productId,         // string
    productName,       // string
    price,            // number
    quantity,         // number (default: 1)
    variant,          // optional: color/size
    category          // optional
  );
}
```

### Remove from Cart

Track cart item removals:

```typescript
ecommerce.removeFromCart(
  productId,
  productName,
  price,
  quantity,
  variant,
  category
);
```

### View Cart

Track when customers view their cart:

```typescript
ecommerce.viewCart(
  cartValue,         // number
  items              // optional: EcommerceItem[]
);
```

### Begin Checkout

Track the start of the checkout process:

```typescript
ecommerce.beginCheckout(
  value,            // number
  items             // optional: EcommerceItem[]
);
```

### Add Shipping Info

Track when shipping address is provided:

```typescript
ecommerce.addShippingInfo(
  value,
  shippingTier,     // string: "standard", "express", etc.
  items
);
```

### Add Payment Info

Track when payment method is selected:

```typescript
ecommerce.addPaymentInfo(
  value,
  paymentType,      // string: "credit_card", "paypal", etc.
  items
);
```

### Purchase

Track completed orders (called from order confirmation page):

```typescript
useEffect(() => {
  if (order) {
    ecommerce.purchase(
      transactionId,  // order ID - must be unique per transaction
      value,          // total order value
      items,          // array of purchased items
      coupon          // optional discount code
    );
  }
}, [order]);
```

## Other Tracked Events

### Search

```typescript
import { trackSearch } from '../../lib/analytics';

trackSearch(
  searchTerm,       // string
  resultCount       // optional: number of results
);
```

### Filter Usage

```typescript
import { trackFilter } from '../../lib/analytics';

trackFilter(
  'category',       // filterType: "category", "colors", "sizes", "price", etc.
  'dresses',        // filterValue
  resultCount       // number of results after filter
);
```

### Coupon Actions

```typescript
import { trackCoupon } from '../../lib/analytics';

trackCoupon(
  'apply',         // action: "apply" or "remove"
  couponCode,      // string
  {
    status: 'applied',           // "applied", "invalid", or "error"
    discount_amount: 100,        // amount in cents
    currency: 'EGP'
  }
);
```

### Authentication

```typescript
import { trackSignUp, trackLogin } from '../../lib/analytics';

trackSignUp('password');  // or other auth methods
trackLogin('password');
```

### Contact Form

```typescript
import { trackContact } from '../../lib/analytics';

trackContact('shipping_inquiry');  // inquiry type
```

## Privacy & Security

**All events are automatically sanitized** to remove sensitive data:

- Passwords and passphrases are dropped
- Email addresses are removed
- Phone numbers are dropped
- Full names, addresses, and location data are excluded
- Payment information is never sent
- Authentication tokens and API keys are stripped

If a component accidentally passes `email`, `password`, or other sensitive fields, they are silently dropped before leaving the browser.

## De-duplication

Identical events fired multiple times within a time window are automatically collapsed:

- `view_item`: one per product per 3 seconds
- `add_to_cart`, `remove_from_cart`: one per combination per 3 seconds
- `page_view`: one per path per 1.5 seconds
- `search`: one per term per 10 seconds

This prevents double-counting from React StrictMode, route changes, or accidental re-renders.

## Purchase Idempotency

Each `transactionId` can only be reported once per browser session. Refreshing an order confirmation page will not inflate revenue.

## Testing

Run the test suite to verify analytics initialization:

```bash
npm run test -- analytics
```

## Debugging

Enable debug logs with:

```typescript
// In browser console
localStorage.setItem('debug', 'nerve:analytics');
```

Then refresh the page. Analytics events will be logged to the console.

## Configuration

Analytics is controlled via environment variables:

```env
# .env
VITE_GA_ID=G-XXXXXXXXXX          # Google Analytics 4 Measurement ID
VITE_META_PIXEL_ID=XXXXXXXXXXXXXXX  # Meta Pixel ID
```

Set these in Vercel project settings for production.

## Verification

After deployment, verify tracking is working:

1. Open the site in a browser
2. Open DevTools → Network tab
3. Navigate to a product page
4. Search for `google-analytics` or `facebook.com` requests
5. Verify they contain event data

For Google Analytics:
- Look for requests to `www.google-analytics.com` with `ec=view_item` parameter

For Meta Pixel:
- Look for requests to `facebook.com` with `ev=ViewContent` parameter
