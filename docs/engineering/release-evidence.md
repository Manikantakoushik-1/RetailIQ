# Phase 10 — Real-data capstone and reproducible release evidence

The original roadmap ends at Phase 9. Phase 10 is an additive capstone:
normalize public historical data, reconcile the loaded dataset, measure offline
model performance against baselines, and publish an honest, reproducible
portfolio release. No new runtime dependencies, UI rewrite, schema migration,
public data endpoint, infrastructure replacement or paid cloud deployment.

## Source data and scope

Recommended first run: **UCI Online Retail**, Chen, D. (2015), UCI Machine
Learning Repository, https://doi.org/10.24432/C5BW33. The UCI source contains
historical UK retailer transactions between December 2010 and December 2011,
denominated in sterling. Alternative: Chen, D. (2012), **Online Retail II**,
https://doi.org/10.24432/C5CG6D, two years of historic transactions.
Both datasets are licensed CC BY 4.0 by UCI
(https://archive.ics.uci.edu/dataset/352/online+retail and
https://archive.ics.uci.edu/dataset/502/online+retail+ii).
Keep attribution, source link and transformation details in any published
evidence. License information applies to the dataset, not the RetailIQ code.

Obtain the original workbook from UCI. The ZIP does not include real transaction
data. Export worksheets to UTF-8 CSV outside the repo using Excel:
set InvoiceDate column custom display format to yyyy-mm-dd hh:mm:ss; retain the
original eight column headings and their order; do not reorder rows or convert
identifiers to scientific notation. Confirm CSV is comma-delimited, not a
locale-specific semicolon format. Online Retail uses
InvoiceNo,StockCode,Description,Quantity,InvoiceDate,UnitPrice,CustomerID,Country.
The Online Retail II workbook uses
Invoice,StockCode,Description,Quantity,InvoiceDate,Price,Customer ID,Country.
If your export does not match those exact headings, inspect source and fix the
export (do not arbitrarily relabel a different dataset).

Supply one CSV for Online Retail; for II supply one or two distinct,
chronologically ordered, non-overlapping worksheets using --source first.csv
second.csv. Never append overlapping exports of the same data. Source hashes
identify input bytes, not a certified data source. Source values are treated as
UK local time and converted to UTC; --date-format iso, dmy and mdy are explicit.
Ambiguous/nonexistent local times are rejected, not guessed.

## Data policy and lineage

- Default scope merchandise: five-digit stock code plus optional letter suffix.
  Excludes other codes (postage, service charges, adjustments and possibly some
  legitimate nonstandard products). This is a reproducible **filtered** dataset,
  not an assertion of the retailer's full booked revenue.
- Optional scope all retains valid nonstandard stock codes and therefore may
  include service charges. In both scopes standard six-digit invoice numbers or
  cancellation-prefixed forms are required. Negative quantities are retained
  as positive-magnitude returns only when the invoice is cancellation-coded;
  mismatches are rejected rather than inferred. Negative prices, invalid
  quantity, missing required fields and conflicting invoice signatures are
  excluded and counted. Zero-price valid lines remain.
- Anonymous customers remain anonymous; numeric customer IDs exported as e.g.
  17850.0 normalize to 17850. No invented IDs, categories or demographics.
- Stock codes uppercase; choose the lexicographically smallest nonempty
  description per stock code across accepted input. Count products with
  inconsistent descriptions. No category inference, no asserted completeness.
- All eligible repeated lines are retained: the source has no stable line
  identifier, so identical-looking transaction rows cannot safely be deduplicated.
  Deterministic new line IDs use the versioned source identity and global input
  row ordinal. The dataset slug includes ordered source SHA256s and explicit
  policy. A different input or policy produces a new dataset, not a silent
  replacement of an old dataset.
- SQLite staging keeps fact rows off the Python heap. One globally consistent
  dimension set is used across all batches; entire accepted invoice groups
  with mutually inconsistent signatures are excluded. Rejection reasons
  reconcile with source total. An individually invalid line is excluded but other
  valid lines of the same invoice can remain; this is not full-invoice accounting.
- 512 MiB combined source and 1.2 million input rows maximum; bounded batches
  of at most 10,000 rows and 8 MiB use the existing validated import contract.
  Verification retains dimension signatures in memory, not all fact rows.
  Temporary disk space is required for SQLite staging and normalized CSV files.
- Bundle publication uses a temporary sibling directory and a final rename;
  existing bundle/evidence paths are refused. Manifest records SHA256, source
  accounting, fixed-decimal amounts, line/order/customer/product counts and
  time range. Hashing detects accidental corruption, not malicious replacement.
  Verify fully before importing. Do not edit manifest or batches.
- Existing ingestion commits each individual batch in a transaction and checks
  dataset metadata and row identities. A multi-batch failure may leave a prefix
  imported; retry the same manifest, not a reconstructed subset. Idempotent
  batch replay resumes work. Prevent concurrent imports/training against the
  same dataset. Unexpected previous batches are refused.
- The release verifier uses the existing read-only repeatable-read snapshot
  and checks the exact expected batch set, accepted counts, gross/returns/net
  and order/line/unit/customer/product/anonymous counts and event bounds
  against manifest. It is aggregate reconciliation, not a forensic per-row audit.
  Only publish evidence after successful reconciliation.

## Operational commands

Use the **local development** profile, not an internet-facing deployment or
Phase 9's separate private database. The offline CLI refuses non-loopback
PostgreSQL hosts. The API remains read-only. Keep source CSV, bundles, evidence
and model registries outside Git (existing artifact ignore rules apply).
The script does not download datasets, change credentials or train automatically.

For a large import, temporarily raise statement timeout in this PowerShell
session only; do not relax the running API limits. Close the session or restore
the prior value after the offline work.

```powershell
$env:DB_STATEMENT_TIMEOUT_MS = "120000"
```

The existing UI limits interactive windows to 366 days. For the one-year data,
use 2010-12-01 to 2011-12-01 (exclusive) and then 2011-12-01 to 2011-12-10 for
the final observations. Whole-bundle evidence includes both, independent of
the 366-day analytics view limit.

## Temporal ML evaluation

After the bundle reconciles, predeclare cutoff dates before inspecting test
metrics. For full one-year Online Retail coverage, suggested churn/value plan:
train 2011-03-01, validation 2011-06-01, test 2011-09-01, observed-through
2011-10-01 (exclusive), 60-day feature lookback, 30-day outcome horizon.
No overlap among train/validation/test feature+label windows. These are proposed
dates, not proven coverage. Shortened/rejected data may fail model cohort
eligibility or event coverage. The existing model deliberately refuses
inadequate class balance, coverage, and excessive cohort sizes.

Use the existing supervised model CLI. Inspect model output before reporting
metrics. Churn uses logistic regression (not XGBoost) and compares Brier score
with prevalence baseline. Value uses ridge regression and compares MAE with
mean and historical-rate baselines, not lifetime value. Recommendations use
bounded item co-occurrence ranking, with popularity baseline and top-5 temporal
evaluation; not a deep neural network. Do not promise baseline improvement.

Real-data recommendation training has strict budgets (100,000 unique
order/customer/item tuples; 20,000 baskets; 1,000 items; 50 items per basket;
50,000 pairs). A full UCI year will likely exceed one or more. Try a **fixed**
short chronology, e.g. 2011-10-03 to 2011-10-04 training, 2011-10-04 to
2011-10-05 holdout. If refused due to catalog/basket or data budgets, record
"unavailable at this scope" and demonstrate the already verified synthetic
recommendation model separately. Do not select test dates based on best metrics,
discard wide baskets silently, or remove limits. A real-data scaled recommender
would need a separately approved catalog strategy/algorithm, redesigned budgets
and honest evaluation on the restricted catalog.

The report reads the active, integrity-validated local registry for the same
dataset ID and currency, verifies data_kind=observed, and includes model IDs,
plans, validation/test metrics where applicable or an explicit unavailable
status. It does not fit or score models itself, establish generalization to a
new retailer, or independently reproduce training from model parameters.
A user-supplied source can be mislabeled; the provenance manifest documents
what was declared, not independent verification that observations are genuine.
Do not publish synthetic fixture results under an observed-data label.

## Scaling, reproducibility and release sign-off

Phase 9 remains a private synthetic demonstration, not live customer SaaS.
No Redis, Kafka, managed cloud, million-user validation, or causal uplift
claims are added in this capstone. Report measured input and accepted rows,
coverage, costs/limits and latency alongside exact source/manifest fingerprints.
Never use raw customer IDs or raw data screenshots in public portfolio assets.
Manually inspect the evidence HTML, live app and test logs. For release, link
the project showcase, sanitized aggregate report and verified screenshots from
your existing README. Do not replace the existing README wholesale or publish
secrets, raw datasets, exports or model blobs. Tag/push only after reviewing
the commit and actual CI results.
