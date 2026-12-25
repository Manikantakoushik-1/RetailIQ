$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$docker = (Get-Command docker -CommandType Application | Select-Object -First 1).Source
$envFile = Join-Path $root "infra/production/.env.local"
if (-not (Test-Path $envFile)) {
    function New-Secret {
        $bytes = New-Object byte[] 32
        $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
        try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
        return ([BitConverter]::ToString($bytes).Replace("-", "").ToLowerInvariant())
    }
    $owner = New-Secret
    $reader = New-Secret
    $viewer = New-Secret
    @("RETAILIQ_OWNER_PASSWORD=$owner", "RETAILIQ_READER_PASSWORD=$reader", "RETAILIQ_VIEWER_PASSWORD=$viewer") |
        Set-Content -Encoding Ascii -Path $envFile
}
& $docker info --format '{{.ServerVersion}}'
if ($LASTEXITCODE -ne 0) { throw "Start Docker Desktop first." }
& $docker compose --env-file $envFile -f infra/production/compose.yml config --quiet
if ($LASTEXITCODE -ne 0) { throw "Compose configuration invalid." }
& $docker compose --env-file $envFile -f infra/production/compose.yml up --build -d
if ($LASTEXITCODE -ne 0) { throw "Private deployment start failed." }
& $docker compose --env-file $envFile -f infra/production/compose.yml ps -a
Write-Host "Open http://127.0.0.1:8080 after the app starts. User: viewer."
Write-Host "Retrieve the viewer password locally from infra/production/.env.local. Do not share or commit that file."
