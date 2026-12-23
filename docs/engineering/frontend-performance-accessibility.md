# Frontend performance and accessibility — Module 1.5

## Scope
No API, database, authentication, business data or public telemetry change.
Preserve the existing design tokens, navigation and synthetic analytics data.
The initial workspace is still eager; component library and analytics are lazy
routes with a named loading state and a contained error boundary. Recovery from
a stale or failed chunk uses a full reload because React.lazy caches rejection.
Analytics CSS follows the route; Tailwind scans only the application source.
The small prepaint theme script uses the existing local-storage preference,
falls back to OS preference, and makes no network requests. A future strict
CSP must hash this fixed inline script or replace it with a reviewed external
bootstrap; do not permit arbitrary inline scripts merely to support it.
Chart filtering retains the same ECharts instances and observers while data and
theme updates apply new options; clean up on unmount or when data becomes empty.
The table intentionally resets on dashboard filters, as before.

## Regression budgets
`npm run build` generates Vite's manifest; `npm run check:bundle` traverses only
static import edges, deduplicates assets, includes entry HTML and the brand SVG,
and checks incremental lazy route cost against the initial graph.
The checker fails if either route becomes eager, a manifest asset is absent,
or a compressed budget is exceeded. Gzip estimates represent built bytes,
not network timing, HTTP overhead, cache behavior, actual Brotli compression,
CPU execution time, or concurrent-user capacity.

| Budget | Maximum (KiB, 1024 bytes) |
| --- | ---: |
| Initial JavaScript | 150 |
| Initial CSS | 12 |
| Initial estimated transfer | 165 |
| Analytics incremental transfer | 220 |
| Component library incremental transfer | 30 |

Treat these as starting engineering guardrails; do not raise limits merely to
silence a failure. Investigate new dependencies/duplicate imports first.
A large deferred ECharts minified chunk can still trigger Vite's warning;
the warning is not disabled. Profile module parse and execution before
restructuring chart libraries or introducing arbitrary vendor chunks.

## Browser quality and accessibility
From apps/web install the exact browser test dependencies and targeted maintenance upgrades:
```powershell
npm install --save-dev --save-exact @playwright/test@1.66.1 @axe-core/playwright@4.14.1 vitest@4.1.12 @vitest/coverage-v8@4.1.12
npm install --save-exact echarts@6.1.0
npx playwright install chromium --only-shell
npm run format
npm run format:check
npm run build
npm run check:bundle
npm run test:browser
```
The reconstructed older dependency graph reported a critical Vitest/tinypool
advisory and an ECharts advisory. The tested commands migrate Vitest and its
coverage provider together (keeping Vite 7) and ECharts within major 6. Do not
use a forced audit fix. The reconstructed graph after the targeted upgrades passed the high/critical
audit gate (0 high, 0 critical; 7 moderate lint-tooling findings remain).
The target checkout must run its own npm audit after regenerating its lockfile.
Review remaining moderate findings separately; this is not a zero-vulnerability
claim. Coverage instrumentation changed with Vitest 4, so compare future
coverage trends with the new baseline rather than directly with Vitest 3.

The browser suite starts a production preview on 127.0.0.1:4173, uses a mocked
status response, and runs axe across light/dark overview, component showcase,
and analytics pages. It checks keyboard focus, command palette, mobile drawer
and table scrolling, chart reuse/reconciliation, and independent lazy chunks.
Port 4173 must be free. Default tests use the Playwright-managed Chromium.
An optional PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH can select an already installed
compatible Chromium for a controlled environment. CI installs Chromium with
OS dependencies and archives browser diagnostics on failure.
The local gate now has 13 checks and CI runs the same two new gates.

Automated scans cover only machine-detectable rules, selected states and the
tested viewport/browser. Verify in a real browser at 320px, 375px, tablet and
desktop; use 200% zoom, keyboard-only navigation, Windows High Contrast,
reduced motion, a screen reader (NVDA or equivalent), visible focus, zoom/reflow,
and expanded chart values. Inspect errors, focus restoration and any axe
incomplete/manual review findings. Do not claim WCAG 2.2 AA conformance from axe
alone. Reference: https://www.w3.org/TR/WCAG22/

## Core Web Vitals and Lighthouse
Open the production preview (not Vite development server) in Chrome.
For overview and analytics, run Lighthouse Performance and Accessibility using
a consistent mobile emulation and three cold runs; record median results by
route, browser version, device/CPU throttling, network and date.
Suggested performance/accessibility scores >=90 and >=95 are aspirational
project targets; investigate failures, do not falsify or skip them. Lighthouse
reports lab data, not a production service-level objective or WCAG certificate.
Record LCP, CLS and Total Blocking Time in lab. INP requires interaction and
representative field samples; TBT is not INP. Google's good field thresholds
are LCP <=2.5s, INP <=200ms and CLS <=0.1 at the 75th percentile, separately
for mobile and desktop. Reference: https://web.dev/articles/vitals
No analytics SDK or field collection is shipped; future privacy-reviewed
real-user measurement and load testing are required.

## Tests and definition of done
22 unchanged backend + 30 core + 30 React = 82 application tests expected,
plus 10 browser tests (92 total). 46 design-token checks and 13 local quality
checks. Production chunk report, keyboard/mobile verification, lab Lighthouse
results, npm audit (no high/critical issues), clean Git commit, and hosted CI
when a configured remote is available. Keep package and lockfile together;
never commit generated dist, coverage, Playwright diagnostics or secret files.
