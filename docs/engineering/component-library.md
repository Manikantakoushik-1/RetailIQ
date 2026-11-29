# RetailIQ component library — Module 1.2

## Architecture

Application-owned, shadcn-style wrappers around native controls and Radix UI
primitives. This is not an official shadcn CLI-generated installation. Existing
Button and Card contracts are unchanged. Keep tokens in identity.css; the
new components.css contains only scoped component rules. Consolidation of
legacy style rules is deferred until a dedicated, visually tested refactor.

| Component | Contract |
|---|---|
| InputField / SelectField | Native props, required label, optional hint/error, unique IDs |
| CheckboxField | Native checked/onChange and label |
| Modal | Controlled open/onOpenChange, accessible title and description |
| ActionMenu | Named actions with stable IDs, callbacks and disabled state |
| HelpTooltip | Nonessential supporting text; accessible trigger name required |
| StatusBadge / Notice | Semantic tone and textual status; optional dismissal |
| LoadingState / EmptyState | Explicit state labels and optional action |

Use local form state for draft values and TanStack Query for actual server state.
The /design-system showcase is local-only demonstration data, not persistent
customer or campaign functionality. No new backend endpoints are required.
Notification feedback is inline and dismissible, not a global toast queue.

## Acceptance

Run all prior checks, six new React tests, and the 46 contrast checks. Inspect
light/dark mode, 320px and desktop layouts, native input labels, focus return,
modal Escape and Tab behavior, menu arrow navigation, and tooltip on focus.
Record actual bundle size. This is not a WCAG certification. Production build,
package audit and full React tests must be verified in the target environment.
