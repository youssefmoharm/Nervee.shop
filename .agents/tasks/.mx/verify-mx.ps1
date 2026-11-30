#!/usr/bin/env pwsh
<#
.SYNOPSIS
    Verifies MX record resolution for Resend email domain verification.

.DESCRIPTION
    This script checks if the MX records for Resend are properly configured
    in DNS. It queries the DNS server for the MX records and validates
    the format and priority settings of the returned values.

.PARAMETER Domain
    The domain to check (default: nerveey.shop)

.PARAMETER UseGoogleDNS
    Use Google's public DNS (8.8.8.8) instead of system default

.EXAMPLE
    .\verify-mx.ps1

.EXAMPLE
    .\verify-mx.ps1 -Domain nerveey.shop -UseGoogleDNS
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [string]$Domain = "nerveey.shop",

    [Parameter(Mandatory = $false)]
    [switch]$UseGoogleDNS = $false
)

Write-Host "=== MX Record Verification ===" -ForegroundColor Cyan
Write-Host ""

# Validate domain format
if ($Domain -notmatch '^[a-zA-Z0-9][-a-zA-Z0-9]*(\.[a-zA-Z0-9][-a-zA-Z0-9]*)*$') {
    Write-Host "Error: Invalid domain format" -ForegroundColor Red
    exit 1
}

