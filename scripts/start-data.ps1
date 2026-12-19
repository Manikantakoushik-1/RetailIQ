$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$dataPath = Join-Path $root 'infra/data'
$envPath = Join-Path $dataPath '.env.data'
$composePath = Join-Path $dataPath 'compose.yml'

if (-not (Test-Path $composePath -PathType Leaf)) {
    throw "Module 2.1 database configuration not found."
}
$docker = (Get-Command docker.exe `
    -CommandType Application `
    -ErrorAction Stop |
    Select-Object -First 1).Source

& $docker info --format '{{.ServerVersion}}'
if ($LASTEXITCODE -ne 0) {
    throw "Docker is not running. Start Docker Desktop and retry."
}
& $docker compose version
if ($LASTEXITCODE -ne 0) {
    throw "Docker Compose v2 is required."
}

if (-not (Test-Path $envPath -PathType Leaf)) {
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $rng.GetBytes($bytes)
    } finally {
        $rng.Dispose()
    }
    $password = [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
    @(
        "RETAILIQ_DB_PASSWORD=$password"
        "RETAILIQ_DATABASE_URL=postgresql+psycopg://retailiq:${password}@127.0.0.1:5433/retailiq?sslmode=disable"
        "RETAILIQ_TEST_DATABASE_URL=postgresql+psycopg://retailiq:${password}@127.0.0.1:5433/retailiq_test?sslmode=disable"
    ) | Set-Content -Path $envPath -Encoding ascii
    Write-Host 'Created private local database configuration.' -ForegroundColor Green
} else {
    Write-Host 'Reusing existing database configuration.' -ForegroundColor Cyan
}

& $docker compose --project-name retailiq-data --env-file $envPath -f $composePath up -d --wait
if ($LASTEXITCODE -ne 0) {
    throw "Database startup failed. Inspect Docker Desktop or compose logs; do not delete the volume."
}

& $docker compose --project-name retailiq-data --env-file $envPath -f $composePath ps
if ($LASTEXITCODE -ne 0) {
    throw "Unable to inspect the database service."
}
Write-Host 'PostgreSQL container is started. Apply migrations before using the API.' -ForegroundColor Green
