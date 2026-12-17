<#
.SYNOPSIS
    Puts the homeowner Wi-Fi form live on the backend (D-095):
      1. API Gateway (5sktfwldh1, us-west-1, stage prod):
           GET  /public/wifi/{token}   the form's greeting (first name, company, expired or not)
           POST /public/wifi/{token}   { networkName, password } -> Customer + its open projects
         plus OPTIONS, AWS_PROXY to sundial-service-public, authorization NONE (the link's
         token is the whole credential; the page keeps it in the URL #fragment, so it is never
         in a server log, and the Lambda stores only its SHA-256).
      2. sundial-service-public gets the email settings it needs (EMAIL_FROM, EMAIL_REPLY_TO,
         EMAIL_CONFIG_SET, SES_REGION) copied from sundial-comment-notify where missing, and
         WIFI_FORM_SEND_MODE=test unless it is already set. MERGED: every existing variable
         is read first and written back.
      3. An inline policy "sundial-wifi-form" on the function's own role: ses:SendEmail only.
      4. EventBridge rule sundial-wifi-form-tick, rate(15 minutes), invoking
         sundial-service-public with { "task": "wifi-sweep" }.

    The send switch, WIFI_FORM_SEND_MODE on sundial-service-public:
      off   nothing is sent
      test  (default) only customers whose name starts "ZZ" are emailed
      live  every new battery customer; set it only once the wording is approved

.DESCRIPTION
    Idempotent. PRECONDITIONS, in this order:
      1. salesforce/wifi-fields-2026-12-17 deployed and its permission set assigned
         (without the fields the sweep's query fails; it logs and sends nothing).
      2. .\deploy.ps1 sundial-service-public
    Needs the same admin credentials as the other wire-*.ps1 scripts.

.EXAMPLE
    .\scripts\wire-wifi-form.ps1
    .\scripts\wire-wifi-form.ps1 -Yes
#>
[CmdletBinding()]
param([switch]$Yes)

$ErrorActionPreference = "Continue"
$Region   = "us-west-1"
$ApiId    = "5sktfwldh1"
$Stage    = "prod"
$Fn       = "sundial-service-public"
$AcctId   = "891377232720"
$Source   = "sundial-comment-notify"
$Rule     = "sundial-wifi-form-tick"
$Schedule = "rate(15 minutes)"
$EmailVars = @("EMAIL_FROM", "EMAIL_REPLY_TO", "EMAIL_CONFIG_SET", "SES_REGION")
$Uri = "arn:aws:apigateway:${Region}:lambda:path/2015-03-31/functions/arn:aws:lambda:${Region}:${AcctId}:function:${Fn}/invocations"

$Tmp = Join-Path $env:TEMP "sundial-wifi-form-wire"
New-Item -ItemType Directory -Force $Tmp | Out-Null
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
function Write-Json($name, $obj) {
    $path = Join-Path $Tmp $name
    [System.IO.File]::WriteAllText($path, (ConvertTo-Json -InputObject $obj -Depth 10 -Compress), $Utf8NoBom)
    return "file://$($path -replace '\\','/')"
}
function Get-Resources { (aws apigateway get-resources --rest-api-id $ApiId --region $Region --limit 500 --output json | ConvertFrom-Json).items }
function Ensure-Resource($parentId, $part) {
    $ex = (Get-Resources | Where-Object { $_.parentId -eq $parentId -and $_.pathPart -eq $part }).id
    if ($ex) { Write-Host "  resource '$part' exists ($ex)"; return $ex }
    $c = aws apigateway create-resource --rest-api-id $ApiId --region $Region --parent-id $parentId --path-part $part --output json | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0 -or -not $c.id) { throw "create-resource '$part' failed (need apigateway:POST)" }
    Write-Host "  created resource '$part' ($($c.id))"
    return $c.id
}
function Wire-Method($resourceId, $method) {
    aws apigateway put-method --rest-api-id $ApiId --region $Region --resource-id $resourceId `
        --http-method $method --authorization-type NONE --no-api-key-required --output json 2>$null | Out-Null
    aws apigateway put-integration --rest-api-id $ApiId --region $Region --resource-id $resourceId `
        --http-method $method --type AWS_PROXY --integration-http-method POST --uri $Uri --output json | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "put-integration $method failed on $resourceId" }
    Write-Host "  wired $method -> AWS_PROXY -> $Fn" -ForegroundColor Green
}

Write-Host "==> Verifying $Fn exists..." -ForegroundColor Cyan
$fnCfg = aws lambda get-function-configuration --function-name $Fn --region $Region --output json | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or -not $fnCfg.FunctionArn) { throw "$Fn does not exist. Deploy it first: .\deploy.ps1 $Fn" }