$RecordName = "$Domain"
Write-Host "Domain: $Domain" -ForegroundColor White
Write-Host "Record Name: $RecordName" -ForegroundColor White
Write-Host "Record Type: MX" -ForegroundColor White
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
        $QueryResult = nslookup -type=MX $RecordName $DnsServer 2>&1
    } else {
        $QueryResult = nslookup -type=MX $RecordName 2>&1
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
    $MxRecords = @()
    $RecordFound = $false
    $ErrorLines = @()

    Write-Host "DNS Query Output:" -ForegroundColor Yellow
    Write-Host "---" -ForegroundColor Gray

    foreach ($Line in $QueryResult) {
        if ($Line -match '^\s*preference\s*=\s*(\d+)\s*;\s*exchange\s*=\s*(.+)') {
            $Preference = $Matches[1]
            $Exchange = $Matches[2]
            $MxRecords += [PSCustomObject]@{
                Priority = $Preference
                MailServer = $Exchange
            }
            $RecordFound = $true
        } elseif ($Line -match '^\*\*\*|^Server:\s+|^Address:\s+|^DNS:\s+') {
            # Skip these lines
        } else {
            $ErrorLines += $Line
        }
        Write-Host $Line
    }

    Write-Host "---" -ForegroundColor Gray
    Write-Host ""

    # Check if we got a proper record or an error
    if ($ErrorLines -match "Non-existent domain" -or $ErrorLines -match "non-existent domain" -or $ErrorLines -match "cannot find" -or $ErrorLines -match "connection request") {
        $RecordFound = $false
    }

    if (-not $RecordFound -or $MxRecords.Count -eq 0) {
        Write-Host "No MX records found for $RecordName" -ForegroundColor Red
        Write-Host ""
        Write-Host "Next steps:" -ForegroundColor Yellow
        Write-Host "1. Log in to your DNS provider's control panel" -ForegroundColor White
        Write-Host "2. Create MX records for Resend with:" -ForegroundColor White
        Write-Host "   - Priority 10: mxa.resend.com" -ForegroundColor White
        Write-Host "   - Priority 20: mxb.resend.com" -ForegroundColor White
        Write-Host ""
        Write-Host "See MX_RECORD.md for detailed instructions" -ForegroundColor Yellow
        exit 1
    }

    # Validate the MX records
    Write-Host "Validating MX records..." -ForegroundColor Cyan
    Write-Host ""

    $ValidMX = $true
    $MxErrors = @()
    $HasResendPrimary = $false
    $HasResendSecondary = $false

    # Sort records by priority
    $SortedRecords = $MxRecords | Sort-Object { [int]$_.Priority }

    Write-Host "MX Records Found:" -ForegroundColor Green
    Write-Host "---" -ForegroundColor Gray

    foreach ($Record in $SortedRecords) {
        Write-Host "Priority: $($Record.Priority), Mail Server: $($Record.MailServer)" -ForegroundColor Cyan
        
        # Check for Resend MX records
        if ($Record.MailServer -eq "mxa.resend.com" -and $Record.Priority -eq "10") {
            $HasResendPrimary = $true
            Write-Host "  OK - Resend primary MX record found" -ForegroundColor Green
        } elseif ($Record.MailServer -eq "mxb.resend.com" -and $Record.Priority -eq "20") {
            $HasResendSecondary = $true
            Write-Host "  OK - Resend secondary MX record found" -ForegroundColor Green
        } elseif ($Record.MailServer -like "*.resend.com") {
            Write-Host "  WARNING - Unknown Resend MX record: $($Record.MailServer)" -ForegroundColor Yellow
        }
        
        # Validate priority is numeric
        if (-not ($Record.Priority -match '^\d+$')) {
            $ValidMX = $false
            $MxErrors += "Invalid priority value: $($Record.Priority)"
        }
        
        # Validate mail server is a domain
        if (-not ($Record.MailServer -match '^[a-zA-Z0-9][-a-zA-Z0-9]*(\.[a-zA-Z0-9][-a-zA-Z0-9]*)*$')) {
            $ValidMX = $false
            $MxErrors += "Invalid mail server format: $($Record.MailServer)"
        }
    }

    Write-Host "---" -ForegroundColor Gray
    Write-Host ""

    # Check for required Resend MX records
    Write-Host "Resend MX Record Check:" -ForegroundColor Yellow
    Write-Host "---" -ForegroundColor Gray

    if (-not $HasResendPrimary) {
        $ValidMX = $false
        $MxErrors += "Missing Resend primary MX record (mxa.resend.com with priority 10)"
        Write-Host "  FAIL - Missing Resend primary MX record" -ForegroundColor Red
        Write-Host "  Expected: Priority 10, Mail Server mxa.resend.com" -ForegroundColor White
    } else {
        Write-Host "  OK - Resend primary MX record configured" -ForegroundColor Green
    }

    if (-not $HasResendSecondary) {
        Write-Host "  WARNING - Missing Resend secondary MX record (optional but recommended)" -ForegroundColor Yellow
        Write-Host "  Expected: Priority 20, Mail Server mxb.resend.com" -ForegroundColor White
    } else {
        Write-Host "  OK - Resend secondary MX record configured" -ForegroundColor Green
    }

    Write-Host "---" -ForegroundColor Gray
    Write-Host ""

    if ($ValidMX) {
        Write-Host "MX records are properly configured for Resend!" -ForegroundColor Green
        Write-Host ""
        Write-Host "Next steps:" -ForegroundColor Yellow
        Write-Host "1. Add MX records to your DNS provider (if not already done)" -ForegroundColor White
        Write-Host "2. Wait for DNS propagation (5-10 minutes)" -ForegroundColor White
        Write-Host "3. Verify domain in Resend dashboard: https://resend.com/domains" -ForegroundColor White
        Write-Host "4. Complete SPF, DKIM, and DMARC configuration" -ForegroundColor White
        Write-Host ""
        Write-Host "You can now proceed with email domain verification." -ForegroundColor Green
        exit 0
    } else {
        Write-Host "MX record configuration issues detected" -ForegroundColor Yellow
        Write-Host ""
        Write-Host "Errors found:" -ForegroundColor Yellow
        $MxErrors | ForEach-Object { Write-Host "  - $_" -ForegroundColor Yellow }
        Write-Host ""
        Write-Host "Required MX records for Resend:" -ForegroundColor Yellow
        Write-Host "  Priority 10: mxa.resend.com" -ForegroundColor White
        Write-Host "  Priority 20: mxb.resend.com (optional but recommended)" -ForegroundColor White
        Write-Host ""
        Write-Host "See MX_RECORD.md for detailed instructions" -ForegroundColor Yellow
        exit 1
    }

} catch {
    Write-Host "Error: $_" -ForegroundColor Red
    Write-Host ""
    Write-Host "Full error:" -ForegroundColor Gray
    Write-Host $_ -ForegroundColor Gray
    exit 1
}