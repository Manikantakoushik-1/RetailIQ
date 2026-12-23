# Phase 4 — Churn intelligence

## Architecture and boundaries

```mermaid
flowchart LR
  A[Immutable imported transaction lines] --> B[PostgreSQL event-time features]
  B --> C[Offline temporal snapshots and future sale labels]
  C --> D[Train L2 logistic regression]
  D --> E[Validation threshold selection]
  E --> F[Held-out test evaluation]
  F --> G[Versioned JSON registry]
  G --> H[Development read-only model API]
  B --> H
  H --> I[Lazy Churn intelligence dashboard]
```

- **4.1** Temporal feature and label dataset. Dataset-wide, UTC exclusive cutoff.
  A customer is eligible only if an identified line-backed sale exists in
  the previous lookback days. Label 1 = no line-backed sale in the next horizon
  days. Returns/anonymous transactions/line-less orders do not establish a
  purchase. This is inactivity risk, not a permanent churn claim.
- **4.2** Deterministic three-feature L2 logistic regression: recency days,
  log(1+sale frequency), signed log(1+absolute net monetary value). Currency is
  dataset-specific. Train-only means and population standard deviations;
  constant scales use one. 300 full-batch gradient steps, learning rate 0.2,
  regularization 0.01 on weights; unpenalized intercept. Use a prevalence-only
  baseline. Choose the highest F1 threshold in 0.2–0.8 on validation (highest
  threshold breaks ties). Test is not involved in fitting or threshold selection.
  ROC AUC uses average ranks for ties; average precision uses stepwise PR area
  across equal-score groups. Brier measures squared probability error. F1 and
  confusion matrix are at the validation threshold, not a tuned test threshold.
- **4.3** Trusted offline CLI, schema-validated finite JSON artifact, SHA-256
  content identifier, 64 KiB read limit. Archive under
  artifacts/churn/<slug>/versions/<id>.json; explicit --activate atomically
  replaces active.json. No executable pickle, upload endpoint or model mutation
  from HTTP. Digest detects corruption; it is not authentication or a signature.
  Local filesystem must be trusted. Registry directory is gitignored.
- **4.4** Two development-only GET endpoints: /datasets/{slug}/churn/model
  returns null when no active model; /datasets/{slug}/churn/predictions takes
  as_of, mandatory model_id, limit 1–100 (25 default), cursor optional.
  409 indicates no/mismatched active version; 422 indicates rejected cutoff or
  query; 400 indicates invalid scoped cursor; 503 indicates DB/artifact failure.
  Internal numeric customer IDs serialized as decimal strings; no source IDs.
  Repeatable-read read-only transaction for each page. Cursor binds model,
  dataset slug and cutoff; rows ordered by customer key, not risk. Model
  coefficients never travel to the dashboard; additive log-odds contributions
  are exposed per customer, not causal attributions.
- **4.5** Lazy route with data picker, temporal assessment, PR and ROC metrics,
  Brier baseline, confusion matrix, threshold, provenance, date-controlled
  prediction table, page-local flag count and accessibility tests.

## Temporal contract and reproducibility

For each cutoff C, use [C-lookback, C) to produce RFM and [C, C+horizon)
to label. The end of each label window must precede or equal the start
of the next feature window. Training and validation are earlier than test.
The explicit observed_through UTC exclusive date attests that the full test
outcome window was ingested. A line-backed event at or beyond the previous
day is a coarse coverage check, **not proof of ingestion completeness**.
The model refuses a prediction cutoff earlier than observed_through or
beyond the last line-backed transaction UTC day + 1. Point-in-time means
event time, not historical ingestion time; backfilled events may change
historical features. Keep frozen input extracts for exact independent
reproduction, do not import concurrently with live acceptance. Repeated
customers across temporal splits are allowed (existing-customer forecasting,
not generalization to unseen people). There is no external calibration.

At least 40 training examples with five in each class and 20 examples with
at least two in each evaluation class are required. Hard upper bound 20,000
per split; the CLI fails rather than silently sampling. Three rows of ten-day
data cannot establish a predictive model. Training and model persistence
are outside API request threads. Synthetic demo uses a deterministic seeded
generator and reserved dataset retail-churn-demo; never mix real or additional
data into this dataset. This creates transactions only via the existing
idempotent validated import pipeline. Demo data and model metrics are not
evidence of performance on real customers.

## Scaling and security

No new migration or dependency: existing dataset/date/customer/order indexes;
bounded customer keyset page then aggregate features for the visible keys.
Probability calculation is O(page size) in Python, not full-cohort ranking.
Training is an offline bounded workload; statement timeouts and pool
constraints are inherited. Model metadata and page are distinct snapshots;
refresh after imports or activation. Version archives are node-local, not a
distributed registry; the dataset ID/slug/currency binding is local, not a
globally unique identity. This phase does not claim a million-user capacity
or production deployment. Production auth, tenant isolation, load tests,
model calibration, drift monitoring, scheduler, immutable training data
lineage, signed registry, batch feature store/distributed model serving and
retention actions remain later work. Nonlinear candidates (RF/XGBoost),
hyperparameter search and real-data benchmarking require a representative
dataset. No marketing emails or other actions sent.

## Example observed-data training

Run within apps/api with its venv and correct local DB settings. These are
example cutoff dates, not a guarantee your dataset covers them:

```powershell
.\.venv\Scripts\python.exe -m retailiq_api.ml.cli train --dataset YOUR-SLUG --train 2025-03-01 --validation 2025-06-01 --test 2025-09-01 --observed-through 2025-10-01 --lookback 60 --horizon 30 --data-kind observed
```

Review printed validation and test metrics before deploying. Only after
acceptance, repeat on the same frozen data with --activate. This does not
automatically enforce a performance target: an operator must reject a weak
model. Do not use an activated synthetic model to score genuine customers.
