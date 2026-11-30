# DMARC Record Configuration for Resend

## Purpose of DMARC Record

DMARC (Domain-based Message Authentication, Reporting & Conformance) is an email authentication protocol that builds on SPF (Sender Policy Framework) and DKIM (DomainKeys Identified Mail). It provides:

- **Policy enforcement**: Tell receiving servers what to do with emails that fail SPF/DKIM checks
- **Reporting**: Receive forensic reports about email authentication results
- **Protection**: Prevent email spoofing and phishing attacks using your domain
- **Visibility**: Monitor who is sending emails on behalf of your domain

DMARC is the final piece of the email authentication triad (SPF, DKIM, DMARC) and is essential for production email delivery.

---

## Exact DNS Record Needed

Add the following TXT record to your DNS for DMARC:

| Field | Value |
|-------|-------|
| **Type** | TXT |
| **Name** | `_dmarc` |
| **Value** | `v=DMARC1; p=quarantine; rua=mailto:dmarc@nerveey.shop` |

**Important**: The Name field should be entered as `_dmarc` (with underscore prefix). Most DNS providers automatically append your domain name.

---

## Explanation of DMARC Policy Options

DMARC policies tell receiving servers what to do with emails that fail authentication. The policy is set with the `p=` parameter:

### `p=none`

- **Behavior**: No action taken on failing emails
- **Purpose**: Monitoring only - you receive reports but emails are still delivered
- **Use case**: Initial setup, testing, gathering data before enforcing policy
- **Risk**: Attackers can still spoof your domain

```
v=DMARC1; p=none; rua=mailto:dmarc@nerveey.shop
```

### `p=quarantine` (Recommended for Production)

- **Behavior**: Failing emails are marked as spam or quarantined
- **Purpose**: Protection with some leniency for false positives
- **Use case**: Production environments once you're confident in your setup
- **Risk**: Low - some legitimate emails might be incorrectly flagged

```
v=DMARC1; p=quarantine; rua=mailto:dmarc@nerveey.shop
```

### `p=reject`

- **Behavior**: Failing emails are rejected outright
- **Purpose**: Maximum protection - no spoofed emails get through
- **Use case**: When you have high confidence in your email sources
- **Risk**: Higher - any misconfiguration could block legitimate emails

```
v=DMARC1; p=reject; rua=mailto:dmarc@nerveey.shop
```

### Policy Progression

Recommended approach:
1. Start with `p=none` to gather reports
2. Analyze reports for 1-2 weeks
3. Move to `p=quarantine` for production
4. Consider `p=reject` after you're confident everything works

---

## Additional DMARC Parameters

### `rua=` (Aggregate Reporting)

Specifies where to send daily aggregate reports about email authentication:

```
rua=mailto:dmarc@nerveey.shop
```

You can specify multiple destinations:

```
rua=mailto:dmarc@nerveey.shop,mailto:reports@anotherdomain.com
```

### `ruf=` (Forensic Reporting)

Specifies where to send forensic reports about individual failing emails:

```
ruf=mailto:dmarc@nerveey.shop
```

### `rf=` (Report Format)

Specifies the report format (typically `afrf` for Authentication Failure Report Format):

```
rf=afrf
```

### `pct=` (Percentage)

Limits the percentage of emails the policy applies to (useful for gradual rollout):

```
pct=50
```

---

## Instructions for Common DNS Providers

### Cloudflare

1. Log in to Cloudflare Dashboard
2. Select your domain
3. Go to **DNS** > **Records**
4. Click **Add Record**
5. Enter:
   - Type: TXT
   - Name: `_dmarc`
   - Content: `v=DMARC1; p=quarantine; rua=mailto:dmarc@nerveey.shop`
   - TTL: Auto
6. Click **Save**

### GoDaddy

1. Log in to GoDaddy
2. Go to **My Products** > **Domains**
3. Click **Manage** next to your domain
4. Go to **DNS** tab
5. Click **Add** > **TXT**
6. Enter:
   - Host: `_dmarc`
   - TXT Value: `v=DMARC1; p=quarantine; rua=mailto:dmarc@nerveey.shop`
   - TTL: 600 (10 minutes)
7. Click **Save**

### Namecheap

1. Log in to Namecheap
2. Go to **Domain List** > **Manage**
3. Click **Advanced DNS** tab
4. Click **Add New Record**
5. Select **TXT Record**
6. Enter:
   - Host: `_dmarc`
   - Value: `v=DMARC1; p=quarantine; rua=mailto:dmarc@nerveey.shop`
   - TTL: 120
7. Click **Save**

### AWS Route 53

