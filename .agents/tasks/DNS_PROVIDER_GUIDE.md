# DNS Provider Guide for Resend Email Domain Verification

This comprehensive guide covers DNS configuration for Resend email domain verification across all major DNS providers.

## Overview

Resend requires three DNS records for proper email authentication and deliverability:

| Record | Type | Name/Host | Purpose |
|--------|------|-----------|---------|
| **SPF** | TXT | `@` | Authorizes Resend servers to send email |
| **DKIM** | TXT | `resend._domainkey` | Verifies email authenticity and integrity |
| **DMARC** | TXT | `_dmarc` | Defines policy for authentication failures |

---

## Before You Begin

1. **Access Resend Dashboard**: Log in to [Resend Domains](https://resend.com/domains)
2. **Add Your Domain**: Click "Add Domain" and enter `nerveey.shop`
3. **Get Your Records**: Resend will display the required DNS records
4. **Note the DKIM Key**: Copy the exact DKIM public key Resend provides

---

## Step-by-Step Instructions by Provider

### Cloudflare

#### SPF Record Configuration

1. Log in to Cloudflare Dashboard
2. Select your domain (nerveey.shop)
3. Go to **DNS** tab
4. Click **Add record**
5. Configure:
   - **Type**: TXT
   - **Name**: `@`
   - **Content**: `v=spf1 include:_spf.resend.com ~all`
   - **Proxy status**: Proxied (optional for TXT records)
   - **TTL**: Auto
6. Click **Save**

#### DKIM Record Configuration

1. In the DNS tab, click **Add record**
2. Configure:
   - **Type**: TXT
   - **Name**: `resend._domainkey`
   - **Content**: `v=DKIM1; k=rsa; p=<your-public-key-from-Resend>`
   - **TTL**: Auto
3. Click **Save**

#### DMARC Record Configuration

1. Click **Add record**
2. Configure:
   - **Type**: TXT
   - **Name**: `_dmarc`
   - **Content**: `v=DMARC1; p=quarantine; rua=mailto:dmarc@nerveey.shop`
   - **TTL**: Auto
3. Click **Save**

#### Cloudflare Screenshot Guidance

- **DNS Records Page**: Shows all your DNS records with status indicators
- **Add Record Modal**: Look for the "Add record" button at the top right
- **Record Details**: Note that Cloudflare shows the full record name (e.g., `nerveey.shop`)

---

### GoDaddy

#### SPF Record Configuration

1. Log in to GoDaddy account
2. Go to **My Products** > **Domains**
3. Click **Manage** next to nerveey.shop
4. Go to **DNS** section
5. Click **Add** > **TXT**
6. Configure:
   - **Host**: `@`
   - **TXT Value**: `v=spf1 include:_spf.resend.com ~all`
   - **TTL**: 600 (10 minutes) recommended
7. Click **Save**

#### DKIM Record Configuration

1. Click **Add** > **TXT**
2. Configure:
   - **Host**: `resend._domainkey`
   - **TXT Value**: `v=DKIM1; k=rsa; p=<your-public-key-from-Resend>`
   - **TTL**: 600
3. Click **Save**

#### DMARC Record Configuration

1. Click **Add** > **TXT**
2. Configure:
   - **Host**: `_dmarc`
   - **TXT Value**: `v=DMARC1; p=quarantine; rua=mailto:dmarc@nerveey.shop`
   - **TTL**: 600
3. Click **Save**

#### GoDaddy Screenshot Guidance

- **DNS Management**: The main DNS page shows current records with a "Manage" button
- **Record Builder**: When adding a record, GoDaddy provides a form with Host, TTL, and TXT Value fields
- **Record List**: After saving, records appear in a table with status

---

### Namecheap

#### SPF Record Configuration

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

#### DKIM Record Configuration

1. Click **Add New Record**
2. Configure:
   - **Host**: `resend._domainkey`
   - **TTL**: 600
   - **Record Type**: TXT
   - **Value**: `v=DKIM1; k=rsa; p=<your-public-key-from-Resend>`
3. Click **Save Changes**

#### DMARC Record Configuration

1. Click **Add New Record**
2. Configure:
   - **Host**: `_dmarc`
   - **TTL**: 600
   - **Record Type**: TXT
   - **Value**: `v=DMARC1; p=quarantine; rua=mailto:dmarc@nerveey.shop`
3. Click **Save Changes**

#### Namecheap Screenshot Guidance

- **Advanced DNS Tab**: Located on the domain management page
- **Record Table**: Shows all DNS records with Host, Type, TTL, and Value columns
- **Add Button**: Top-left corner of the DNS settings

---

### Google Domains

#### SPF Record Configuration

1. Log in to Google Domains
2. Click **DNS** for nerveey.shop
3. Under **Custom records**, click **Add custom record**
4. Configure:
   - **Type**: TXT
   - **Name**: `@`
   - **Data**: `v=spf1 include:_spf.resend.com ~all`
   - **TTL**: 1 hour
5. Click **Add**

#### DKIM Record Configuration

1. Click **Add custom record**
2. Configure:
   - **Type**: TXT
   - **Name**: `resend._domainkey`
   - **Data**: `v=DKIM1; k=rsa; p=<your-public-key-from-Resend>`
   - **TTL**: 1 hour
3. Click **Add**

#### DMARC Record Configuration

1. Click **Add custom record**
2. Configure:
   - **Type**: TXT
   - **Name**: `_dmarc`
   - **Data**: `v=DMARC1; p=quarantine; rua=mailto:dmarc@nerveey.shop`
   - **TTL**: 1 hour
3. Click **Add**

#### Google Domains Screenshot Guidance

- **DNS Page**: Shows a clean interface with "Custom records" section
- **Add Record Form**: Each field is clearly labeled (Type, Name, Data, TTL)
- **Record Display**: Records appear as a list with all fields visible

---

### AWS Route 53

#### SPF Record Configuration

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

#### DKIM Record Configuration

1. Click **Create Record**
2. Configure:
   - **Record name**: `resend._domainkey`
   - **Record type**: TXT
   - **Value**: `"v=DKIM1; k=rsa; p=<your-public-key-from-Resend>"` (quotes required)
   - **TTL**: 300 seconds
3. Click **Next** > **Create records**

#### DMARC Record Configuration

1. Click **Create Record**
2. Configure:
   - **Record name**: `_dmarc`
   - **Record type**: TXT
   - **Value**: `"v=DMARC1; p=quarantine; rua=mailto:dmarc@nerveey.shop"` (quotes required)
   - **TTL**: 300 seconds
3. Click **Next** > **Create records**

#### AWS Route 53 Screenshot Guidance

- **Hosted Zones**: Shows all your domains in Route 53
- **Create Record Wizard**: Multi-step process with clear validation
- **Value Format**: Note the requirement for quotes around TXT values

---

### Azure DNS

#### SPF Record Configuration

1. Log in to Azure Portal
2. Search for and select **DNS zones**
3. Click on your domain (nerveey.shop)
4. Click **+ Record set**
5. Configure:
   - **Name**: `@`
   - **Type**: TXT
   - **TTL**: 3600
   - **Records**: `v=spf1 include:_spf.resend.com ~all`
6. Click **OK**

#### DKIM Record Configuration

1. Click **+ Record set**
2. Configure:
   - **Name**: `resend._domainkey`
   - **Type**: TXT
   - **TTL**: 3600
   - **Records**: `v=DKIM1; k=rsa; p=<your-public-key-from-Resend>`
3. Click **OK**

#### DMARC Record Configuration

1. Click **+ Record set**
2. Configure:
   - **Name**: `_dmarc`
   - **Type**: TXT
   - **TTL**: 3600
   - **Records**: `v=DMARC1; p=quarantine; rua=mailto:dmarc@nerveey.shop`
3. Click **OK**

#### Azure DNS Screenshot Guidance

- **DNS Zone Page**: Shows your domain with "Record sets" section
- **Add Record Set**: Modal with Name, Type, TTL, and Records fields
- **Multi-value Support**: Note that Azure requires separate entries for multi-part TXT records

---

## Common Issues and Fixes

### Issue 1: DNS Record Not Propagating

**Symptoms**: Record shows in provider dashboard but external queries fail

**Solutions**:
- Wait 10-30 minutes for propagation (can take up to 48 hours)
- Check with `nslookup -type=TXT nerveey.shop` or online DNS checkers
- Verify no typos in the record values
- Confirm your DNS delegation is correct (NS records point to your provider)

### Issue 2: Multiple SPF Records

**Symptoms**: Email delivery issues or SPF validation failures

**Solutions**:
- Delete all existing SPF records
- Keep only the Resend SPF record: `v=spf1 include:_spf.resend.com ~all`
- If using other email services, combine them: `v=spf1 include:_spf.resend.com include:_spf.google.com ~all`

### Issue 3: DKIM Verification Fails

**Symptoms**: Resend shows "Unverified" for DKIM even after adding record

**Solutions**:
- Verify the exact public key from Resend matches your DNS record
- Ensure no extra spaces or line breaks in the value
- Check that the record name is `resend._domainkey` (not `resend._domainkey.nerveey.shop`)
- Wait 5-10 minutes for propagation before re-verifying

### Issue 4: DMARC Policy Too Strict

**Symptoms**: Legitimate emails being marked as spam

**Solutions**:
- Change DMARC policy from `reject` to `quarantine` or `none`
- Review aggregate reports to identify legitimate senders
- Gradually tighten policy after confirming everything works

### Issue 5: Record Format Errors

**Symptoms**: DNS validation fails or records appear malformed

**Solutions**:
- Ensure quotes are used around values in providers that require them (AWS Route 53)
- Remove any extra spaces or special characters
- Use the exact format provided in the Resend dashboard
- Check for missing `v=spf1` at the start of SPF records

---

## Troubleshooting Tips

### Verification Tools

1. **DNS Propagation Checkers**:
   - https://dnschecker.org/
   - https://mxtoolbox.com/
   - https://dig.webmachine.io/

2. **Email Authentication Validators**:
   - **SPF**: https://mxtoolbox.com/spf.aspx
   - **DKIM**: https://dkimvalidator.com/
   - **DMARC**: https://dmarcian.com/dmarc-inspector/

3. **Resend Domain Verification**:
   - Go to [Resend Domains](https://resend.com/domains)
   - Select your domain
   - Click "Verify Domain" to trigger re-verification

### Command-Line Verification

```powershell
# Check SPF record
nslookup -type=TXT nerveey.shop

# Check DKIM record
nslookup -type=TXT resend._domainkey.nerveey.shop

# Check DMARC record
nslookup -type=TXT _dmarc.nerveey.shop

# Linux/macOS alternative
dig TXT nerveey.shop
dig TXT resend._domainkey.nerveey.shop
dig TXT _dmarc.nerveey.shop
```

### Resend Dashboard Verification

1. Go to **Domains** in Resend dashboard
2. Find your domain
3. Check each record type shows as "Verified"
4. Wait up to 60 minutes for automatic verification after DNS changes
5. Click "Verify Now" to force re-verification

---

## Final Verification Checklist

- [ ] **SPF Record**: Added and verified in Resend dashboard
- [ ] **DKIM Record**: Added with correct public key from Resend
- [ ] **DMARC Record**: Added with appropriate policy
- [ ] **DNS Propagation**: All records visible via online checkers
- [ ] **Resend Verification**: All three records show "Verified" status
- [ ] **Test Email**: Sent and received with proper authentication headers
- [ ] **Email Headers**: SPF, DKIM, and DMARC all show "pass" status

---

## Next Steps After DNS Configuration

1. **Send Test Emails**: Use Resend API or UI to send test emails
2. **Verify Authentication Headers**: Check that SPF, DKIM, and DMARC all pass
3. **Monitor Deliverability**: Track open rates, spam complaints, and bounce rates
4. **Set Up DMARC Reports**: Consider using a service like Postmark DMARC Digests for report analysis
5. **Document Records**: Save your DNS records in a secure location for future reference

---

## Getting Help

If issues persist:
- Check Resend's [Domain Verification Guide](https://resend.com/docs/guides/domain-verification)
- Review Resend's [Email Deliverability Documentation](https://resend.com/docs/guides/email-deliverability)
- Contact Resend support with your domain name and issue description
- Provide DNS provider screenshots and verification tool results
