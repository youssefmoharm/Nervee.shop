#!/usr/bin/env pwsh
<#
.SYNOPSIS
    Comprehensive DNS Configuration Verification for Resend Email Domain Verification

.DESCRIPTION
    This script verifies all DNS records required for Resend email domain verification
    including MX, SPF, DKIM, and DMARC records for nerveey.shop.
    
    It provides clear pass/fail output for each record type and gives helpful
    error messages and next steps for each missing or misconfigured record.

.PARAMETER Domain
    The domain to check (default: nerveey.shop)

.PARAMETER UseGoogleDNS
    Use Google's public DNS (8.8.8.8) instead of system default DNS

.PARAMETER Quiet
    Only output summary (no detailed progress messages)

.EXAMPLE
    .\verify-dns-config.ps1

.EXAMPLE
    .\verify-dns-config.ps1 -Domain nerveey.shop -UseGoogleDNS

.EXAMPLE
    .\verify-dns-config.ps1 -Quiet
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [string]$Domain = "nerveey.shop",

    [Parameter(Mandatory = $false)]
    [switch]$UseGoogleDNS = $false,

    [Parameter(Mandatory = $false)]
    [switch]$Quiet = $false
)

# Script variables
$ErrorCount = 0
$WarningCount = 0
$PassCount = 0

# Function to write output
function Write-Output-Line {
    param(
        [Parameter(Mandatory = $false)]
        [string]$Message = "",
        
        [ValidateSet('Info', 'Success', 'Warning', 'Error', 'Section')]
        [string]$Level = 'Info'
    )
    
    if ($Quiet -and $Level -eq 'Info' -and [string]::IsNullOrWhiteSpace($Message)) {
        return
    }
    
    if ([string]::IsNullOrWhiteSpace($Message)) {
        Write-Host ""
        return
    }
    
    switch ($Level) {
        'Success' { Write-Host $Message -ForegroundColor Green }
        'Warning' { Write-Host $Message -ForegroundColor Yellow }
        'Error' { Write-Host $Message -ForegroundColor Red }
        'Section' { Write-Host "`n$Message" -ForegroundColor Cyan }
        default { Write-Host $Message -ForegroundColor White }
    }
}

# Function to run DNS query
function Get-DnsRecord {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Name,
        
        [Parameter(Mandatory = $true)]
        [ValidateSet('A', 'MX', 'TXT', 'CNAME', 'NS')]
        [string]$Type
    )
    
    if ($UseGoogleDNS) {
        $server = "8.8.8.8"
        $result = nslookup -type=$Type $Name $server 2>&1
    } else {
        $result = nslookup -type=$Type $Name 2>&1
    }
    
    return $result
}

