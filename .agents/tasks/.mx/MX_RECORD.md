# MX Record Configuration for Resend Email Domain Verification

## Purpose of MX Records

MX (Mail eXchanger) records are DNS entries that specify which mail servers are responsible for receiving email on behalf of a domain. They tell the internet: "If someone sends email to @yourdomain.com, deliver it to these servers."

## Purpose of MX Records for Email Delivery

MX records are essential for proper email delivery. Without correctly configured MX records:

- Emails sent to your domain may not be delivered
- Email delivery may be delayed or lost
- Email authentication protocols (SPF, DKIM, DMARC) may not work properly
- Your domain may appear unprofessional or suspicious to email providers

For Resend email domain verification, while Resend primarily handles outbound email, MX records are still required by Resend to verify domain ownership and ensure proper email handling.

## Resend MX Record Configuration

### Required MX Record

Resend requires the following MX records for domain verification:

| Field | Value |
|-------|-------|
| **Type** | MX |
| **Name / Host** | @ |
| **Priority** | 10 |
| **Mail Server** | `mxa.resend.com` |
| **TTL** | 300 (5 minutes) or default |

### Backup MX Record (Recommended)

For redundancy, add a secondary MX record:

| Field | Value |
|-------|-------|
| **Type** | MX |
| **Name / Host** | @ |
| **Priority** | 20 |
| **Mail Server** | `mxb.resend.com` |
| **TTL** | 300 (5 minutes) or default |

### Complete Resend MX Configuration

| Priority | Mail Server | Purpose |
|----------|-------------|---------|
| 10 | `mxa.resend.com` | Primary MX record for email delivery |
| 20 | `mxb.resend.com` | Secondary MX record for redundancy |

**Note**: Lower priority numbers indicate higher priority. Email servers will try the lowest priority first.

## Instructions for Setting Up MX Records with Resend

### Step 1: Add Domain to Resend

