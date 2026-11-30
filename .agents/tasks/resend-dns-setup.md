# Resend Email Domain Verification - DNS Setup Guide

## Executive Summary

To verify your domain (`nerveey.shop`) with Resend for production email sending, you need to configure three DNS TXT records: SPF, DKIM, and DMARC. These records establish email authentication and improve deliverability while preventing spoofing.

**Time Required**: 15-30 minutes (plus DNS propagation time)
**Difficulty**: Easy
**Status**: Ready for implementation

Once configured, Resend will be able to send order confirmations, shipping notifications, and support emails from your custom domain.

---

## Quick Reference Table

| Record Type | Name/Host | Value | Purpose |
|-------------|-----------|-------|---------|
| **SPF** | `@` | `v=spf1 include:_spf.resend.com ~all` | Authorizes Resend to send email |
| **DKIM** | `resend._domainkey` | `v=DKIM1; k=rsa; p=<key>` | Verifies email authenticity (get key from Resend) |
| **DMARC** | `_dmarc` | `v=DMARC1; p=quarantine; rua=mailto:dmarc@nerveey.shop` | Defines authentication failure policy |

**Note**: Replace `<key>` in DKIM with the actual public key provided by Resend after adding your domain in the dashboard.

---

## Step-by-Step Setup Guide

### Step 1: Add Domain in Resend Dashboard

