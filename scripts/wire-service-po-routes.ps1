<#
.SYNOPSIS
    Wires the service purchase-order routes on the Sundial REST API (API Gateway 5sktfwldh1,
    us-west-1, stage prod) to the sundial-service-po Lambda (D-099, Phase 2):
      GET, POST   /service/jobs/{id}/pos       the work order's POs; a new draft
      GET, PATCH  /service/pos/{id}            read; edit a draft
      POST        /service/pos/{id}/cancel     cancel a draft
      POST        /service/pos/{id}/push | refresh | resolve | credits
                                               closed: the Lambda refuses them (gate.js)
      GET         /service/po-vendors, /service/po-items   the two pickers
    plus OPTIONS (204, CORS) on each. AWS_PROXY, authorization NONE at the gateway: the
    Supabase JWT is checked IN the Lambda (action service.po.write: Admin / Executive).

.DESCRIPTION
    Idempotent (same conventions as wire-dealer-routes.ps1). PRECONDITIONS, in this order:
      1. Sundial_PO__c.Request_Id__c is in Salesforce (salesforce/service-po-2026-12/README.md).
      2. .\scripts\create-service-po-lambda.ps1, then .\deploy.ps1 sundial-service-po
      3. .\deploy.ps1 sundial-auth-proxy, so /auth/me advertises service.po.write.
    Nothing here calls Acumatica.

.EXAMPLE
    .\scripts\wire-service-po-routes.ps1
    .\scripts\wire-service-po-routes.ps1 -Yes
#>
[CmdletBinding()]
param([switch]$Yes)

$ErrorActionPreference = "Continue"
$Region = "us-west-1"
$ApiId  = "5sktfwldh1"
$Stage  = "prod"
$Fn     = "sundial-service-po"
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
if ($LASTEXITCODE -ne 0 -or -not $fnCfg.FunctionArn) { throw "$Fn does not exist yet. Run .\scripts\create-service-po-lambda.ps1 and .\deploy.ps1 sundial-service-po, then re-run." }

$all = Get-Resources
$service = ($all | Where-Object { $_.path -eq "/service" }).id
$job     = ($all | Where-Object { $_.path -eq "/service/jobs/{id}" }).id
if (-not $service -or -not $job) { throw "/service or /service/jobs/{id} is missing. Run wire-service-estimate-routes.ps1 first." }

function Wire-Path($parentId, $part, $methods) {
    Write-Host "==> $part : $($methods -join ', '), OPTIONS" -ForegroundColor Cyan
    $id = Ensure-Resource $parentId $part
    foreach ($m in @($methods) + "OPTIONS") { Wire-Method $id $m }
}

Wire-Path $job "pos" @("GET", "POST")
$pos = Ensure-Resource $service "pos"
Wire-Path $pos "{id}" @("GET", "PATCH")
$one = Ensure-Resource $pos "{id}"
foreach ($part in @("cancel", "push", "refresh", "resolve", "credits")) { Wire-Path $one $part @("POST") }
Wire-Path $service "po-vendors" @("GET")
Wire-Path $service "po-items" @("GET")

Write-Host "==> Lambda invoke permission (apigateway)" -ForegroundColor Cyan
aws lambda add-permission --function-name $Fn --region $Region `
    --statement-id "apigw-service-po" --action "lambda:InvokeFunction" `
    --principal apigateway.amazonaws.com --source-arn "arn:aws:execute-api:${Region}:${AcctId}:${ApiId}/*/*/service/*" --output json 2>$null | Out-Null
Write-Host "  (an 'already exists' error here is harmless - permission is in place)" -ForegroundColor DarkGray

if (-not $Yes) {
    $ans = Read-Host "Deploy API to '$Stage' now? LIVE production change. (y/N)"
    if ($ans -ne "y") { Write-Host "Routes created but NOT live until you deploy." -ForegroundColor Yellow; exit 0 }
}
Write-Host "==> create-deployment -> $Stage" -ForegroundColor Cyan
aws apigateway create-deployment --rest-api-id $ApiId --region $Region --stage-name $Stage `
    --description "Add service PO routes -> $Fn" --output json | Out-Null
if ($LASTEXITCODE -ne 0) { throw "create-deployment failed" }
Write-Host "SUCCESS. Try it: GET https://$ApiId.execute-api.$Region.amazonaws.com/$Stage/service/po-items (with an Admin's portal JWT)" -ForegroundColor Green