# Function to check MX records
function Test-MXRecords {
    param([string]$Domain)
    
    Write-Output-Line "=== MX Record Check ===" -Level Section
    Write-Output-Line "Checking MX records for $Domain..." -Level Info
    
    $output = Get-DnsRecord -Name $Domain -Type MX
    
    if ($LASTEXITCODE -ne 0) {
        Write-Output-Line "FAIL - DNS query failed" -Level Error
        $global:ErrorCount++
        return $false
    }
    
    $mxRecords = @()
    foreach ($line in $output) {
        if ($line -match '^\s*preference\s*=\s*(\d+)\s*;\s*exchange\s*=\s*(.+)') {
            $mxRecords += [PSCustomObject]@{
                Priority = [int]$Matches[1]
                MailServer = $Matches[2]
            }
        }
    }
    
    if ($mxRecords.Count -eq 0) {
        Write-Output-Line "FAIL - No MX records found" -Level Error
        Write-Output-Line "  Required MX records:" -Level Info
        Write-Output-Line "    Priority 10: mxa.resend.com" -Level Info
        Write-Output-Line "    Priority 20: mxb.resend.com (recommended)" -Level Info
        Write-Output-Line "  See MX_RECORD.md for setup instructions" -Level Info
        $global:ErrorCount++
        return $false
    }
    
    $hasResendPrimary = $false
    $hasResendSecondary = $false
    $errors = @()
    
    Write-Output-Line "Found $($mxRecords.Count) MX record(s):" -Level Info
    
    foreach ($record in $mxRecords) {
        Write-Output-Line "  Priority: $($record.Priority), Server: $($record.MailServer)" -Level Info
        
        if ($record.MailServer -eq "mxa.resend.com" -and $record.Priority -eq 10) {
            $hasResendPrimary = $true
            Write-Output-Line "  OK - Resend primary MX configured" -Level Success
        }
        elseif ($record.MailServer -eq "mxb.resend.com" -and $record.Priority -eq 20) {
            $hasResendSecondary = $true
            Write-Output-Line "  OK - Resend secondary MX configured" -Level Success
        }
        elseif ($record.MailServer -like "*.resend.com") {
            Write-Output-Line "  INFO - Resend MX found: $($record.MailServer)" -Level Info
        }
    }
    
    if (-not $hasResendPrimary) {
        Write-Output-Line "FAIL - Missing Resend primary MX record (mxa.resend.com, priority 10)" -Level Error
        $errors += "Missing Resend primary MX"
        $global:ErrorCount++
    }
    
    if (-not $hasResendSecondary) {
        Write-Output-Line "WARN - Missing Resend secondary MX record (mxb.resend.com, priority 20)" -Level Warning
        $global:WarningCount++
    }
    
    if ($global:ErrorCount -eq 0) {
        Write-Output-Line "PASS - MX records properly configured" -Level Success
        $global:PassCount++
        return $true
    }
    else {
        Write-Output-Line "Next steps: Add MX records to your DNS provider" -Level Info
        Write-Output-Line "  1. Log in to your DNS provider" -Level Info
        Write-Output-Line "  2. Add primary MX: Priority 10, mxa.resend.com" -Level Info
        Write-Output-Line "  3. Add secondary MX: Priority 20, mxb.resend.com (recommended)" -Level Info
        Write-Output-Line "  4. Wait 5-30 minutes for propagation" -Level Info
        return $false
    }
}

# Function to check SPF records
function Test-SPFRecords {
    param([string]$Domain)
    
    Write-Output-Line "`n=== SPF Record Check ===" -Level Section
    Write-Output-Line "Checking SPF records for $Domain..." -Level Info
    
    $output = Get-DnsRecord -Name $Domain -Type TXT
    
    if ($LASTEXITCODE -ne 0) {
        Write-Output-Line "FAIL - DNS query failed" -Level Error
        $global:ErrorCount++
        return $false
    }
    
    $txtRecords = @()
    foreach ($line in $output) {
        if ($line -match '"([^"]*)"' -and $line -match 'v=spf1') {
            $txtRecords += $Matches[1]
        }
    }
    
    $spfRecords = $txtRecords | Where-Object { $_ -match '^v=spf1' }
    
    if ($spfRecords.Count -eq 0) {
        Write-Output-Line "FAIL - No SPF record found" -Level Error
        Write-Output-Line "  Required SPF record:" -Level Info
        Write-Output-Line "    Type: TXT" -Level Info
        Write-Output-Line "    Name: @" -Level Info
        Write-Output-Line "    Value: v=spf1 include:_spf.resend.com ~all" -Level Info
        Write-Output-Line "  See SPF_RECORD.md for setup instructions" -Level Info
        $global:ErrorCount++
        return $false
    }
    
    $hasResendSPF = $false
    Write-Output-Line "Found $($spfRecords.Count) SPF record(s):" -Level Info
    
    foreach ($spf in $spfRecords) {
        Write-Output-Line "  $spf" -Level Info
        
        if ($spf -match 'include:_spf\.resend\.com') {
            $hasResendSPF = $true
            Write-Output-Line "  OK - Contains Resend SPF include" -Level Success
        }
        else {
            Write-Output-Line "  WARN - Does not include Resend SPF" -Level Warning
        }
        
        if (-not ($spf -match '~all$') -and -not ($spf -match '-all$')) {
            Write-Output-Line "  WARN - Should end with ~all (soft fail) or -all (hard fail)" -Level Warning
            $global:WarningCount++
        }
    }
    
    if (-not $hasResendSPF) {
        Write-Output-Line "FAIL - SPF record does not include Resend" -Level Error
        $global:ErrorCount++
        return $false
    }
    
    if ($spfRecords.Count -gt 1) {
        Write-Output-Line "WARN - Multiple SPF records found (only one allowed per domain)" -Level Warning
        $global:WarningCount++
    }
    
    Write-Output-Line "PASS - SPF record properly configured for Resend" -Level Success
    $global:PassCount++
    return $true
}

