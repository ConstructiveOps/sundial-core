<#
.SYNOPSIS
    Wires the "Request a change" routes (D-098) on the Sundial REST API (API Gateway
    5sktfwldh1, us-west-1, stage prod) to the sundial-notify Lambda:
      GET, POST   /requests                 list / send a request
      GET, PATCH  /requests/{id}            read one / set its status (reviewers)
      POST        /requests/{id}/messages   add a message
    plus OPTIONS for CORS. AWS_PROXY, authorization NONE at the gateway - the Supabase JWT
    and the access rule (Super Admins + CHANGE_REQUEST_REVIEWERS) are checked IN the Lambda.

.DESCRIPTION
    Idempotent. PRECONDITIONS:
      1. sql/2026-12-21_change_requests.sql has been run in the Supabase SQL editor.
      2. Env vars on sundial-notify: CHANGE_REQUEST_REVIEWERS, EMAIL_FROM, EMAIL_REPLY_TO,
         EMAIL_CONFIG_SET (and CHANGE_REQUEST_REVIEWERS on sundial-auth-proxy).
      3. .\deploy.ps1 sundial-notify

.EXAMPLE
    .\scripts\wire-change-request-routes.ps1
    .\scripts\wire-change-request-routes.ps1 -Yes
#>
[CmdletBinding()]
param([switch]$Yes)

$ErrorActionPreference = "Continue"
$Region = "us-west-1"
$ApiId  = "5sktfwldh1"
$Stage  = "prod"
$Fn     = "sundial-notify"
$AcctId = "891377232720"
$Uri    = "arn:aws:apigateway:${Region}:lambda:path/2015-03-31/functions/arn:aws:lambda:${Region}:${AcctId}:function:${Fn}/invocations"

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
if ($LASTEXITCODE -ne 0 -or -not $fnCfg.FunctionArn) { throw "$Fn does not exist yet. Create it in the Lambda console, deploy it, then re-run." }

$root = (Get-Resources | Where-Object { $_.path -eq "/" }).id
if (-not $root) { throw "Could not find root resource." }

Write-Host "==> /requests : GET, POST, OPTIONS" -ForegroundColor Cyan
$requests = Ensure-Resource $root "requests"
foreach ($m in @("GET", "POST", "OPTIONS")) { Wire-Method $requests $m }

Write-Host "==> /requests/{id} : GET, PATCH, OPTIONS" -ForegroundColor Cyan
$one = Ensure-Resource $requests "{id}"
foreach ($m in @("GET", "PATCH", "OPTIONS")) { Wire-Method $one $m }

Write-Host "==> /requests/{id}/messages : POST, OPTIONS" -ForegroundColor Cyan
$messages = Ensure-Resource $one "messages"
foreach ($m in @("POST", "OPTIONS")) { Wire-Method $messages $m }

Write-Host "==> Lambda invoke permission (apigateway)" -ForegroundColor Cyan
aws lambda add-permission --function-name $Fn --region $Region `
    --statement-id "apigw-requests" --action "lambda:InvokeFunction" `
    --principal apigateway.amazonaws.com --source-arn "arn:aws:execute-api:${Region}:${AcctId}:${ApiId}/*/*/requests" --output json 2>$null | Out-Null
aws lambda add-permission --function-name $Fn --region $Region `
    --statement-id "apigw-requests-sub" --action "lambda:InvokeFunction" `
    --principal apigateway.amazonaws.com --source-arn "arn:aws:execute-api:${Region}:${AcctId}:${ApiId}/*/*/requests/*" --output json 2>$null | Out-Null
Write-Host "  (an 'already exists' error here is harmless - permission is in place)" -ForegroundColor DarkGray

if (-not $Yes) {
    $ans = Read-Host "Deploy API to '$Stage' now? LIVE production change. (y/N)"
    if ($ans -ne "y") { Write-Host "Routes created but NOT live until you deploy." -ForegroundColor Yellow; exit 0 }
}
Write-Host "==> create-deployment -> $Stage" -ForegroundColor Cyan
aws apigateway create-deployment --rest-api-id $ApiId --region $Region --stage-name $Stage `
    --description "Change request routes -> $Fn (D-098)" --output json | Out-Null
if ($LASTEXITCODE -ne 0) { throw "create-deployment failed" }
Write-Host "SUCCESS. Try it: GET https://$ApiId.execute-api.$Region.amazonaws.com/$Stage/requests (with a Super Admin's portal JWT)" -ForegroundColor Green
