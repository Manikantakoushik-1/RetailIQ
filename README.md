<p align="center">
  <img src="apps/web/public/retailiq.svg" alt="RetailIQ logo" width="76" />
</p>

<h1 align="center">RetailIQ</h1>
<p align="center"><strong>Retail analytics & customer intelligence</strong></p>
<p align="center">Turn historical transactions into explainable customer insights, financial analytics and product recommendations.</p>

<p align="center">
  <a href="https://github.com/Manikantakoushik-1/RetailIQ/actions/workflows/quality.yml"><img src="https://github.com/Manikantakoushik-1/RetailIQ/actions/workflows/quality.yml/badge.svg?branch=main" alt="Quality workflow status" /></a>
  <a href="https://github.com/Manikantakoushik-1/RetailIQ/actions/workflows/private-deployment.yml"><img src="https://github.com/Manikantakoushik-1/RetailIQ/actions/workflows/private-deployment.yml/badge.svg?branch=main" alt="Private deployment workflow status" /></a>
</p>

<p align="center">
  <a href="https://manikantakoushik-1.github.io/Portfolio/retailiq/">Interactive public demo</a> ·
  <a href="#try-the-local-demo">Run locally</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#machine-learning">Machine learning</a> ·
  <a href="#verification-and-evidence">Verification</a> ·
  <a href="#documentation">Documentation</a>
</p>

---

## Interview demo

