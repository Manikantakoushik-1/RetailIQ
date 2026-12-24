# Phase 6 — Product Recommendation Intelligence

## Scope and workflow

This phase adds an offline, implicit-feedback, item-item recommendation model and dataset-scoped read API. Existing PostgreSQL schema, migrations, data ingestion, customer intelligence, churn and value artifacts remain unchanged. No new third-party dependencies.

```mermaid
flowchart LR
  A[Imported sale lines] --> B[Repeatable-read bounded basket extraction]
  B --> C[Distinct products per order]
  C --> D[Training counts and pair graph]
  C --> E[Later held-out customer outcomes]
  D --> F[Top-K ranker]
  F --> G[Evaluation against popularity]
  E --> G
  G --> H[Versioned JSON artifact]
  H --> I[Explicit local activation]
  I --> J[Loopback FastAPI read endpoints]
  B --> J
  J --> K[Lazy React recommendation workspace]
```

### Model and market basket analytics

- Unit of analysis is a line-backed distinct sale order; quantity and repeated product lines count once per basket. Returns are excluded, rather than subtracted. Anonymous baskets contribute to item/pair frequency; only identified customers contribute to personalized evaluation.
- Training dates are UTC and half open: `[start, cutoff)`. Held-out outcomes are `[cutoff, observed_through)`; train counts never use held-out rows. The CLI checks the latest line-backed event date as a coarse coverage sanity check, not an ingestion completeness guarantee. Late-arriving records can change subsequent fits.
- Item support = number of baskets containing item / total baskets. Pair support = joint basket count / total baskets. Confidence A→B = joint count / A count. Lift = joint count × total baskets / (A count × B count).
- Cosine similarity = joint count / sqrt(A count × B count). For personalized ranking, use the maximum similarity to any item in the customer's purchase history. Ties: greater training support first, then lower internal product ID. Popularity fills any remaining slots; known context items are excluded even if absent from training.
- Product related mode uses a single known training product as context. Personalized mode uses identified sale purchase history in the model's complete observation window, strictly before its observation boundary. That history is read from the database at request time: the artifact is immutable but late data can update the context. No-history or no-known-item customers use popularity. Unseen products cannot have learned affinity. No stock/price availability, diversity optimization, repeat-purchase or profit objective is modeled.
- Evaluation fixes K=5 before looking at test data. Eligible customers have at least one novel test product (relative to training history). Report macro Hit@5, Recall@5, Precision@5 (fixed denominator K), NDCG@5, and cohort/cold-start counts. Test-only products count as misses. Same cohort and exclusions for popularity baseline. This evaluates historical ranking, not realized conversion uplift. No test-driven tuning, no online experiment.

### Bounded safety and serving

Limits: 366 days, 100,000 distinct order-product rows per extraction, 20,000 baskets per extraction, 50 items per basket, 1,000 training products, 50,000 observed pairs, 8 MiB JSON artifact. Fail explicitly if budgets exceeded, do not silently sample. SQL statement timeout and connection pool are inherited. Runtime scores within bounded catalog using a max-neighbor ranker; up to 20 results per request (UI uses five). Worst-case training pair generation O(B × W²); runtime ranking O(H × degree + C log C), plus bounded JSON validation and scoped DB reads. Training is CLI-only. Artifact contains internal product IDs and counts, no customer identifiers or raw transaction data.

`artifacts/recommendations/<slug>/versions/<sha256>.json` holds immutable-by-convention version records; `active.json` is atomically replaced on explicit activation. SHA-256 detects corruption, not authenticity. Local artifact directory must remain trusted. Artifact is scoped to dataset slug and internal ID; missing active metadata returns null; wrong pinned version returns 409; invalid requests 422; unknown context 404; DB/artifact failures 503. No-store responses and request IDs use the existing boundary. Public binds/staging/production do not expose these routes. No automatic activation.

## API
Base: `/api/v1/datasets/{slug}/recommendations`.
- GET `/model`: active version and chronological provenance, baskets/products/pairs and held-out metrics; null when no model.
- GET `/rank?model_id=<sha256>&limit=5`: popularity.
- Add `product_id=<internal-id>` OR `customer_id=<internal-id>`: related or personalized ranking. IDs are returned as decimal strings to protect 64-bit precision. Responses include score, reach and optional strongest source pair support/confidence/lift. Popularity rows carry no pair claim. API returns only ranked candidates, not exhaustive association-rule export.

## Local operation
Start the existing Docker data service and ensure migrations are current. From `apps/api` run:
```powershell
& .\.venv\Scripts\python.exe -m retailiq_api.recommendations.cli demo --activate
```
The deterministic isolated synthetic demo imports 15 named products across coffee, tea and stationery, 135 training baskets, and 123 eligible test customers (3 cold-start). Run the command again to confirm idempotent training on unchanged input. Existing datasets remain intact. For observed datasets:
```
python -m retailiq_api.recommendations.cli train --dataset your-slug --start 2025-01-01 --cutoff 2025-03-01 --observed-through 2025-04-01 --data-kind observed --activate
```
Operator must independently attest source coverage. Omit --activate to save without serving. Restart existing backend after installing new routes. UI /recommendations selects dataset and displays metrics and popular products; Related navigates in-context, and customer IDs can be copied from the Customers workspace.

## Scalability boundary and next architecture
This is a local bounded reference implementation, not a million-user benchmark. The database aggregate and pair enumeration must be moved to an offline compute tier for large retailer catalogs; use partitioned incremental item/pair counts, sparse top-neighbor store, model registry with signed metadata and atomic distributed version pointer, cached read-only model per worker, distributed feature service, authenticated tenant scope and rate limits. Serve precomputed top-N across horizontal workers with hot-cache/DB fallbacks; test p95/p99 latency, saturation, invalidation, load shedding, and recommendation quality on real data before claiming production readiness. Current live SQL lookup and per-request JSON parsing are intentional local implementation limits.
