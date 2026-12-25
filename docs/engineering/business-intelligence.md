# Phase 8 — Offline analytical snapshots and Power BI

## Architecture and boundary

RetailIQ PostgreSQL → bounded offline exporter → immutable verified CSV snapshot → Power Query typed import → one-to-many star model → DAX measures → six Power BI report pages.

No operational API surface, migrations, dependencies or model training changes. Export uses one PostgreSQL REPEATABLE READ, READ ONLY transaction, existing exact revenue aggregation and RFM cohort scoring, existing pinned prediction context and scorer, and one recommendation ranker with bounded historical basket query. Model artifacts are local trusted JSON, separately pinned per model; a concurrent activation may fail closed, not silently blend model versions. The snapshot is one dataset, currency, and UTC half-open [start,end) window (1–366 days). RFM eligible identified sale customers only. Churn/value use each model's own lookback and end cutoff; recommendations use model observed-through date at or before end and the reporting RFM cohort. These populations need not match. Missing models are explicitly unavailable. An active but invalid model or incompatible cutoff fails the export.

## Run from apps/api

```powershell
& .\.venv\Scripts\python.exe -m retailiq_api.bi export --dataset retail-churn-demo --start 2025-10-01 --end 2025-12-01 --output "$env:USERPROFILE\RetailIQ-BI\churn-snapshot"
& .\.venv\Scripts\python.exe -m retailiq_api.bi verify --output "$env:USERPROFILE\RetailIQ-BI\churn-snapshot"
```

Create the parent directory first. Use a new output directory each time. For a recommendation-only demo use retail-recommendation-demo and a different directory. A live backend is not needed; configured local development/test PostgreSQL and previously trained models are needed. No database writes. A private staging directory is verified then renamed; failed export leaves no complete output. Manifest hashes detect corruption, not malicious rewriting. Offline verifier independently recalculates line-backed financial measures and per-customer RFM eligibility, rank and segments. It validates keys, date scope and model status, but cannot prove model provenance from checksums alone. PostgreSQL parity tests compare exports with API outputs.

## Data grain

| Table | Grain |
|---|---|
| Snapshot | Exactly one dataset and time scope, authoritative API totals |
| DimDate | One UTC day within scope |
| DimCustomer | Dataset-scoped internal text ID; 0 for anonymous |
| DimProduct | Dataset-scoped internal text ID with label/category |
| FactSales | One order item; positive amount, direction by sale/return kind |
| FactRFM | One eligible customer in reporting cohort |
| FactChurn / FactValue | One eligible customer per model, pinned version in ModelStatus |
| FactRecommendation | One customer and recommended product, top 5 only |
| ModelStatus | One row per model kind, active/unavailable |

Order IDs are distinct-counted. Gross sales and returns are positive; net subtracts returns. Historical monetary values are exact to 4 places and bounded to a conservative 15-digit text-conversion budget, including gross + returns (reject rather than silently narrow). ML outputs are approximate floating point; value is model-horizon gross, not guaranteed profit. No source customer external IDs, raw filenames, credentials or model parameters are exported. Product labels/country are formula-prefix escaped for conventional spreadsheet safety; still import CSV through Power Query only. Keys are scoped to the selected dataset, not anonymous outside this boundary.

## Scale and deployment

Bounded initial implementation: max 250k line rows, 100k each dimension, 20k scored rows per cohort, 10k recommendation customers, model's existing basket/catalog caps. Row limits use limit+1 then fail explicitly rather than truncating. Snapshot holds bounded rows in memory and reads the primary DB; avoid long-running production primary snapshots. This is not a million-user BI throughput benchmark. Future production architecture: change-data-capture or scheduled replica/warehouse extraction, partitioned facts, incremental refresh, job queue/backpressure, data contracts, retention and lineage; verify tenant security and model cohort drift. No scheduled job, gateway, cloud publishing, RLS or production credential storage is implemented. Keep data outside Git, do not share data or PBIX publicly without authorization.

See analytics/powerbi/README.md for Power Query load, relationships, theme, TMDL measure import, report layout and native acceptance.
