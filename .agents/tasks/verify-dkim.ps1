#!/usr/bin/env pwsh
<#
.SYNOPSIS
    Verifies DKIM record resolution for Resend email domain verification.

.DESCRIPTION
    This script checks if the DKIM TXT record for Resend is properly configured
    in DNS. It queries the DNS server for the resend._domainkey record and
    validates the format of the returned value.

.PARAMETER Domain
    The domain to check (default: nerveey.shop)

.PARAMETER UseGoogleDNS
    Use Google's public DNS (8.8.8.8) instead of system default

.EXAMPLE
    .\verify-dkim.ps1

.EXAMPLE
    .\verify-dkim.ps1 -Domain nerveey.shop -UseGoogleDNS
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [string]$Domain = "nerveey.shop",

    [Parameter(Mandatory = $false)]
    [switch]$UseGoogleDNS = $false
)

Write-Host "=== DKIM Record Verification ===" -ForegroundColor Cyan
Write-Host ""

# Validate domain format
if ($Domain -notmatch '^[a-zA-Z0-9][-a-zA-Z0-9]*(\.[a-zA-Z0-9][-a-zA-Z0-9]*)*$') {
    Write-Host "Error: Invalid domain format" -ForegroundColor Red
    exit 1
}

$RecordName = "resend._domainkey.$Domain"
Write-Host "Domain: $Domain" -ForegroundColor White
Write-Host "Record Name: $RecordName" -ForegroundColor White
Write-Host "Record Type: TXT" -ForegroundColor White
Write-Host ""

# Set DNS server
if ($UseGoogleDNS) {
    $DnsServer = "8.8.8.8"
    Write-Host "DNS Server: $DnsServer (Google Public DNS)" -ForegroundColor Yellow
} else {
    Write-Host "DNS Server: Using system default" -ForegroundColor Yellow
}

Write-Host ""

# Perform DNS query
try {
    Write-Host "Querying DNS..." -ForegroundColor Cyan
    
    if ($UseGoogleDNS) {
        $QueryResult = nslookup -type=TXT $RecordName $DnsServer 2>&1
    } else {
        $QueryResult = nslookup -type=TXT $RecordName 2>&1
    }

    $ExitCode = $LASTEXITCODE

    if ($ExitCode -ne 0) {
        Write-Host "Error: DNS query failed" -ForegroundColor Red
        Write-Host ""
        Write-Host "NSLOOKUP Output:" -ForegroundColor Yellow
        Write-Host $QueryResult -ForegroundColor Gray
        exit 1
    }

    # Parse the output
    $TxtRecords = @()
    $RecordFound = $false

    Write-Host "DNS Query Output:" -ForegroundColor Yellow
    Write-Host "---" -ForegroundColor Gray

    foreach ($Line in $QueryResult) {
        Write-Host $Line
        if ($Line -match '^\s*"([^"]+)"') {
            $TxtRecords += $Line -replace '^\s*"|"$', ''
        }
        if ($Line -match 'resend\._domainkey') {
            $RecordFound = $true
        }
    }

    Write-Host "---" -ForegroundColor Gray
    Write-Host ""

    if (-not $RecordFound) {
        Write-Host "No DKIM record found for $RecordName" -ForegroundColor Red
        Write-Host ""
        Write-Host "Next steps:" -ForegroundColor Yellow
        Write-Host "1. Log in to your Resend dashboard" -ForegroundColor White
        Write-Host "2. Navigate to Domains > Add Domain" -ForegroundColor White
        Write-Host "3. Add your domain and get the DKIM public key" -ForegroundColor White
        Write-Host "4. Create a TXT record with:" -ForegroundColor White
        Write-Host "   - Name: resend._domainkey" -ForegroundColor White
        Write-Host "   - Value: v=DKIM1; k=rsa; p=<your-public-key>" -ForegroundColor White
        Write-Host ""
        Write-Host "See DKIM_RECORD.md for detailed instructions" -ForegroundColor Yellow
        exit 1
    }

    # Validate the DKIM record format
    Write-Host "Validating DKIM record format..." -ForegroundColor Cyan

    $ValidDkim = $true
    $DkimErrors = @()

    foreach ($Record in $TxtRecords) {
        if ($Record -notmatch '^v=DKIM1; k=rsa; p=') {
            $ValidDkim = $false
            $DkimErrors += "Record does not match expected format"
        }

        if ($Record -match 'v=DKIM1' -and $Record -notmatch 'k=rsa') {
            $ValidDkim = $false
            $DkimErrors += "Missing k=rsa parameter"
        }

        if ($Record -match 'v=DKIM1' -and $Record -notmatch 'p=') {
            $ValidDkim = $false
            $DkimErrors += "Missing p= parameter (public key)"
        }

        # Check if public key looks valid (should be long base64 string)
        if ($Record -match 'p=([A-Za-z0-9+/=]+)') {
            $PublicKey = $Matches[1]
            if ($PublicKey.Length -lt 50) {
                $ValidDkim = $false
                $DkimErrors += "Public key seems too short"
            } else {
                Write-Host "OK: Public key length is" $PublicKey.Length "characters" -ForegroundColor Green
            }
        }
    }

    Write-Host ""

    if ($ValidDkim) {
        Write-Host "DKIM record is properly configured!" -ForegroundColor Green
        Write-Host ""
        Write-Host "Next steps:" -ForegroundColor Yellow
        Write-Host "1. Add the record to your DNS provider (if not already done)" -ForegroundColor White
        Write-Host "2. Wait for DNS propagation (5-10 minutes)" -ForegroundColor White
        Write-Host "3. Go to Resend Dashboard > Domains and verify the domain" -ForegroundColor White
        Write-Host ""
        Write-Host "You can now proceed with email sending from your domain." -ForegroundColor Green
        exit 0
    } else {
        Write-Host "DKIM record format issues detected" -ForegroundColor Yellow
        Write-Host ""
        Write-Host "Errors found:" -ForegroundColor Yellow
        $DkimErrors | ForEach-Object { Write-Host "  - $_" -ForegroundColor Yellow }
        Write-Host ""
        Write-Host "Expected format: v=DKIM1; k=rsa; p=<your-public-key>" -ForegroundColor Yellow
        Write-Host "Some DNS providers require the value to be enclosed in quotes." -ForegroundColor Yellow
        exit 1
    }

} catch {
    Write-Host "Error: $_" -ForegroundColor Red
    Write-Host ""
    Write-Host "Full error:" -ForegroundColor Gray
    Write-Host $_ -ForegroundColor Gray
    exit 1
}