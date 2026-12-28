<#
.SYNOPSIS
    Creates the empty sundial-service-po Lambda (D-099), once. deploy.ps1 then puts the code in.

.DESCRIPTION
    Same shape as sundial-dealer: Node 22, arm64, 1024 MB, 30 s, the shared role. It gets only
    the two time limits it needs, and none of the estimate Lambda's email settings: its secrets
    are read from Secrets Manager through the role.
    Until the code is deployed it answers 503. Refuses to touch a function that already exists.

.EXAMPLE
    .\scripts\create-service-po-lambda.ps1
    .\deploy.ps1 sundial-service-po
#>
[CmdletBinding()]
param()

$ErrorActionPreference = "Continue"
$Region = "us-west-1"
$Fn     = "sundial-service-po"
$Role   = "arn:aws:iam::891377232720:role/sundial-lambda-execution-role"

aws lambda get-function-configuration --function-name $Fn --region $Region --output json 2>$null | Out-Null
if ($LASTEXITCODE -eq 0) { Write-Host "$Fn already exists. Nothing to do: run .\deploy.ps1 $Fn" -ForegroundColor Yellow; exit 0 }

$dir = Join-Path $env:TEMP "sundial-service-po-create"
if (Test-Path $dir) { Remove-Item $dir -Recurse -Force }
New-Item -ItemType Directory -Path $dir | Out-Null
# No BOM: the AWS CLI and Node both trip over one.
$utf8 = New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText("$dir\index.mjs", 'export const handler = async () => ({ statusCode: 503, body: "" });', $utf8)
[IO.File]::WriteAllText("$dir\env.json", '{"Variables":{"SF_FETCH_TIMEOUT_MS":"8000","SUPABASE_FETCH_TIMEOUT_MS":"5000"}}', $utf8)
Compress-Archive -Path "$dir\index.mjs" -DestinationPath "$dir\stub.zip" -Force

aws lambda create-function --function-name $Fn --region $Region --runtime nodejs22.x --architectures arm64 `
    --handler index.handler --role $Role --timeout 30 --memory-size 1024 `
    --environment "file://$dir\env.json" --zip-file "fileb://$dir\stub.zip" --output json | Out-Null
if ($LASTEXITCODE -ne 0) { throw "create-function failed" }
aws lambda wait function-active-v2 --function-name $Fn --region $Region
if ($LASTEXITCODE -ne 0) { throw "$Fn was created but is not active yet. Check it in the Lambda console." }
Remove-Item $dir -Recurse -Force
Write-Host "Created $Fn. Next: .\deploy.ps1 $Fn" -ForegroundColor Green
