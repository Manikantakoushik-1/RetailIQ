# Phase 12 — Campaign management and customer retention

## Workflow

Open **Campaigns**, choose an imported dataset and apply a UTC start date,
exclusive end date (at most 366 days) and optional exact country. The existing
RFM segment summary returns the eight mutually exclusive audience buckets.
Select an audience to see its historical eligible count, realized net revenue
and a bounded customer preview. The recommended goal is a transparent,
descriptive rule based on the selected segment—not a causal or predictive
claim. For example, less-recent high-value customers suggest win-back.
Open individual profiles for existing model-bound churn, value and recommendation
insights when supported by data and compatible active models.

Create a named draft with a hypothetical channel (email/SMS/in-app), planned
contact count and assumed cost per contact in dataset currency. The contact
count is a planning assumption, not an actual selected set of recipients.
Save, edit, delete or export the draft as versioned JSON. A draft stores an
aggregate audience snapshot and estimated cost; it does not automatically
change as data changes. Editing re-evaluates against the current scope and audience.

## Architecture

The lazy Campaigns route uses React Query with the existing data transport.
It calls only the already-authenticated read endpoints:

- `GET /api/v1/datasets/{slug}/customer-segments/summary`
- `GET /api/v1/datasets/{slug}/customer-segments?segment=...&limit=25`

Both use the same explicit dataset and historical window. Server cursors
are opaque; preview rows are ordered by customer ID, not propensity or
priority. The summary covers the entire eligible cohort, not the visible
page. A profile opens only on demand and reuses existing Customer 360
components and model-version-aware reads, avoiding bulk prediction requests.

The client rejects mismatched scope, malformed metrics and invalid summaries
through the existing decoders. A window or dataset change discards the
current result and preview. Each saved draft is scoped by dataset identity,
currency and window. Twenty drafts can coexist in page memory; the register
shows those matching the current applied scope. Applying another scope hides
but retains drafts until navigation/reload. No browser storage, customer IDs,
contact addresses or credentials are persisted or included in the JSON
export. Explicit export is the only persistence mechanism in this phase.
Do not include personal information in campaign names.

Budget uses integer-scaled four-decimal arithmetic, with an explicit
100,000 contact planning cap and a six-digit nonnegative unit cost bound.
It is an assumed contact cost, not actual spend, profit, projected revenue
or uplift. Preview is bounded at 25 rows; the database still computes RFM
across the selected cohort, so large-scale capacity requires measurement.

## Safety and future production boundary

Private deployment is deliberately read-only. The Campaigns module makes no
write requests, sends no messages, and infers neither marketing consent nor
reachability from transaction history. Production execution would require
authentication and role-based authorization for writes, tenant isolation,
consent and suppression checks, campaign persistence, queues/delivery
providers, idempotency, audit trails, and outcome measurement/control groups.

## Verification

The automated suite verifies cost precision, scope isolation, draft CRUD,
missing or invalid scopes, empty audiences, API failures, and export privacy.
Browser tests exercise the actual lazy route, JSON download, light/dark theme,
mobile reflow and axe accessibility checks. The 45 KiB incremental route
budget is enforced in the production manifest.

The private Docker smoke test validates viewer authentication, read-only
boundaries, eight mutually exclusive segment buckets and exact audience
summary reconciliation, plus a bounded preview in the seeded synthetic
dataset. The private deployment CI also exercises the authenticated browser
workflow using seeded audiences and products, while the quality CI checks
all existing design-token contrast rules. This is not evidence of campaign effectiveness, delivery, or
million-customer concurrent load capacity.