1. Log in to your [Resend dashboard](https://resend.com/domains)
2. Click **Add Domain**
3. Enter your domain name (e.g., `nerveey.shop`)
4. Click **Verify Domain**

### Step 2: View Required Records

After adding your domain, Resend will display all required DNS records:

- **MX records** (what this guide covers)
- **SPF record** (TXT record)
- **DKIM record** (TXT record)
- **DMARC record** (TXT record)

### Step 3: Add MX Records to Your DNS Provider

Follow the instructions below for your specific DNS provider.

### Step 4: Wait for Verification

After adding MX records, wait 5-10 minutes for DNS propagation. Resend will automatically verify the records.

### Step 5: Complete Verification

Return to the Resend dashboard and verify your domain shows as "Verified".

## Instructions for Common DNS Providers

### Cloudflare

1. Log in to your Cloudflare dashboard
2. Select your domain (nerveey.shop)
3. Go to **DNS** tab
4. Click **Add record**
5. Configure the primary MX record:
   - **Type**: MX
   - **Name**: `@`
   - **Content**: `mxa.resend.com`
   - **Priority**: `10`
   - **TTL**: Auto
6. Click **Save**
7. Repeat for the secondary MX record:
   - **Type**: MX
   - **Name**: `@`
   - **Content**: `mxb.resend.com`
   - **Priority**: `20`
   - **TTL**: Auto
8. Click **Save**

### GoDaddy

1. Log in to your GoDaddy account
2. Go to **My Products** > **Domains**
3. Click **Manage** next to nerveey.shop
4. Go to **DNS** section
5. Click **Add** > **MX**
6. Configure the primary MX record:
   - **Host**: `@`
   - **Points to**: `mxa.resend.com`
   - **Priority**: `10`
   - **TTL**: 600 (10 minutes) recommended
7. Click **Save**
8. Repeat for the secondary MX record:
   - **Host**: `@`
   - **Points to**: `mxb.resend.com`
   - **Priority**: `20`
   - **TTL**: 600
9. Click **Save**

### Namecheap

1. Log in to Namecheap
2. Go to **Domain List** > **Manage** next to nerveey.shop
3. Click **Advanced DNS** tab
4. Click **Add New Record**
5. Configure the primary MX record:
   - **Host**: `@`
   - **TTL**: 600
   - **Record Type**: MX
   - **Value**: `10 mxa.resend.com`
   - **Priority**: `10`
6. Click **Save Changes**
7. Repeat for the secondary MX record:
   - **Host**: `@`
   - **TTL**: 600
   - **Record Type**: MX
   - **Value**: `20 mxb.resend.com`
   - **Priority**: `20`
8. Click **Save Changes**

### Google Domains

1. Log in to Google Domains
2. Click **DNS** for nerveey.shop
3. Under **Custom records**, click **Add custom record**
4. Configure the primary MX record:
   - **Type**: MX
   - **Name**: `@`
   - **Data**: `10 mxa.resend.com`
   - **TTL**: 1 hour
5. Click **Add**
6. Repeat for the secondary MX record:
   - **Type**: MX
   - **Name**: `@`
   - **Data**: `20 mxb.resend.com`
   - **TTL**: 1 hour
7. Click **Add**

### AWS Route 53

1. Log in to AWS Console
2. Go to **Route 53** > **Hosted Zones**
3. Select nerveey.shop hosted zone
4. Click **Create Record**
5. Choose **Simple routing** and click **Next**
6. Configure the primary MX record:
   - **Record name**: `@`
   - **Record type**: MX
   - **Value**: 
     - `10 mxa.resend.com`
     - `20 mxb.resend.com`
   - **TTL**: 300 seconds
7. Click **Next** > **Create records**

**Note for Route 53**: When entering multiple MX values, separate them with new lines. Route 53 will handle the priority ordering automatically.

### Zoho DNS

1. Log in to Zoho Domains
2. Go to **DNS** > **Custom Records**
3. Click **Add Record**
4. Configure the primary MX record:
   - **Type**: MX
   - **Name**: `@`
   - **Value**: `mxa.resend.com`
   - **Priority**: `10`
   - **TTL**: 600
5. Click **Submit**
6. Repeat for the secondary MX record:
   - **Type**: MX
   - **Name**: `@`
   - **Value**: `mxb.resend.com`
   - **Priority**: `20`
   - **TTL**: 600
7. Click **Submit**

### CloudFlare DNS (Alternative Format)

If Cloudflare doesn't accept the MX record in the standard format, try:

**Primary MX**:
- **Type**: MX
- **Name**: `@`
- **Content**: `mxa.resend.com`
- **Priority**: `10`
- **TTL**: Auto

**Secondary MX**:
- **Type**: MX
- **Name**: `@`
- **Content**: `mxb.resend.com`
- **Priority**: `20`
- **TTL**: Auto

## Verification Steps

### 1. Wait for DNS Propagation

MX records can take up to 48 hours to fully propagate, though typically 5-30 minutes.

### 2. Verify MX Record Resolution

Use PowerShell to verify the record is resolving:

```powershell
# Run the verification script
.\verify-mx.ps1 -Domain nerveey.shop
```

Or manually:

```powershell
# Query the MX record
nslookup -type=MX nerveey.shop
# or
Resolve-DnsQuery -Name nerveey.shop -Type MX
```

Expected output should include:
```
nerveey.shop    IN  MX
    preference = 10
    exchange = mxa.resend.com
nerveey.shop    IN  MX
    preference = 20
    exchange = mxb.resend.com
```

### 3. Test MX Record with Online Tools

Use these online validators to check MX record configuration:

- **MXToolbox**: https://mxtoolbox.com/SuperTool.aspx
- **DNS Checker**: https://dnschecker.org/mx-dns-lookup.php
- **ViewDNS**: https://viewdns.info/mxlookup/

### 4. Verify in Resend Dashboard

1. Go to [Resend Domains](https://resend.com/domains)
2. Find your domain (nerveey.shop)
3. Check that the status changes from "Unverified" to "Verified"
4. Wait up to 60 minutes for automatic verification

### 5. Test Email Reception

Send a test email to an address on your domain (e.g., `test@nerveey.shop`) and verify:
- Email is accepted by the MX servers
- No delivery errors occur
- Email is properly handled

### 6. Check MX Record Order

Verify MX records are in correct priority order:

```powershell
# Get all MX records for the domain
$mxRecords = Resolve-DnsQuery -Name nerveey.shop -Type MX
$mxRecords | Select-Object Exchange, Preference | Sort-Object Preference
```

### 7. Verify No Conflicting MX Records

Ensure there are no conflicting MX records from other services. Only Resend's MX records should be present unless you're using another email service in addition to Resend.

---

## Troubleshooting

### Common Issues

| Issue | Solution |
|-------|----------|
| Record not showing | Wait for propagation (check with nslookup) |
| Wrong priority values | Ensure priority 10 comes before priority 20 |
| Multiple MX records | Remove conflicting MX records from other services |
| DNS propagation delay | Wait up to 48 hours or flush DNS cache |

### Verify Record Format

MX records must follow this format:
- **Priority**: Numeric value (lower = higher priority)
- **Mail Server**: Valid domain name (mxa.resend.com, mxb.resend.com)

Common mistakes:
- Missing priority value
- Wrong mail server domain
- Including `@` symbol in the mail server field
- Using IP addresses instead of domain names

### Check for Existing MX Records

Before adding new MX records, check for existing ones:

```powershell
# Check existing MX records
nslookup -type=MX nerveey.shop
```

If you see MX records pointing to other mail servers, you may need to remove them or add Resend's records alongside them.

### Resend Verification Fails

If Resend fails to verify your domain despite correct MX records:

1. Wait 30 minutes for DNS propagation
2. Double-check all DNS records (MX, SPF, DKIM, DMARC)
3. Verify record values exactly match Resend's requirements
4. Check for typos or extra spaces in DNS settings
5. Contact Resend support with your DNS configuration details

### DNS Provider-Specific Issues

**Cloudflare**: Ensure MX records are not proxied (orange cloud should be gray)

**Route 53**: When entering multiple MX values, ensure each is on a separate line

**GoDaddy**: Make sure "Points to" contains only the mail server domain, not the priority

---

## Complete Email Authentication Setup

For complete email authentication with Resend, configure all four DNS records:

1. **MX Records** (this document): `mxa.resend.com`, `mxb.resend.com`
2. **SPF Record**: `v=spf1 include:_spf.resend.com ~all`
3. **DKIM Record**: Provided by Resend after domain setup
4. **DMARC Record**: `v=DMARC1; p=quarantine; rua=mailto:dmarc@nerveey.shop`

See the Resend documentation for complete setup instructions.