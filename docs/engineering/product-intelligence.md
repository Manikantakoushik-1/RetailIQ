# Phase 11 — Product intelligence

## User workflow

Open **Products**, select an imported dataset, enter an inclusive UTC start date
and exclusive end date (maximum 366 days), optionally enter an exact country,
and choose a top-product limit (10, 25, 50 or 100). Apply filters to load data.
The results explicitly identify the dataset and applied date window.

- KPIs summarize the returned rows: product count, net revenue, returns and net units.
- The first eight server-ranked products have a signed bar chart with exact text values.
- Search by ID, name or category, optionally filter by category, and sort the returned rows
  by net revenue, gross sales, return amount or units sold.
- Select a table product to view the product's sale/return order counts and quantity metrics.
- The recommendation workspace remains the separate model-backed cross-sell workflow.

## Architecture and semantics

The lazy Products route uses React Query, the shared authenticated data transport,
and the existing PostgreSQL-backed endpoint:
`GET /api/v1/datasets/{slug}/analytics/products?start=YYYY-MM-DD&end=YYYY-MM-DD&limit=25`.
No schema migration, new database dependency, authentication change, or training is
required. The API aggregates line-backed order/product facts by product within the
dataset and date scope, ranks by net revenue descending, and bounds the response.
The decoder rejects mismatched scope, maximum row count, duplicate product IDs,
and invalid metrics. Data transport uses same-origin credentials, no-store,
cancellation, timeout, and correlated errors. A scope change discards old results.

Monetary arithmetic and sorting use scaled BigInt (four decimal places), not
floating-point money. Quantity sums also use BigInt. Only the bounded chart ratio
is converted to a number. Return amounts are positive, net revenue can be
negative, and product order counts are **not additive** across products.

The limit and truncation indicator must be respected. Search and alternate sorts
operate on the returned rows, not all products; subset KPIs do not claim to be
whole-catalog totals. The API performs aggregation before limiting; a bounded
response does not imply a bounded database scan. Index/statement budgets and
performance measurements remain necessary for larger installations. Profit,
inventory, stockout forecasts and unobserved product affinity are not fabricated.

## Verification

1. Run `scripts/check-quality.ps1` and `scripts/check-design-tokens.py`.
2. Rebuild the private deployment with `scripts/start-private.ps1`.
3. Run `python scripts/verify-private.py --expect-demo --expect-models`.
   This checks unauthorized product requests, private route access, ranked
   products and exact demo totals against the independently aggregated summary
   (run when imports are quiescent). No passwords are printed.
4. Open the existing private application as the viewer. Choose `retail-demo`,
   2025-01-01 to 2025-01-04, and top 25 products. Check values, signed charts,
   exact product drill-downs, search, sort, country, empty scopes and refresh.
5. Check light/dark and mobile layouts; verify that returning to another dataset
   does not display old results and that Recommendations retains its own model scope.

The synthetic demo is distinct from the historical observed dataset. Do not claim
a production recommendation model or million-user capacity from this verification.
