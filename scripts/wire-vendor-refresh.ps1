<#
.SYNOPSIS
    Puts the Acumatica vendor list on a schedule (D-099): ONE EventBridge rule,
      sundial-cache-sync-vendors   cron(20 12 * * ? *)  = 5:20 AM Arizona, every day
    targeting sundial-cache-sync with { "task": "vendors", "intervalMinutes": 1440 }.
    20 minutes after the tax tables, so the two never call Acumatica together.

.DESCRIPTION
    THIS SCRIPT NEVER CALLS ACUMATICA. The first refresh is one manual run, made only when Tim
    says so (docs/integrations/acumatica-vendors.md). Run this after it came back "ok".
    Idempotent (put-rule / put-targets overwrite; an existing permission is harmless).

    PRECONDITIONS: sql/2026-12-28_service_po.sql run; .\deploy.ps1 sundial-cache-sync; the
    manual run ok. Needs events:PutRule, events:PutTargets, lambda:AddPermission.

.EXAMPLE
    .\scripts\wire-vendor-refresh.ps1 -ManualRunWasOk
#>
[CmdletBinding()]
param([switch]$ManualRunWasOk)

if (-not $ManualRunWasOk) { throw "Do the one manual vendor refresh first (docs/integrations/acumatica-vendors.md). When it says ok, run this again with -ManualRunWasOk." }

$ErrorActionPreference = "Continue"
$Region = "us-west-1"
$Fn     = "sundial-cache-sync"
$Rule   = "sundial-cache-sync-vendors"
$Cron   = "cron(20 12 * * ? *)"   # 12:20 UTC = 5:20 AM Arizona (no daylight saving)

$Tmp = Join-Path $env:TEMP "sundial-vendors-wire"
New-Item -ItemType Directory -Force $Tmp | Out-Null
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
function Write-Json($name, $obj) {
    $path = Join-Path $Tmp $name
    [System.IO.File]::WriteAllText($path, (ConvertTo-Json -InputObject $obj -Depth 10 -Compress), $Utf8NoBom)
    return "file://$($path -replace '\\','/')"
}

Write-Host "==> Verifying $Fn exists..." -ForegroundColor Cyan
$fnCfg = aws lambda get-function-configuration --function-name $Fn --region $Region --output json | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or -not $fnCfg.FunctionArn) { throw "$Fn does not exist. Deploy it first: .\deploy.ps1 $Fn" }

Write-Host "==> EventBridge rule '$Rule' ($Cron) -> $Fn" -ForegroundColor Cyan
$r = aws events put-rule --name $Rule --region $Region --schedule-expression $Cron --state ENABLED `
    --description "Sundial: Acumatica vendor list, daily (D-099)" --output json | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or -not $r.RuleArn) { throw "events put-rule failed (need events:PutRule)" }
$ruleInput = @{ task = "vendors"; intervalMinutes = 1440 } | ConvertTo-Json -Compress
$targets = Write-Json "targets.json" @(@{ Id = $Fn; Arn = $fnCfg.FunctionArn; Input = $ruleInput })
aws events put-targets --rule $Rule --region $Region --targets $targets --output json | Out-Null
if ($LASTEXITCODE -ne 0) { throw "events put-targets failed (need events:PutTargets)" }
aws lambda add-permission --function-name $Fn --region $Region `
    --statement-id "events-$Rule" --action "lambda:InvokeFunction" `
    --principal events.amazonaws.com --source-arn $r.RuleArn --output json 2>$null | Out-Null

$d = aws events describe-rule --name $Rule --region $Region --output json | ConvertFrom-Json
Write-Host ("  {0}  {1}  {2}" -f $d.Name, $d.ScheduleExpression, $d.State) -ForegroundColor Green
Write-Host ""
Write-Host "Check tomorrow in the Supabase SQL editor:" -ForegroundColor Green
Write-Host "  select ok, finished_at, rows_upserted, error from public.cache_sync_runs where object = 'vendors' order by started_at desc limit 3;"
