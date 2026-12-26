# RetailIQ — Architecture and System Design

> **Architecture status:** Implemented local decision-support prototype (phases 0–10). The private synthetic-data deployment is verified locally; no public multi-tenant service or million-user load validation is claimed.

[Project README](../../README.md) · [Original proposed HLD](HLD.md) · [Architecture decisions](../adr) · [Production runbook](../engineering/production-engineering.md) · [Real-data evidence](../engineering/release-evidence.md)

This guide consolidates the actual implementation at [the reference release commit](https://github.com/Manikantakoushik-1/RetailIQ/commit/5cdba91c965da34c0ae6ae03c6c82c2986e017f3) and an explicitly separate design exercise for public production. It is a source-linked system design walkthrough, not a replacement for the detailed phase documents.

## Navigation

| Topic | Section |
| --- | --- |
| System requirements and boundaries | [1. High-level architecture](#1-high-level-architecture) |
| Modules and responsibilities | [2. Low-level backend design](#2-low-level-backend-design) |
| Relational integrity | [3. Database ER diagram](#3-database-er-diagram) |
| Data correctness | [4. Data ingestion and reconciliation](#4-data-ingestion-and-reconciliation) |
| Applied ML and inference | [5. Machine learning lifecycle](#5-machine-learning-lifecycle) |
| Request handling | [6. API request lifecycle](#6-api-request-lifecycle) |
| Docker and access control | [7. Private deployment architecture](#7-private-deployment-architecture) |
| Release verification | [8. CI/CD quality gates](#8-cicd-quality-gates) |
| Reliability | [9. Failure recovery and observability](#9-failure-recovery-and-observability) |
| Scale design | [10. Proposed public-scale architecture](#10-proposed-public-scale-architecture) |
| Interview preparation | [11. Architecture decisions and interview discussion](#11-architecture-decisions-and-interview-discussion) |

## 1. High-level architecture

### Product requirements

A retailer or analyst needs to reconcile sales and returns, identify customer segments, examine customer history, estimate inactivity risk and forecast future gross spending. A recommendation engine supplies ranked products when a valid model and eligible context are available.

| Functional capability | Implementation boundary |
| --- | --- |
| Transaction imports and financial analysis | Trusted offline CLI; read-only operational analytics |
| Customer 360 and RFM | Dataset-scoped historical features, relative ranking and customer profiles |
| Churn/value/recommendations | Offline training, explicit activation, on-demand or bounded online scoring |
| Business intelligence | Immutable local snapshots and analytical model; manual Power BI dashboards deferred |
| User interface | React SPA with responsive navigation, charts, tables, themes and explicit error/empty states |
| Authentication | Private single-viewer synthetic demo; no organization membership or tenant authentication |
| Products | Read-only product performance workspace backed by the existing bounded product analytics API |
| Campaigns | Read-only RFM audience planning, bounded customer preview, editable page-local drafts and aggregate JSON export; no campaign delivery or consent inference |
| Business insights | Snapshot-consistent analytics, prior-period comparison, versioned heuristic review rules and bounded verified churn inference |
| Model operations | Dataset-scoped active model inventory, offline baseline comparisons and version-pinned bounded feature mean diagnostics; no continuous production drift monitoring |

### Implemented system

```mermaid
flowchart TB
    Analyst["Analyst / local viewer"] --> SPA["React + TypeScript<br/>Analytics and Customer 360"]
    SPA -->|"GET JSON"| API["FastAPI modular monolith"]
    Operator["Trusted operator"] --> CLI["Offline CLI<br/>Import / train / export"]
    Source["Historical CSV<br/>or synthetic fixture"] --> CLI
    CLI -->|"Validated writes"| DB[("PostgreSQL")]
    CLI -->|"Train and activate"| Registry[("Versioned JSON artifacts")]
    API -->|"Scoped read queries"| DB
    API -->|"Load active model"| Registry
    DB --> BI["Offline BI snapshot"]
    Registry --> BI
    BI --> PB["Power BI semantic model"]
    DB --> Evidence["Aggregate release evidence"]
    Registry --> Evidence
```

The developer UI and API have separate loopback origins. The private Docker profile combines the built SPA and API behind one authenticated local origin. The developer data store and the synthetic private data store are separate. Offline CLI operators are trusted; the browser cannot import files, train models or activate artifacts through a public endpoint.

**Non-functional priorities:** exact financial arithmetic; repeatable read snapshots; idempotent imports; deterministic temporal evaluation; dataset-scoped consistency; bounded query, model and response sizes; explicit unavailable states; reproducible quality gates. These are design and implementation properties, not measured service-level guarantees.

## 2. Low-level backend design

```mermaid
flowchart TB
    HTTP["HTTP request"] --> Context["Request ID / context"]
    Context --> CORS["CORS policy"]
    CORS --> Errors["Exception boundary"]
    Errors --> Router["FastAPI routers<br/>Pydantic contracts"]
    Router --> Read["Data, analytics and customer services"]
    Router --> Intel["Churn, value, recommendation<br/>and integrated intelligence services"]
    Read --> Repo["SQLAlchemy repositories<br/>bounded reads"]
    Intel --> Repo
    Intel --> Models["Native Python scorers"]
    Intel --> Artifact["Integrity-checked model registry"]
    Repo --> Snapshot["ReadService snapshot<br/>repeatable read, read only"]
    Snapshot --> Pool["SQLAlchemy engine<br/>bounded pool"]
    Pool --> PG[("PostgreSQL")]
    CLI["Trusted import / training CLI"] --> Write["Transactional ingestion<br/>offline workflows"]
    Write --> Pool
    Write --> Artifact
```

This is a logical dependency diagram: domain services coordinate snapshot ownership and repository calls; the pool belongs to the shared database object created at application lifespan startup. The middleware order is shown for incoming requests to the inner FastAPI application; the private gateway sits outside it.

| Boundary | Responsibility | Source |
| --- | --- | --- |
| App factory | Lifespan, middleware, route registration and environment gates | [factory.py](../../apps/api/retailiq_api/factory.py) |
| Read services | Scope validation, transaction snapshot, keyset pagination and mapping | [read_service.py](../../apps/api/retailiq_api/data/read_service.py) |
| Repository and domain services | Exact SQL aggregates, customer features and RFM | [data package](../../apps/api/retailiq_api/data) |
| Prediction workflows | Feature construction, model evaluation, scoring and artifact handling | [churn](../../apps/api/retailiq_api/ml), [value](../../apps/api/retailiq_api/value), [recommendations](../../apps/api/retailiq_api/recommendations) |
| Integrated customer API | Canonical per-customer routes and analytics alias | [intelligence/routes.py](../../apps/api/retailiq_api/intelligence/routes.py) |
| Connection lifecycle | Engine, pool, timeouts, expected migration revision and disposal | [database.py](../../apps/api/retailiq_api/data/database.py) |
| Frontend | Lazy routes, explicit filters, verified contracts and query states | [web source](../../apps/web/src) |

React Query deduplicates matching requests and keys results by scope. Changing filters or model versions does not intentionally blend stale results. Financial values remain exact decimal strings through the API, with exact text available in the UI; chart coordinates and prediction values can be approximate.

## 3. Database ER diagram

Six application tables are implemented by SQLAlchemy and Alembic. This simplified logical diagram omits operational timestamps and selected descriptive fields; all IDs are bigint identities, not the original external strings.

```mermaid
erDiagram
    DATASETS ||--o{ IMPORT_BATCHES : contains
    DATASETS ||--o{ CUSTOMERS : scopes
    DATASETS ||--o{ PRODUCTS : scopes
    DATASETS ||--o{ ORDERS : scopes
    DATASETS ||--o{ ORDER_ITEMS : scopes
    CUSTOMERS o|--o{ ORDERS : identifies
    ORDERS ||--o{ ORDER_ITEMS : contains
    PRODUCTS ||--o{ ORDER_ITEMS : references
    IMPORT_BATCHES ||--o{ ORDER_ITEMS : records

    DATASETS {
        bigint id PK
        string slug UK
        string name
        string currency
        string source_timezone
    }
    IMPORT_BATCHES {
        bigint id PK
        bigint dataset_id FK
        string content_sha256
        string status
        bigint row_count
        bigint accepted_rows
        bigint duplicate_rows
        bigint rejected_rows
    }
    CUSTOMERS {
        bigint id PK
        bigint dataset_id FK
        string external_id
        string country
    }
    PRODUCTS {
        bigint id PK
        bigint dataset_id FK
        string external_id
        string name
        string category
    }
    ORDERS {
        bigint id PK
        bigint dataset_id FK
        bigint customer_id FK
        string external_id
        datetime ordered_at
        string kind
        string country
    }
    ORDER_ITEMS {
        bigint id PK
        bigint dataset_id FK
        bigint order_id FK
        bigint product_id FK
        bigint import_batch_id FK
        bigint source_row_number
        string source_line_id
        string source_row_sha256
        int quantity
        decimal unit_price
    }
```

| Constraint or index | Reason |
| --- | --- |
| Unique dataset slug | Stable namespace for API and import workflows |
| Unique dataset plus external ID for customers, products and orders | Prevent unrelated datasets from sharing source identities |
| Composite foreign keys using dataset ID and internal referenced ID | Reject cross-dataset joins at write time |
| Unique dataset plus batch digest | Exact-file replay detection |
| Unique dataset plus source line ID; batch plus source row number | Preserve legitimate repeated lines while identifying duplicates |
| Positive quantity; finite nonnegative NUMERIC(18,4) price | Store sale and return magnitudes without binary floating-point accounting |
| Orders indexed by dataset/date/id, country/date/id or customer/date/id | Scope and stable pagination |
| Items indexed by dataset/order and dataset/product | Join and product analysis |

Anonymous orders have nullable customer ID; orders may have no items at the schema level. The services apply line-backed cohort rules. Sale/return kind determines sign, not quantity. Model parameters are separately stored JSON artifacts, not extra database tables. Dataset isolation is relational consistency, **not tenant authorization**.

Implementation: [models.py](../../apps/api/retailiq_api/data/models.py) and [Alembic migrations](../../apps/api/alembic/versions).

## 4. Data ingestion and reconciliation

```mermaid
flowchart TD
    Start["UCI historical CSV<br/>or normalized synthetic sample"] --> Stage["Phase 10 adapter for UCI<br/>SQLite staging and rejection counts"]
    Start -->|"Already normalized sample"| Validate
    Stage --> Bundle["Immutable hashed CSV batches<br/>and manifest"]
    Bundle --> Check{"Verify hashes, identities<br/>and source aggregates?"}
    Check -->|"No"| Stop["Fail closed; preserve evidence"]
    Check -->|"Yes"| Validate["Strict normalized CSV validation"]
    Validate --> Lock["Begin batch transaction<br/>lock dataset row"]
    Lock --> Replay{"Existing successful<br/>file digest?"}
    Replay -->|"Yes"| Report["Return original counts<br/>zero new rows"]
    Replay -->|"No"| Compare{"Stable line identities<br/>and dimensions agree?"}
    Compare -->|"No"| Rollback["Rollback whole batch"]
    Compare -->|"Yes"| Write["Insert missing dimensions<br/>and facts in chunks"]
    Write --> Commit["Reconcile batch counts<br/>commit transaction"]
    Commit --> Report
    Report --> Next{"All manifest batches present?"}
    Next -->|"No"| Validate
    Next -->|"Yes"| Recon["Read-only DB aggregate reconciliation"]
    Recon --> Match{"Exact agreement?"}
    Match -->|"Yes"| Publish["Publish aggregate JSON and HTML"]
    Match -->|"No"| Stop
```

The final reconciliation path applies to a Phase 10 bundle; standalone sample imports end at the import report. Failures do not silently rewrite rejected rows, invent customer IDs, or overwrite already-published evidence. Ingestion locks serialize writes within one dataset. Each batch commits independently, so an interrupted multi-batch import can leave a valid prefix; retry the original verified manifest, not a new subset. Standalone import limit: 8 MiB / 50,000 logical records. Phase 10 adapter: up to 512 MiB and 1.2 million input rows, normalized batches of at most 10,000 rows / 8 MiB. These are enforced input bounds, not measured capacity.

**Reconciliation invariants:**

- Source rows = accepted normalized lines + rejected source rows for a Phase 10 bundle.
- Import row count = accepted + duplicate + rejected rows.
- Gross = sum of sale quantities × historical unit prices; returns = positive magnitude of return amounts; net = gross − returns.
- Distinct order counts are computed on orders, not summed across products.
- Currency is dataset-specific. Do not combine GBP and other currencies without a defined conversion policy.

The UCI adapter uses the explicit merchandise policy and converts declared UK local timestamps to UTC. Historical records remain outside Git. Source fingerprint identity is evidence of bytes, not proof of authenticity. See [data ingestion](../engineering/data-ingestion.md) and [real-data capstone](../engineering/release-evidence.md).

## 5. Machine learning lifecycle

### Training and model promotion — implemented offline

```mermaid
flowchart TD
    Tx[("Identified historical transactions")] --> Features["Event-time RFM features"]
    Features --> Splits["Chronological train / validation / test"]
    Tx --> Labels["Future inactivity or gross-spend labels"]
    Labels --> Splits
    Splits --> Churn["L2 logistic regression"]
    Splits --> Value["Ridge regression"]
    Churn --> Select["Validation-only selection"]
    Value --> Select
    Select --> Test["Held-out test metrics and baselines"]
    Tx --> Baskets["Bounded past sale baskets"]
    Baskets --> Rank["Item counts and pair ranking"]
    Rank --> Holdout["Later outcomes vs popularity"]
    Test --> Artifact["Dataset-bound JSON artifact"]
    Holdout --> Artifact
    Artifact --> Promote["Explicit local activation<br/>version and integrity checks"]
    Promote --> Active[("Active registry")]
```

For a supervised cutoff C, feature history is in [C − lookback, C) and outcomes in [C, C + horizon). Separate train, validation and test cutoffs prevent overlap of feature and outcome windows across splits. For example, a 60-day lookback and 30-day outcome horizon require a gap of at least 90 days between supervised cutoffs. Repeated customers across time are possible; the evaluation is not a user-independent external generalization test. Inactivity is defined as no line-backed sale in the outcome horizon, not permanent churn.

| Model | Inputs and output | Evaluation and decision |
| --- | --- | --- |
| RFM (descriptive) | Recency days, purchase frequency, signed net monetary value; relative segment | Tie-aware cohort ranks and eight mutually exclusive segments; not a learned model |
| Churn | Standardized recency, log frequency and signed log monetary; predicted inactivity probability | L2 logistic regression, validation-only F1 threshold, held-out AUC/AP/F1/Brier vs prevalence |
| Value | Same historical features; nonnegative approximate gross spend over horizon | Ridge regression; validation MAE selects regularization; held-out MAE/RMSE vs mean and historical rate |
| Recommendations | Distinct items per sale basket; ranked item neighbors and popularity fallback | Train before cutoff, evaluate later observed outcomes using top-5 hit rate, recall, precision and NDCG |

The implementation uses native Python math/statistics, not scikit-learn. Supervised cohorts are bounded to 20,000 customers. Recommendation budgets include 100,000 unique order/customer/item tuples, 20,000 baskets, 1,000 items, 50 items per basket and 50,000 pairs. Observed recommendation training exceeded the basket budget; it is unavailable at that scope. Synthetic demo metrics are distinct from historical-data metrics. No measured baseline advantage is assumed.

### Online inference and model identity

```mermaid
sequenceDiagram
    actor User
    participant UI as Customer 360 UI
    participant API as Intelligence routes
    participant Reg as Local model registry
    participant DB as PostgreSQL read snapshot
    User->>UI: Load intelligence for selected customer
    UI->>API: Discover active model metadata
    API->>Reg: Load and validate active artifact
    Reg-->>API: Version ID and evaluation
    API-->>UI: Model metadata or unavailable
    UI->>API: Request prediction with pinned model_id
    API->>Reg: Validate pinned identity and data scope
    alt Model missing or version changed
        API-->>UI: Explicit conflict / unavailable
    else Artifact matches
        API->>DB: Read eligible history at model cutoff
        DB-->>API: Scoped features or basket context
        API->>API: Compute score using model parameters
        API-->>UI: Prediction, version and time context
    end
```

Churn, value and recommendation panels are independent; an unavailable model does not erase the historical profile. Churn/value use the model lookback and supplied valid as-of cutoff, not the profile country filter. Recommendations use their own observation boundary. Requests do not retrain models. One request uses its own consistent snapshot, not a cross-model distributed atomic snapshot.

Sources: [RFM scoring](../engineering/rfm-scoring-segmentation.md), [churn](../engineering/churn-intelligence.md), [value](../engineering/customer-value.md), [recommendations](../engineering/product-recommendations.md), [integrated API](../engineering/integrated-intelligence-api.md).

## 6. API request lifecycle

Example: customer profile retrieval in the private deployment. The developer API omits the outer private gateway but restricts data routes to the local development/test configuration.

```mermaid
sequenceDiagram
    actor Analyst
    participant Web as React workspace
    participant Gate as Private ASGI gateway
    participant API as FastAPI
    participant Svc as Customer profile service
    participant PG as PostgreSQL
    Analyst->>Web: Apply dataset and date scope
    Web->>Gate: GET /api/v1/datasets/{slug}/customers/{id}
    Gate->>Gate: Validate host, method, auth and admission
    alt Rejected
        Gate-->>Web: Safe 4xx or 503 response
    else Admitted
        Gate->>API: Internal authenticated scope
        API->>API: Request ID and contract validation
        API->>Svc: Validated read scope
        Svc->>PG: Begin repeatable-read, read-only transaction
        Svc->>PG: Scoped customer / rank / activity / product queries
        PG-->>Svc: Snapshot-consistent result
        Svc-->>API: Typed financial and profile values
        API-->>Gate: JSON or safe error envelope
        Gate-->>Web: Response with request ID and no-store
        Web-->>Analyst: Render result or explicit error
    end
```

Representative endpoints, relative to /api/v1/datasets/{slug}:

| Method | Route | Purpose |
| --- | --- | --- |
| GET | /analytics/revenue | Scoped summary |
| GET | /analytics/products | Bounded product breakdown |
| GET | /customer-features | Event-time RFM features |
| GET | /customer-segments/summary | Exact cohort summary |
| GET | /customers/{customer_id} | Canonical historical profile |
| GET | /customers/{customer_id}/churn | Model-pinned inactivity score |
| GET | /customers/{customer_id}/value | Model-pinned spend forecast |
| GET | /customers/{customer_id}/recommendations | Bounded ranked items |

Typical failures: 400 invalid private host; 401 missing/invalid private authentication (rate limiting can take precedence); 404 missing resource; 405 disallowed write; 409 model changed/missing for pinned scoring; 422 invalid scope/cutoff; 429 rate limit; 503 dependency unavailable or admission capacity exceeded. Clients receive safe error messages/correlation IDs; no database driver details. Read contracts and valid query parameters are documented in local OpenAPI and the [integrated API guide](../engineering/integrated-intelligence-api.md).

## 7. Private deployment architecture

```mermaid
flowchart TB
    Browser["Local browser<br/>127.0.0.1:8080"] --> App
    subgraph Compose["Private Docker Compose network"]
        App["App container<br/>Uvicorn + authenticated gateway"]
        App --> Static["Built React SPA<br/>hashed assets"]
        App --> Inner["Inner FastAPI app<br/>no separate listener"]
        Inner --> Pool["Reader role<br/>pool 5 + overflow 3"]
        Pool --> DB[("PostgreSQL 16<br/>no host port")]
        Provision["Trusted provisioning container<br/>migration, seed and training"] -->|"Owner role"| DB
        Provision -->|"Write artifacts"| Artifacts[("Named model volume")]
        Artifacts -->|"Read-only mount"| Inner
        DB --> Data[("Named DB volume")]
        App --> Telemetry["Local authenticated metrics<br/>structured logs"]
    end
```

| Control | Implemented boundary |
| --- | --- |
| Host access | Bind 127.0.0.1:8080 only; explicit host validation |
| Authentication | Local viewer secret via HTTP Basic; not a production identity system |
| HTTP surface | GET/HEAD at gateway; no public mutations, private docs removed |
| Credential separation | Owner provisions; reader can select; runtime lacks owner credentials |
| Container security | Non-root application, read-only filesystem, dropped capabilities, tmpfs for temporary data |
| Admission | 50 requests/s token refill, burst 100, 16 in-flight admitted API/readiness calls per process; separate server connection cap |
| Database | Pool 5 + overflow 3 per worker, pre-ping and bounded connect/acquisition/statement timeouts |
| HTTP caching | Immutable private static assets only; API, HTML and errors no-store |
| Persistence | Separate named volumes for database and model artifacts |

Liveness is intentionally public only within the private loopback origin; it does not return business data. Readiness and metrics require authentication. HTTP Basic without TLS is restricted to this private loopback demonstrator and must not be exposed to the internet. Raw observed data stays in the separate development workflow.

Source: [Compose configuration](../../infra/production/compose.yml), [gateway implementation](../../apps/api/retailiq_api/private_deployment.py), [production engineering guide](../engineering/production-engineering.md).

## 8. CI/CD quality gates

```mermaid
flowchart TD
    Change["Push / pull request / manual dispatch"] --> Backend["Backend quality<br/>Ruff, pytest, PostgreSQL, coverage"]
    Change --> Web["Frontend quality<br/>locked npm install, types, Vitest, build"]
    Change --> Security["Dependency audit<br/>Python and npm"]
    Web --> Bundle["Bundle budgets and Chromium<br/>browser / accessibility checks"]
    Backend --> Gate{"All quality jobs successful?"}
    Bundle --> Gate
    Security --> Gate
    Gate -->|"Yes"| Pass["Quality gate passes"]
    Gate -->|"No"| Fail["Review failed job"]
    Change --> Filter{"Private workflow paths match<br/>or manual dispatch?"}
    Filter -->|"Yes"| Docker["Build and start disposable Compose stack"]
    Docker --> Seed["Seed synthetic import"]
    Seed --> Smoke["Private smoke verification"]
    Smoke --> Cleanup["Always remove disposable stack"]
```

CI runs application and integration tests using a disposable PostgreSQL service, enforces an 85% backend coverage threshold, runs frontend accessibility and behavior checks, and uploads report/build artifacts. Security uses strict Python dependency auditing and high/critical npm gating; developer audits may be stricter. The private smoke workflow has path filters and is not triggered by every documentation-only commit; it does not train all demo models in CI. No automated public cloud deployment or production release promotion is implemented.

Phase 10 acceptance was reported as 676 automated tests, 13 local quality checks and 46 design-token checks, plus live real-data and private regression verification. Use the [live GitHub Actions results](https://github.com/Manikantakoushik-1/RetailIQ/actions) for the current commit; these counts are not generated by this architecture guide.

Sources: [quality.yml](../../.github/workflows/quality.yml), [private-deployment.yml](../../.github/workflows/private-deployment.yml), [quality guide](../engineering/quality-and-ci.md).

## 9. Failure recovery and observability

```mermaid
flowchart TD
    Probe["Liveness and readiness probes"] --> Live{"Process running?"}
    Live -->|"No"| Restart["Restore application process"]
    Live -->|"Yes"| Ready{"Database and expected schema ready?"}
    Ready -->|"Yes"| Normal["Serve bounded read requests"]
    Ready -->|"No"| Degraded["Liveness stays available<br/>readiness and dependent data return 503"]
    Degraded --> Recover["Operator restores dependency<br/>without deleting volumes"]
    Restart --> Probe
    Recover --> Verify["Wait for readiness<br/>rerun synthetic verifier"]
    Verify --> Probe
    Normal --> Metrics["Status-class counters<br/>latency histogram and in-flight gauge"]
    Degraded --> Metrics
    Metrics --> Inspect["Review authenticated metrics<br/>and correlated request logs"]
```

| Failure | Implemented behavior | Further production work |
| --- | --- | --- |
| Duplicate import | Exact digest replay or stable-line duplicate checks | Durable asynchronous job ledger |
| Conflict during import | Roll back the batch | Tenant-aware failure queue and operator review |
| Database unavailable | Readiness and dependent data fail safely; recovery verified by local drill | HA failover, backup restore and PITR exercises |
| Artifact absent/swapped | Explicit unavailable or model version conflict | Managed registry promotion/rollback |
| Rate or concurrency exhaustion | 429 or 503 with Retry-After | Shared ingress limits and overload policy |
| UI request failure | Explicit error / retry, no fabricated records | End-to-end SLOs and error-budget monitoring |

The gateway exposes Prometheus-format process-local status-class counters, fixed latency histogram buckets and an in-flight gauge; they reset on process restart and exclude liveness/metrics and server-level pre-ASGI rejections. Structured request logs use correlation IDs and safe route metadata. There is no deployed central monitoring service, distributed tracing, alert manager or automatic database failover.

Local recovery drills and backup commands are in the [production runbook](../engineering/production-engineering.md). Do not delete volumes during recovery. A backup is not proof of recoverability until restored successfully.

## 10. Proposed public-scale architecture

> **DESIGN PROPOSAL ONLY — not deployed or benchmarked.** The following is a progression from the existing modular monolith, not an assertion that the current repository serves one million users.

```mermaid
flowchart TB
    Users["Retail organizations / analysts"] --> Edge["CDN + TLS ingress<br/>WAF and shared rate limits"]
    Edge --> Auth["OIDC identity and tenant authorization"]
    Auth --> LB["Load balancer"]
    LB --> API["Stateless API replicas<br/>existing module boundaries"]
    API --> Cache[("Tenant-scoped Redis cache")]
    API --> Read[("Read model / replicas")]
    API --> Pool["Connection pooler"]
    Pool --> Primary[("Managed PostgreSQL primary")]
    Primary --> Read
    API --> Jobs["Durable asynchronous job queue"]
    Jobs --> Workers["Bounded ingest / training workers"]
    Workers --> Primary
    Workers --> Object[("Raw objects and versioned models")]
    Workers --> Projections["Incremental feature and aggregate materialization"]
    Projections --> Read
    Object --> API
    API --> Obs["Central metrics, traces and alerts"]
    Workers --> Obs
    Edge --> Obs
```

All new infrastructure in this diagram is proposed. Begin with modular API replicas; split services only if workload or operational ownership provides a concrete reason. Public ingestion must be added as an authenticated, authorized asynchronous operation, not by exposing the current trusted CLI.

### Workload and capacity exercise

Define traffic before sizing. The existing project distinguishes registered customers, active users, concurrency and requests; these cannot be interchanged.

| Quantity | Illustrative assumption or calculation |
| --- | ---: |
| Daily active users (assumed, not actual) | 1,000,000 |
| Read requests per active user per day (assumed) | 20 |
| Requests per day | 20,000,000 |
| Mean arrival rate | 20,000,000 / 86,400 ≈ 231.5 req/s |
| Assumed peak-to-average multiplier | 10× |
| Peak offered load | ≈ 2,315 req/s |
| Hypothetical mean service time at peak | 150 ms |
| Approximate mean in-flight requests | 2,315 × 0.150 ≈ 347 |

Little's law approximates steady-state mean concurrency, not p95, burst queue length or replica count. The current private cap of 50 req/s per process is a configured admission policy, not a measured throughput ceiling or service rate. Do not divide peak traffic by that cap to claim capacity. Measure sustainable throughput for a representative endpoint mix and acceptable tail latency; size with headroom, redundancy and the database bottleneck.

**Connection budget example:** 8 hypothetical replicas × 2 workers × (5 pool + 3 overflow) = at most 128 application database connections. Reserve additional sessions for workers, administrative operations and monitoring; coordinate autoscaling with the database's tested connection limit. Use an appropriate pooler only after compatibility and workload checks.

**RFM and ranking bottlenecks:** bounded response size does not bound the work of full-cohort ranks or history queries. Profile queries currently recompute ranks. Prioritize query plans and measured index usage, then versioned aggregate snapshots and feature materialization, tenant-aware caches, and replicas when read consistency requirements allow. Partition after measurement, not by default.

### Correctness at scale

- Derive tenant identity from verified OIDC membership and enforce it in every repository query, job, object and cache key. A dataset slug alone cannot authorize a request.
- Include tenant, dataset, snapshot/model version and normalized query parameters in cache keys. Invalidate on confirmed imports/model activation or serve an explicit version; bound size and TTL. Avoid shared cache leaks and stampedes.
- Use idempotency keys and durable job state with at-least-once delivery; commit database changes transactionally before acknowledging jobs. Retries need backoff, attempt limits and a dead-letter policy.
- Promote only integrity-checked, immutable model artifacts tied to data/feature schema and evaluation evidence. Rollback must switch a versioned pointer, never mutate the previous artifact. Never fit in the request handler.
- Add TLS everywhere, managed secrets, role separation, managed database backups/PITR, tenant-specific audit trails and restore exercises. Retention, privacy, data access and deletion requirements must be defined before public data ingestion.

### Proposed validation and objectives

These are initial acceptance hypotheses, not service claims. The earlier [scalability strategy](../engineering/scalability.md) contains the original target ranges.

| Proposed objective | Verification |
| --- | --- |
| Standard scoped read p95 < 300 ms | Measure separately from expensive aggregation and ML endpoints; report p50/p95/p99 |
| Cached read p95 < 100 ms | Measure cache hit/miss rates; verify invalidation and isolation |
| Error rate < 1% under planned sustained load | Record offered and admitted traffic, every status class including 429 and 503 |
| Monthly availability objective 99.9% | Define eligible requests/time and exclusions first; 30-day time-based error budget ≈ 43.2 min |
| No cross-tenant data access | Negative authorization and cache/object isolation tests |
| Restore and rollback objectives | Agree RPO/RTO with stakeholders; test actual recovery timings before declaring targets met |

Test progression: baseline with realistic historical data → controlled ramp → sustained load with endpoint mix → burst and backpressure → soak while importing/training → dependency failover and recovery → repeat on multiple replicas. Record hardware, data size, concurrency, latency, CPU/memory, database connections, queue depth and cache hit ratios. A short synthetic burst is not production throughput; one million daily users has never been validated here.

## 11. Architecture decisions and interview discussion

| Decision | Rationale and trade-off |
| --- | --- |
| Monorepo + modular monolith | One coordinated release and transaction boundary; independent deployment can wait until justified |
| PostgreSQL + SQLAlchemy + Alembic | Relational consistency, exact numeric values, migrations and indexed history; expensive ranks compete for database resources |
| CLI ingestion with bounded transactional batches | Simpler trusted write path and replay safety; public uploads, scheduling and durable job failure tracking are absent |
| Repeatable-read snapshots and keyset pagination | Consistency within a query and bounded payloads; late imports and cross-request snapshots are not immutable global views |
| Simple explainable ML | Deterministic fit/evaluation, interpretable features and baseline comparison; may underperform on nonlinear data |
| Versioned JSON artifacts | Explicit provenance and safe parsing; local artifact storage lacks distributed registry lifecycle |
| Private deployment with least privilege | Reproducible controlled demo; not internet-ready authentication or tenant isolation |
| No distributed data cache initially | Avoid ambiguous invalidation and data leak risk; repeated expensive queries need measured optimization |

### Interview walkthrough (5–7 minutes)

1. Explain the retail problem and the separation between trusted ingestion and read APIs using the HLD.
2. Draw the six-table ERD; explain composite constraints, anonymous orders, returns and idempotency.
3. Trace one import from source row validation to PostgreSQL and aggregate evidence. Describe exactly what happens after a partial multi-batch failure.
4. Explain RFM vs. learned predictions, temporal leakage, baseline comparison and recommendation budget failure. Use actual sanitized metrics when available, never invented metrics.
5. Trace a scoped profile read through middleware, snapshot, SQL and typed response. Explain model pinning and independent panels.
6. Describe implemented private controls and actual recovery tests; distinguish those from future cloud requirements.
7. State an assumed workload, calculate mean/peak traffic, identify the database bottleneck, and propose incremental measurements and scaling. Avoid claiming the proposed architecture is deployed.

Read the [project showcase](../portfolio/project-showcase.md) for the demonstration narrative and resume bullet templates. Earlier [ADRs](../adr) explain the original design decisions. This guide takes precedence when describing **what is implemented**; older phase-specific and proposed documents are retained for development history.


### Phase 13 model operations boundary

The monitoring API reuses dataset identity, the existing repeatable-read transaction and each model registry’s artifact checks. It reports an independently verified active artifact or an explicit missing/unavailable state. Explicit feature mean diagnostics reuse serving version pins and historical feature construction with minimum and maximum cohort bounds. These are aggregate, read-only historical diagnostics, not a control plane or live production monitoring. See [model operations](../engineering/model-operations.md).

### Phase 14 business insights boundary

One dataset-scoped GET under `/api/v1/datasets/{slug}/business-insights` uses a repeatable-read transaction to reconcile current and adjacent-period metrics, customer repeat activity and a bounded leading product. A verified dataset-wide churn model can score the eligible historical lookback cohort when its observation cutoff is supported; only aggregate flags and provenance leave the API. The UI renders versioned rules, explicit non-comparable and unavailable states, and links to existing drill-down modules. No external LLM, automatic campaign execution, causal lift, or public-scale claim. See [business insights](../engineering/business-insights.md).
