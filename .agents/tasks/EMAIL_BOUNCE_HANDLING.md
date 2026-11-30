# Email Bounce Handling with Resend

## Overview

Resend provides automatic bounce management for email deliverability. When an email cannot be delivered, Resend classifies it as a hard or soft bounce and can notify your application via webhooks so you can update your user database and prevent future delivery issues.

## Types of Bounces

### Hard Bounce
- **Definition:** Permanent delivery failure
- **Causes:**
  - Invalid email address
  - Domain doesn't exist
  - Mailbox permanently disabled
  - Email rejected by recipient server
- **Action:** Remove from your mailing list immediately

### Soft Bounce
- **Definition:** Temporary delivery failure
- **Causes:**
  - Mailbox full
  - Recipient server temporarily unavailable
  - Message too large
  - Rate limiting on recipient server
- **Action:** Retry delivery after a delay (Resend handles retries automatically)

## How Resend Handles Bounces Automatically

Resend automatically manages bounce processing:

1. **Hard bounces** are added to your suppression list automatically
2. **Soft bounces** trigger automatic retry attempts (up to 3 days)
3. After 3 failed attempts, soft bounces are converted to hard bounces
4. All bounces are logged and can be retrieved via API
5. Resend updates your sender domain reputation based on bounce rates

## Setting Up Bounce Webhooks

### Step 1: Create Webhook Endpoint

Create an endpoint in your application to receive webhook events:

```typescript
// Example endpoint: POST /api/webhooks/resend
app.post('/api/webhooks/resend', ...)
```

### Step 2: Configure Webhook in Resend Dashboard

1. Log in to [Resend Dashboard](https://resend.com/domains)
2. Navigate to **Webhooks**
3. Click **Add Webhook**
4. Enter your endpoint URL (e.g., `https://nerveey.shop/api/webhooks/resend`)
5. Select events to subscribe to:
   - `bounce` - Email bounce events
   - `complaint` - Spam complaints
   - `delivered` - Delivery confirmations
6. Click **Save**

### Step 3: Verify Webhook Signature

Resend signs all webhook events. Verify the signature before processing:

```typescript
const signature = req.headers['resend-signature'] as string;
const payload = JSON.stringify(req.body);
```

## Processing Bounce Events

### Event Structure

```typescript
interface BounceEvent {
  id: string;
  object: 'bounce';
  type: 'bounce';
  created_at: string;
  recipient: string;
  status: 'bounced' | 'complained' | ' unsubscribed';
  bounce_type: 'hard' | 'soft';
  reason?: string;
  tag?: string;
}
```

### Processing Logic

```typescript
async function handleBounceEvent(event: BounceEvent) {
  const { recipient, bounce_type, reason, tag } = event;
  
  if (bounce_type === 'hard') {
    // Hard bounce: suppress the email immediately
    await suppressEmail(recipient, 'hard_bounce', reason);
  } else if (bounce_type === 'soft') {
    // Soft bounce: mark for review, suppress after multiple occurrences
    await incrementBounceCount(recipient);
    const bounceCount = await getBounceCount(recipient);
    
    if (bounceCount >= 3) {
      await suppressEmail(recipient, 'soft_bounce_repeat', reason);
    }
  }
  
  // Update order records if applicable
  if (tag) {
    await updateOrderEmailStatus(tag, event.status);
  }
}
```

## Best Practices for Managing Bounced Emails

1. **Automated Suppression**
   - Hard bounce → Suppress immediately
   - Soft bounce → Suppress after 3 occurrences within 30 days

2. **User Communication**
   - Notify users when their email is suppressed
   - Provide a way to update their email address

3. **Data Cleansing**
   - Remove bounced emails from your database
   - Mark orders with failed emails for manual follow-up

4. **Monitoring**
   - Set up alerts for high bounce rates (>2%)
   - Monitor specific campaigns for delivery issues

5. **Testing**
   - Test with Resend's email testing addresses
   - Validate email addresses before sending

6. **Documentation**
   - Keep records of suppression reasons
   - Audit bounce handling periodically

## Example Webhook Handler (Node.js/Express)

See `bounce-handling-example.js` for a complete, working example with:

- Webhook endpoint setup
- Signature verification
- Hard/soft bounce classification
- Email suppression logic
- Order status updates
- Error handling and logging

## Related Documentation

- [Resend Webhooks Documentation](https://resend.com/webhooks)
- [Suppression Lists](https://resend.com/suppression-lists)
- [Email API Reference](https://resend.com/api-reference)
