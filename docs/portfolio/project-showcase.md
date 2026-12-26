# RetailIQ — Customer Intelligence and Recommendation Platform

A retail decision-support prototype transforming transaction history into
sales analysis, customer segments, churn-risk estimates, future spending
forecasts, product recommendations and retention prioritization.

## Why it exists

A retailer needs to distinguish valuable customers, at-risk customers and useful
cross-selling opportunities without manually querying scattered transactions.
RetailIQ links a validated transactional model, deterministic financial analytics,
temporally evaluated models and an accessible web interface.

## Demonstration

1. Open the isolated Phase 9 application with synthetic fixtures (do not expose
   real customer identifiers). Show executive metrics and filter a dataset.
2. Explain sales versus returns, exact amounts, date bounds, RFM segmentation.
3. Open a churn or value prediction; show cutoff, model provenance and baseline.
4. Open recommendation/campaign workspace; explain cold-start fallback and
   ranking limitations, not a claim of actual retention impact.
5. Show source reconciliation in the Phase 10 aggregate-only evidence report.
6. Demonstrate existing CI quality gates and the controlled rate-limit/recovery
   tests. Show actual measured results rather than claiming million-user capacity.

## Architecture

```mermaid
flowchart LR
  Raw[Historical CSV] --> Normal[Offline preparation and quality accounting]
  Normal --> Bundle[Immutable hashed batch bundle]
  Bundle --> Ingest[Validated transactional import]
  Ingest --> PG[(PostgreSQL)]
  PG --> Analytics[Financial and customer analytics]
  PG --> ML[Offline chronological training]
  ML --> Registry[Versioned JSON model registry]
  Analytics --> API[FastAPI]
  Registry --> API
  API --> UI[React analytics workspace]
  PG --> Evidence[Aggregate reconciliation evidence]
  Registry --> Evidence
  API --> Private[Authenticated private deployment]
```

## Engineering decisions

- Transactional imports and deterministic IDs support replay without double counting.
- Exact Decimal/PostgreSQL numeric aggregates preserve financial semantics.
- Historical cutoffs protect features from using future transactions.
- Predictive models are compared against simple baselines; model performance can
  legitimately be worse than a baseline.
- Private deployment uses bounded resources, read-only roles and rate limiting;
  public multi-tenant identity, TLS and distributed scale are not implemented.
- Deferred Power BI visual construction is not claimed as a completed dashboard.

## Evidence to attach after actual local verification

- Final commit SHA and GitHub Actions result.
- Latest automated checks and coverage report (state the actual measured values).
- Public historical source attribution, source row count, eligible rows and rejection
  counts. State merchandise-only versus all valid codes.
- Sanitized aggregate-only Phase 10 evidence HTML (remove any environment-specific
  identifiers if needed and inspect prior to publishing).
- Model validation/test metrics and baselines; state unavailable models.
- Measured benchmark conditions, request status counts and limitations.
- Screenshots of synthetic executive, customer, churn, value and recommendations
  screens. Do not expose private viewer passwords or raw customer IDs.

## Resume bullet templates (fill only with verified values)

- Built RetailIQ, a FastAPI/PostgreSQL/React analytics platform with dataset-scoped
  financial aggregation, RFM segmentation, churn prediction, future customer
  spend forecasting and item-item recommendations.
- Designed idempotent batch ingestion and temporal model validation; reconciled
  [accepted transaction lines] from [attributed data source] and documented
  model metrics against simple baselines.
- Implemented private Docker deployment with authenticated access, read-only
  database role, bounded connection pools, structured logging and metrics;
  verified [actual test count] automated tests and exercised database failure recovery.

## Interview discussion

Explain the trade-offs: why exact numeric data types; how idempotency works;
why group by order rather than line for order counts; why chronological rather
than random splits; advantages and weaknesses of logistic regression, ridge
regression and co-occurrence; when a baseline beats a more complex model;
the difference between a short burst and sustained production throughput;
how tenant isolation, shared limits/cache and a HA data tier would be designed.

Do not claim production users, revenue increase, churn decrease, cloud deployment
or one-million-user load without appropriate measured evidence.
