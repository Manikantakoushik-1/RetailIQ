# Phase 7 — Integrated Intelligence API and Customer 360

## Design

The original roadmap's API phase is an integration layer, because Phases 2–6 already supply the analytics, features, segments, trained models and model registries. Phase 7 adds canonical customer-level resources and the revenue alias without replacing prior routes. The existing product analytics route is retained. No schema migration, new model, dependency or public deployment is needed.

```mermaid
flowchart LR
  A[Customer profile dialog] --> B[Dataset-scoped canonical API]
  B --> C[Existing historical profile service]
  B --> D[Churn scoring shared with batch API]
  B --> E[Value scoring shared with batch API]
  B --> F[Recommendation ranker]
  C --> G[(PostgreSQL)]
  D --> G
  E --> G
  F --> G
  D --> H[Versioned churn registry]
  E --> I[Versioned value registry]
  F --> J[Versioned recommendation registry]
```

All paths are under `/api/v1/datasets/{slug}`.

| Method/path | Query | Response |
|---|---|---|
| GET /customers/{customer_id} | start, end, optional country | Existing CustomerProfile (RFM segment, activity, products) |
| GET /customers/{customer_id}/churn | as_of, model_id | model_id, dataset_slug, as_of, horizon, prediction |
| GET /customers/{customer_id}/value | as_of, model_id | Same envelope plus currency, single value prediction |
| GET /customers/{customer_id}/recommendations | model_id, limit (1–20) | Existing ranked page plus customer_id |
| GET /analytics/revenue | start, end, optional country | Same summary contract as /analytics/summary |
| GET /analytics/products | start, end, optional country and limit | Existing bounded product breakdown |

Read OpenAPI at http://127.0.0.1:8001/docs after restart. Existing model metadata routes remain the discovery mechanism. Model IDs are mandatory SHA-256 pins. The API scores only the requested customer with existing feature SQL and scoring, not by fetching batch pages. No fitting on requests. Customer ID is a positive decimal string (64-bit maximum), dataset scoped. Unknown/temporally ineligible customers are 404; a model may be missing or changed (409), query/cutoff invalid (422), or DB/artifact unavailable (503). All responses inherit local access guards and no-store; errors use request IDs. GET only. No public bind in staging/production; role-based tenant auth and rate limiting are future infrastructure.

## Time semantics and partial availability
- Profile has its own half-open UTC interval and optional country filter. RFM is a cohort-relative observed score, not a prediction.
- Churn/value share the model lookback window strictly before as_of and forecast horizon. They use full dataset history, not the optional profile country filter. Existing temporal coverage validation still applies.
- Recommendations have the artifact observation boundary and its own lookback, not arbitrary as_of. UI prevents reuse of recommendation results from a later boundary than the current profile cutoff; older results are labeled with their own date.
- The existing historical profile remains independent of predictions. In the dialog, Load intelligence triggers three independent metadata-plus-scoring requests with cancellation on unmount, customer/dataset/cutoff keyed caches, explicit empty/error states and refresh. Each endpoint is snapshot consistent internally; the three responses do not form one distributed atomic snapshot. No output fabricated if a model is missing or ineligible.
- The two synthetic model demo datasets remain distinct: `retail-churn-demo` has churn/value; `retail-recommendation-demo` has recommendations. Profile UI intentionally presents only models available for the selected dataset. A real imported dataset can have all three if trained separately with sufficient history.

## Verification
Automated real-PostgreSQL tests compare direct and batch scores, alias equality, request validation, dataset scoping, error envelopes, and corruption. React tests check on-demand calls, scope/identity, missing model, temporal gating and version conflict. Browser tests cover desktop light and 375px dark profile flows with axe. `scripts/verify-intelligence.py` compares canonical routes to old APIs using existing active synthetic models. No artificial business uplift claims.

## Scaling boundary
Direct lookups avoid scanning prediction pages, but model loading, per-customer history queries and full-cohort profile scoring remain bounded local operations. For large deployment: cached authenticated tenant/model serving, precomputed cohort features, separate online feature store, asynchronous offline training, model lifecycle management, load testing and observable latency budgets. No million-user capacity asserted.