1. Log in to AWS Console
2. Go to **Route 53** > **Hosted Zones**
3. Click on your domain
4. Click **Create Record**
5. Enter:
   - Record name: `_dmarc`
   - Record type: TXT
   - Value: `v=DMARC1; p=quarantine; rua=mailto:dmarc@nerveey.shop` (wrap in quotes)
6. Click **Create**

### Google Domains

1. Log in to Google Domains
2. Click **Manage** for your domain
3. Go to **DNS** tab
4. Click **Add record**
5. Enter:
   - Type: TXT
   - Name: `_dmarc`
   - Data: `v=DMARC1; p=quarantine; rua=mailto:dmarc@nerveey.shop`
6. Click **Add**

---

## Verification Steps

### 1. Wait for DNS Propagation

After adding the DNS record, wait 5-10 minutes for propagation, though it can take up to 48 hours in rare cases.

### 2. Verify DNS Record

Use `nslookup` or `dig` to verify the record exists:

```powershell
# Windows (PowerShell)
nslookup -type=TXT _dmarc.nerveey.shop
```

```bash
# macOS/Linux
dig TXT _dmarc.nerveey.shop
```

### 3. Use Online DMARC Validators

Test your DMARC record with these tools:
- https://dmarcian.com/dmarc-inspector/
- https://mxtoolbox.com/dmarc.aspx
- https://dnschecker.org/dmarc-record-checker.php

### 4. Test Email Sending

Send a test email from your domain and check if it passes DMARC:

```bash
curl https://api.resend.com/emails \
  -X POST \
  -u "re_123456789:" \
  -H "Content-Type: application/json" \
  -d '{
    "from": "Your Name <noreply@nerveey.shop>",
    "to": ["test@gmail.com"],
    "subject": "DMARC Test",
    "html": "<p>This is a test email to verify DMARC configuration.</p>"
  }'
```

Then check the email headers in Gmail to see the DMARC result.

### 5. CheckDMARC Report Summary

After sending emails, you should start receiving DMARC reports at `dmarc@nerveey.shop`. These reports include:

- Volume of emails sent
- SPF and DKIM authentication results
- Failure reasons
- Source IP addresses

---

## DMARC Record Generator

Use this tool to build custom DMARC records: https://dmarcian.com/dmarc-record-generator/

Example advanced DMARC record:

```
v=DMARC1; p=quarantine; rua=mailto:dmarc@nerveey.shop; ruf=mailto:dmarc@nerveey.shop; rf=afrf; pct=100; adkim=s; aspf=s
```

Additional parameters explained:
- `adkim=s`: Strict DKIM alignment
- `aspf=s`: Strict SPF alignment

---

## Troubleshooting

### Record Not Showing Up

- Double-check the record name (should be `_dmarc`, not `dmarc`)
- Ensure quotes are around the value if required by your DNS provider
- Wait for DNS propagation (use https://dnschecker.org/)

### DMARC Validation Fails

- Check for typos in the record value
- Ensure no extra spaces or special characters
- Verify the format follows `v=DMARC1; p=policy; rua=mailto:...`
- Check that SPF and DKIM records are correctly configured first

### DMARC Reports Not Arriving

- Verify the email address `dmarc@nerveey.shop` exists and accepts emails
- Check spam/junk folders
- Ensure your email server accepts emails from external sources
- Wait at least 24 hours for the first report

---

## Related DNS Records

DMARC works with SPF and DKIM. Ensure all three are properly configured:

### SPF Record (Already configured for Resend)

```
v=spf1 include:sendgrid.net include:mail.resend.com ~all
```

### DKIM Record (Already configured)

```
resend._domainkey.nerveey.shop. 300 IN TXT "v=DKIM1; k=rsa; p=<your-public-key>"
```

### DMARC Record (Configuration in progress)

```
_dmarc.nerveey.shop. 300 IN TXT "v=DMARC1; p=quarantine; rua=mailto:dmarc@nerveey.shop"
```

---

## Monitoring and Maintenance

### Regular Checks

- Review DMARC reports weekly
- Monitor for authentication failures
- Check for unauthorized email sources
- Update SPF if you add new email providers

### DMARC Report Analysis

Look for:
- High failure rates (indicates misconfiguration or spoofing attempts)
- Unexpected source IPs (potential unauthorized email sending)
- SPF or DKIM failures (indicates configuration issues)

### Updating Your DMARC Record

If you need to change your DMARC policy:
1. Update the DNS record
2. Wait for propagation (5-10 minutes)
3. Monitor reports for any issues
4. Gradually tighten policy if needed