[Open the interactive public dashboard](https://manikantakoushik-1.github.io/Portfolio/retailiq/) — no sign-in required. Explore synthetic financial analytics, RFM, product intelligence, offline churn and value predictions, recommendation ranking, campaign planning and model evidence. The read-only static edition runs entirely in the browser on a versioned, deterministic synthetic snapshot; it does **not** expose the private PostgreSQL/API deployment or observed customer records. See the [demo and interview guide](docs/engineering/portfolio-release.md) for data provenance, reproducibility and limitations.

## What is RetailIQ?

RetailIQ is a full-stack decision-support prototype for retailers seeking to understand sales, returns, customer behavior and cross-selling opportunities. It combines a validated transactional data model, dataset-scoped analytics, chronological machine learning evaluation and a responsive React workspace.

Built as an end-to-end software engineering and applied ML portfolio project, it emphasizes **data correctness, reproducibility, explainability, bounded resource usage and failure recovery** rather than unverified business uplift.

| Phase 10 local acceptance | Result |
| --- | ---: |
| Automated application tests | 676 passed |
| Local quality checks | 13 passed |
| Design-token checks | 46 passed |
| Power BI DAX measures | 31 validated |

These counts are developer-reported local acceptance results. The live CI badges above reflect GitHub Actions, not production traffic or hosted availability.

## Capabilities

| Area | Implemented functionality |
| --- | --- |
| Financial analytics | Gross sales, returns, net revenue, transaction counts and date/country-scoped analytics |
| Data engineering | CSV validation, transactional imports, deterministic line identity, SHA-256 batch tracking and replay-safe ingestion |
| Customer intelligence | Recency, frequency and monetary (RFM) features; eight cohort-relative segments; paginated customer exploration and profiles |
| Churn intelligence | Fixed-horizon inactivity probability, feature contributions, temporal validation and baseline comparison |
| Customer value | Fixed-horizon gross-spend forecasting with validation and test metrics |
| Business insights | Evidence-based decision briefs with adjacent-window revenue comparison, explainable rules and bounded aggregate churn inference |
| Model operations | Dataset-scoped verified artifact inventory, held-out baseline comparisons and bounded historical feature-mean shift for churn and value |
| Campaign planning | Real RFM audience previews, transparent contact-cost estimates, editable in-memory draft register and aggregate JSON export |
| Product intelligence | Bounded product ranking, exact sales and return metrics, search and sort of returned rows, product drill-down |
| Recommendations | Bounded item co-occurrence ranking, popularity fallback and top-five temporal evaluation on synthetic demo data |
| Customer 360 | Integrated, model-version-aware customer-level API and independent on-demand intelligence panels |
| Business intelligence | Reconciled offline CSV snapshots, Power Query, TMDL measures, relationships and Power BI theme |
| Application experience | Semantic design tokens, light/dark/system themes, accessible dialogs, command palette, charts, tables and lazy-loaded routes |
| Operational engineering | Private Docker deployment, read-only database role, health/readiness, bounded admission, structured logs and recovery verification |

The **Business insights** route combines exact historical analytics and verified aggregate churn scores into transparent review suggestions. It uses no external LLM and does not execute campaigns or claim causal impact. The Model operations route distinguishes missing, verified and unavailable artifacts and offers an on-demand historical feature diagnostic, not continuous production drift detection. The Products and Campaigns routes provide read-only product intelligence and retention planning. Campaign drafts are page-local planning artifacts, not contact lists or executable marketing jobs. No messages are sent and no campaign outcome is inferred. Power BI semantic-model setup is complete locally, but manual visual dashboard construction is deferred.

## Technology stack

| Layer | Technologies |
| --- | --- |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS, TanStack Query & Table, ECharts, Radix UI, Lucide |
| Backend | Python 3.12, FastAPI, Pydantic, Uvicorn |
| Data | PostgreSQL 16, SQLAlchemy 2, Alembic, psycopg, SQLite staging |
| Machine learning | Native Python implementations of regularized logistic regression, ridge regression and item-item ranking |
| Business intelligence | Power BI, Power Query M, DAX, TMDL |
| Quality and operations | Docker Compose, GitHub Actions, pytest, Ruff, Vitest, Testing Library, Playwright, axe, ESLint, Prettier |

## Architecture

A modular monolith keeps transactional consistency and development complexity manageable while enforcing boundaries between ingestion, analytics, feature computation, model training, prediction and the UI.

```mermaid
flowchart LR
    Source["Historical CSV"] --> Prepare["Offline preparation<br/>validation & staging"]
    Prepare --> Bundle["Hashed batch bundle"]
    Bundle --> Import["Transactional import"]
    Import --> DB[("PostgreSQL")]
    DB --> Analytics["Read services<br/>sales · RFM · profiles"]
    DB --> Train["Offline temporal training"]
    Train --> Registry[("Versioned JSON<br/>model artifacts")]
    DB --> Score["Online scoring"]
    Registry --> Score
    Analytics --> API["FastAPI"]
    Score --> API
    API --> UI["React workspace"]
    DB --> Evidence["Aggregate reconciliation"]
    Registry --> Evidence
    DB --> BI["Offline BI snapshot"]
    BI --> PowerBI["Power BI semantic model"]
```

- **Ingestion:** source fingerprints, exact numeric accounting and scoped relational constraints protect lineage and replay behavior.
- **Serving:** repeatable-read snapshots, bounded connection pools, scoped pagination and request IDs.
- **Models:** chronological training happens offline; read requests score using verified, versioned artifacts rather than retraining.
- **Private deployment:** one authenticated loopback origin serves the built SPA and approved read routes; PostgreSQL is isolated from the host network and runtime access uses a reader role.

**[Explore the implemented architecture and system design →](docs/architecture/SYSTEM-DESIGN.md)** — 11 diagrams covering the backend, relational model, ingestion, machine learning, API, operations and proposed public-scale architecture. See also the [original proposed HLD](docs/architecture/HLD.md), [architecture decisions](docs/adr), [scalability targets](docs/engineering/scalability.md) and [production engineering details](docs/engineering/production-engineering.md).

## Machine learning

The ML algorithms are implemented directly in Python. Model outputs include provenance and evaluation against simple baselines; no external ML framework or executable model serialization is required.

| Model | Method | Offline evaluation |
| --- | --- | --- |
| Churn | L2-regularized logistic regression on RFM-derived features | ROC-AUC, average precision, F1 and Brier score vs. prevalence baseline |
| Customer value | Ridge regression on historical features | MAE and RMSE vs. mean and historical-spend-rate baselines |
| Recommendations | Implicit item-item basket co-occurrence with popularity fallback | Hit rate@5, recall@5, precision@5 and NDCG@5 vs. popularity |

The supervised models enforce non-overlapping feature/label windows across chronological train, validation and test splits. The value prediction estimates gross spending over a specific future horizon, not lifetime profit. Results are not assumed to outperform a baseline.

**Historical data evaluation:** Phase 10 uses the [UCI Online Retail dataset](https://doi.org/10.24432/C5BW33) (Chen, D., 2015), with a reproducible merchandise-scope filter, hashed batches, explicit rejection accounting and reconciliation against PostgreSQL. Historical records are not bundled with this repository. The observed-data recommendation training exceeded the configured basket budget; its synthetic demonstration remains separate. No fabricated observed recommendation results or model scores are reported here.

For exact data policy, commands, provenance and evidence limitations, see [the real-data capstone guide](docs/engineering/release-evidence.md).

## Try the local demo

The easiest way to explore the complete application is the **isolated private synthetic-data demo**. It is not a public SaaS deployment.

Prerequisites: Git, Docker Desktop with Docker Compose, and PowerShell (Windows). Start Docker Desktop first.

```powershell
git clone https://github.com/Manikantakoushik-1/RetailIQ.git
cd RetailIQ

powershell -NoProfile -ExecutionPolicy Bypass -File scripts/start-private.ps1
```

Wait until the private application is running, then seed the synthetic demo and activate its models:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/seed-private.ps1
```

1. Open **http://127.0.0.1:8080**.
2. Sign in locally as `viewer` using the generated viewer password in `infra/production/.env.local`. Never share this file or expose the port publicly.
3. In the analytics or customer workspace, choose `retail-demo` with the half-open UTC dates **2025-01-01 to 2025-01-04**.
4. For ML demonstrations, use `retail-churn-demo` for churn/customer value and `retail-recommendation-demo` for recommendations. Use the cutoffs displayed by the model UI. In **Business insights**, select the churn demo for 2025-10-01 to 2025-12-01 for an evidence-based decision brief. In **Model operations**, select each model dataset to inspect verified artifacts and baseline results; for the churn dataset, compare historical features at 2025-12-01.

The application includes different demo datasets for different models, rather than inventing available results. See the [demo walkthrough](docs/portfolio/project-showcase.md).

Verify the private stack from the root with Python 3.12 (the private verifier uses the standard library):

```powershell
python scripts/verify-private.py --expect-demo --expect-models
```

For setup, operation, recovery and shutdown details, read the [private deployment runbook](docs/engineering/production-engineering.md). Keep this synthetic environment separate from real historical data.

### Developer workflow

For source changes, use Python 3.12 and Node.js 24 with Docker Desktop. Follow:

- [Backend setup](docs/engineering/backend-foundation.md) and [development database/migrations](docs/engineering/data-foundation.md)
- [Frontend setup](docs/engineering/frontend-foundation.md)
- [Data ingestion](docs/engineering/data-ingestion.md) and [historical dataset workflow](docs/engineering/release-evidence.md)

The developer UI is at `http://localhost:5174`, with OpenAPI at `http://127.0.0.1:8001/docs` when the developer API is running. These are local addresses, not hosted demo links.

## Verification and evidence

From a fully configured development checkout (including the separate test database and Playwright Chromium):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/check-quality.ps1
python scripts/check-design-tokens.py
```

GitHub Actions runs backend and PostgreSQL integration tests, frontend lint/types/test/coverage/build checks, browser accessibility and behavior tests, bundle budgets, dependency audits and a separate private Docker smoke test. The backend CI enforces an 85% coverage threshold.

- [Quality workflow](.github/workflows/quality.yml) and [Actions runs](https://github.com/Manikantakoushik-1/RetailIQ/actions)
- [Private deployment workflow](.github/workflows/private-deployment.yml)
- [Quality and CI guide](docs/engineering/quality-and-ci.md)
- [Release evidence and real-data reproduction](docs/engineering/release-evidence.md)

Phase 10 acceptance included historical data reconciliation, local UI and deployment regression verification, and dependency security audits. The aggregate evidence and active model metrics are generated locally; raw records, local credentials and model artifacts are intentionally excluded from the public showcase.

## Repository structure

```text
RetailIQ/
├── apps/
│   ├── api/                FastAPI, domain services, ML, Alembic, tests
│   └── web/                React workspace, design system, browser tests
├── analytics/powerbi/      Semantic model, queries, DAX and report layout
├── data/samples/           Small synthetic transaction fixture
├── docs/
│   ├── architecture/      High-level design
│   ├── adr/               Architecture decisions
│   ├── engineering/       Implementation notes and operational guides
│   └── portfolio/         Demonstration and interview guide
├── infra/
│   ├── data/              Development PostgreSQL
│   └── production/        Isolated private deployment
├── scripts/               Quality gates, seed and verification utilities
└── .github/workflows/     Automated quality and deployment checks
```

## Design trade-offs and limits

| Implemented today | Next step for public production |
| --- | --- |
| Modular monolith and bounded read operations | Workload-driven service decomposition and distributed load tests |
| Per-process admission limits, logging and metrics | Shared rate limits, distributed monitoring, alerting and defined SLOs |
| Local private single-tenant authentication | TLS, managed identity, tenant authorization and audit trail |
| Transactional PostgreSQL and isolated synthetic Docker profile | Managed high availability, backups/PITR and recovery drills |
| Offline versioned artifacts with bounded evaluation | Managed model lifecycle, realistic traffic and scalable feature serving |

The project is **not** verified to serve one million users, is not deployed to a public cloud, and has not demonstrated causal revenue uplift or churn reduction. The real-data recommendation budget limitation, read-only campaign planning without delivery and deferred Power BI visual construction are explicit scope boundaries.

## Documentation

| Topic | Guide |
| --- | --- |
| Architecture | [Implemented system design & proposed scale](docs/architecture/SYSTEM-DESIGN.md) · [Original HLD](docs/architecture/HLD.md) · [ADRs](docs/adr) |
| UI engineering | [Visual identity](docs/engineering/visual-identity.md) · [Components](docs/engineering/component-library.md) · [Performance & accessibility](docs/engineering/frontend-performance-accessibility.md) |
| Data platform | [Data foundation](docs/engineering/data-foundation.md) · [Ingestion](docs/engineering/data-ingestion.md) · [Analytics](docs/engineering/analytics-engine.md) |
| Business insights | [Explainable business decision briefs](docs/engineering/business-insights.md) |
| ML operations | [Model inventory and historical feature monitoring](docs/engineering/model-operations.md) |
| Campaign planning | [Campaign management and retention](docs/engineering/campaign-retention.md) |
| Product analytics | [Product intelligence](docs/engineering/product-intelligence.md) |
| Customer and ML | [RFM](docs/engineering/rfm-scoring-segmentation.md) · [Churn](docs/engineering/churn-intelligence.md) · [Value](docs/engineering/customer-value.md) · [Recommendations](docs/engineering/product-recommendations.md) · [Integrated API](docs/engineering/integrated-intelligence-api.md) |
| BI | [Power BI assets](analytics/powerbi/README.md) · [Business intelligence](docs/engineering/business-intelligence.md) |
| Operations | [Production engineering](docs/engineering/production-engineering.md) · [Scalability](docs/engineering/scalability.md) |
| Portfolio | [Project showcase](docs/portfolio/project-showcase.md) · [Real-data capstone](docs/engineering/release-evidence.md) |

<details>
<summary>Development history</summary>

The initial project was constructed across phases 0–10, with incremental verification and Git commits. Historical module installation notes remain in [the previous README revision](https://github.com/Manikantakoushik-1/RetailIQ/blob/cbae4701355d9d3826bdbf155d9296ee24a22ceb/README.md). These notes are not required for a fresh checkout of the full project.

</details>

---

Developed by [Balaki Manikanta Koushik](https://github.com/Manikantakoushik-1).
