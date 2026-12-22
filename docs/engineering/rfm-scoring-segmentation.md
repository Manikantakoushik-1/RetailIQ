# Phase 3 / Module 3.2 — RFM scoring and customer segmentation

## Scope and architecture

This module builds descriptive customer intelligence over Module 3.1's
`rfm-v1` features. The scoring contract is `rfm-midrank-v1`. It makes no
machine-learning prediction, churn estimate or probability. There is no
schema migration, dependency change, data mutation or frontend change.

    dataset + UTC window + optional country
      -> eligible line-backed identified purchase cohort
      -> exact customer-level RFM and metrics
      -> three PostgreSQL peer-group window rankings
      -> ordered, mutually exclusive segment policy
      -> list / detail / distribution
      -> existing local-development read API boundary

All aggregations and ranking are pushed to PostgreSQL. No client-side
customer-wide sort or load-all query is used. The existing feature page
still aggregates only its bounded list of eligible customer IDs.

## Feature and cohort invariants

Inherit the exact window rules and per-customer metric meanings described in
customer-feature-engine.md: UTC half-open [start, end), strict dates,
1–366 days, optional exact order country. Cohort membership requires at least
one line-backed sale belonging to an identified customer in that scope.
Anonymous, return-only, inactive and line-less orders cannot create an
eligible customer. Returns reduce net monetary value but do not affect
recency/frequency. A zero-priced sale counts, and negative net revenue
remains signed. Never infer a refund's source order. No currency mixing.

The cohort is the **entire** eligible dataset/window/country, not a page or
segment. Detail, list and summary use identical ranking. A segment filter is
applied after ranking; a country/date change instead changes the cohort.

## Deterministic five-point scores

Orient the observed metric from least to most favorable:

- Recency: fewer elapsed days are better (equivalently later last sale date).
- Frequency: more distinct sale orders are better.
- Monetary: higher exact signed net revenue is better.

For any dimension let N be the cohort count, L the number of customers
strictly worse than the current one, and T the number equal to the current
value. T includes the customer itself.

    percentile = (L + T / 2) / N
    score = 1 + floor(5 * percentile)
          = 1 + floor(5 * (2L + T) / (2N))

PostgreSQL RANK() - 1 supplies L and COUNT(*) OVER (PARTITION BY value)
supplies T; COUNT(*) OVER () supplies N. Numeric casts before multiplication
and PostgreSQL div() yield exact integer bucket boundaries without binary
floating-point or rounded percentile comparisons. The scores are 1–5.
The score code concatenates R, F and M; total is their unweighted sum (3–15).
A singleton or completely tied dimension gets score 3, not artificial
best/worst labels. Equal metric values never split across score buckets.
Small or tied cohorts need not occupy every bucket.

For example, distinct ascending values 10, 20, 30, 40, 50 have scores
1, 2, 3, 4, 5; a totally tied cohort has score 3. The meaning is relative
to this cohort, not an absolute customer value threshold. A low monetary
score is relative, not necessarily negative net revenue.

## Segment taxonomy (first matching rule wins)

The following policy is exhaustive, deterministic and mutually exclusive:

| Segment | Rule in evaluation order |
| --- | --- |
| champions | R >= 4 and F >= 4 and M >= 4 |
| recent_repeat | R >= 4 and F >= 4 |
| recent_buyers | R >= 4 |
| less_recent_high_value | R <= 2 and M >= 4 |
| less_recent_repeat | R <= 2 and F >= 4 |
| less_recent_buyers | R <= 2 |
| mid_recency_repeat | F >= 4 (remaining R = 3) |
| mid_recency | All remaining scores (R = 3, F <= 3) |

The names describe relative observed behavior. "High value" means relatively
higher historical net revenue in the selected cohort, not lifetime value
or predicted profitability. All 125 possible R/F/M combinations are checked
against an independent reference policy in PostgreSQL. Every customer
has exactly one segment; all eight buckets are always returned in order,
including zero-count buckets.

## HTTP API

Prefix: `GET /api/v1/datasets/{slug}/customer-segments`.

| Endpoint | Query | Result |
| --- | --- | --- |
| prefix | start, end, country?, segment?, limit?, cursor? | Keyset page, ascending internal ID |
| prefix/summary | start, end, country? | Whole-cohort count, sale order count and signed net revenue; eight segment buckets |
| prefix/{customer_id} | start, end, country? | One eligible customer's globally scored feature record |

Scope: dataset_slug, currency, start, end, country, timezone, feature_version,
scoring_version. Each scored item retains Module 3.1's RFM, dates, metrics and
average sale order value; adds scores (recency, frequency, monetary, total,
code), segment and cohort_size. Page also returns limit, segment, next_cursor.
Empty pages contain no scored rows; use summary for overall cohort_size.
Amounts are exact decimal strings and IDs remain canonical decimal strings.
Bucket totals reconcile to the cohort, not the entire business dashboard
(which includes anonymous and/or ineligible transactions).

Page size 1–100, default 25. Keyset cursor is bounded and scoped to scoring
version, dataset, window, country and segment; limit may change. Cross-resource
or cross-filter tokens fail with 400. Invalid dates/segment/IDs/query fields
return 422, absent dataset or ineligible detail 404, database errors 503.
Reuse request correlation ID, sanitized error response and no-store on
successful responses. No raw source customer ID or writes. The cursor
is a continuation mechanism, not an authentication credential.

## Example with the fictional retail-demo sample

Window 2025-01-01 through 2025-01-04 exclusive. Identified eligible cohort
has one customer, R = 3 days, F = 1, M = GBP 15.2500. Scores are 3/3/3,
code 333, total 9, segment mid_recency. Summary: one customer, one sale order,
GBP 15.2500 net revenue; the seven other buckets are zero. The anonymous
sale is not part of the segmentation cohort.

## Consistency, scaling and production boundary

Each operation uses the existing read-only repeatable-read snapshot and
statement timeout. Dataset lookup and one aggregate/rank query are sufficient
for each page/detail/summary. Responses are bounded to 100 rows or eight
buckets, not the database work: each request recomputes ranks across the
full eligible cohort; PostgreSQL may need large sorts and temporary space.
Keyset pagination prevents OFFSET growth, not full-cohort ranking cost.
Separate requests have separate snapshots, so a concurrent import may change
eligibility, rank scores, distribution and page membership. Event-time bounds
are not immutable historical revisions (late-arriving events can alter them).

For large production workloads, benchmark representative skew and datasets;
use partitioned transaction storage, incrementally maintained customer RFM
aggregates, versioned immutable materialized score snapshots per supported
cohort, cohort/segment indexes, background workers and bounded concurrency.
Publish snapshots atomically; keyset cursor must bind snapshot revision.
Authentication, tenant authorization, data retention, aggregate cache
invalidation, observability and load tests remain necessary before public
deployment. No million-user throughput claim or production deployment is
made. This module is dev/test loopback-only, as in Module 3.1.

## Verification

Run the existing 13 quality checks and 46 contrast checks. Added tests cover
input validation, exhaustive segment policy, PostgreSQL scores against a
Python integer oracle, pagination/filter invariance, singleton/all-tied,
signed zero/negative and high-precision monetary values, empty cohorts,
country and historical scope, summary conservation, cursor separation,
dataset isolation, no-store, local-only access, sanitized errors, and bounded
SELECT count. Existing feature endpoints and frontend regressions remain
in the full suite. Live check plus database stop/restart are separate.
