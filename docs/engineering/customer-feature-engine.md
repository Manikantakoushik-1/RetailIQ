# Phase 3 / Module 3.1 — Customer intelligence and event-time RFM features

## Decision and scope

Build the deterministic customer feature foundation before scoring or machine
learning. Phase 2 already established exact line-backed transaction aggregation.
This module extends those same semantics to each eligible customer; it does not
introduce an unverified churn label, CLV estimate, segmentation score, or model.
The existing Customers frontend remains a planned route until its own UI module.

No schema changes, dependencies or data mutations. Existing PostgreSQL revision
`0003_read_indexes` is sufficient. Customer feature reads use only the existing
development/test loopback API boundary.

## Versioned feature definition (rfm-v1)

All features are for one dataset and currency, within a bounded UTC event-time
window [start, end). Dates are strict YYYY-MM-DD, start inclusive, end exclusive,
1–366 days, between 1900-01-01 and 2101-01-01. The optional exact country filter
is on order country in this window, not a customer's profile country.

An eligible customer is an identified customer with at least one line-backed
sale order in this exact scope. Multiple order items do not multiply frequency.
Anonymous sales, return-only, inactive-before-window, and line-less legacy
orders do not create eligible customers. A confirmed zero-price sale is still
a purchase. Returns within the window for an eligible customer's matching
orders contribute to return amount even if the original sale was outside
the window; no original-order refund matching is inferred.

| Feature | Definition |
| --- | --- |
| First sale date | Earliest line-backed sale's UTC calendar date in window |
| Last sale date | Latest line-backed sale's UTC calendar date in window |
| Recency | Exclusive cutoff date (end) minus last sale date, whole calendar days, 1–366 |
| Frequency | Count of distinct line-backed sale orders; returns do not count |
| Monetary | Signed net revenue = gross sale amount minus return amount in window |
| Gross sales | Sum of sale-line quantity × unit price |
| Return amount | Positive magnitude of matching return-line quantity × unit price |
| Average sale order value | Gross sales / frequency, rounded half-up to four decimals |
| Other metrics | Same transaction, line-item and unit metrics as Module 2.4 |

Money is PostgreSQL NUMERIC, serialized to exact decimal strings. Unit sums are
integer strings; customer IDs are canonical positive decimal strings (64-bit
database identities), to avoid JavaScript rounding. Signed monetary/units may
be negative; never clamp them or exclude valid loss-making customers.
Recency is not time since the last return. First/last sale are window-local,
not lifetime. No recency or average is fabricated for excluded customers.

## API contracts

Base: `GET /api/v1/datasets/{slug}/customer-features`.

| Endpoint | Required params | Optional params | Response |
| --- | --- | --- | --- |
| /customer-features | start, end | country, limit (1–100, default 25), cursor | Scope + feature_version + items + next_cursor |
| /customer-features/{customer_id} | start, end | country | Scope + feature_version + customer |

Both return scope metadata: dataset_slug, currency, start, end, country,
timezone=UTC, feature_version=rfm-v1. Each item contains customer_id,
first_sale_date, last_sale_date, rfm {recency_days, frequency, monetary},
metrics and average_sale_order_value.

A list with no eligible customers returns 200 with empty items and null cursor.
Unknown dataset or customer outside this dataset/window/eligibility returns
404 (no disclosure of membership in other datasets). Invalid queries or
out-of-range/noncanonical IDs return 422. Invalid or mismatched continuation
tokens return 400. Disabled routes outside permitted development configuration
return 404; a non-loopback peer is denied with 403. Database failures return
sanitized 503 and a correlation ID.

Successful feature responses include Cache-Control: no-store. Customer IDs
are pseudonymous internal keys (not raw source identifiers), not anonymization
or authorization. Do not expose these endpoints to public or untrusted users.

## Query strategy and complexity

1. Resolve dataset within the existing repeatable-read, read-only snapshot.
2. Find at most limit+1 eligible customer IDs strictly after the cursor's ID,
   in ascending internal ID order, constrained to the dataset. Eligibility is
   a correlated EXISTS on a line-backed sale, using the same order scope as
   analytics.
3. Aggregate only the visible page's IDs, not all customers. Reuse the
   Module 2.4 line-backed order facts and metric columns; group by customer
   and calculate sale-only first/last UTC dates. The extra lookahead ID is not
   aggregated. The detail path aggregates only the requested ID.
4. Return a continuation token bound to feature version, dataset, UTC window
   and country (page size may change safely). Tokens are opaque continuation
   positions, not secrets, signatures, or authorization.

The list uses three SELECTs for a nonempty page and two for an empty page;
detail uses two, excluding the existing transaction setup. No OFFSET and no
per-customer N+1 query. Existing customer dataset/id, order dataset/customer/date
and line dataset/order indexes support the queries. The eligibility scan may
still inspect many candidates when matching purchases are sparse; a bounded
page does not bound database work. The existing statement timeout remains in
place. At production scale, measure query plans and consider versioned,
materialized customer feature snapshots with an offline feature pipeline
rather than increasing timeouts or aggregating repeatedly per request.

## Event-time cutoff and training limitations

The cutoff excludes transaction events at or after end, but is **not** an
ingestion-time/bitemporal feature store: later backfills inside the historical
window change a recomputed result. A page and its aggregates share one
transaction snapshot; separate requests/pages can observe new imports.
For supervised learning, use frozen dataset versions, feature and label cutoffs,
time-based train/validation/test splits and reproducible manifests. Avoid
using a future observation window, future labels, or customer records not
available at deployment. The current active-purchaser cohort excludes customers
with no sale in the chosen window and is not a complete churn training population.

Next modules can add a documented, deterministic RFM scoring and segmentation
policy, a Customer 360 profile/dashboard and cohort evaluation. Do not call
RFM recency an empirically calibrated churn probability.

## Local sample expectations

For the untouched Module 2.2 fictional sample (retail-demo, GBP) with
start=2025-01-01, end=2025-01-04, no country filter:

- Exactly one eligible customer: use the customer_id returned by the list
  rather than assuming a particular database identity.
- First and last sale: 2025-01-01.
- Recency 3 days; frequency 1; monetary 15.2500 GBP.
- Gross 25.5000, returns 10.2500, average sale order value 25.5000.
- 1 sale order, 1 return order, 2 transactions, 3 lines, 3 units sold,
  1 returned, net 2 units.
- Overall dataset net revenue is 28.7500 because the anonymous sale contributes
  13.5000. Customer feature monetary is NOT overall dataset net revenue.
  More generally, both anonymous and return-only/inactive-customer activity
  can be excluded from the eligible cohort.
- The sum of customer frequencies and eligible count reconcile with the
  corresponding identified sale order count and identified sale customer
  count in /analytics/customers for this window. Repeat customers can be
  reconciled using frequency >= 2.

Example PowerShell from the root (backend running locally):

```powershell
$base = "http://127.0.0.1:8001/api/v1/datasets/retail-demo"
$window = "start=2025-01-01&end=2025-01-04"
$page = Invoke-RestMethod "${base}/customer-features?${window}"
$page | ConvertTo-Json -Depth 12
$id = $page.items[0].customer_id
Invoke-RestMethod "${base}/customer-features/${id}?${window}" |
    ConvertTo-Json -Depth 12
```

Deferred acceptance: validate sample detail/list equality, date and country
boundaries, nonexistent and noncanonical IDs, invalid cursor, read-only
behavior, sanitized DB failure and recovery, audits, clean Git commit.
