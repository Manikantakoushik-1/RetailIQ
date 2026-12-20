# Module 2.5 — Live analytics and data workspace

## Scope and integration

Module 2.5 closes the development data workflow: existing CLI ingestion → PostgreSQL →
dataset-scoped FastAPI GET APIs → the actual RetailIQ frontend. It does not change
the database, migrations, backend routes, environment configuration, or dependencies.

| Route | Function |
| --- | --- |
| /analytics | Select an imported dataset, apply a UTC date window, optional exact country and daily/weekly/monthly interval. Review real KPIs, signed revenue series, top countries/products and customer activity. |
| /imports | Read-only dataset catalog, batch validation history, imported transaction summaries, cursor navigation, sale/return filter and chronological sort. |
| /analytics-demo | Existing explicitly synthetic component playground. Never a fallback for live data. |
| /customers, /products, /churn, /value, /recommendations, /campaigns | Remain planned as standalone modules. The analytics page already exposes aggregate product and customer activity. |

## Design

- Route-level lazy loading and existing identity tokens, layout, UI primitives,
  light/dark modes, responsive grids and accessible table regions.
- Dataset selection is explicit. No default dataset or fabricated KPI. Draft
  filters do not change the applied scope until submission. Selecting a dataset
  clears previous analytics results. End date is exclusive, UTC throughout.
- Catalog, transactions and batches request 25 records at a time. Cursor tokens
  are opaque; only page history is stored in the component. Filters reset the
  transaction cursor. No assumption about total pages or dataset size.
- Analytics calls summary, series, countries, products and customers in parallel
  for one applied scope; limit 10 on both breakdowns and 366 days for the series.
  The API client verifies matching dataset/currency/window/country/timezone,
  bounded arrays, types and exact decimal-string contracts. It aborts outstanding
  siblings on failure. A failed panel blocks presentation of all five results.
- TanStack Query keys include API base, dataset, filters, sort and cursor as
  applicable. Data requests have a ten-second timeout, caller cancellation,
  no automatic retries or focus/reconnect refetches, no persistent cache, and
  immediate garbage collection after the last observer unmounts. Explicit
  refresh and retry are provided; old results are hidden while refetching.
- Exact money is displayed as currency code plus four decimals (BigInt for
  grouping the integer part, not IEEE floating point). The plotted bar heights
  and axis labels are approximate numeric scales only. Exact values are in an
  accessible table; negative net revenue has a separate below-zero region.
- Summary semantics remain those of Module 2.4: gross positive sale amounts,
  positive return amounts, signed net; average sales order uses gross, and
  repeat rate covers only identified sale customers in the window. Empty
  denominators are shown as a dash. Top-ten truncation is explicitly disclosed.
- Each endpoint uses a separate database snapshot. A whole dashboard is not
  atomic across concurrent imports; refresh after ingestion completes.
- Read-only pages do not expose filenames, content hashes, raw customer IDs, or
  browser uploads. No credentials, raw backend messages or secrets are logged
  or shown. Correlation IDs are surfaced when the API supplies them.

## Security and deployment boundary

Data endpoints are still development/test-only, require a loopback peer, and
are not mounted in staging/production. CORS and loopback are not authentication,
and dataset scoping is not authorization. Use only trusted local data in this
module. Do not deploy these endpoints on a public host, proxy them to external
clients, or change the backend mount conditions. Later production work must
include authenticated tenancy and authorization, quotas/rate limits, resource
controls, data privacy and load testing. No million-user capacity claim is made.

## Verification

The existing Windows scripts/check-quality.ps1 includes all tests. No package
script or dependency change is required; keep the committed lockfiles. The
bundle check now verifies the new lazy routes (40 KiB live Analytics, 35 KiB
Data imports gzip incremental budgets) as well as prior limits. The browser
tests use deterministic HTTP fixtures, scan both themes and test 375px reflow.
The core suite tests precision, date rules, bounded cursors, scope validation,
malformed responses, cancellation and safe HTTP errors. React integration tests
cover loading, explicit apply, empty results, server errors, retry, cursor
filter reset, and batch history. They do not replace actual API integration
verification.

### Live sample verification

Use local data services, existing schema revision 0003_read_indexes, and
the sample dataset from Module 2.2 (slug retail-demo). If not imported, run
from apps/api with the existing venv:

```powershell
.\.venv\Scripts\python.exe -m retailiq_api.data.ingest_cli import --file ../../data/samples/retail-transactions.csv --dataset retail-demo --name "Fictional Retail Demo" --currency GBP --source-timezone Europe/London
```

Launch the API with `.\.venv\Scripts\python.exe -m retailiq_api` from apps/api.
Launch `npm run dev` from apps/web; open http://localhost:5174 (the configured
CORS origin, not 127.0.0.1). Check readiness at http://127.0.0.1:8001/health/ready.

1. Navigate to Data imports. Choose retail-demo. Verify succeeded batch,
   5 input rows / 4 accepted / 1 duplicate / 0 rejected for the initial
   fictional sample, and O001, O002 and R001 transactions. Filter return-only:
   R001 net amount −GBP 10.2500. Sort oldest/newest. No synthetic fallback.
2. Open Analytics from the sidebar or Overview. Select retail-demo. Enter
   start 2025-01-01 and end 2025-01-04, daily, blank country. Apply.
   - Gross GBP 39.0000, returns GBP 10.2500, net GBP 28.7500.
   - 2 sale orders, 1 return, average sale order GBP 19.5000.
   - Series GBP 25.5000, GBP 13.5000, −GBP 10.2500.
   - 1 identified sale customer, 1 anonymous sale order, 0 repeat, net units 5.
   - Country United Kingdom GBP 28.7500; product net amounts 13.5000,
     10.2500, 5.0000. If additional transactions were imported, reconcile to API.
3. Switch weekly/monthly, apply a country with no rows and an invalid range.
   Confirm no fabricated results, zero/undefined metrics and client validation.
4. Confirm exact chart table, keyboard navigation, responsive layout, dark
   theme and explicit refresh. Compare with the same API window.
5. Stop only the local PostgreSQL service after saving work (do not remove
   volumes); refresh analytics and confirm error with request ID, no stale KPI.
   Restart with scripts/start-data.ps1 and retry; data should recover.
6. Run existing Python and npm dependency audits locally and review lower
   severity findings. Review the intended patch before a Git commit.
