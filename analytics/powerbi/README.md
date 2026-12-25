# RetailIQ Power BI report construction

These are source templates for Power BI Desktop; they are not a compiled PBIX. Desktop execution is a separate acceptance gate. Use a new blank report, not an existing production semantic model.

## 1. Import verified snapshot

Use the CLI documented in docs/engineering/business-intelligence.md. Verify the snapshot before import. Keep folders outside the repository. One report file = one dataset/window/currency. Never combine different currencies.

1. Launch Power BI Desktop. Disable automatic relationship detection and auto date/time for the current file (File > Options and settings > Options > Current File > Data Load).
2. Home > Transform data. Create a blank query named exactly `SnapshotFolder`. Open Advanced Editor, paste queries/SnapshotFolder.pq and replace the folder with the absolute verified snapshot path (no trailing backslash). This is a text query, not a table.
3. Create a blank query named `LoadCsv`, paste queries/LoadCsv.pq. This is a function, not a loaded table.
4. For each of Snapshot, DimDate, DimCustomer, DimProduct, FactSales, FactRFM, FactChurn, FactValue, FactRecommendation, ModelStatus: create a blank query with the exact name and paste its matching .pq file into Advanced Editor. Disable load for helper queries; load all ten tables. Close & Apply. All IDs must be text. Dates must be Date, historical money Fixed decimal, predicted quantities Decimal number. Empty model tables are normal.
5. In Model view manually create the eight active relationships in relationships.csv, dimension to fact, single direction, one-to-many. For one-row-per-customer snapshots choose many-to-one from fact side even when actual rows are unique. No direct fact-to-fact relationship. ModelStatus and Snapshot are disconnected on purpose.
6. Mark DimDate as date table using day. Do not link dates to predictive snapshots. Hide line_id, foreign keys from report view (keep customer_id in DimCustomer and product_id in DimProduct available for drill/filter). Optional: hide all raw numerical columns used only by measures. Disable implicit aggregation on ID/rank columns.

## 2. Measures and theme

In a **new** report, TMDL view: paste measures.tmdl into a new script, inspect the preview (only measures added to FactSales), Apply. If TMDL view is unavailable, use Modeling > New measure and add the expressions from measures.dax one at a time. Do not apply a replacement to an existing unrelated report. Format historical money to 4 decimals for reconciliation and rates as percentages. Expected gross is an approximate future-horizon prediction, not lifetime discounted cash flow. Score is affinity, not purchase probability.

Import RetailIQ-theme.json in View > Themes > Browse for themes (menu wording may vary). The theme uses the app's indigo/teal palette; use canvas #F1F5F9, white visual backgrounds, 12px padding, rounded corners, Segoe UI. Use page navigation buttons only after pages are created.

## 3. Build the report pages

Use the layouts in report-layout.md. Historical sales respond to date/product/customer/country filters. RFM and model pages show fixed snapshot results; do not sync historical date, product or country slicers to them. Do not imply that filtering history changes model scores. A shared customer dimension can filter both historical and snapshot subjects.

## 4. Acceptance and refresh

Open DAX Query View and run reconcile.dax with no filters: all ten deltas must be zero. Compare identified/repeat sale customer counts with the analytics/customer endpoint if applicable; verify RFM segment count and model predictions with the API. If the model is inactive, status must show unavailable and prediction KPI blank, never zero risk.

Save the report locally as RetailIQ_Phase8.pbix outside Git. For a new export, produce a new immutable directory; run Python verify first, then change SnapshotFolder and Refresh. All 10 queries must point to the same verified directory. Refresh is manual, not scheduled. Never overwrite individual CSVs during refresh. Repeat DAX reconciliation. Use a separate PBIX for another dataset/currency.

No Power BI Service publishing, row-level security, credentials, gateway setup, or incremental refresh is configured here. A report with real customer-level records must remain private.

Microsoft references:
- https://learn.microsoft.com/en-us/power-bi/transform-model/desktop-data-types
- https://learn.microsoft.com/en-us/power-bi/create-reports/desktop-report-themes
- https://learn.microsoft.com/en-us/power-bi/visuals/power-bi-line-chart (TMDL measure example)

Open executive-preview.html locally for a static executive layout example using the synthetic sample.
