#!/usr/bin/env pwsh
<#
.SYNOPSIS
    Verifies DMARC record resolution for Resend email domain verification.

.DESCRIPTION
    This script checks if the DMARC TXT record for Resend is properly configured
    in DNS. It queries the DNS server for the _dmarc record and validates
    the format and policy settings of the returned value.

.PARAMETER Domain
    The domain to check (default: nerveey.shop)

.PARAMETER UseGoogleDNS
    Use Google's public DNS (8.8.8.8) instead of system default

.EXAMPLE
    .\verify-dmarc.ps1

.EXAMPLE
    .\verify-dmarc.ps1 -Domain nerveey.shop -UseGoogleDNS
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [string]$Domain = "nerveey.shop",

    [Parameter(Mandatory = $false)]
    [switch]$UseGoogleDNS = $false
)

Write-Host "=== DMARC Record Verification ===" -ForegroundColor Cyan
Write-Host ""

# Validate domain format
if ($Domain -notmatch '^[a-zA-Z0-9][-a-zA-Z0-9]*(\.[a-zA-Z0-9][-a-zA-Z0-9]*)*$') {
    Write-Host "Error: Invalid domain format" -ForegroundColor Red
    exit 1
}

$RecordName = "_dmarc.$Domain"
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
    $ErrorLines = @()

    Write-Host "DNS Query Output:" -ForegroundColor Yellow
    Write-Host "---" -ForegroundColor Gray

    foreach ($Line in $QueryResult) {
        if ($Line -match '^\s*"([^"]+)"') {
            $TxtRecords += $Line -replace '^\s*"|"$', ''
            $RecordFound = $true
        } elseif ($Line -match '^\*\*\*|^Server:\s+|^Address:\s+') {
            # Skip these lines
        } else {
            $ErrorLines += $Line
        }
        Write-Host $Line
    }

    Write-Host "---" -ForegroundColor Gray
    Write-Host ""

    # Check if we got a proper record or an error
    if ($ErrorLines -match "Non-existent domain" -or $ErrorLines -match "non-existent domain" -or $ErrorLines -match "cannot find") {
        $RecordFound = $false
    }

    if (-not $RecordFound) {
        Write-Host "No DMARC record found for $RecordName" -ForegroundColor Red
        Write-Host ""
        Write-Host "Next steps:" -ForegroundColor Yellow
        Write-Host "1. Log in to your DNS provider's control panel" -ForegroundColor White
        Write-Host "2. Create a TXT record for DMARC with:" -ForegroundColor White
        Write-Host "   - Name: _dmarc" -ForegroundColor White
        Write-Host "   - Value: v=DMARC1; p=quarantine; rua=mailto:dmarc@nerveey.shop" -ForegroundColor White
        Write-Host ""
        Write-Host "See DMARC_RECORD.md for detailed instructions" -ForegroundColor Yellow
        exit 1
    }

    # Validate the DMARC record format
    Write-Host "Validating DMARC record format..." -ForegroundColor Cyan

    $ValidDmarc = $true
    $DmarcErrors = @()
    $Policy = $null
    $Reporting = $null

    foreach ($Record in $TxtRecords) {
        if ($Record -notmatch '^v=DMARC1') {
            $ValidDmarc = $false
            $DmarcErrors += "Missing or invalid version tag (v=DMARC1)"
        }

        # Extract policy
        if ($Record -match 'p=([a-z]+)') {
            $Policy = $Matches[1]
            Write-Host "OK: Policy found - $Policy" -ForegroundColor Green
        } else {
            $ValidDmarc = $false
            $DmarcErrors += "Missing policy (p=) parameter"
        }

        # Extract reporting address
        if ($Record -match 'rua=mailto:([^\s;]+)') {
            $Reporting = $Matches[1]
            Write-Host "OK: Reporting address found - $Reporting" -ForegroundColor Green
        } else {
            Write-Host "Warning: No reporting address (rua=) found" -ForegroundColor Yellow
            Write-Host "Note: Without reporting, you won't receive DMARC analysis reports" -ForegroundColor Yellow
        }

        # Validate policy value
        if ($Policy -notin @('none', 'quarantine', 'reject')) {
            $ValidDmarc = $false
            $DmarcErrors += "Invalid policy value: $Policy (should be none, quarantine, or reject)"
        }

        # Check for other common parameters
        if ($Record -match 'aspf=([a-z]+)') {
            $Aspf = $Matches[1]
            if ($Aspf -eq 's') {
                Write-Host "Note: Strict SPF alignment (aspf=s) enabled" -ForegroundColor Cyan
            }
        }
        
        if ($Record -match 'adkim=([a-z]+)') {
            $Adkim = $Matches[1]
            if ($Adkim -eq 's') {
                Write-Host "Note: Strict DKIM alignment (adkim=s) enabled" -ForegroundColor Cyan
            }
        }
    }

    Write-Host ""

    # Provide recommendations based on policy
    Write-Host "Policy Analysis:" -ForegroundColor Yellow
    Write-Host "---" -ForegroundColor Gray

    switch ($Policy) {
        'none' {
            Write-Host "Status: Monitoring Mode" -ForegroundColor Yellow
            Write-Host "Recommendation: Use this for initial setup and reporting. Consider moving to 'quarantine' for production." -ForegroundColor Yellow
        }
        'quarantine' {
            Write-Host "Status: Protection Mode" -ForegroundColor Green
            Write-Host "Recommendation: Recommended for production. Failing emails will be marked as spam." -ForegroundColor Green
        }
        'reject' {
            Write-Host "Status: Strict Mode" -ForegroundColor Cyan
            Write-Host "Recommendation: Maximum protection. Failing emails will be rejected." -ForegroundColor Cyan
        }
    }

    Write-Host "---" -ForegroundColor Gray
    Write-Host ""

    if ($ValidDmarc) {
        Write-Host "DMARC record is properly configured!" -ForegroundColor Green
        Write-Host ""
        Write-Host "Next steps:" -ForegroundColor Yellow
        Write-Host "1. Add the record to your DNS provider (if not already done)" -ForegroundColor White
        Write-Host "2. Wait for DNS propagation (5-10 minutes)" -ForegroundColor White
        Write-Host "3. Send test emails and check DMARC reports" -ForegroundColor White
        Write-Host "4. Monitor DMARC reports at $Reporting" -ForegroundColor White
        Write-Host ""
        Write-Host "You can now proceed with email sending from your domain." -ForegroundColor Green
        exit 0
    } else {
        Write-Host "DMARC record format issues detected" -ForegroundColor Yellow
        Write-Host ""
        Write-Host "Errors found:" -ForegroundColor Yellow
        $DmarcErrors | ForEach-Object { Write-Host "  - $_" -ForegroundColor Yellow }
        Write-Host ""
        Write-Host "Expected format: v=DMARC1; p=quarantine; rua=mailto:dmarc@nerveey.shop" -ForegroundColor Yellow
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