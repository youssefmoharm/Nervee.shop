# DKIM Record Configuration for Resend

## Purpose of DKIM Record

DKIM (DomainKeys Identified Mail) is an email authentication method that allows the recipient to verify that an email was actually sent by your domain and that the content hasn't been altered during transit. This helps:

- Prevent email spoofing and phishing
- Improve email deliverability
- Build sender reputation
- Reduce likelihood of emails being marked as spam

Resend requires DKIM verification to send emails from your custom domain.

---

## Resend DKIM Setup Process

### What to Do First in Resend Dashboard

1. Log in to your [Resend dashboard](https://resend.com/domains)
2. Navigate to the **Domains** section
3. Click **Add Domain** or select your existing domain
4. Enter your domain name (e.g., `nerveey.shop`)
5. Click **Verify Domain**
6. Resend will display the required DNS records (MX, SPF, DKIM)

---

## Exact DNS Record Format Needed

For DKIM verification, add the following TXT record to your DNS:

| Field | Value |
|-------|-------|
| **Type** | TXT |
| **Name** | `resend._domainkey` |
| **Value** | `v=DKIM1; k=rsa; p=<your-public-key>` |

Where `<your-public-key>` is a long base64-encoded string provided by Resend after you add your domain.

**Important**: The Name field should be entered as `resend._domainkey` (without your domain suffix). Most DNS providers automatically append your domain name.

---

## Instructions for Generating the DKIM Key in Resend

1. In the Resend dashboard, go to **Domains** > **Add Domain**
2. Enter your domain name (e.g., `nerveey.shop`)
3. Click **Verify Domain**
4. Resend will generate a DKIM key and display it on the screen
5. Copy the public key value (the `p=` portion without `v=DKIM1; k=rsa;`)

The displayed record will look like:
```
resend._domainkey.nerveey.shop. 300 IN TXT "v=DKIM1; k=rsa; p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC..."
```

For your DNS provider, enter:
- **Name/Host**: `resend._domainkey`
- **Type**: TXT
- **Value**: `v=DKIM1; k=rsa; p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC...`

---

## Instructions for Common DNS Providers

### Cloudflare

1. Log in to Cloudflare Dashboard
2. Select your domain
3. Go to **DNS** > **Records**
4. Click **Add Record**
5. Enter:
   - Type: TXT
   - Name: `resend._domainkey`
   - Content: `v=DKIM1; k=rsa; p=<your-public-key>`
   - TTL: Auto
6. Click **Save**

### GoDaddy

1. Log in to GoDaddy
2. Go to **My Products** > **Domains**
3. Click **Manage** next to your domain
4. Go to **DNS** tab
5. Click **Add** > **TXT**
6. Enter:
   - Host: `resend._domainkey`
   - TXT Value: `v=DKIM1; k=rsa; p=<your-public-key>`
   - TTL: 600 (10 minutes)
7. Click **Save**

### Namecheap

1. Log in to Namecheap
2. Go to **Domain List** > **Manage**
3. Click **Advanced DNS** tab
4. Click **Add New Record**
5. Select **TXT Record**
6. Enter:
   - Host: `resend._domainkey`
   - Value: `v=DKIM1; k=rsa; p=<your-public-key>`
   - TTL: 120
7. Click **Save**

### AWS Route 53

1. Log in to AWS Console
2. Go to **Route 53** > **Hosted Zones**
3. Click on your domain
4. Click **Create Record**
5. Enter:
   - Record name: `resend._domainkey`
   - Record type: TXT
   - Value: `v=DKIM1; k=rsa; p=<your-public-key>` (wrap in quotes)
6. Click **Create**

### Google Domains

1. Log in to Google Domains
2. Click **Manage** for your domain
3. Go to **DNS** tab
4. Click **Add record**
5. Enter:
   - Type: TXT
   - Name: `resend._domainkey`
   - Data: `v=DKIM1; k=rsa; p=<your-public-key>`
6. Click **Add**

---

## Verification Steps

### 1. Wait for DNS Propagation

After adding the DNS record, wait 5-10 minutes for propagation, though it can take up to 48 hours in rare cases.

### 2. Verify DNS Record

Use `nslookup` or `dig` to verify the record exists:

```powershell
# Windows (PowerShell)
nslookup -type=TXT resend._domainkey.nerveey.shop
```

```bash
# macOS/Linux
dig TXT resend._domainkey.nerveey.shop
```

### 3. Check in Resend Dashboard

1. Go to **Domains** in Resend dashboard
2. Find your domain
3. Click **Verify Domain** again
4. Resend should show a green checkmark indicating DKIM verification passed

### 4. Test Email Sending

Send a test email to verify everything works:

```bash
curl https://api.resend.com/emails \
  -X POST \
  -u "re_123456789:" \
  -H "Content-Type: application/json" \
  -d '{
    "from": "Your Name <noreply@nerveey.shop>",
    "to": ["test@example.com"],
    "subject": "DKIM Test",
    "html": "<p>This is a test email to verify DKIM configuration.</p>"
  }'
```

### 5. Verify Headers

Send a test email to a Gmail account and check the original message headers. Look for:
- `DKIM-Signature: v=1; ...`
- `Authentication-Results: dkim=pass header.d=nerveey.shop ...`

---

## Troubleshooting

### Record Not Showing Up

- Double-check the record name (should be `resend._domainkey`, not including your domain)
- Ensure quotes are around the value if required by your DNS provider
- Wait for DNS propagation (use https://dnschecker.org/)

### Verification Fails in Resend

- Check for typos in the DNS value
- Ensure no extra spaces or line breaks
- Verify the public key matches exactly what Resend provided
- Check that the TXT record contains the full string including `v=DKIM1; k=rsa;`

### Propagation Delays

DNS changes can take time to propagate globally. Use online tools like:
- https://dnschecker.org/
- https://mxtoolbox.com/

---

## Related DNS Records

While configuring DKIM, also set up:

- **SPF Record**: `v=spf1 include:sendgrid.net include:mail.resend.com ~all`
- **DMARC Record**: `v=DMARC1; p=quarantine; rua=mailto:dmarc@nerveey.shop`

These complete the email authentication triad and improve deliverability.