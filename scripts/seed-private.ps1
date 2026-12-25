$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$docker = (Get-Command docker -CommandType Application | Select-Object -First 1).Source
$argsBase = @("compose", "--env-file", "infra/production/.env.local", "-f", "infra/production/compose.yml", "run", "--rm", "--no-deps", "provision", "python")
& $docker @argsBase -m retailiq_api.data.ingest_cli import --file /srv/sample.csv --dataset retail-demo --name "Synthetic retail demo" --currency GBP --source-timezone UTC
if ($LASTEXITCODE -ne 0) { throw "Sample import failed." }
foreach ($module in @("ml", "value", "recommendations")) {
    & $docker @argsBase -m "retailiq_api.$module.cli" demo --activate
    if ($LASTEXITCODE -ne 0) { throw "$module demo model failed." }
}
Write-Host "Synthetic fixtures and model artifacts prepared in private volumes."
