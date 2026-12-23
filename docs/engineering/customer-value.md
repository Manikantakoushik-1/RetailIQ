# Phase 5 — Customer value intelligence

This phase forecasts **gross purchase revenue over a fixed horizon**, not
permanent customer lifetime value, profit, margin, discounted cash flow or
net revenue. Real returns, costs, survival, discounting and longer histories
are needed for those targets. Forecasts are nonnegative approximate amounts,
not exact decimal accounting. The existing historical RFM monetary feature
remains signed net revenue; the outcome intentionally excludes returns.

## Modules

- 5.1 Temporal customer features and observed gross spending labels.
- 5.2 Regularized ridge regression, validation selection, held-out evaluation.
- 5.3 Offline value CLI, independent versioned JSON artifacts.
- 5.4 Model metadata and bounded customer forecasts.
- 5.5 Accessible customer value dashboard, baseline comparison and regression tests.

Training reuses Phase 4's UTC, dataset, and eligibility contract. Cohort
membership requires identified line-backed historical sales. For each cutoff
C, features come from [C-lookback,C), and labels sum line quantity × price
for sales in [C,C+horizon); customers with no future sale have zero outcome.
No overlapping windows across splits; repeat customers across time allowed.
Only training fits means, scales and target normalization. Train-only target
mean and historical gross run rate (gross × horizon/lookback) are separate
baselines; regularization 0.01, 0.1 or 1.0 is selected by validation MAE.
Test outcomes never determine coefficients or regularization. The fitted
linear forecast is projected into [0,1e15]; inputs outside supported gross
numeric domain are rejected. No calibrated prediction intervals or ranking
of customers across the full cohort. Report MAE, RMSE, actual/predicted mean,
zero outcomes and both baseline MAEs, even if the model loses.

The offline cap is 20,000 eligible customers per split, with at least 40
training and 20 validation/test cases. Training requires varying targets.
Queries use the existing date and customer indexes; select bounded cohort
and aggregate future gross by customer. Every inference page aggregates
only selected customer IDs. Cursor scope binds dataset, timestamp and model
version. Read-only repeatable-read snapshots apply per request, not entire
pagination session. Refresh after data changes. The operator attests observed
coverage; latest line-backed event is only a sanity check. Backfilled
transactions can alter history; freeze training extracts for reproducibility.

Registry at artifacts/value is independent of artifacts/churn; no pickle,
HTTP mutations or automatic activation. SHA-256 integrity is not a signature.
No secrets or model artifacts in Git. Local trusted filesystem and development
API only. No new migrations or dependencies. Scaling to millions of users
is not verified; batch materialization, distributed serving, reliable immutable
lineage, tenant authentication and load testing are future engineering work.

## Live endpoints

GET /api/v1/datasets/{slug}/value/model
GET /api/v1/datasets/{slug}/value/predictions?as_of=YYYY-MM-DD&model_id=...&limit=25

No model => null metadata; absent/mismatched model version => 409 predictions.
Invalid cutoff/domain => 422; bad cursor => 400; invalid artifact/database
unavailable => 503. Predictions are ordered by customer ID, not value rank.
Dashboard shows page-only aggregate, exact historical net, approximate forecast
and historical run rate. Currency is per dataset; no currency conversion.

## Offline training

Run from apps/api, using its virtual environment. The existing deterministic
retail-churn-demo is reused (same idempotent seed; no changes to churn artifact).
Use `python -m retailiq_api.value.cli demo --activate`.
To train actual data use `train --dataset ... --train ... --validation ...
--test ... --observed-through ... --lookback 60 --horizon 30 --data-kind observed`.
Review results before activating using --activate on the same frozen input.
No automatically enforced quality threshold. Synthetic results are not real
customer evidence.
