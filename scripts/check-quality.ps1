$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$python = Join-Path $root 'apps/api/.venv/Scripts/python.exe'
if (-not (Test-Path $python -PathType Leaf)) {
    throw "Backend virtual environment not found: $python"
}
$npm = (Get-Command npm.cmd -ErrorAction Stop).Source

function Invoke-Check {
    param([string]$Name, [scriptblock]$Command)
    Write-Host "`n[RUN] $Name" -ForegroundColor Cyan
    & $Command
    if ($LASTEXITCODE -ne 0) {
        throw "$Name failed (exit $LASTEXITCODE)"
    }
    Write-Host "[PASS] $Name" -ForegroundColor Green
}

Push-Location (Join-Path $root 'apps/api')
try {
    Invoke-Check 'Python dependencies' { & $python -m pip check }
    Invoke-Check 'Backend lint' { & $python -m ruff check retailiq_api tests alembic }
    Invoke-Check 'Backend formatting' { & $python -m ruff format --check retailiq_api tests alembic }
    Invoke-Check 'Python syntax' { & $python -m compileall -q retailiq_api tests alembic }
    Invoke-Check 'Backend tests, PostgreSQL integration and coverage' {
        & $python -m pytest -q --cov=retailiq_api --cov-report=term-missing --cov-report=xml:coverage.xml --cov-fail-under=85 --junitxml=test-results.xml
    }
} finally { Pop-Location }

Push-Location (Join-Path $root 'apps/web')
try {
    Invoke-Check 'Frontend lint' { & $npm run lint }
    Invoke-Check 'Frontend formatting' { & $npm run format:check }
    Invoke-Check 'Frontend types' { & $npm run typecheck }
    Invoke-Check 'Frontend core tests' { & $npm run test:core }
    Invoke-Check 'React tests and coverage' { & $npm run test:coverage }
    Invoke-Check 'Frontend production build' { & $npm run build }
    Invoke-Check 'Frontend bundle budgets' { & $npm run check:bundle }
    Invoke-Check 'Browser accessibility and behavior' { & $npm run test:browser }
} finally { Pop-Location }
Write-Host "`nAll local code quality checks passed. Security audits are separate." -ForegroundColor Green
