# RetailIQ Module 1.5 — Frontend performance optimization and accessibility

## Before installation
This is an incremental update, not a replacement repository. Start from the
clean committed Module 1.4. Extract this ZIP outside the Git repository, e.g.
Downloads\RetailIQ_Module_1.5. Do not copy the payload manually over project files.
The Python installer verifies previously formatted source hashes (ignoring LF vs
CRLF) and package integrity before writing. It merges npm scripts, TypeScript
includes and Playwright gitignore patterns. If a customized file conflicts,
stop and share the reported path; do not remove the integrity check.

From the RetailIQ root (PowerShell):
```powershell
git status --short
$module = Join-Path $HOME 'Downloads\RetailIQ_Module_1.5'
python "$module\apply-module-1.5.py" --root . --dry-run
if ($LASTEXITCODE -ne 0) { throw "Module preflight failed" }
python "$module\apply-module-1.5.py" --root .
if ($LASTEXITCODE -ne 0) { throw "Module update failed" }
```
Adjust the Downloads folder if you extracted elsewhere. Expect 24 files on a
standard checkout. A repeat invocation after installation reports zero changes
as long as package source files have not been modified or reformatted.

## Install and verify
From the root:
```powershell
cd apps/web
npm install --save-dev --save-exact @playwright/test@1.66.1 @axe-core/playwright@4.14.1 vitest@4.1.12 @vitest/coverage-v8@4.1.12
if ($LASTEXITCODE -ne 0) { throw "Development dependencies failed" }
npm install --save-exact echarts@6.1.0
if ($LASTEXITCODE -ne 0) { throw "Chart dependency update failed" }
npx playwright install chromium --only-shell
if ($LASTEXITCODE -ne 0) { throw "Chromium installation failed" }
npm run format
npm run format:check
```
If Prettier reports anything, format that file again and recheck. Keep the actual
checkout's package-lock.json; npm regenerates it naturally. Do not replace it
with a reconstructed dependency graph. Upgrading Vitest + matching coverage
and ECharts addresses findings in the fresh reconstructed audit; the new audit
gate passed (7 moderate dev-tool findings remain). Do not force dependency updates.

Stop any old server occupying port 4173, then from the project root:
```powershell
cd ../..
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/check-quality.ps1
if ($LASTEXITCODE -ne 0) { throw "Quality gate failed" }
python scripts/check-design-tokens.py
cd apps/web
npm audit --audit-level=high
```

Expected: 22 backend (unchanged), 30 frontend core, 30 React, 10 real Chromium
browser tests, 46 design-token checks, 13 local quality checks. The React
coverage reporter is now Vitest 4; changed coverage instruments make comparisons
with previous Vitest 3 results approximate. The full Windows pipeline and
actual lockfile are to be verified locally.

After automated verification, use:
```powershell
npx vite preview --host 127.0.0.1 --port 4173 --strictPort
```
Verify the Overview and Analytics playground with existing backend as needed.
Lighthouse lab checks and manual screen-reader/keyboard/reflow are described in
docs/engineering/frontend-performance-accessibility.md. Do not mark WCAG
conformance or production Core Web Vitals complete based on local automated scans.

## Commit from the repo root after all verification
```powershell
git status --short
git diff --stat
git diff --check
git add -- apps/web scripts/check-quality.ps1 .github/workflows/quality.yml docs/engineering/frontend-performance-accessibility.md
git diff --cached --check
git diff --cached --stat
git commit -m "perf(web): enforce bundle budgets and accessible browser workflows"
git status --short
git log -1 --oneline
```
Review status before staging. Do not commit browser traces, dist, coverage,
node_modules, or secret files. The ZIP itself belongs outside the repo.

## Verified in reconstructed archive environment
Node 24.24.0, Vite 7.3.8, Vitest 4.1.12, ECharts 6.1.0, Playwright 1.66.1,
axe-core/playwright 4.14.1, Chromium headless shell 158.0.8127.0 (alternate
local executable; default installation in user's checkout uses Playwright).
- TypeScript, ESLint, Prettier, 30 core, 30 React and 10 Chromium tests passed.
- 46 token contrast checks passed.
- Build and manifest budgets passed.
- Initial JavaScript ~139.52 KiB gzip; CSS ~7.89 KiB; estimated initial transfer
  ~148.31 KiB including HTML and logo.
- Analytics incremental estimate ~195.63 KiB; component library ~2.71 KiB.
- High/critical audit gate passed (0 high, 0 critical; 7 moderate dev-tool findings).
- Dry run, full installation, repeated dry run (zero writes), and rejection of
  unexpected local source edits verified on replayed prior module archives.
- Vite still reports a warning for the deferred ECharts chunk >500 kB minified;
  the warning was not hidden, and the initial-route and lazy budgets pass.
- Backend was not changed/retested here; Lighthouse lab and actual Windows lock,
  complete quality pipeline, and screen-reader checks remain local milestones.
