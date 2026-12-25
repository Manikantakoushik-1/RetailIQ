# Phase 9 — Production engineering and operational readiness

## Deployment boundary

This is an isolated, production-shaped **private single-tenant synthetic-data** deployment.
The existing developer API, database, frontend and offline BI workflow are unchanged
except for a narrow, tested internal ASGI authorization boundary on read routes.
It is not an internet-facing SaaS environment. The public staging/production Settings
requirements remain unchanged; do not remove them or change the developer bind.

```text
Browser (127.0.0.1:8080; Basic auth using a generated local viewer secret)
          |
          v
Uvicorn + authenticated ASGI gateway (read-only, host validation, admission)
          |---- React production build (same origin, hashed browser assets)
          |---- bounded HTTP metrics / existing structured route logs
          v
Existing FastAPI read routes and services
          |
          v
Bounded SQLAlchemy pool (5 + 3 per worker)
          |
          v
Separate PostgreSQL 16 named volume, reader role (SELECT only)

Trusted one-shot provision container (owner) -> Alembic, imports, model training
                                             -> model artifacts volume
Runtime container reads model artifacts from a read-only mount.
```

The gateway checks credentials before setting an internal scope marker; normal direct API
requests cannot enable this via HTTP headers, client IP forwarding, or settings.
The private app itself has no separate listener. Health liveness provides no data;
readiness and metrics require credentials. The outer service deliberately uses the
inner development loopback profile to make the private read routes available only
through this boundary. The deployment URL is fixed at 127.0.0.1:8080 in this build;
do not publish its port to 0.0.0.0. HTTP Basic authentication is for this loopback demo
only, not a production identity system. The viewer secret is not an account system.
No real customer data should be imported here.

- Owner credentials are not passed to the runtime container; use owner only for
  migration/seed/backup operations. PostgreSQL has no published host port.
- Application runs as a non-root user with dropped caps and read-only filesystem.
- PostgreSQL times out statements (3 s), connection acquisition (3 s), and connections
  (3 s), with pre-ping on pooled connections. A worker can open at most 8 connections.
- 50 requests/s replenishment, 100-request burst, 16 in-flight admitted API/readiness
  requests per process. 429 and 503 are retryable with Retry-After. The outer Uvicorn
  connection cap is a second protection. Do not interpret 503 as only overload;
  dependency failure can produce the same status. Liveness/metrics are outside the API
  token bucket; Uvicorn still limits connections. Rejected requests cannot force creation
  of unbounded identity/IP-keyed counters.
- Only immutable Vite assets are privately cacheable; API JSON, HTML and errors are
  no-store. No data cache is introduced (correctness and data isolation first).
- Existing request IDs and templated routes are retained. Gateway rejection logger
  records no credentials, paths, query values or customer identifiers. Metrics use fixed
  status classes, fixed latency buckets and an in-flight gauge. They are process-local,
  reset on restart and exclude liveness, metrics requests and server-level rejections
  before the ASGI layer. Scrape with authentication per instance, not through a load
  balancer; aggregate in the monitoring backend.

## Operational acceptance

Run the existing Windows quality script and design-token checks from the checkout.
Start the separate container profile, seed synthetic datasets, verify live and then
open the original UI through the private origin. Confirm analytics, customer
segmentation, churn, value, recommendations and campaigns using synthetic data.
Test direct navigation/reload, browser dark/light theme and that auth cannot be
bypassed with a clean private window or spoofed forwarded headers.

Use scripts/verify-private.py --expect-demo --expect-models. It also checks no-auth
and incorrect credential requests, blocked writes, no-store and unavailable routes.
Use --load 50 --concurrency 4 --analytics to measure a small real-DB burst. Repeat
with --load 200 --concurrency 16 --analytics after allowing the bucket to refill.
Report all status counts and p50/p95/p99, not only successful requests. Short burst
RPS is not sustained service throughput. No extrapolation to a million users.

