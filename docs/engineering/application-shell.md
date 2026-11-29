# Advanced application shell (Module 1.3)

The header provides route search, workspace navigation controls and notification setup status. The existing route registry remains the source of truth. The command palette only searches application destinations, never customer data. Organization switching and notifications are not connected to a backend.

## Interaction

- Open search with Ctrl+K, Command+K or the header search button.
- Search matches every whitespace-separated token against label, path and description, case-insensitively. Arrow keys wrap; Enter navigates; Escape dismisses. Pointer selection also works.
- The search uses Radix Dialog and an editable combobox with an active descendant. Keyboard focus stays in the input as selection changes. A successful route change focuses main content. Dismissal returns focus to the trigger.
- Keyboard shortcuts do not open another modal while an existing dialog, native navigation drawer or Radix menu is open.
- The desktop sidebar preference is persisted locally; blocked storage falls back to expanded. Mobile drawer behavior remains unchanged.
- Workspace controls open settings or data imports. Notification status is an honest placeholder, not a fabricated unread count.

## Architecture

The shell imports `ShellActions`; `CommandPalette` consumes the existing navigation registry. `command-search.ts` is framework-independent. Existing design tokens and Radix primitives are reused. No package or lockfile changes are required. Styling lives in `shell.css` and uses the existing semantic tokens. No backend contract changes.

## Verification

Four dependency-free command search/selection tests and eight React shell tests are included in the existing quality pipeline. Run the contrast checks, formatting, full local quality script, manual keyboard and responsive checks. Verify Ctrl/Command+K, filtering, no results, keyboard navigation, Escape, focus restoration, pointer selection, mobile drawer, workspace menu, notification placeholder, theme persistence and backend recovery. Check 320/390/768/1024/1440px widths. Compare bundle size with the previous local build; no performance or WCAG compliance claims without measurement.
