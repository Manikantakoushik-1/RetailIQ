# Phase 13 — ML model operations and monitoring

## Workspace

Open **Model operations** in Administration and select an imported dataset.
The page reads the three independently activated model artifacts (churn,
customer value and recommendations). A missing model is not an error; a
failed integrity or dataset-identity check is reported as unavailable without
masking another model's state. Artifact digests detect corruption and identify
versions; they are not signatures or evidence that a model is performing well.

Each card shows version, synthetic/observed provenance, observation boundary,
held-out sample size and offline test comparison to the documented reference.
Comparisons preserve metric direction (lower Brier/MAE, higher AUC/NDCG/recall).
The latest line-backed transaction day is a historical coverage sanity check,
not proof of ingestion completeness. The three registries are individually
atomic; inventory is not a cross-registry transaction or historical version log.

## On-demand historical feature diagnostic

Select an active churn or value model and an explicit UTC cutoff on or after
its observation boundary and no later than the day after the latest recorded
event. The backend reuses serving's dataset identity, version pin, coverage
checks, historical lookback and exact RFM feature transformation.
No feature rows or customer identifiers leave the server.

For each of three transformed features, report the training mean, the
training normalization scale, the current cohort mean and:

```text
standardized shift = (cohort mean - training mean) / training scale
```

The signed value is descriptive, not a cause, distribution test, performance
alert or calibrated drift threshold. Training scales are fitted normalizers
(including the model's constant-feature fallback), not necessarily empirical
standard deviations. The original training cohort is the reference. At least
20 eligible identified purchasers and at most 20,000 are allowed.
An over-budget request returns a sentinel count of 20,001 and no partial
result; a small cohort also returns no feature statistics. The query may
still aggregate the selected historical cohort in PostgreSQL, so the result
limit is not a database work bound. Statement timeouts and private admission
limits remain in force. Recommendation artifacts lack an equivalent RFM
reference, so no recommendation feature diagnostic is offered.

## API and security

- `GET /api/v1/datasets/{slug}/model-monitoring`: bounded inventory; each
  active artifact has the same metadata as its existing model endpoint.
- `GET /api/v1/datasets/{slug}/model-monitoring/feature-shift?kind=churn&model_id=...&as_of=...`:
  version-pinned diagnostic; value is the other supported kind.
- 404 for unknown dataset, 409 for changed/missing model version, 422 for
  invalid chronology, 503 for database/artifact failure. Inventory isolates
  malformed active artifacts as unavailable entries.
- Reuses read-only repeatable-read transaction, guarded development routes,
  authenticated private gateway and no-store. No registry paths, coefficients,
  raw records, credentials, writes or public HTTP mutation endpoints are added.

This is on-demand, not streaming: no live labeled accuracy, PSI, distribution
drift test, continuous monitoring, alerting, automatic retraining or promotion,
or proven production-scale capacity. A production design would use timestamped
feature distributions, label-delay-aware evaluation jobs, persisted aggregate
history, validated thresholds, alerting and controlled model lifecycle.

## Verification

Backend tests cover real PostgreSQL inventory parity, version pinning,
corruption isolation, cutoff/coverage handling and exact diagnostic arithmetic.
Client checks reconcile scope, bounds and arithmetic. Browser tests exercise
the actual lazy route and light/dark accessible mobile layout. The private
deployment workflow trains deterministic synthetic churn, value and
recommendation models in disposable volumes and checks authenticated API
parity and the diagnostic browser flow. Incremental route budget: 35 KiB gzip.
