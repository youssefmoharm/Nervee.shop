#!/usr/bin/env powershell

# verify-spf.ps1 - SPF Record Verification Script
# Checks if the SPF record for a domain resolves correctly

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [ValidateNotNullOrEmpty()]
    [string]$Domain
)

Write-Host "`n=== SPF Record Verification ===" -ForegroundColor Cyan
Write-Host "Domain: $Domain" -ForegroundColor Yellow

# Query DNS TXT records using nslookup
Write-Host "Querying DNS for TXT records using nslookup..." -ForegroundColor Gray

$nsOutput = nslookup -type=TXT $Domain 2>&1

if ($LASTEXITCODE -ne 0) {
    Write-Host "ERROR: DNS query failed." -ForegroundColor Red
    exit 1
}

Write-Host "`nRaw DNS response:" -ForegroundColor Gray
Write-Host $nsOutput -ForegroundColor Gray

# Extract TXT records using regex
$txtRecords = @()
$pattern = '^\s*"' # Lines starting with optional whitespace followed by quote

foreach ($line in $nsOutput) {
    if ($line -match '^\s*"' -and $line -match '"(v=spf1[^"]*)"' ) {
        $txtValue = $matches[1]
        $txtRecords += $txtValue
    }
}

Write-Host "`nFound $($txtRecords.Count) TXT record(s) total" -ForegroundColor Green

# Filter for SPF records
$spfRecords = $txtRecords | Where-Object { $_ -match "^v=spf1" }

Write-Host "Found $($spfRecords.Count) SPF record(s)" -ForegroundColor Green

if ($spfRecords.Count -eq 0) {
    Write-Host "`nNO SPF RECORD FOUND" -ForegroundColor Red
    Write-Host "No TXT record starting with 'v=spf1' was found for $Domain" -ForegroundColor Yellow
    Write-Host "`nYou need to add an SPF record with:" -ForegroundColor Cyan
    Write-Host "  Type: TXT" -ForegroundColor White
    Write-Host "  Name: @" -ForegroundColor White
    Write-Host "  Value: v=spf1 include:_spf.resend.com ~all" -ForegroundColor White
    exit 1
}

Write-Host "`n=== SPF Record(s) Found ===" -ForegroundColor Green

foreach ($spfValue in $spfRecords) {
    Write-Host "`nRecord: $spfValue" -ForegroundColor Cyan
    Write-Host "Full record:" -ForegroundColor Gray
    Write-Host "  Type: TXT" -ForegroundColor Gray
    Write-Host "  Name: @" -ForegroundColor Gray
    Write-Host "  Value: $spfValue" -ForegroundColor Gray
    
    Write-Host "`nValidation:" -ForegroundColor Yellow
    
    # Validate format
    $isValid = $true
    
    if (-not $spfValue.StartsWith("v=spf1")) {
        Write-Host "  FAIL - Must start with 'v=spf1'" -ForegroundColor Red
        $isValid = $false
    } else {
        Write-Host "  OK - Starts with 'v=spf1'" -ForegroundColor Green
    }
    
    if (-not $spfValue.Contains("include:_spf.resend.com")) {
        Write-Host "  WARNING - Should include '_spf.resend.com' for Resend" -ForegroundColor Yellow
    } else {
        Write-Host "  OK - Includes '_spf.resend.com'" -ForegroundColor Green
    }
    
    if (-not ($spfValue.EndsWith("~all") -or $spfValue.EndsWith("-all"))) {
        Write-Host "  WARNING - Should end with '~all' (soft fail) or '-all' (hard fail)" -ForegroundColor Yellow
    } else {
        Write-Host "  OK - Ends with appropriate action" -ForegroundColor Green
    }
    
    if ($isValid) {
        Write-Host "`n  Overall: VALID FORMAT" -ForegroundColor Green
    } else {
        Write-Host "`n  Overall: INVALID FORMAT" -ForegroundColor Red
    }
}

Write-Host "`n=== Verification Summary ===" -ForegroundColor Yellow

$resendSPF = $spfRecords | Where-Object { $_ -match "include:_spf\.resend\.com" }

if ($null -ne $resendSPF) {
    Write-Host "OK - SPF record properly configured for Resend" -ForegroundColor Green
    Write-Host "Expected record value:" -ForegroundColor Cyan
    Write-Host "  v=spf1 include:_spf.resend.com ~all" -ForegroundColor White
    
    if ($spfRecords.Count -gt 1) {
        Write-Host "`nWARNING - Multiple SPF records found" -ForegroundColor Yellow
        Write-Host "Only one SPF record is allowed per domain." -ForegroundColor Yellow
    }
    
    Write-Host "`nNext steps:" -ForegroundColor Cyan
    Write-Host "  1. Wait for DNS propagation (5-30 minutes typical)" -ForegroundColor White
    Write-Host "  2. Test by sending a test email through Resend" -ForegroundColor White
    Write-Host "  3. Verify in Resend dashboard: https://resend.com/domains" -ForegroundColor White
    Write-Host "  4. Check email headers for 'spf=pass'" -ForegroundColor White
    
    exit 0
} else {
    Write-Host "WARNING - SPF record exists but not configured for Resend" -ForegroundColor Yellow
    Write-Host "Current SPF record(s):" -ForegroundColor Yellow
    foreach ($spfValue in $spfRecords) {
        Write-Host "  - $spfValue" -ForegroundColor Yellow
    }
    Write-Host "`nAdd Resend to your SPF record by including '_spf.resend.com':" -ForegroundColor Cyan
    exit 1
}