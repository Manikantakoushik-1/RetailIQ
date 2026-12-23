# Module 2.2 — Transaction CSV ingestion

## Scope and trust boundary

This is a synchronous, trusted operator/worker ingestion service and CLI. HTTP upload,
job queues, authentication/RBAC, object storage, streaming and the frontend workflow
are deliberately deferred. The public FastAPI surface and CORS policy stay unchanged.
Only authorized operators with access to the local database credentials should execute
the CLI. Dataset slugs isolate data logically, not as an authorization boundary.

Pipeline:

1. Bounded read (8 MiB, 50,000 logical records) and SHA-256 of original bytes.
2. Strict UTF-8 (optional BOM), explicit CSV header, row validation and normalization.
3. Canonical row digest and stable source line identity; duplicate and conflicting
   line/order/product detection before database writes.
4. Transaction: acquire dataset row lock; check metadata and exact-file replay;
   check existing line identities; insert dimensions and fact rows in chunks of 500.
5. Reconcile counts and mark the import batch succeeded in the same transaction.
6. Return a JSON report. Any validation conflict or write failure rolls back all new
   database changes, including the batch and newly created dimensions.

## CSV contract v1

Exact header and order (case-sensitive):

```csv
line_id,order_id,customer_id,product_id,product_name,category,ordered_at,kind,country,quantity,unit_price
```

| Field | Rules |
|---|---|
| line_id | Required, stable source transaction-line identifier, max 100 characters. Must survive file reordering/export. |
| order_id | Required, max 100; same order must have consistent customer, timestamp, kind and country. |
| customer_id | Optional, max 100; blank means anonymous. Customer country is not inferred from orders. |
| product_id | Required, max 100. |
| product_name | Optional, max 500. |
| category | Optional, max 150. |
| ordered_at | ISO 8601 timestamp including seconds and explicit Z or offset, normalized to UTC. Fractional seconds up to six digits. |
| kind | sale or return (lowercase). |
| country | Optional, max 100. |
| quantity | Positive decimal integer, up to 2,147,483,647; not signed for returns. |
| unit_price | Nonnegative exact decimal, up to 14 integer digits and four fractional digits; no exponent, NaN, infinity or currency symbols. |

Leading and trailing field whitespace is removed; internal case is preserved.
Control characters within normalized text are rejected. Quoted commas are supported.
Return amounts are calculated by negating quantity × price based on order kind.
There is one currency per dataset, a three-uppercase-letter code (format validation,
not an ISO currency registry lookup). Source timezone must be a valid IANA name; it
is descriptive metadata, not used to guess missing timestamp offsets. The dataset
slug, name, currency and timezone must match on every import. Product metadata is
immutable in this pipeline including blank values; conflicting metadata requires
separate reviewed correction, not silent overwrite.

The source must supply stable line IDs. Do not generate IDs from row number, order ID
or product ID: reordered files and legitimate repeated products would be misclassified.
The supplied fictional sample is normalized, not an adapter for the original UCI files.

## Idempotency and conflict semantics

- Exact bytes within the same dataset: return the original successful batch and its
  historical counts with `replayed: true`, `inserted_rows: 0`. Renaming the file does not
  create another batch.
- Changed bytes/new file: identical normalized rows with the same line ID are duplicates.
  Canonical SHA-256 includes normalized decimal and UTC timestamp along with all line fields.
- Distinct line IDs are distinct facts even if all other business fields match.
- Same line ID with differing normalized values, or a conflicting order/product
  record, rejects the entire file; nothing is partially committed.
- Concurrent imports into the same dataset are serialized by a dataset row lock and
  database uniqueness constraints. Different dataset imports are independent. A
  lock/statement timeout is surfaced as a generic failure; retry safely with the
  same file after the concurrent writer completes.
- Migration 0002 adds nullable source identity columns so 0001 data is preserved.
  Existing legacy facts without stable IDs prevent new imports into that dataset
  until an explicit migration/reconciliation is designed; no guesses or deletion.
- Batch counts always reconcile: row_count = accepted_rows + duplicate_rows +
  rejected_rows. Successful strict imports have rejected_rows=0. New all-duplicate
  files produce a successful empty batch; exact-file retries reuse the old one.
- Invalid files return safe field/row issue codes (first 20 row-level issues and
  count of invalid rows found); fatal file issues end validation immediately.
  Rejected requests and database failures do not persist failed batch reports yet.
  Record the CLI JSON in an operator-controlled logging system if needed.

## Run locally

After applying Alembic head and starting the Module 2.1 database, from apps/api:

```powershell
$python = ".\.venv\Scripts\python.exe"
& $python -m retailiq_api.data.ingest_cli validate --file ../../data/samples/retail-transactions.csv
& $python -m retailiq_api.data.ingest_cli import --file ../../data/samples/retail-transactions.csv --dataset retail-demo --name "Fictional Retail Demo" --currency GBP --source-timezone Europe/London
```

Validate checks the file only, not database state. CLI exit codes: 0 success/replay,
2 rejected file or semantic conflict, 1 unavailable configuration/database/input
file. Failure responses never print raw rows or driver diagnostics. argparse
usage errors use exit 2. If database readiness is not OK, apply migration before
retrying. After first import, repeating the same command must keep the same batch
ID and return inserted_rows=0.

Sample: 5 records, 4 unique accepted, 1 duplicate, 3 orders, 3 products, 1 known
customer, 4 items, net revenue GBP 28.7500. All data is fictional.

## Scale and limitations

Memory use is bounded by file byte and row limits; this is not a streaming multi-GB
importer. Chunked DB operations reduce round trips, but a single transaction and
dataset lock intentionally trade per-dataset concurrency for correctness. The 1,100
row test exercises multiple chunks; it is not a million-user load benchmark.
Large-file jobs, durable failure audit, retry policies, queue backpressure, tenant
authorization, ingestion metrics, and raw-source adapters belong in later modules.
Do not expose the CLI/service directly as a public HTTP upload endpoint.
