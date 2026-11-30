# Resend Email Configuration for NERVE

## Overview

This guide covers domain verification, DNS setup, API configuration, and email sending for Resend integration with NERVE. Resend handles order confirmations, shipping notifications, and support emails.

**Required DNS Records**: SPF, DKIM, DMARC  
**API Key Storage**: Supabase Secrets  
**Environment**: Vercel (frontend) + Supabase (backend/edge functions)

---

## 1. Adding Domain in Resend Dashboard

### Step-by-Step Process

1. **Sign up or log in** to [Resend](https://resend.com)

2. **Navigate to Domains**  
   Go to [Resend Domains](https://resend.com/domains) and click **Add Domain**

3. **Enter Your Domain**  
   - Domain name: `nerveey.shop`  
   - Click **Verify Domain**

4. **Review Required Records**  
   Resend will display three DNS records you need to add to your DNS provider:
   - **SPF**: Authorizes Resend to send email
   - **DKIM**: Verifies email authenticity (cryptographic signing)
   - **DMARC**: Defines policy for authentication failures

5. **Add DNS Records**  
   Follow the instructions in Sections 2 and 3 below to configure each record.

6. **Complete Verification**  
   - Click **Verify Now** after adding DNS records  
   - Wait up to 60 minutes for automatic verification  
   - All three records should show green checkmarks

### Alternative: Manual DNS Record Entry

If you prefer to enter records manually, use the values from the `resend-dns-setup.md` file in this directory.

---

## 2. Domain Verification Process

### DNS Record Requirements

| Record Type | Name/Host | Purpose |
|-------------|-----------|---------|
| **TXT** | `@` or leave blank | SPF authorization |
| **TXT** | `resend._domainkey` | DKIM verification |
| **TXT** | `_dmarc` | DMARC policy |

### Detailed Record Values

#### SPF Record (Authorizes Resend)

```
v=spf1 include:_spf.resend.com ~all
```

- **Field**: TXT  
- **Name**: `@` (or empty, depending on provider)  
- **Value**: `v=spf1 include:_spf.resend.com ~all`

#### DKIM Record (Email Authenticity)

```
v=DKIM1; k=rsa; p=<your-public-key>
```

- **Field**: TXT  
- **Name**: `resend._domainkey`  
- **Value**: Copy from Resend dashboard after adding domain  
  (long base64 string starting with `MIGfMA0GCSqGSIb3DQEBAQUAA4GN...`)

#### DMARC Record (Authentication Policy)

```
v=DMARC1; p=quarantine; rua=mailto:dmarc@nerveey.shop
```

- **Field**: TXT  
- **Name**: `_dmarc`  
- **Value**: `v=DMARC1; p=quarantine; rua=mailto:dmarc@nerveey.shop`

### DNS Provider Instructions

See `DNS_PROVIDER_GUIDE.md` in this directory for provider-specific instructions (Cloudflare, GoDaddy, Namecheap, AWS Route 53, Google Domains).

### Verification Checklist

- [ ] SPF record added: `v=spf1 include:_spf.resend.com ~all`
- [ ] DKIM record added with Resend's public key
- [ ] DMARC record added: `v=DMARC1; p=quarantine; rua=mailto:dmarc@nerveey.shop`
- [ ] DNS records propagate (use https://dnschecker.org/)
- [ ] Resend dashboard shows all records as "Verified"
- [ ] Wait 30-60 minutes after adding records before expecting emails

---

## 3. Testing Email Sending After DNS Setup

### Send a Test Email (API)

Use this cURL command to send a test email after domain verification:

```bash
curl https://api.resend.com/emails \
  -X POST \
  -u "re_YOUR_API_KEY:" \
  -H "Content-Type: application/json" \
  -d '{
    "from": "NERVE <noreply@nerveey.shop>",
    "to": ["your-test-email@gmail.com"],
    "subject": "Domain Verification Test",
    "html": "<h1>Test Email</h1><p>This email confirms Resend and DNS are configured correctly.</p>"
  }'
```

### Verify Email Authentication Headers

Send the test email to a Gmail account and:

1. Open the email
2. Click **Show original** (menu → Show original)
3. Check the headers for:

```
Authentication-Results: dkim=pass header.d=nerveey.shop;
Authentication-Results: spf=pass (sender IP is ...) smtp.mailfrom=nerveey.shop;
Authentication-Results: dmarc=pass (p=quarantine dispo=NONE)
```

All three should show `pass`.

### Test Email Sending via Resend Dashboard

1. Go to [Resend Emails](https://resend.com/emails)
2. Click **Compose Email**
3. Enter test details:
   - From: `noreply@nerveey.shop`
   - To: your test email
   - Subject: Test Email
   - Body: HTML or plain text
4. Click **Send Email**

---

## 4. Resend API Configuration for the Project

### API Key Storage (Supabase Secrets)

Resend API keys should be stored as **Supabase Secrets**, NOT in environment variables:

```bash
# Add Resend API key to Supabase
supabase secrets set RESEND_API_KEY=re_YOUR_ACTUAL_API_KEY

# Set sender email (must be from verified domain)
supabase secrets set RESEND_FROM_EMAIL=noreply@nerveey.shop

# Set store URL for email links
supabase secrets set STORE_URL=https://www.nerveey.shop
```

### API Key Location

- **Get API Key**: [Resend API Keys](https://resend.com/api-keys)
- **Create New Key**: Click **+ Create API Key**  
  Give it a descriptive name like "NERVE Production"

### Environment: Vercel vs Supabase

| Variable | Storage Location | Notes |
|----------|-----------------|-------|
| `RESEND_API_KEY` | Supabase Secrets | Server-only, never in frontend |
| `RESEND_FROM_EMAIL` | Supabase Secrets | From address for emails |
| `STORE_URL` | Supabase Secrets | Base URL for email links |

---

## 5. Environment Variables (.env.example Entries)

### Current .env.example Status

The `.env.example` file already includes Resend references in the **Backend Secrets** section.

### Required Supabase Secrets

Set these three secrets in the Supabase dashboard:

```bash
# Resend API configuration
RESEND_API_KEY=re_XXXXXXXXXXXXXXXXXXX  # From Resend dashboard
RESEND_FROM_EMAIL=noreply@nerveey.shop  # Must be from verified domain
STORE_URL=https://www.nerveey.shop      # Your production URL
```

### Setting Supabase Secrets (Dashboard)

1. Go to [Supabase Dashboard](https://app.supabase.com)
2. Select your project
3. Navigate to **Settings** → **Environment Variables**
4. Under **Secrets**, click **+ New Secret**
5. Add each variable:
   - **Name**: `RESEND_API_KEY`
   - **Value**: Your Resend API key
   - Click **Save**
6. Repeat for `RESEND_FROM_EMAIL` and `STORE_URL`

### Verifying Secrets Are Set

```bash
# List all secrets
supabase secrets list

# Should show:
# RESEND_API_KEY
# RESEND_FROM_EMAIL
# STORE_URL
```

---

## 6. Code Examples for Sending Emails with Resend SDK

### Node.js / TypeScript (Edge Functions)

**Location**: `supabase/functions/*/index.ts`

```typescript
import { Resend } from 'resend';

// Initialize Resend client (server-only, from Supabase secret)
const resend = new Resend(Deno.env.get('RESEND_API_KEY')!);

interface EmailOptions {
  to: string[];
  subject: string;
  html: string;
  from?: string;
}

/**
 * Send an email using Resend
 */
export async function sendEmail({ to, subject, html, from }: EmailOptions) {
  try {
    const response = await resend.emails.send({
      from: from || Deno.env.get('RESEND_FROM_EMAIL') || 'noreply@nerveey.shop',
      to,
      subject,
      html,
    });

    return { success: true, messageId: response.id };
  } catch (error) {
    console.error('Resend email error:', error);
    return { success: false, error };
  }
}

/**
 * Send order confirmation email
 */
export async function sendOrderConfirmation(
  customerEmail: string,
  orderId: string,
  orderDetails: {
    items: Array<{ name: string; quantity: number; price: number }>;
    total: number;
    deliveryAddress: string;
  }
) {
  const { items, total, deliveryAddress } = orderDetails;
  
  const itemsList = items
    .map(
      (item) => `
      <tr>
        <td style="padding: 8px 0;">${item.quantity} × ${item.name}</td>
        <td style="padding: 8px 0; text-align: right;">EGP ${item.price.toFixed(2)}</td>
      </tr>`
    )
    .join('');

  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>Order Confirmation - NERVE</title>
    </head>
    <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
      <div style="max-width: 600px; margin: 0 auto; padding: 20px;">
        <h1 style="color: #1a1a1a;">Thank you for your order!</h1>
        <p>Your order has been confirmed and is being processed.</p>
        
        <h2 style="border-bottom: 2px solid #1a1a1a; padding-bottom: 10px;">Order Details</h2>
        <p><strong>Order ID:</strong> ${orderId}</p>
        <p><strong>Delivery Address:</strong><br>${deliveryAddress}</p>
        
        <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
          <thead>
            <tr style="background-color: #f5f5f5;">
              <th style="padding: 12px; text-align: left;">Item</th>
              <th style="padding: 12px; text-align: right;">Price</th>
            </tr>
          </thead>
          <tbody>
            ${itemsList}
          </tbody>
          <tfoot>
            <tr style="font-weight: bold; background-color: #f5f5f5;">
              <td style="padding: 12px; text-align: right;">Total:</td>
              <td style="padding: 12px; text-align: right;">EGP ${total.toFixed(2)}</td>
            </tr>
          </tfoot>
        </table>
        
        <p style="color: #666; font-size: 14px;">
          If you have any questions about your order, please reply to this email or contact us at 
          <a href="mailto:nerveey.shop58@gmail.com">nerveey.shop58@gmail.com</a>.
        </p>
        
        <hr style="border: none; border-top: 1px solid #eee; margin: 30px 0;">
        <p style="color: #999; font-size: 12px;">
          NERVE<br>
          Egypt's premier fashion store<br>
          <a href="https://www.nerveey.shop">www.nerveey.shop</a>
        </p>
      </div>
    </body>
    </html>
  `;

  return sendEmail({
    to: [customerEmail],
    subject: `Order ${orderId} Confirmed - NERVE`,
    html,
  });
}

/**
 * Send support email
 */
export async function sendSupportEmail(
  customerEmail: string,
  subject: string,
  message: string
) {
  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
      <p><strong>From:</strong> ${customerEmail}</p>
      <p><strong>Subject:</strong> ${subject}</p>
      <hr>
      <p>${message.replace(/\n/g, '<br>')}</p>
    </div>
  `;

  return sendEmail({
    to: [Deno.env.get('SUPPORT_EMAIL') || 'nerveey.shop58@gmail.com'],
    subject: `[Support] ${subject}`,
    html,
  });
}
```

### Client-Side Email Validation (React)

**Location**: `src/lib/email.ts`

```typescript
/**
 * Validate email format
 */
export function isValidEmail(email: string): boolean {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(email);
}

/**
 * Get support email address
 */
export const SUPPORT_EMAIL = import.meta.env.VITE_SUPPORT_EMAIL || 'nerveey.shop58@gmail.com';

/**
 * Create mailto link for support
 */
export function createSupportLink(subject = 'Support Request'): string {
  const encodedSubject = encodeURIComponent(subject);
  return `mailto:${SUPPORT_EMAIL}?subject=${encodedSubject}`;
}
```

### API Route for Contact Form (Edge Function)

**Location**: `supabase/functions/contact/index.ts`

```typescript
import { createServerClient } from '@supabase/auth-helpers-remix';
import { sendSupportEmail } from '../utils/email';

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const { name, email, subject, message } = await req.json();

  // Validate input
  if (!name || !email || !subject || !message) {
    return new Response(JSON.stringify({ error: 'All fields are required' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (!email.includes('@')) {
    return new Response(JSON.stringify({ error: 'Invalid email format' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    // Send support email via Resend
    const result = await sendSupportEmail(email, subject, message);

    if (!result.success) {
      return new Response(
        JSON.stringify({ error: 'Failed to send email. Please try again.' }),
        {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }

    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (error) {
    console.error('Contact form error:', error);
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  }
});
```

### Order Confirmation in Order Processing (Edge Function)

**Location**: `supabase/functions/create-order/index.ts`

```typescript
import { sendOrderConfirmation } from '../utils/email';

// ... existing order creation logic ...

// Send order confirmation email
try {
  await sendOrderConfirmation(
    order.email,
    order.id,
    {
      items: order.items.map((item) => ({
        name: item.product_name,
        quantity: item.quantity,
        price: item.price,
      })),
      total: order.total_amount,
      deliveryAddress: `${order.address}, ${order.city}, ${order.postal_code}`,
    }
  );
  console.log(`Order confirmation email sent for order ${order.id}`);
} catch (emailError) {
  console.error(`Failed to send order confirmation email for order ${order.id}:`, emailError);
  // Don't fail the order if email fails
}
```

---

## Support Email Configuration

### Update Support Email Address

1. **Set in Supabase Secret**:
   ```bash
   supabase secrets set SUPPORT_EMAIL=nerveey.shop58@gmail.com
   ```

2. **Set in Frontend (.env.example)**:
   ```env
   VITE_SUPPORT_EMAIL=nerveey.shop58@gmail.com
   ```

3. **Contact Page**: Update `src/pages/contact.tsx` to use `SUPPORT_EMAIL`

### Email Templates

Resend supports email templates for consistent messaging. Set up templates for:

1. **Order Confirmation**
2. **Shipping Notification**
3. **Password Reset**
4. **Welcome Email**
5. **Newsletter** (with consent)

---

## Troubleshooting

### Domain Not Verifying

- Wait 30-60 minutes after adding DNS records
- Use `nslookup -type=TXT nerveey.shop` to verify records
- Check DNS provider for record status

### Emails Marked as Spam

- Verify all three records (SPF, DKIM, DMARC) are passing
- Check email content for spam triggers
- Monitor sender reputation in Resend dashboard

### API Key Errors

- Ensure API key starts with `re_`
- Verify secret is set in Supabase dashboard
- Check edge function has access to secrets

---

## Related Documentation

- `resend-dns-setup.md` - DNS setup overview
- `DKIM_RECORD.md` - DKIM configuration details
- `DMARC_RECORD.md` - DMARC configuration details  
- `DNS_PROVIDER_GUIDE.md` - DNS provider-specific instructions
- [Resend Documentation](https://resend.com/docs)