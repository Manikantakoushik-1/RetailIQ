# RetailIQ quality and CI foundation

Status: Module 0.5 implementation; verify locally and on GitHub before marking complete.

## Local quality gate

From the repository root on Windows, run `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/check-quality.ps1` after installing the tooling and adding npm scripts below. The process-scoped execution policy does not change system policy. Review the script before running it. No API server or database is required.

Backend: Ruff lint and formatting, compileall, pip check, pytest and 85% minimum statement coverage across `retailiq_api`. Frontend: focused TypeScript/React hooks lint rules, Prettier, strict TypeScript, core Node tests, Vitest coverage and production build. Frontend coverage is initially reported, not gated. Existing source may require a one-time formatting pass.

## Frontend tooling

From `apps/web` after `npm ci`, read the installed Vitest version and install matching coverage support. Windows PowerShell:

```powershell
$vitestVersion = node -p "require('./node_modules/vitest/package.json').version"
npm install --save-dev --save-exact eslint@9.39.1 typescript-eslint@8.48.0 eslint-plugin-react-hooks@5.2.0 prettier@3.7.4 "@vitest/coverage-v8@$vitestVersion"
npm pkg set 'scripts.lint=eslint src tests vite.config.ts --max-warnings 0' 'scripts.format=prettier --write src tests vite.config.ts' 'scripts.format:check=prettier --check src tests vite.config.ts' 'scripts.test:coverage=vitest run --coverage --coverage.reporter=text --coverage.reporter=lcov --coverage.reporter=html'
```

Commit package.json and package-lock.json together. Do not edit the lockfile by hand.

## CI

`.github/workflows/quality.yml` runs on pushes, pull requests and manual dispatch. Backend, frontend and dependency security jobs are independent; the final Quality gate requires all three to succeed. It uses Python 3.12 and Node 24 on Ubuntu. Local Windows checks complement, not replace, Linux CI. Reports and frontend build artifacts are retained for 14 days. This is CI/build artifact generation, not automated deployment.

## Security

Python audit uses pip-audit in a separate environment against the pinned backend requirement files. npm audit fails on high or critical findings. Audit outages and vulnerabilities must be investigated, not silently bypassed. Audit coverage is limited to known dependency advisories, not application security. GitHub Actions use major tags for now; pin reviewed commit SHAs before a hardened release. Dependabot proposes dependency updates weekly; review PRs and rerun tests.

## Repository controls

After a successful workflow run, configure a branch ruleset if the repository plan permits it: require pull requests and the Quality gate status check for the default branch. Do not require a reviewer you do not have. Do not claim branch protection is enabled until checked. Use a private repository if not ready to publish.

## Definition of done

- Local quality checks succeed; backend coverage >=85%; React and core tests pass.
- Python and npm audits are reviewed; no blocking findings remain.
- Lockfile committed; generated reports and secret files excluded.
- GitHub workflow succeeds if a remote is configured; otherwise record hosted CI as pending.
- No application behavior change intended; formatting-only changes are reviewed.
