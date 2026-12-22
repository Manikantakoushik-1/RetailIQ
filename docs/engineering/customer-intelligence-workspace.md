# Phase 3 — Customer Intelligence (consolidated)

## Module boundaries and acceptance criteria

- 3.1: existing event-time customer features, `rfm-v1`. Preserved.
- 3.2: cohort-relative, tie-aware RFM scoring and eight mutually exclusive
  segments, `rfm-midrank-v1`. See rfm-scoring-segmentation.md.
- 3.3: lazy Customers workspace; dataset, UTC window, country and
  segment selection; reconciled summary; bounded customer list.
- 3.4: customer profile: one scored detail, exact daily activity including
  zero days, top ten products by signed net revenue, and purchase behavior.
- 3.5: phase-wide integration, regression, accessibility, deferred bundle
  budgets, live verification, documented production boundary and deployment plan.

No dependencies, database schema, existing routes or API response contracts
change. The Customers route is now functional rather than a placeholder.
No ML inference, churn prediction, CLV estimate, personally identifying source
customer identifier, campaign action, or data mutation is implemented.

## Architecture

    Customers route (lazy)
       | dataset + explicit UTC date scope + country
       |-- summary: exact segment conservation
       |-- page: scope-bound cursor + segment, 25 customers
       |-- profile: demand only, selected internal customer ID
                    |
             shared strict typed data transport
             cancellation + timeout + no-store
                    |
             existing loopback FastAPI guards
                    |
             SegmentationService
             read-only repeatable-read session
                    |
             PostgreSQL exact feature aggregation
             global rank -> filtered bounded result
                    |
             customer-restricted day/product aggregation

Profile API: GET /api/v1/datasets/{slug}/customer-segments/{customer_id}/profile
with start, end and optional country. Same version and scope as the list
and detail. Returns:

- customer: existing ScoredCustomer contract (internal string ID).
- activity: daily sorted UTC buckets, including empty days, up to 366.
  The sum of all daily metrics equals the scored customer metrics; gross,
  return and net values are exact Decimal strings.
- products: up to 10 product records sorted by net revenue descending and
  internal product key ascending on ties. Each has product ID, current
  display metadata and scoped metrics. Product metadata is descriptive,
  not a historical dimension snapshot. Return-only products in the selected
  customer's scope may appear. Product order counts can overlap across
  multi-product orders; don't sum these as unique customer sale orders.
- products_truncated: true if more than ten products match. For a complete
  product breakdown only, net product revenue sums to customer net revenue.

Missing dataset or ineligible customer returns 404; malformed query or ID
422; database failure 503. Profile uses four SELECTs (dataset, scored
detail, customer-only daily buckets, customer-only product breakdown).
All four reads share a repeatable-read snapshot. No N+1.

## Frontend

React Query keys include dataset, currency, dates, country, segment, cursor
or customer ID as appropriate. Changing applied scope remounts results and
resets pagination, segment and profile. Changing segment resets pagination
without re-fetching the global summary. Request cancellation and no retained
stale results on error follow the existing data workspace conventions.
The profile loads only when opened; dismissal removes its query observer.

The frontend checks versions, response scope, known segment, RFM bounds,
code/total/segment consistency, dates/recency, canonical 64-bit IDs,
exact revenue/count reconciliation and product truncation. Decimal
accounting uses BigInt scaled by 10,000, not floating-point. Only chart
coordinates and display percentages approximate. All exact values remain
available as text and an accessible table.

The existing design tokens, shell, cards, data table, chart, button,
empty/error/loading and dataset primitives are reused. Segment coloring is
supplemented by text, not the only indicator. Profile dialog uses Radix
focus trap, Escape and focus return. Page is responsive; tables scroll in
their own keyboard-focusable regions. No new charting dependency or eager
large analytics bundle. Customers budget: 45 KiB incremental compressed
transfer. Existing initial and route budgets are unchanged.

## Consistency and scaling

A single profile operation is consistent. Dashboard summary and explorer
each read a separate snapshot; historical event bounds do not guarantee
immutability under late-arriving imports. The UI explicitly advises refresh
after imports. Keyset cursors bind scope and version (not auth credentials).
Score selection is globally computed before segment filtering/ID lookup.
Each page or profile recomputes full cohort ranks, governed by existing
statement timeout and read connection pool. Bounded responses are not
bounded DB work. Dataset selection and page queries do not load all
customers into React memory.

For million-user production: materialized immutable versioned cohort
snapshots, incrementally maintained feature aggregates, snapshot-aware
keysets, indexed reads, per-tenant access checks, pool/concurrency limits,
and representative load tests are required. This is a local, read-only
prototype and no throughput, p99 latency, auth or multi-tenant production
claim is made. No publicly reachable endpoints are enabled. All
classification is relative to observed features, not predictions.

## Live phase verification

Use the existing retail-demo sample; do not re-import or delete data to
make tests pass. Run scripts/check-quality.ps1, scripts/check-design-tokens.py,
restart the API and run scripts/verify-customer-intelligence.py --expect-demo
with the backend venv Python. Open /customers with the sample 2025-01-01
inclusive / 2025-01-04 exclusive; expected one customer, one sale order,
net GBP 15.2500, score 333 and Mid-recency. Profile has two products and
three day buckets (25.5000, 0.0000, -10.2500). Champions filter
has zero rows. Test dark/light/mobile, keyboard navigation and error recovery.
Stop/restart local PostgreSQL only during planned local testing. Run both
dependency audits separately; do not downgrade or auto-fix dependencies
without investigating audit results. Commit only after local acceptance.
