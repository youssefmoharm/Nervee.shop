# SPF Record Configuration for Resend Email Domain Verification

## Purpose of SPF Record

SPF (Sender Policy Framework) is an email authentication protocol that helps prevent spammers from sending unauthorized emails using your domain. When you configure SPF for your domain, you're telling the world which mail servers are allowed to send emails on behalf of your domain.

For Resend email delivery, adding an SPF record allows Resend's servers to send transactional emails (order confirmations, shipping notifications, etc.) from your domain (e.g., `notifications@nerveey.shop`) while passing email authentication checks.

Without SPF, your emails may:
- Be marked as spam or junk
- Be rejected by recipient servers
- Have reduced deliverability

## Exact DNS Record Needed

| Field | Value |
|-------|-------|
| **Type** | TXT |
| **Name / Host** | @ |
| **Value / Data** | `v=spf1 include:_spf.resend.com ~all` |
| **TTL** | 300 (5 minutes) or default |

### Record Explanation

- `v=spf1` - SPF version identifier
- `include:_spf.resend.com` - Includes Resend's SPF record, allowing their servers to send email
- `~all` - Soft fail: if a server isn't listed, mark as suspicious but still accept (use `-all` for strict rejection)

## Instructions for Common DNS Providers

### Cloudflare

1. Log in to your Cloudflare dashboard
2. Select your domain (nerveey.shop)
3. Go to **DNS** tab
4. Click **Add record**
5. Configure:
   - **Type**: TXT
   - **Name**: `@`
   - **Content**: `v=spf1 include:_spf.resend.com ~all`
   - **Proxy status**: Proxied (orange cloud) - optional for TXT records
   - **TTL**: Auto
6. Click **Save**

### GoDaddy

1. Log in to your GoDaddy account
2. Go to **My Products** > **Domains**
3. Click **Manage** next to nerveey.shop
4. Go to **DNS** section
5. Click **Add** > **TXT**
6. Configure:
   - **Host**: `@`
   - **TXT Value**: `v=spf1 include:_spf.resend.com ~all`
   - **TTL**: 600 (10 minutes) recommended
7. Click **Save**

### Namecheap

1. Log in to Namecheap
2. Go to **Domain List** > **Manage** next to nerveey.shop
3. Click **Advanced DNS** tab
4. Click **Add New Record**
5. Configure:
   - **Host**: `@`
   - **TTL**: 600
   - **Record Type**: TXT
   - **Value**: `v=spf1 include:_spf.resend.com ~all`
6. Click **Save Changes**

### Google Domains

1. Log in to Google Domains
2. Click **DNS** for nerveey.shop
3. Under **Custom records**, click **Add custom record**
4. Configure:
   - **Type**: TXT
   - **Name**: `@`
   - **Data**: `v=spf1 include:_spf.resend.com ~all`
   - **TTL**: 1 hour
5. Click **Add**

### AWS Route 53

1. Log in to AWS Console
2. Go to **Route 53** > **Hosted Zones**
3. Select nerveey.shop hosted zone
4. Click **Create Record**
5. Choose **Simple routing** and click **Next**
6. Configure:
   - **Record name**: `@`
   - **Record type**: TXT
   - **Value**: `"v=spf1 include:_spf.resend.com ~all"` (quotes required)
   - **TTL**: 300 seconds
7. Click **Next** > **Create records**

### Zoho DNS

1. Log in to Zoho Domains
2. Go to **DNS** > **Custom Records**
3. Click **Add Record**
4. Configure:
   - **Type**: TXT
   - **Name**: `@`
   - **Value**: `v=spf1 include:_spf.resend.com ~all`
   - **TTL**: 600
5. Click **Submit**

## Verification Steps After Adding

### 1. Wait for DNS Propagation

SPF records can take up to 48 hours to fully propagate, though typically 5-30 minutes.

### 2. Test SPF Record Resolution

Use PowerShell to verify the record is resolving:

```powershell
# Run the verification script
.\verify-spf.ps1 -Domain nerveey.shop
```

Or manually:

```powershell
# Query the TXT record
nslookup -type=TXT nerveey.shop
# or
Resolve-DnsQuery -Name nerveey.shop -Type TXT
```

Expected output should include:
```
v=spf1 include:_spf.resend.com ~all
```

### 3. Check Email Headers

Send a test email through Resend and check the raw email headers. Look for:
```
Authentication-Results: spf=pass (sender IP: xx.xx.xx.xx)
```

### 4. Use Online Validators

- **MXToolbox**: https://mxtoolbox.com/spf.aspx
- **DNS Checker**: https://dnschecker.org/spf-dns-lookup.php
- **Mail-Tester**: https://www.mail-tester.com/

### 5. Verify in Resend Dashboard

1. Go to [Resend Domains](https://resend.com/domains)
2. Find your domain (nerveey.shop)
3. Check that the status changes from "Unverified" to "Verified"
4. Wait up to 60 minutes for automatic verification

### 6. Test Email Delivery

Send a test email using Resend API or UI and verify:
- Email arrives in inbox (not spam)
- Authentication headers show SPF pass
- No delivery warnings or errors

---

## Troubleshooting

### Common Issues

| Issue | Solution |
|-------|----------|
| Record not showing | Wait for propagation (check with nslookup) |
| SPF fail | Ensure exact record format, check for typos |
| Multiple SPF records | Delete existing SPF records and add only this one |
| Too many DNS lookups | Avoid nested includes; Resend's record has minimal lookups |

### Verify Record Format

The record must be exactly:
```
v=spf1 include:_spf.resend.com ~all
```

Common mistakes:
- Missing `v=spf1` at the start
- Extra spaces or quotes
- Wrong include domain (`_spf.google.com` instead of `_spf.resend.com`)
- Using `-all` instead of `~all` (may cause false failures)

### Multiple Email Services

If you use other email services (Google Workspace, Outlook, etc.), combine them:

```txt
v=spf1 include:_spf.google.com include:_spf.resend.com ~all
```

Or if using a third-party email marketing service:

```txt
v=spf1 include:_spf.resend.com include:servers.mailing-service.com ~all
```

---

## Next Steps

After SPF is configured, also set up:
- **DKIM** - Digital signature verification (Resend provides this separately)
- **DMARC** - Policy for handling authentication failures

See the Resend documentation for DKIM and DMARC configuration.