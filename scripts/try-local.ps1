# Runs every local check one step at a time and says whether each result is the expected one.
# Usage, from anywhere:  powershell -ExecutionPolicy Bypass -File C:\Dev\Tawanagent\testdesk\scripts\try-local.ps1
#   -SkipInstall   skip npm ci (faster on the second run)
param([switch]$SkipInstall)

$ErrorActionPreference = "Continue"
Set-Location (Split-Path $PSScriptRoot -Parent)
$results = @()

function Step($name, $expect, [scriptblock]$cmd) {
    Write-Host "`n=== $name (expected: $expect) ===" -ForegroundColor Cyan
    & $cmd
    $got = if ($LASTEXITCODE -eq 0) { "pass" } else { "fail" }
    $okay = $got -eq $expect
    $color = if ($okay) { "Green" } else { "Red" }
    Write-Host "--- $name : $got ($(if ($okay) { 'as expected' } else { 'NOT as expected' }))" -ForegroundColor $color
    $script:results += [pscustomobject]@{ Step = $name; Expected = $expect; Got = $got; OK = $okay }
}

$nodeMajor = [int]((node --version) -replace '^v(\d+).*', '$1')
if ($nodeMajor -lt 22) { Write-Host "Node 22.12 or newer is needed (found $(node --version))" -ForegroundColor Red; exit 1 }
Write-Host "Node $(node --version), npm $(npm --version)"
if ($env:TEST_DATABASE_URL) { Write-Host "TEST_DATABASE_URL is set: tests use that database" -ForegroundColor Yellow }
else { Write-Host "No TEST_DATABASE_URL: integration tests run on PGlite in memory (nothing to install)" }

if (-not $SkipInstall) { Step "install (npm ci)" "pass" { npm ci --no-audit --no-fund } }
Step "types match contract" "pass" { npm run gen:api; git diff --quiet -- shared/api.ts }
Step "typecheck" "pass" { npm run typecheck }
Step "lint" "pass" { npm run lint }
Step "unit tests" "pass" { npm run test:unit }
Step "integration tests" "pass" { npm run test:int }

Write-Host "`n=== Summary ===" -ForegroundColor Cyan
$results | Format-Table -AutoSize
if ($results.OK -contains $false) {
    Write-Host "Something is not as expected. Scroll up to the red line and send it to Claude." -ForegroundColor Red
    exit 1
}
Write-Host "All as expected: the checks and the tests pass. The browser tests are separate: python scripts/verify.py e2e" -ForegroundColor Green
