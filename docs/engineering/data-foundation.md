# Module 2.1 — PostgreSQL data foundation

## Scope and decisions
Build the normalized relational model before CSV ingestion, live analytics, and
model training. The UI and /api/v1/status response are unchanged. Its existing
"API connectivity" tile checks API reachability, not database readiness. No
business data, real customer identity, anonymous identity inference, ML, auth,
tenant authorization, raw file storage, queue, or data upload endpoint is added.

## Data model

| Table | Purpose |
| --- | --- |
| datasets | Source-data namespace, currency, source timezone |
| import_batches | File digest, status, counts, audit provenance |
| customers | Dataset-scoped source customer identifiers (not personal profiles) |
| products | Dataset-scoped source product identifiers and optional metadata |
| orders | Dataset-scoped invoice ID, UTC-compatible timestamp, sale/return, optional customer and country |
| order_items | Historical quantity/price, composite references, source-row lineage |

Datasets scope source identifiers and enforce relational consistency, not tenant
authentication/authorization. Cross-dataset composite foreign keys reject
references to another dataset. IDs are database-generated bigint identities,
separate from external strings (which may contain leading zeros or letters).
There are no invented signup dates, customer identities, product categories,
current prices, or order fulfillment states. Country is stored on the order
because it is transaction-specific; customer country is optional.

### Retail semantics
Keep sale and return orders distinct; quantity is a positive magnitude, and
order kind determines sign for net sales. Preserve anonymous transactions with
a null customer FK; exclude them from customer-specific features later.
Unit price is numeric(18,4), nonnegative and finite, with historic price stored
on the line, not the product. Ingestion must validate precision before
inserting because PostgreSQL rounds to declared scale. Preserve currency as
a dataset property (one currency per dataset). Currency code format is checked;
the ingestion contract must validate the actual currency and IANA timezone.
Do not aggregate unrelated currencies or turn a raw cancellation code into
a fulfillment status. Gross/net/AOV definitions, non-merchandise rows and return
mapping will be formalized with the dataset adapter in Module 2.2.

Batch SHA-256 is unique per dataset. A renamed identical source file maps to the
existing batch. Each item is unique by (dataset, batch, source row number);
multiple identical-looking legitimate rows remain representable. Overlapping or
corrected files with different hashes are not magically deduplicated; later
ingestion must define deterministic duplicate/revision behavior. Counters are
nonnegative and reconcile exactly; terminal batches have completion timestamps.
The schema does not yet implement the entire import state machine. All foreign
keys restrict deletion; retention/purge must be designed explicitly.

## Local PostgreSQL and migrations
Run from the repository root on Windows with Docker Desktop running:
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/start-data.ps1
Set-Location apps/api
.\.venv\Scripts\python.exe -m pip install -r requirements-quality.txt
.\.venv\Scripts\python.exe -m pip check
.\.venv\Scripts\python.exe -m alembic upgrade head
.\.venv\Scripts\python.exe -m alembic current
.\.venv\Scripts\python.exe -m alembic check
```
The initial migration is 0001_data_foundation. It creates six data tables plus
Alembic's version table. The migration is explicit DDL, not create_all at app
startup. Run migrations in a single controlled release step. Review generated
DDL/locks and use backups before future production migrations; downgrade of
this first migration drops data. Only automated tests run downgrade, in a
generated isolated test schema; do not run it against a populated dev/prod DB.

The Docker Compose project binds 127.0.0.1:5433 and uses a named volume.
The setup script generates a strong random local password once and stores it
in gitignored infra/data/.env.data. Do not share it, print it, or commit it.
The image initializes retailiq and retailiq_test on a fresh volume. The local
role is the container superuser for development only; deploy with separate
migration, application (least privilege), and read-only roles with managed
secrets, TLS and network controls. Docker image uses the 16-alpine major tag to
receive patch releases; production must review and pin a supported image digest.
No Docker image security scan or production hardening is claimed.

App settings load generated data configuration as fallback, root .env next,
and OS environment overrides last. Use RETAILIQ_DATABASE_URL. Staging and
production require a configured PostgreSQL psycopg URL with sslmode=verify-full
(and trusted CA configuration outside the app), plus existing HTTPS frontend
policy. The database engine is created once per process, lazily connects, uses
pool_pre_ping, limited pool size (5) and overflow (5), 3s pool/connect/statement
settings by default, and disposes at shutdown. These settings bound individual
operations, not an end-to-end latency SLO. Synchronous DB readiness is run in a
FastAPI threadpool. A caller's transaction commits explicitly; closing a
session rolls back uncommitted work. Do not run blocking psycopg queries inside
async route functions.

## Health contract
- /health/live: process liveness, does not contact PostgreSQL.
- /health/ready: configured database query and exact expected Alembic revision.
  200 ready with application/database ok; 503 not_ready with safe database
  state unavailable or schema_not_ready. A known head is not a proof of
  full schema integrity; also run alembic check and integration tests.
- Without a database, development/test can retain application-only readiness.
  Production/staging reject absent or non-verify-full database configuration.
- /api/v1/status: existing API service contract, independent of PostgreSQL.
  No connection strings, driver errors, SQL parameters, or raw user data
  are returned by readiness.

## Scalability tradeoffs
Indexes support dataset + date + stable ID pagination, customer order history,
order-to-items joins and product lookups. Unique composite keys trade extra
index writes/storage for dataset consistency. The default pool allows at most
10 application connections per process; the full connection budget is
replicas × workers × (pool_size + max_overflow), not an unbounded pool per user.
Concurrent request pools/queue limits, p95/p99, load tests, backups/PITR,
observability, read replicas, partitioning and analytical pre-aggregation must
be designed/benchmarked at realistic volume; do not claim million-user support
from an empty schema. Partitioning is deferred until workload evidence.

## Tests and quality
The existing backend health/error contracts retain 22 tests. Add 19 unit/API
and 19 PostgreSQL integration cases, 60 backend tests total. Full pytest fails
if the dedicated test database is missing. Explicitly run pytest -m "not postgres"
for standalone developer unit tests only; it is not the full quality gate.
PostgreSQL tests require RETAILIQ_TEST_DATABASE_URL (OS environment or the
generated .env.data); verify the database is named retailiq_test, create uniquely
named temporary schemas and drop only those generated schemas. Run upgrade,
schema comparison, downgrade/re-upgrade, FK/uniqueness/check constraints,
exact arithmetic, anonymous/return transactions, lineage, and transaction
rollback. The tests do not alter retailiq development tables. CI provisions
a disposable PostgreSQL service. Local quality remains 13 checks; lint,
format and syntax verification now include migration Python files.

To stop development without erasing data:
```powershell
docker compose --project-name retailiq-data --env-file infra/data/.env.data -f infra/data/compose.yml stop
```
Never use down -v merely to troubleshoot; it destroys the named data volume.
If a secret file is removed but a volume remains, restore the original
credentials, not a new password or deletion. If port 5433 is occupied, stop
the conflicting service or select a different explicit port consistently
in both compose and DSNs before applying migrations.