1. Log in to your [Resend dashboard](https://resend.com/domains)
2. Click **Add Domain**
3. Enter `nerveey.shop`
4. Click **Verify Domain**

Resend will display the required DNS records. Note the DKIM public key shown (you'll need it for Step 3).

### Step 2: Configure SPF Record

Add a TXT record with:
- **Name**: `@` (or leave blank, depending on your DNS provider)
- **Type**: TXT
- **Value**: `v=spf1 include:_spf.resend.com ~all`

This tells receiving servers that Resend is authorized to send email from your domain.

### Step 3: Configure DKIM Record

Add a TXT record with:
- **Name**: `resend._domainkey`
- **Type**: TXT
- **Value**: `v=DKIM1; k=rsa; p=<your-public-key>` (replace with Resend's key)

This allows receiving servers to verify email authenticity using cryptographic signing.

### Step 4: Configure DMARC Record

Add a TXT record with:
- **Name**: `_dmarc`
- **Type**: TXT
- **Value**: `v=DMARC1; p=quarantine; rua=mailto:dmarc@nerveey.shop`

This defines what receiving servers should do with emails that fail authentication and where to send reports.

### Step 5: Verify DNS Records

After adding the records, wait 5-10 minutes for propagation, then verify:

```powershell
# Check all three records
nslookup -type=TXT nerveey.shop
nslookup -type=TXT resend._domainkey.nerveey.shop
nslookup -type=TXT _dmarc.nerveey.shop
```

Or use online tools:
- [DNS Checker](https://dnschecker.org/)
- [MXToolbox](https://mxtoolbox.com/)

### Step 6: Verify in Resend Dashboard

1. Return to [Resend Domains](https://resend.com/domains)
2. Click **Verify Domain** next to your domain
3. Wait up to 60 minutes for automatic verification
4. All three records should show green checkmarks

---

## Related Documentation

- [SPF Record Configuration](https://resend.com/docs/guides/spf-configuration)
- [DKIM Record Configuration](https://resend.com/docs/guides/dkim-configuration)
- [DMARC Record Configuration](https://resend.com/docs/guides/dmarc-configuration)
- [DNS Provider Guides](https://resend.com/docs/guides/dns-providers)

For detailed instructions specific to your DNS provider, see `DNS_PROVIDER_GUIDE.md` in this directory.

---

## Verification Checklist

Complete these steps to ensure proper configuration:

- [ ] SPF record added to DNS: `v=spf1 include:_spf.resend.com ~all`
- [ ] DKIM record added with correct public key from Resend
- [ ] DMARC record added: `v=DMARC1; p=quarantine; rua=mailto:dmarc@nerveey.shop`
- [ ] All DNS records show via online DNS checker
- [ ] Resend dashboard shows all records as "Verified"
- [ ] Test email sent and received with proper authentication headers
- [ ] Email headers show SPF, DKIM, and DMARC all passing
- [ ] No conflicting SPF records exist (delete any existing ones)

---

## Resend Dashboard Configuration Steps

### Adding Your Domain

1. Navigate to [Resend Domains](https://resend.com/domains)
2. Click **Add Domain** button
3. Enter your domain: `nerveey.shop`
4. Click **Verify Domain**

### Verifying Records

1. Resend automatically checks for the three required records
2. Wait for verification status to update (up to 60 minutes)
3. Click **Verify Now** to manually trigger re-verification
4. All records should show green checkmarks when verified

### Managing Your Domain

- **View DNS Records**: Click the domain name to see exact record values
- **Manual Verification**: Click "Verify Now" if records are added after initial check
- **Contact Support**: Use Resend's help center for verification issues
- **Remove Domain**: Click "Remove Domain" if configuration needs to restart

### Setting Up Email Sending

After domain verification completes:

1. Go to [Resend Emails](https://resend.com/emails)
2. Click **Compose Email** or use the API
3. Use `from: noreply@nerveey.shop` or any subdomain
4. Send test emails to verify authentication headers

---

## Setup Checklist

Complete these items to finalize domain configuration:

- [ ] Access Resend dashboard and add `nerveey.shop` domain
- [ ] Copy the DKIM public key from Resend dashboard
- [ ] Add SPF TXT record to DNS provider
- [ ] Add DKIM TXT record to DNS provider
- [ ] Add DMARC TXT record to DNS provider
- [ ] Wait for DNS propagation (5-30 minutes)
- [ ] Verify records with `nslookup` or online tools
- [ ] Return to Resend dashboard and verify domain
- [ ] Send test email and check authentication headers
- [ ] Update any existing DNS records (remove conflicting SPF/DKIM)
- [ ] Monitor DMARC reports at `dmarc@nerveey.shop`
- [ ] Configure email templates in Resend for order confirmations
- [ ] Set up support email routing to `nerveey.shop58@gmail.com`

### Post-Configuration Tasks

After DNS is verified and emails are sending:

- [ ] Update email templates with order confirmation content
- [ ] Test email delivery to multiple providers (Gmail, Outlook, Yahoo)
- [ ] Monitor bounce rates and spam complaints
- [ ] Review DMARC aggregate reports weekly
- [ ] Document email sending volume for capacity planning
- [ ] Set up alerting for authentication failures

---

## Troubleshooting

### DNS Records Not Propagating

- Wait 10-30 minutes (DNS propagation can take up to 48 hours)
- Check DNS provider dashboard for record status
- Use `nslookup -type=TXT nerveey.shop` to verify locally

### Verification Fails in Resend

- Confirm DKIM public key matches exactly (no extra spaces)
- Verify record names: `@`, `resend._domainkey`, `_dmarc`
- Check for typos in record values

### Multiple SPF Records

- Delete all existing SPF records
- Keep only: `v=spf1 include:_spf.resend.com ~all`
- Combine with other services if needed: `v=spf1 include:_spf.resend.com include:_spf.google.com ~all`

### Email Still Marked as Spam

- Verify all three records (SPF, DKIM, DMARC) are passing
- Check email content for spam triggers
- Monitor sender reputation
- Review DMARC reports for authentication failures

---

## Summary

Configure these three DNS records for Resend:

| Record | Name | Value |
|--------|------|-------|
| SPF | `@` | `v=spf1 include:_spf.resend.com ~all` |
| DKIM | `resend._domainkey` | `v=DKIM1; k=rsa; p=<key>` (from Resend) |
| DMARC | `_dmarc` | `v=DMARC1; p=quarantine; rua=mailto:dmarc@nerveey.shop` |

Once configured and verified, Resend will be able to send production emails from your custom domain.
