# Module 2.3 — Data access, read service and API contracts

## Architecture and trust boundary

Request → typed FastAPI query validation → local-only read route → read service
→ PostgreSQL read-only repeatable-read transaction → SQLAlchemy repository →
explicit response DTO → JSON response.

The repository only selects data; the service owns one read-only transaction per
request and maps explicitly selected fields to DTOs. PostgreSQL rejects writes
inside that transaction. A transaction page and its aggregates see the same
snapshot, even if ingestion commits during the request.

The new data router is mounted only in development/test with configured API host
127.0.0.1 or ::1, and rejects non-loopback request peers (the in-process TestClient
name is permitted only in test mode). This is defense in depth for local work,
NOT authentication or tenant authorization. Do not run this development API behind
a proxy, tunnel, public server or port forward. Proxy configurations can alter
the observed peer. Staging/production do not mount data routes. Existing health
and service-status endpoints are unchanged. Public access requires separate
authentication, authorization, tenant scoping and deployment review.

## API surface

Paths are relative to /api/v1. All operations are GET only.

| Path | Response |
|---|---|
| /datasets | Page of dataset metadata, ascending internal ID |
| /datasets/{slug} | One dataset metadata record |
| /datasets/{slug}/transactions | Page of **orders** (not order-item lines), each with monetary and quantity summaries |
| /datasets/{slug}/import-batches | Page of recorded batch status and counts, newest internal ID first |

All pages have `items` and `next_cursor`, the latter null at the end. Default
limit 25, accepted 1..100; no OFFSET and no exact total count query. The limit
bounds returned records, not every row a filtered query might inspect. Dataset
slugs follow the ingestion contract. Each scoped query resolves the slug and
uses its internal dataset_id in predicates, including the item aggregate query.
This isolates datasets logically, but is not a substitute for authorization.

Transaction filters (optional):

- `sort=newest` (default) or `sort=oldest`. Order by ordered_at, then unique
  internal order ID, in the same direction.
- `kind=sale` or `kind=return`.
- `country`: exact case-sensitive country value; no wildcards, leading/trailing
  whitespace or control characters. Always bound as a SQL parameter.
- `start`: inclusive timestamp; `end`: exclusive timestamp. Both use the
  ingestion ISO 8601 contract (seconds, explicit timezone offset/Z), normalized
  to UTC. If both are present, start must precede end.

Examples, from a trusted local terminal:

```powershell
curl.exe -i "http://127.0.0.1:8001/api/v1/datasets?limit=25"
curl.exe -i "http://127.0.0.1:8001/api/v1/datasets/retail-demo"
curl.exe -i "http://127.0.0.1:8001/api/v1/datasets/retail-demo/transactions?kind=return&sort=oldest"
curl.exe -i "http://127.0.0.1:8001/api/v1/datasets/retail-demo/import-batches"
```

A transaction contains internal ID (string to preserve bigint precision), source
order ID, UTC timestamp, kind, country, anonymous flag, item_count, total_quantity
(exact integer string), gross_amount and net_amount (exact decimal JSON strings),
and currency. A sale uses positive amount, a return uses negative net amount;
zero remains zero. Monetary totals are quantity x unit_price summed over each
order. Source customer IDs, filenames, CSV digests, and line digests are not
returned. A legacy order with no item rows is represented with zero counts and
amount, not invented items. Recorded batch reconciliations reflect the strict
Module 2.2 transaction semantics, not a history of rejected external attempts.

### Continuation tokens

The API issues versioned URL-safe base64 continuation tokens derived from the
last returned primary key (and ordered_at for transactions). It fetches limit+1
records, then returns at most limit. Tokens carry a scope hash binding resource,
dataset, normalized filters and sort. Limit can change across pages. Changing
filter/sort/dataset requires discarding the prior token. Invalid, oversized or
cross-scope tokens are rejected; cursor parsing is bounded and canonical.

Tokens are deliberately not cryptographic authorization or bearer credentials.
Dataset scope hashing detects accidental misuse; a caller with sufficient
knowledge could construct a new seek position. All values are validated and
SQLAlchemy binds values. The datetimes and IDs inside tokens are not secret.

Consistency: one snapshot per request, not across a multi-page traversal.
Imports are append-only in this module; newly committed orders may enter or be
missed by a traversal depending on insertion time and seek position. A stable
export/snapshot across requests will need a separate job or snapshot contract.

### Error contract

All API errors use the existing sanitized error envelope:
```json
{"error":{"code":"HTTP_404","message":"Not Found","request_id":"..."}}
```

400 invalid cursor, 403 non-local peer, 404 missing dataset/unmounted endpoint,
422 invalid query/path parameters, 503 absent or unavailable DB. Method-not-allowed
uses existing 405 handling. SQL errors are sanitized; only error type is logged
by the data route, and request middleware provides correlation ID and status.
Success responses use Cache-Control: no-store. Readiness is still a separate
migration-aware service health check; apply the required migration before use.

## Indexes and query plan analysis

- Existing ix_orders_dataset_date_id(dataset_id, ordered_at, id) supports
  ordinary ordered transaction seeks.
- Revision 0003_read_indexes adds
  ix_orders_dataset_country_date_id(dataset_id, country, ordered_at, id) for
  exact country-filtered seeks. The equality keys precede the seek keys.
- Existing ix_order_items_dataset_order supports grouped aggregates for the
  returned order IDs. Import batches use the existing dataset/id unique index.
- No additional kind index, materialized rollup or arbitrary sorting fields
  yet. Measure real workloads before adding index maintenance overhead.

The transaction read uses three SELECT statements in the ordinary nonempty case:
resolve dataset, fetch limit+1 sorted order records, group items for the visible
order IDs. No per-order N+1 query. The empty case skips the aggregate. SQLAlchemy
uses an indexed tuple comparison on (ordered_at, id), not deep OFFSET.

Real integration test `test_real_query_plan_and_keyset_bounds` creates a separate
disposable schema with 12,000 synthetic orders, runs ANALYZE and
EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) for a 10-row seek and country-filtered
seek. It verifies bounded result size and prints indexes/timing. Planner chooses
plans based on data distribution and statistics; never force an index just to
satisfy a test. A tiny demo dataset may reasonably choose a sequential scan.
The test does not set a machine-specific latency threshold or prove throughput.

Run from apps/api:

```powershell
& .\.venv\Scripts\python.exe -m pytest -q -s tests/test_read_postgres.py -k real_query_plan_and_keyset_bounds
```

Migration 0003 performs an ordinary index build; it preserves data but may
block concurrent writes during index creation. For a real high-volume live
database use a reviewed online/concurrent migration plan and backups. Never
run destructive downgrade against useful data simply to verify migration.

## Known limits and operational considerations

No production claims: synthetic seek timing is not an API benchmark or SLA.
Large individual orders can still have many item rows to aggregate; statement
timeouts and pool limits from Module 2.1 remain in place. Filters may examine more
rows than limit. High fan-out API load requires deployment capacity planning,
authorization, service rate limits, observability, representative benchmarks
and potentially precomputed order summaries. No frontend data wiring, public
upload API, data modifications, export jobs or exact total counts in this module.
