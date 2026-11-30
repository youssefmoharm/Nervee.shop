# Email Tracking with Resend

## Overview of Resend Email Tracking

Resend provides comprehensive email tracking capabilities that allow you to monitor how your transactional emails perform after they're sent. This includes tracking when emails are delivered, opened, clicked, bounced, or marked as spam.

Email tracking is essential for:
- Monitoring email deliverability and engagement
- Identifying deliverability issues early
- Understanding customer behavior
- Maintaining sender reputation
- Improving email marketing performance

With Resend's tracking features, you can gain insights into:
- Delivery success rates
- Open rates (with pixel tracking)
- Click-through rates (with link tracking)
- Bounce and complaint rates
- Spam complaint handling

---

## Tracking Events Available

Resend supports the following tracking events:

### Delivered

- **Event Type**: `delivered`
- **Description**: Email was successfully delivered to the recipient's mail server
- **When it fires**: After the recipient's server accepts the email
- **Use case**: Confirm successful delivery before showing order confirmation UI

### Opened

- **Event Type**: `opened`
- **Description**: Email was opened by the recipient (detected via tracking pixel)
- **When it fires**: When the tracking pixel (1x1 transparent GIF) is loaded
- **Limitations**: Only fires if images are enabled in the email client
- **Use case**: Measure engagement, trigger follow-up emails

### Clicked

- **Event Type**: `clicked`
- **Description**: Recipient clicked a link in the email
- **When it fires**: When tracked links are clicked (Resend rewrites links with tracking)
- **Requirements**: Must enable link tracking in email settings
- **Use case**: Track user behavior, measure CTR, redirect after click

### Bounced

