# Email Setup with Resend

This guide covers domain verification and DNS configuration for Resend email delivery.

## Overview

NERVE uses Resend for transactional emails (order confirmations, shipping notifications, support). To send emails from your custom domain (`nerveey.shop`), you must verify ownership by configuring three DNS records: SPF, DKIM, and DMARC.

**Benefits:**
- Professional sender address: `noreply@nerveey.shop`
- Improved email deliverability
- Protection against spoofing and phishing

## Required DNS Records

| Record Type | Name/Host | Purpose |
|-------------|-----------|---------|
| **TXT** | `@` | SPF authorization for Resend |
| **TXT** | `resend._domainkey` | DKIM email authenticity verification |
| **TXT** | `_dmarc` | DMARC authentication policy |

## Quick Start

### 1. Add Domain in Resend Dashboard

1. Go to [Resend Domains](https://resend.com/domains)
2. Click **Add Domain**
3. Enter `nerveey.shop` and click **Verify Domain**
4. Copy the three DNS records shown

### 2. Add DNS Records to Your Provider

| Record | Name | Value |
|--------|------|-------|
| SPF | `@` | `v=spf1 include:_spf.resend.com ~all` |
| DKIM | `resend._domainkey` | `v=DKIM1; k=rsa; p=<key>` (from Resend) |
| DMARC | `_dmarc` | `v=DMARC1; p=quarantine; rua=mailto:dmarc@nerveey.shop` |

**Note:** Replace `<key>` with the DKIM public key displayed in the Resend dashboard after adding your domain.

### 3. Verify DNS Records

Wait 5-10 minutes for propagation, then verify:

```bash
nslookup -type=TXT nerveey.shop
nslookup -type=TXT resend._domainkey.nerveey.shop
nslookup -type=TXT _dmarc.nerveey.shop
```

Or use an online DNS checker like [DNS Checker](https://dnschecker.org/).

### 4. Complete Verification in Resend

Return to the Resend dashboard and click **Verify Now**. Full verification may take up to 60 minutes.

## Testing Email Delivery

After domain verification completes, send a test email:

```bash
curl https://api.resend.com/emails \
  -X POST \
  -u "re_YOUR_API_KEY:" \
  -H "Content-Type: application/json" \
  -d '{
    "from": "NERVE <noreply@nerveey.shop>",
    "to": ["your-test-email@gmail.com"],
    "subject": "Domain Verification Test",
    "html": "<h1>Test Email</h1><p>This confirms Resend and DNS are working.</p>"
  }'
```

Verify authentication headers in Gmail by clicking **Show original** and checking for:

```
Authentication-Results: dkim=pass header.d=nerveey.shop
Authentication-Results: spf=pass
Authentication-Results: dmarc=pass
```

## Troubleshooting

| Issue | Solution |
|-------|----------|
| DNS records not propagating | Wait 10-30 minutes; use `nslookup` or DNS Checker to verify locally |
| Verification fails in Resend | Confirm DKIM key matches exactly (no extra spaces); check record names |
| Multiple SPF records exist | Delete all existing SPF records; keep only Resend's record |
| Emails marked as spam | Verify all three records pass; check email content for spam triggers |

## Related Documentation

- [DNS Setup Details](./resend-dns-setup.md) - Step-by-step DNS configuration
- [Resend Configuration](./RESEND_CONFIGURATION.md) - API setup and code examples
- [Resend Docs](https://resend.com/docs) - Official documentation

## Next Steps

After DNS verification:

1. Set Resend API key as Supabase secret: `supabase secrets set RESEND_API_KEY=re_XXXXX`
2. Configure sender email: `supabase secrets set RESEND_FROM_EMAIL=noreply@nerveey.shop`
3. Update support email to: `nerveey.shop58@gmail.com`
4. Set up email templates for order confirmations and support