Failure drill (private stack ONLY):
1. Stop the service named db (not postgres, not the existing dev Compose stack).
2. Run verify-private.py --expect-db-down, check live remains 200 and readiness/data 503.
3. Start db, wait for healthy, run normal verifier again. Do not delete volumes.
4. Stop the app container and start it again; verify active model and dataset persistence.

## Backups and recovery (private stack)

Take a consistent PostgreSQL custom-format dump and a trusted model registry copy
outside the repository; do not use a PowerShell binary stdout redirection. With
`$compose = @("compose","--env-file","infra/production/.env.local","-f","infra/production/compose.yml")`:

```powershell
docker @compose exec -T db pg_dump -U retailiq_owner -d retailiq_deploy -Fc -f /tmp/retailiq-private.dump
docker @compose exec -T db pg_restore --list /tmp/retailiq-private.dump
$backup = Join-Path $env:USERPROFILE ("RetailIQ-Backups/" + (Get-Date -Format yyyyMMdd-HHmmss))
New-Item -ItemType Directory -Force $backup | Out-Null
docker @compose cp db:/tmp/retailiq-private.dump "$backup/retailiq-private.dump"
docker @compose cp app:/artifacts "$backup/model-artifacts"
Get-FileHash "$backup/retailiq-private.dump"
```

Check each exit code. Stop model training during this copy to avoid mismatched
model and dataset versions. Store outside the repo, restrict access, and verify a
restore against a new disposable database/volume before declaring recovery tested.
Never overwrite the existing development DB, and never use down --volumes on
a stack you need to preserve. The CI workflow removes only its disposable volumes.
A logical dump alone is not point-in-time recovery or a replica. Credentials are
managed separately; deleting the private env file while retaining the database
volume will make its saved password and generated configuration disagree.

## Scalability and public cloud promotion

One million registered users is not one million simultaneous users. For planning,
1 million daily users making 20 calls/day would imply about 232 requests/s on
average; a hypothetical 10x peak is ~2,315 requests/s. This is an illustrative workload,
not a measured result.

Use measured workload distributions, real-size data, cold/warm model artifacts,
cache hit rates, concurrent ingestion, and request latency objectives before
capacity sizing. Set the DB connection allocation explicitly: replicas × workers ×
(pool + overflow) plus reserved migration/admin/monitoring sessions. E.g. 8 replicas
with 2 workers, 8 connections each consumes at most 128 API connections; do not
auto-scale into a database connection storm. Use a connection pooler if required.
Separate analytical queries/read models and asynchronous ingestion/model training
from interactive serving; add precomputed aggregates and read replicas only after
query plans and workload identify the bottleneck.

Promotion prerequisites, intentionally not claimed as implemented:
- TLS at ingress and verified DB TLS; stable domain, OIDC/SSO session lifecycle,
  tenant-bound authorization and RBAC, per-tenant data isolation and audit trail.
- Shared distributed rate limits (e.g. Redis atomic token bucket at trusted ingress)
  with a dependency outage policy, and bounded shared cache only after defining
  tenant-aware keys, dataset/version/query parameters, TTL and invalidation.
- Immutable signed image digests, image vulnerability scanning/SBOM, managed secrets,
  least-privilege migration identity, separate cloud accounts and private networking.
- Managed PostgreSQL HA/PITR, tested retention/restore policies, object-backed model
  registry with verified artifacts, controlled model promotion and rollback.
- Per-instance Prometheus scraping with TLS/auth, dashboards, error and latency
  alerts; trace sampling, privacy-safe logs, SLO/error-budget ownership and runbooks.
- Load test with realistic production volumes and sustained step/ramp/soak tests,
  chaos/failover, measured SLOs and validated capacity. Horizontal scaling and
  distributed caching are design tasks, not established deployment capabilities.
- Cloud deployment with an approved provider, budget and account, CI environment
  approval, canary/rollback and infrastructure as code.

No public cloud infrastructure is created by this phase. This controlled local
deployment is reproducible and preserves the existing architecture while establishing
measurable engineering gates for later public promotion.