- **Event Type**: `bounce`
- **Description**: Email could not be delivered (hard or soft bounce)
- **Subtypes**:
  - `hard`: Permanent failure (invalid email, domain doesn't exist)
  - `soft`: Temporary failure (mailbox full, server unavailable)
- **Use case**: Update user records, prevent future sends, trigger re-verification

### Complained

- **Event Type**: `complaint`
- **Description**: Recipient marked email as spam
- **When it fires**: When spam complaint is received from recipient's mail server
- **Use case**: Suppress email immediately, update suppression list, investigate content

---

## Setting Up Tracking Webhooks

### Step 1: Configure Tracking in Resend Dashboard

1. Log in to your [Resend Dashboard](https://resend.com/domains)
2. Navigate to **Domains** > Select your domain (`nerveey.shop`)
3. Click **Settings** or **Configure**
4. Enable the following tracking options:
   - **Track opens**: Adds tracking pixel to emails
   - **Track clicks**: Rewrites links with tracking (for link tracking)
5. Save settings

### Step 2: Create Webhook Endpoint

Create a webhook endpoint in your application to receive tracking events:

```typescript
// Example endpoint: POST /api/webhooks/resend-tracking
app.post('/api/webhooks/resend-tracking', ...)
```

### Step 3: Configure Webhook in Resend Dashboard

1. In Resend dashboard, navigate to **Webhooks**
2. Click **Add Webhook**
3. Enter your webhook URL (e.g., `https://nerveey.shop/api/webhooks/resend-tracking`)
4. Select the events you want to subscribe to:
   - `delivered`
   - `opened`
   - `clicked`
   - `bounce`
   - `complaint`
5. Set a webhook secret for signature verification
6. Click **Save**

### Step 4: Verify Webhook Signature

Resend signs all webhook events using HMAC-SHA256. Always verify the signature before processing:

```typescript
const signature = req.headers['resend-signature'];
const payload = JSON.stringify(req.body);
```

---

## How to Interpret Tracking Data

### Delivered Event

```json
{
  "id": "evt_123",
  "object": "event",
  "type": "delivered",
  "created_at": "2024-01-15T10:30:00Z",
  "data": {
    "id": "email_123",
    "to": ["customer@example.com"],
    "from": "Nerve <orders@nerveey.shop>",
    "subject": "Order Confirmation #123",
    "email_id": "email_123",
    "template_id": null
  }
}
```

**Action**: Email reached recipient's server. Safe to assume delivery successful.

### Opened Event

```json
{
  "id": "evt_456",
  "object": "event",
  "type": "opened",
  "created_at": "2024-01-15T11:45:00Z",
  "data": {
    "id": "email_123",
    "to": ["customer@example.com"],
    "from": "Nerve <orders@nerveey.shop>",
    "subject": "Order Confirmation #123",
    "ip": "192.168.1.1",
    "user_agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0"
  }
}
```

**Action**: Email was opened. You can:
- Update engagement metrics
- Trigger time-based follow-ups
- Segment users by engagement level

**Limitations**: 
- Only fires with images enabled
- May fire multiple times for same email
- Can't distinguish between human and bot (with proper tracking pixel)

### Clicked Event

```json
{
  "id": "evt_789",
  "object": "event",
  "type": "clicked",
  "created_at": "2024-01-15T12:00:00Z",
  "data": {
    "id": "email_123",
    "to": ["customer@example.com"],
    "from": "Nerve <orders@nerveey.shop>",
    "subject": "Order Confirmation #123",
    "url": "https://nerveey.shop/orders/123",
    "ip": "192.168.1.1",
    "user_agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0"
  }
}
```

**Action**: User clicked a link. You can:
- Track conversion funnel
- Redirect user after click (if configured)
- Update analytics with click data

### Bounced Event

```json
{
  "id": "evt_abc",
  "object": "event",
  "type": "bounce",
  "created_at": "2024-01-15T13:00:00Z",
  "data": {
    "id": "email_123",
    "to": ["invalid@example.com"],
    "from": "Nerve <orders@nerveey.shop>",
    "subject": "Order Confirmation #123",
    "bounce_type": "hard",
    "reason": "smtp; 550 5.1.1 <invalid@example.com>: Recipient address rejected: User unknown"
  }
}
```

**Action**:
- Hard bounce: Suppress email immediately
- Soft bounce: Retry after delay, suppress after multiple occurrences
- Update customer records
- Notify support team if needed

### Complained Event

```json
{
  "id": "evt_def",
  "object": "event",
  "type": "complaint",
  "created_at": "2024-01-15T14:00:00Z",
  "data": {
    "id": "email_123",
    "to": ["customer@example.com"],
    "from": "Nerve <orders@nerveey.shop>",
    "subject": "Order Confirmation #123",
    "complaint_type": "not-spam",
    "user_agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15"
  }
}
```

**Action**:
- Suppress email immediately
- Add to permanent suppression list
- Investigate content or sending patterns
- Update customer preferences if applicable

---

## Privacy Considerations

### Tracking Pixel Privacy

- **1x1 transparent pixel**: Used for open tracking, invisible to users
- **No personally identifiable information**: Pixel requests don't include email addresses
- **IP collection**: Resend collects IP addresses for tracking; ensure this aligns with your privacy policy
- **Consent**: Consider whether you need consent for tracking (GDPR, CCPA)

### Data Storage and Retention

- **Resend retention**: Resend stores webhook delivery logs and event data
- **Your storage**: Decide how long to store tracking data
- **Compliance**: Ensure your data retention aligns with privacy regulations

### User Opt-Out

- **Provide unsubscribe mechanism**: Include clear unsubscribe links
- **Honor preferences**: Respect user opt-out requests immediately
- **Suppression lists**: Use Resend's suppression lists for hard bounces and complaints

### Anonymization

Consider anonymizing IP addresses in your tracking data:
- Strip last octet of IP before storing
- Use IP-based geolocation only at country level
- Aggregate data to avoid individual identification

### Transparency

Update your privacy policy to disclose:
- Email tracking is used
- What data is collected (opens, clicks, bounces)
- How data is used (analytics, personalization)
- How long data is retained
- User rights and opt-out mechanisms

---

## Example Dashboard Integration

### Dashboard Overview

Build a dashboard to visualize email tracking data:

#### Key Metrics to Display

- **Delivery Rate**: % of emails successfully delivered
- **Open Rate**: % of delivered emails opened
- **Click Rate**: % of delivered emails with link clicks
- **Bounce Rate**: % of emails that bounced
- **Complaint Rate**: % of emails marked as spam
- **Top Performing Emails**: Most opened/clicked emails
- **Delivery Timeline**: Delivery rate over time

#### Example Dashboard Components

```jsx
// Example React component for email tracking dashboard
import { useState, useEffect } from 'react';

function EmailTrackingDashboard() {
  const [metrics, setMetrics] = useState({
    delivered: 0,
    opened: 0,
    clicked: 0,
    bounced: 0,
    complained: 0
  });

  const [events, setEvents] = useState([]);

  useEffect(() => {
    fetchTrackingData();
  }, []);

  async function fetchTrackingData() {
    const response = await fetch('/api/dashboard/tracking');
    const data = await response.json();
    setMetrics(data.metrics);
    setEvents(data.events);
  }

  function getDeliveryRate() {
    const totalSent = metrics.delivered + metrics.bounced + metrics.complained;
    if (totalSent === 0) return 100;
    return ((metrics.delivered / totalSent) * 100).toFixed(1);
  }

  function getOpenRate() {
    if (metrics.delivered === 0) return 0;
    return ((metrics.opened / metrics.delivered) * 100).toFixed(1);
  }

  return (
    <div className="dashboard">
      <h1>Email Tracking Dashboard</h1>
      
      <div className="metrics-grid">
        <div className="metric-card">
          <h3>Delivery Rate</h3>
          <p className="metric-value">{getDeliveryRate()}%</p>
        </div>
        
        <div className="metric-card">
          <h3>Open Rate</h3>
          <p className="metric-value">{getOpenRate()}%</p>
        </div>
        
        <div className="metric-card">
          <h3>Click Rate</h3>
          <p className="metric-value">
            {metrics.delivered > 0 
              ? ((metrics.clicked / metrics.delivered) * 100).toFixed(1) 
              : '0.0'}%
          </p>
        </div>
        
        <div className="metric-card">
          <h3>Bounce Rate</h3>
          <p className="metric-value">
            {metrics.delivered > 0 
              ? ((metrics.bounced / metrics.delivered) * 100).toFixed(1) 
              : '0.0'}%
          </p>
        </div>
      </div>

      <h2>Recent Events</h2>
      <table className="events-table">
        <thead>
          <tr>
            <th>Type</th>
            <th>Email</th>
            <th>Subject</th>
            <th>Time</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {events.map(event => (
            <tr key={event.id}>
              <td>{event.type}</td>
              <td>{event.data.to.join(', ')}</td>
              <td>{event.data.subject}</td>
              <td>{new Date(event.created_at).toLocaleString()}</td>
              <td>{formatStatus(event.type)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
```

### API Endpoint Example

```typescript
// GET /api/dashboard/tracking
app.get('/api/dashboard/tracking', async (req, res) => {
  try {
    // Fetch tracking data from your database
    const metrics = await db('tracking_events')
      .select(
        db.raw("COUNT(*) FILTER (WHERE type = 'delivered') as delivered"),
        db.raw("COUNT(*) FILTER (WHERE type = 'opened') as opened"),
        db.raw("COUNT(*) FILTER (WHERE type = 'clicked') as clicked"),
        db.raw("COUNT(*) FILTER (WHERE type = 'bounce') as bounced"),
        db.raw("COUNT(*) FILTER (WHERE type = 'complaint') as complained")
      )
      .first();

    const events = await db('tracking_events')
      .select('*')
      .orderBy('created_at', 'desc')
      .limit(50);

    res.json({
      metrics,
      events: events.map(event => ({
        ...event,
        created_at: event.created_at.toISOString()
      }))
    });

  } catch (error) {
    logger.error('Error fetching tracking data', { error });
    res.status(500).json({ error: 'Failed to fetch tracking data' });
  }
});
```

### Event Processing and Storage

```typescript
// Store tracking events in database
async function storeTrackingEvent(event) {
  const { type, created_at, data } = event;
  const { id, to, from, subject } = data;

  await db('tracking_events').insert({
    event_id: id,
    type,
    created_at: new Date(created_at),
    recipient: to.join(','),
    sender: from,
    subject,
    raw_data: JSON.stringify(data)
  });

  // Update aggregate metrics
  if (type === 'delivered') {
    await db('email_stats').increment('delivered_count', 1);
  } else if (type === 'opened') {
    await db('email_stats').increment('opened_count', 1);
  } else if (type === 'clicked') {
    await db('email_stats').increment('clicked_count', 1);
  } else if (type === 'bounce') {
    await db('email_stats').increment('bounced_count', 1);
    // Suppress email if hard bounce
    if (data.bounce_type === 'hard') {
      await suppressEmail(to[0], 'hard_bounce', data.reason);
    }
  } else if (type === 'complaint') {
    await db('email_stats').increment('complained_count', 1);
    await suppressEmail(to[0], 'spam_complaint');
  }
}
```

### Resend Integration Setup

```typescript
// Initialize Resend with tracking
const { Resend } = require('resend');

const resend = new Resend(process.env.RESEND_API_KEY);

async function sendTrackingEmail() {
  try {
    const { data, error } = await resend.emails.send({
      from: 'Nerve <orders@nerveey.shop>',
      to: ['customer@example.com'],
      subject: 'Order Confirmation #123',
      html: `
        <div>
          <h1>Thank you for your order!</h1>
          <p>Your order #123 has been confirmed.</p>
          <p><a href="https://nerveey.shop/orders/123">Track your order</a></p>
        </div>
      `,
      // Enable tracking (default is true)
      track Opens: true,
      track Clicks: true,
      tags: [
        { name: 'order_id', value: '123' },
        { name: 'customer_segment', value: 'new' }
      ]
    });

    if (error) {
      throw error;
    }

    console.log('Email sent:', data.id);
    return data;
  } catch (error) {
    console.error('Error sending email:', error);
    throw error;
  }
}
```

### Testing Tracking

To test your tracking setup:

1. **Send test email** through Resend
2. **Open email** in browser (with images enabled)
3. **Click links** in the email
4. **Verify webhook** receives events
5. **Check database** for stored events

Use Resend's [Email Testing](https://resend.com/testing) feature for reliable testing:

```typescript
// Test emails are delivered to testing addresses
await resend.emails.send({
  from: 'Nerve <orders@nerveey.shop>',
  to: ['test@resend.dev'], // Resend testing address
  subject: 'Test Tracking',
  html: '<p>Test <a href="https://nerveey.shop">link</a></p>',
  track Opens: true,
  track Clicks: true
});
```

---

## Related Documentation

- [Resend Webhooks Documentation](https://resend.com/webhooks)
- [Email Tracking Documentation](https://resend.com/email-tracking)
- [Resend API Reference](https://resend.com/api-reference)
- [Email Bounce Handling](./EMAIL_BOUNCE_HANDLING.md)
- [Suppression Lists](https://resend.com/suppression-lists)