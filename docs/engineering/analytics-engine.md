# Module 2.4 — Enterprise analytics query and aggregation engine

## Trust boundary and architecture

The Module 2.3 development-only router and loopback-peer dependency are reused.
The analytics router is mounted only in development/test with a configured
loopback API host; staging, production and configured public binds do not mount
these routes. Non-loopback peers are denied, and successful responses use
Cache-Control: no-store. This is NOT tenant authentication or authorization.
Do not proxy, tunnel or forward the local development API to an untrusted
network. No customer identifiers or source-row digests appear in analytics.

FastAPI typed GET contract → validated date window and optional country →
AnalyticsService → ReadService.snapshot() (read-only REPEATABLE READ) →
analytics_repository → PostgreSQL grouped aggregates → typed JSON DTO.

Each endpoint resolves the dataset slug in the same transaction, then runs
one aggregate SELECT. All fact joins constrain BOTH dataset ID and order ID.
Product metadata joins also constrain dataset ID. Repeated requests may see
newly committed imports; a single request observes one snapshot. This module
does not promise a common snapshot across separate dashboard requests.

## API contracts

All paths are relative to /api/v1/datasets/{slug}/analytics:

| Endpoint | Description |
|---|---|
| GET /summary | KPI metrics plus average sale order value |
| GET /series | Dense daily, weekly or monthly series |
| GET /countries | Ranked country metrics |
| GET /products | Ranked product metrics |
| GET /customers | Identified/repeat/anonymous sale-customer aggregates |

Required query parameters: start and end, exact YYYY-MM-DD calendar dates, UTC,
start inclusive / end exclusive. Both within 1900-01-01 to 2101-01-01,
1..366 days. No implicit all-history scan. Optional country exact case-sensitive
match on the order's country (not customer profile country); unknown country is
not specified by a synthetic label. Country/product top-N limit 1..100, default
10. Series granularity day (default), week (Monday), or month (first day).

Unknown query fields are rejected. Missing/invalid/reversed/excessive date
windows, invalid filters or limits: 422. Nonlocal peer: 403; missing dataset or
unmounted endpoint: 404; unavailable DB: 503. Existing request ID and sanitized
error envelope are reused.

## KPI data dictionary

Every monetary amount is in the dataset currency. No FX conversion, tax,
discount or profit assumptions are introduced. These are line-item retail
analytics, not financial statement/accounting revenue recognition.

Only orders that have at least one accepted line are included. Empty legacy
orders are excluded to avoid counting sales that have no facts. A zero-priced
accepted line DOES count. Signed net amounts use sale/return order kind, while
ingested quantities and prices are nonnegative (quantities positive).

| Field | Definition |
|---|---|
| gross_sales | SUM(quantity × unit_price) over sale lines |
| return_amount | SUM(quantity × unit_price) over return lines; positive magnitude |
| net_revenue | Signed sum of sale amounts minus return amounts; may be negative |
| sale_orders / return_orders | Distinct order count by kind |
| transactions | Sale orders + return orders |
| line_items | Count of accepted persisted lines; excludes duplicates rejected by ingestion |
| units_sold / units_returned | SUM of positive quantities per kind |
| net_units | units_sold minus units_returned |
| average_sale_order_value | gross_sales / sale_orders, half-up rounded to 4 decimals; null if no sale order |

PostgreSQL NUMERIC computes amounts and quantities exactly; decimals are never
converted to binary float. Monetary values are JSON decimal strings, exact-unit
totals integer strings, and counts JSON integers. AOV uses high-precision Decimal
division only after SQL aggregation. Numeric zero is returned as "0.0000" for
money and "0" for units. Empty summary metrics are zeros, with undefined
averages/ratios null.

### Time series

The repository groups by date_trunc on ordered_at explicitly converted to UTC,
independent of the PostgreSQL session timezone or dataset source timezone.
The service emits every calendar bucket intersecting the requested window,
including zero-filled missing buckets (max 366 daily buckets). Weekly/monthly
bucket_start can precede start for a partial opening bucket. Values are ALWAYS
restricted to the original half-open window; partial opening/closing buckets
are not extrapolated. Additive metrics reconcile to summary in the same
unchanged data snapshot.

### Breakdown

Country groups use order country; null is retained as a legitimate missing-value
group, never merged with text "Unknown". Product groups use dataset-scoped
product identity; product_id is the original external ID string, name/category
may be null. First aggregate per order/product to deduplicate multiple line items
of the same product in the same order. Product order counts are NOT additive
across products, since an order can include multiple products. Revenue, line
counts and units are additive across the full set of groups.

Both endpoints sort by signed net revenue descending, then stable country name
(null last) or internal product ID ascending. Negative groups are not hidden.
Rank top limit+1 before returning at most limit. truncated=true signals more
groups exist; returned groups need not sum to the overall KPI if truncated;
there is no fabricated "other" group. Product metadata is joined after ranking
the bounded product IDs.

### Customer analytics

- identified_sale_customers: distinct identified customers with >=1 sale order
  **in this window and selected country**, not lifetime.
- repeat_sale_customers: identified customers with >=2 distinct sale orders in
  this same window, independent of line count. Return-only customers excluded.
- sale_orders_with_customer and anonymous_sale_orders sum to sale_orders.
- repeat_customer_rate: repeat_sale_customers / identified_sale_customers,
  exact decimal fraction rounded half-up to 4 decimals, null if denominator
  zero. Anonymous orders are not a synthetic customer.
- No per-customer details, cohorts across periods, retention, lifetime value,
  RFM scores, ML models or predictions yet.

## Reconciliation example (Module 2.2 fictional sample)

Window start=2025-01-01, end=2025-01-04 UTC, dataset retail-demo GBP:

| Metric | Expected |
|---|---|
| Gross sales | 39.0000 |
| Returns | 10.2500 |
| Net revenue | 28.7500 |
| Sale/return orders | 2 / 1 |
| Transactions / lines | 3 / 4 |
| Units sold/returned/net | 6 / 1 / 5 |
| Average sale order value | 19.5000 |
| Identified/repeat sale customers | 1 / 0 |
| Anonymous sale orders | 1 |

Daily net values: Jan 1 25.5000, Jan 2 13.5000, Jan 3 -10.2500. Products:
P003 13.5000, P001 10.2500, P002 5.0000. Full country and product monetary
breakdowns reconcile to 28.7500.

## Query optimization and limits

The existing indexes from Modules 2.1-2.3 are reused: dataset/date/order,
dataset/country/date/order, dataset/order on order_items and the dataset/product
keys. The date and country predicates are applied before grouping; no Python
materialization of raw fact rows. Only grouped rows are returned. A summary,
series, ranked breakdown or customer request executes two SELECTs regardless
of output cardinality: dataset metadata plus one aggregate. Read transaction
commands are additional to those SELECTs. This helps avoid N+1 behavior.

A real PostgreSQL integration test creates 12,000 synthetic one-line orders in
a separate test schema, runs ANALYZE and EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
for the full-window and selective country queries, verifies exact signed
totals and prints execution times. Hardware/statistics-dependent timing is
diagnostic, not an SLA. Do not force a specific optimizer plan or execute
EXPLAIN ANALYZE on unreviewed production loads.

A 366-day date window limits temporal range, NOT the number of facts within
that range. Top-N limits response rows, not aggregation work. Database
statement timeout and pool bounds from Module 2.1 still apply. A single year
can hold millions of rows; production workloads must be measured. Precomputed
rollups, incremental materialization, warehouse/OLAP architecture, response
caching, authorization, per-tenant quotas, rate limiting and realistic load
tests are deferred. No schema migration or dependency changes in this module.
