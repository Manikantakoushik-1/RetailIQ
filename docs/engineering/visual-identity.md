# RetailIQ visual identity — Module 1.1

## Scope

This is a presentation-layer upgrade. Existing routes, React providers, API calls, tests,
package manifests and lockfiles are unchanged. The existing stylesheet remains the base;
`src/identity.css` is imported immediately after it to override the semantic tokens and
selected component styles. It is intentionally additive to preserve the verified foundation.
Consolidate the stylesheet during the component-library module, rather than accumulating
unbounded overrides.

## Identity

- Mark: a rising data series and four bars, indigo with a mint accent.
- Typography: locally available Segoe UI / system sans; no external font request.
- Numeric values: tabular numerals; correlation identifiers: system monospace.
- Color: indigo for actions, neutral surfaces, semantic success/warning/error colors.
- Spacing: 4, 8, 12, 16, 20, 24, 32, 48 px.
- Surfaces: 14 px radius; controls: 9 px; restrained shadows.
- Motion: 150 ms interaction transitions, reduced-motion support.
- Chart palette: five theme-specific categorical colors, reserved for later chart components.
  Color must never be the only encoding; use labels, markers and accessible summaries.

## Theme and accessibility

Light/dark/system behavior continues to use the existing theme provider. Selected semantic
text pairs target 4.5:1 and focus/input/chart pairs target 3:1 against their declared
surfaces. `python scripts/check-design-tokens.py` checks these pairs. This is not a full
WCAG audit: actual gradients, states, focus order, reflow, screen-reader behavior and
forced-color behavior need browser testing. Decorative separators are not input borders.

## Verification

1. Run the token check from the repository root.
2. In `apps/web`, run `npm run format` and inspect changes; then run `npm run format:check`.
3. Run `scripts/check-quality.ps1` from the repository root using PowerShell.
4. Verify both themes at 1440, 1024, 768, 390 and 320 CSS pixels; no horizontal scrolling.
5. Verify theme persistence, keyboard focus, drawer, collapse, navigation, connection
   failure/recovery and production preview. Record bundle size against the Module 0.5 baseline.
6. Review and commit only relevant changes. Do not claim formal accessibility certification.

## Limits

No new business functionality, charts, external fonts, official shadcn/Radix components,
new runtime dependency, or backend behavior is introduced. Those are deferred to the
corresponding future modules. The existing API status is live when FastAPI is running;
all business features remain explicitly marked as planned.