# Function to check DKIM records
function Test-DKIMRecord {
    param([string]$Domain)
    
    Write-Output-Line "`n=== DKIM Record Check ===" -Level Section
    Write-Output-Line "Checking DKIM record for $Domain..." -Level Info
    Write-Output-Line "DKIM record name: resend._domainkey.$Domain" -Level Info
    
    $dkimName = "resend._domainkey.$Domain"
    $output = Get-DnsRecord -Name $dkimName -Type TXT
    
    if ($LASTEXITCODE -ne 0) {
        Write-Output-Line "INFO - No DKIM record found (this may need manual setup in Resend)" -Level Info
        Write-Output-Line "  Required DKIM record:" -Level Info
        Write-Output-Line "    Type: TXT" -Level Info
        Write-Output-Line "    Name: resend._domainkey" -Level Info
        Write-Output-Line "    Value: v=DKIM1; k=rsa; p=<your-public-key>" -Level Info
        Write-Output-Line "  See DKIM_RECORD.md for setup instructions" -Level Info
        $global:WarningCount++
        return $false
    }
    
    $dkimRecords = @()
    foreach ($line in $output) {
        if ($line -match '"([^"]*)"' -and $line -match 'v=DKIM1') {
            $dkimRecords += $Matches[1]
        }
    }
    
    if ($dkimRecords.Count -eq 0) {
        Write-Output-Line "INFO - No DKIM record found (this may need manual setup in Resend)" -Level Info
        Write-Output-Line "  DKIM is typically added via Resend dashboard" -Level Info
        Write-Output-Line "  See DKIM_RECORD.md for setup instructions" -Level Info
        $global:WarningCount++
        return $false
    }
    
    $hasValidDKIM = $false
    Write-Output-Line "Found $($dkimRecords.Count) DKIM record(s):" -Level Info
    
    foreach ($dkim in $dkimRecords) {
        Write-Output-Line "  $dkim" -Level Info
        
        if ($dkim -match '^v=DKIM1.*k=rsa.*p=') {
            $hasValidDKIM = $true
            Write-Output-Line "  OK - Valid DKIM format" -Level Success
        }
    }
    
    if ($hasValidDKIM) {
        Write-Output-Line "PASS - DKIM record found and properly formatted" -Level Success
        $global:PassCount++
        return $true
    }
    else {
        Write-Output-Line "WARN - DKIM record format may be incorrect" -Level Warning
        $global:WarningCount++
        return $false
    }
}

# Function to check DMARC records
function Test-DMARCRecord {
    param([string]$Domain)
    
    Write-Output-Line "`n=== DMARC Record Check ===" -Level Section
    Write-Output-Line "Checking DMARC record for $Domain..." -Level Info
    Write-Output-Line "DMARC record name: _dmarc.$Domain" -Level Info
    
    $dmarcName = "_dmarc.$Domain"
    $output = Get-DnsRecord -Name $dmarcName -Type TXT
    
    if ($LASTEXITCODE -ne 0) {
        Write-Output-Line "INFO - No DMARC record found" -Level Info
        Write-Output-Line "  Required DMARC record:" -Level Info
        Write-Output-Line "    Type: TXT" -Level Info
        Write-Output-Line "    Name: _dmarc" -Level Info
        Write-Output-Line "    Value: v=DMARC1; p=quarantine; rua=mailto:dmarc@$Domain" -Level Info
        Write-Output-Line "  See DMARC_RECORD.md for setup instructions" -Level Info
        $global:WarningCount++
        return $false
    }
    
    $dmarcRecords = @()
    foreach ($line in $output) {
        if ($line -match '"([^"]*)"' -and $line -match 'v=DMARC1') {
            $dmarcRecords += $Matches[1]
        }
    }
    
    if ($dmarcRecords.Count -eq 0) {
        Write-Output-Line "INFO - No DMARC record found" -Level Info
        Write-Output-Line "  See DMARC_RECORD.md for setup instructions" -Level Info
        $global:WarningCount++
        return $false
    }
    
    Write-Output-Line "Found $($dmarcRecords.Count) DMARC record(s):" -Level Info
    
    foreach ($dmarc in $dmarcRecords) {
        Write-Output-Line "  $dmarc" -Level Info
        
        $hasPolicy = $dmarc -match 'p=(none|quarantine|reject)'
        $hasReporting = $dmarc -match 'rua=mailto:'
        
        if ($hasPolicy) {
            Write-Output-Line "  OK - Has DMARC policy" -Level Success
        }
        else {
            Write-Output-Line "  WARN - Missing DMARC policy (p=none|quarantine|reject)" -Level Warning
            $global:WarningCount++
        }
        
        if ($hasReporting) {
            Write-Output-Line "  OK - Has aggregate reporting configured" -Level Success
        }
        else {
            Write-Output-Line "  INFO - No aggregate reporting (rua=mailto:...)" -Level Info
        }
    }
    
    Write-Output-Line "PASS - DMARC record found" -Level Success
    $global:PassCount++
    return $true
}

