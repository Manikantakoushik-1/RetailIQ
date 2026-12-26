# Phase 14 — Evidence-based business insights

The private **Business insights** route builds an explainable decision brief from recorded transactions and, when applicable, an existing verified churn model. It is a deterministic hybrid of analytics, a learned logistic-regression classifier and versioned business-review rules; it is not an LLM chatbot, causal inference engine or automatic campaign system. It requires no external AI API, keys or new packages.

## API and execution

`GET /api/v1/datasets/{slug}/business-insights?start=YYYY-MM-DD&end=YYYY-MM-DD[&country=...]`

- Uses the existing private read/security boundary, request ID, no-store response and SQL error mapping.
- Validates inclusive start/exclusive end in UTC, at most 366 days, and a preceding equal-length window within supported dates. Country is an exact optional name.
- One repeatable-read transaction reads current/previous summaries, first/last line-backed dataset events, current identified/repeat customers and one leading net-revenue product. Aggregates reuse established definitions; no row-level customer identifier is returned.
- Amounts use exact PostgreSQL numeric totals and four-place decimal strings. Ratios round half-up to four places; a zero/nonpositive denominator becomes unavailable rather than a fake percentage. Sales returns are recorded in the window, not linked back to their original sale.
- Percentage net revenue change is shown only when both windows have line-backed activity, the dataset-wide recorded boundaries cover the combined range and the prior net revenue is positive. Recorded boundaries are sanity checks, not evidence of every day's import completeness. Countries may have narrower or missing coverage.
- Model inference is separate from the selected report start: the exclusive end date is the cutoff, the immutable active artifact is verified once, and features are computed from its trained lookback using the same serving vector and classification threshold. Cutoff must meet the artifact observation boundary and the latest recorded event sanity check. It never trains a model in a request.
- Country filters disable model inference because model training is dataset-wide. Missing, corrupt, unsupported-cutoff, fewer-than-20 and over-20,000 cohorts are explicit states. The latter returns the 20,001 sentinel instead of sampling. SQL failure is a safe HTTP 503. Ready model evidence includes version, data kind, threshold, cutoff, horizon, lookback and aggregate flag count/share; it discloses no coefficients or individual customer scores.

## Rule version: business-insights-v1

Rules use the same rounded four-place ratio displayed in the UI; stable order is operational review, model/customer/product review, opportunity. They are deliberately transparent working heuristics, not validated anomaly detection or guaranteed impact.

| Code | Condition | Investigation |
| --- | --- | --- |
| review_returns | Returns/gross >= 10%, or positive returns with zero gross | Review return exposure by product and country |
| revenue_decline | Comparable net change <= -10% | Review revenue, sale orders and returns |
| review_model_risk | Ready model; >= 25% of eligible customers cross the trained flag threshold | Inspect churn explanations and model quality |
| review_repeat_purchase | >= 20 identified sale customers; repeat share < 25% | Inspect segments and design small experiments |
| review_product_concentration | >= 20 sale orders; leading positive net-revenue product accounts for >= 50% of gross sales | Inspect assortment and availability |
| revenue_growth | Comparable net change >= 10% | Explore contributing factors without claiming causation |

The leading product is ranked by net revenue, not by gross sales; its share uses all matching gross sales as denominator. Anonymous orders are excluded from identified customer repeat share. Model risk is predicted inactivity, not observed churn. No rule trigger is not evidence that the business is healthy.

## Architecture and scale

The SPA lazy-loads this page, executes one cancellable scoped GET only after explicit Generate brief, checks date and dataset identity, exact amounts, derived ratios, model scope and rule order, then renders a responsive evidence table, KPI cards, review cards and independent model evidence. Changing filters clears the applied result. Existing modules remain the drill-down surfaces; their filters are selected separately.

Reuse database statement timeouts, pool and admission bounds from the private deployment. Product output and model rows are bounded, but database aggregation can still scan many qualifying transactions. This is not proof of million-user capacity; large workloads need measured preaggregations/materializations, background batch scoring and tenant-aware authorization before public rollout. No per-customer PII, outbound calls, prompt processing, account mutations, or automatic business actions.

## Verify and demonstrate

CI exercises the SQL parity against direct analytics and predictions, refusal and failure states, contract reconciliation and light/dark mobile accessibility. The authenticated Docker smoke seeds synthetic artifacts and proves the reported aggregate flags equal direct predictions. For a controlled demonstration, select `retail-demo` for 2025-01-01 to 2025-01-04 to inspect known sales and returns with comparison suppression. Select `retail-churn-demo` for 2025-10-01 to 2025-12-01 to demonstrate synthetic model evidence. No real-world model quality claim is made from synthetic data.