# --- 1. Routes -------------------------------------------------------------------------------
$root = (Get-Resources | Where-Object { $_.path -eq "/" }).id
if (-not $root) { throw "Could not find root resource." }
Write-Host "==> /public/wifi/{token} : GET, POST, OPTIONS" -ForegroundColor Cyan
$public = Ensure-Resource $root "public"
$wifi   = Ensure-Resource $public "wifi"
$token  = Ensure-Resource $wifi "{token}"
foreach ($m in @("GET", "POST", "OPTIONS")) { Wire-Method $token $m }
# The existing statement apigw-service-public already covers /*/*/public/*; re-adding is harmless.
aws lambda add-permission --function-name $Fn --region $Region `
    --statement-id "apigw-service-public" --action "lambda:InvokeFunction" `
    --principal apigateway.amazonaws.com --source-arn "arn:aws:execute-api:${Region}:${AcctId}:${ApiId}/*/*/public/*" --output json 2>$null | Out-Null

# --- 2. Email settings + send switch (merged) -----------------------------------------------
Write-Host "==> Email settings and WIFI_FORM_SEND_MODE on $Fn" -ForegroundColor Cyan
$vars = @{}
if ($fnCfg.Environment -and $fnCfg.Environment.Variables) {
    foreach ($p in $fnCfg.Environment.Variables.PSObject.Properties) { $vars[$p.Name] = $p.Value }
}
$srcCfg = aws lambda get-function-configuration --function-name $Source --region $Region --output json | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw "could not read $Source's configuration" }
$changed = @()
foreach ($k in $EmailVars) {
    $have = $vars.ContainsKey($k) -and $vars[$k]
    $src = $null
    if ($srcCfg.Environment -and $srcCfg.Environment.Variables) { $src = $srcCfg.Environment.Variables.$k }
    if (-not $have -and $src) { $vars[$k] = $src; $changed += $k }
}
if (-not $vars["WIFI_FORM_SEND_MODE"]) { $vars["WIFI_FORM_SEND_MODE"] = "test"; $changed += "WIFI_FORM_SEND_MODE=test" }
if (-not $vars["EMAIL_FROM"]) { throw "EMAIL_FROM is set on neither $Fn nor $Source - set it on $Fn by hand, then re-run." }
if ($changed.Count -gt 0) {
    $envFile = Write-Json "env.json" @{ Variables = $vars }
    aws lambda update-function-configuration --function-name $Fn --region $Region --environment $envFile --output json | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "update-function-configuration (environment) failed" }
    aws lambda wait function-updated --function-name $Fn --region $Region
    Write-Host "  added: $($changed -join ', ') ($(@($vars.Keys).Count) variables in all)" -ForegroundColor Green
} else {
    Write-Host "  already set; send mode is '$($vars["WIFI_FORM_SEND_MODE"])'" -ForegroundColor Green
}
Remove-Item (Join-Path $Tmp "env.json") -ErrorAction SilentlyContinue

# --- 3. SES permission on the function's own role ----------------------------------------------
$roleName = ($fnCfg.Role -split '/')[-1]
Write-Host "==> IAM: inline policy sundial-wifi-form on $roleName (ses:SendEmail)" -ForegroundColor Cyan
$policy = @{ Version = "2012-10-17"; Statement = @(@{ Sid = "WifiFormEmail"; Effect = "Allow"; Action = "ses:SendEmail"; Resource = "*" }) }
$pf = Write-Json "policy.json" $policy
aws iam put-role-policy --role-name $roleName --policy-name "sundial-wifi-form" --policy-document $pf --output json | Out-Null
if ($LASTEXITCODE -ne 0) { throw "put-role-policy failed (need iam:PutRolePolicy)" }

# --- 4. The sweep --------------------------------------------------------------------------
Write-Host "==> EventBridge rule '$Rule' ($Schedule) -> $Fn { task: wifi-sweep }" -ForegroundColor Cyan
$ruleOut = aws events put-rule --name $Rule --region $Region --schedule-expression $Schedule --state ENABLED `
    --description "Sundial: email the Wi-Fi form to new battery customers (D-095)" --output json | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or -not $ruleOut.RuleArn) { throw "events put-rule $Rule failed" }
$ruleInput = @{ task = "wifi-sweep" } | ConvertTo-Json -Compress
$targets = Write-Json "targets.json" @(@{ Id = $Fn; Arn = $fnCfg.FunctionArn; Input = $ruleInput })
aws events put-targets --rule $Rule --region $Region --targets $targets --output json | Out-Null
if ($LASTEXITCODE -ne 0) { throw "events put-targets $Rule failed" }
aws lambda add-permission --function-name $Fn --region $Region `
    --statement-id "events-$Rule" --action "lambda:InvokeFunction" `
    --principal events.amazonaws.com --source-arn $ruleOut.RuleArn --output json 2>$null | Out-Null

# --- Deploy the API stage ---------------------------------------------------------------------
if (-not $Yes) {
    $ans = Read-Host "Deploy API to '$Stage' now? LIVE production change. (y/N)"
    if ($ans -ne "y") { Write-Host "Routes created but NOT live until you deploy." -ForegroundColor Yellow; exit 0 }
}
aws apigateway create-deployment --rest-api-id $ApiId --region $Region --stage-name $Stage `
    --description "Add the Wi-Fi form routes -> $Fn (D-095)" --output json | Out-Null
if ($LASTEXITCODE -ne 0) { throw "create-deployment failed" }
Write-Host "SUCCESS: https://$ApiId.execute-api.$Region.amazonaws.com/$Stage/public/wifi/{token}; sweep every 15 minutes." -ForegroundColor Green