# Main execution
Write-Output-Line "======================================================" -Level Section
Write-Output-Line "DNS Configuration Verification for Resend" -Level Info
Write-Output-Line "======================================================" -Level Section
Write-Output-Line "Domain: $Domain" -Level Info
if ($UseGoogleDNS) {
    Write-Output-Line "DNS Server: 8.8.8.8 (Google Public DNS)" -Level Info
}
else {
    Write-Output-Line "DNS Server: System default" -Level Info
}
Write-Output-Line "======================================================" -Level Section
Write-Output-Line ""

# Run all checks
$mxDnsResult = Test-MXRecords -Domain $Domain
$spfResult = Test-SPFRecords -Domain $Domain
$dkimResult = Test-DKIMRecord -Domain $Domain
$dmarcResult = Test-DMARCRecord -Domain $Domain

# Summary
Write-Output-Line "`n======================================================" -Level Section
Write-Output-Line "Verification Summary" -Level Section
Write-Output-Line "======================================================" -Level Section
Write-Output-Line "  Pass:   $global:PassCount" -Level Success
Write-Output-Line "  Warnings: $global:WarningCount" -Level Warning
Write-Output-Line "  Errors: $global:ErrorCount" -Level Error
Write-Output-Line "======================================================" -Level Section
Write-Output-Line ""

# Overall result
if ($global:ErrorCount -eq 0) {
    Write-Output-Line "Overall: DNS configuration looks good!" -Level Success
    Write-Output-Line "" -Level Info
    Write-Output-Line "Next steps:" -Level Info
    Write-Output-Line "  1. Add any missing records identified above" -Level Info
    Write-Output-Line "  2. Wait for DNS propagation (5-30 minutes typical)" -Level Info
    Write-Output-Line "  3. Verify domain in Resend dashboard:" -Level Info
    Write-Output-Line "     https://resend.com/domains" -Level Info
    Write-Output-Line "  4. Test sending a test email through Resend" -Level Info
    exit 0
}
else {
    Write-Output-Line "Overall: Issues found - review output above" -Level Error
    Write-Output-Line "" -Level Info
    Write-Output-Line "Required DNS records for Resend:" -Level Info
    Write-Output-Line "  MX Records:" -Level Info
    Write-Output-Line "    - Priority 10: mxa.resend.com" -Level Info
    Write-Output-Line "    - Priority 20: mxb.resend.com (recommended)" -Level Info
    Write-Output-Line "  SPF Record:" -Level Info
    Write-Output-Line "    - Type: TXT, Name: @, Value: v=spf1 include:_spf.resend.com ~all" -Level Info
    Write-Output-Line "  DKIM Record:" -Level Info
    Write-Output-Line "    - Type: TXT, Name: resend._domainkey, Value: v=DKIM1; k=rsa; p=<key>" -Level Info
    Write-Output-Line "  DMARC Record:" -Level Info
    Write-Output-Line "    - Type: TXT, Name: _dmarc, Value: v=DMARC1; p=quarantine; rua=mailto:dmarc@$Domain" -Level Info
    Write-Output-Line "" -Level Info
    Write-Output-Line "Documentation:" -Level Info
    Write-Output-Line "  - SPF_RECORD.md: SPF record setup" -Level Info
    Write-Output-Line "  - DKIM_RECORD.md: DKIM record setup" -Level Info
    Write-Output-Line "  - DMARC_RECORD.md: DMARC record setup" -Level Info
    Write-Output-Line "  - MX_RECORD.md: MX record setup" -Level Info
    exit 1
}