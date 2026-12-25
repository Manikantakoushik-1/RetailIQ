# Premium 16:9 report layout (1280 × 720)

Use actual exported results only. Header at y=16, footer at y=680, canvas background #F1F5F9. Header: RetailIQ logo text, page title, Snapshot Label, navigation. Use four KPI cards at y=94, widths 300 each, x=16/332/648/964. Content starts y=210. Keep white cards, dark text, 16px gaps. Color positive and negative data by meaning, not merely by sign; add direct labels/tooltips.

## Page 1 — Executive overview
- Cards: Net Revenue, Gross Sales, Return Amount, Sale Orders.
- Left (x16, y210, w760, h260): line, DimDate[day] by Net Revenue. Show missing sales as zero.
- Right (x792, y210, w472, h260): horizontal bars, FactSales[country] by Net Revenue; blank = unknown.
- Bottom left: Units Sold, Units Returned, Average Sale Order Value.
- Bottom right: Identified Sale Customers, Repeat Customer Rate.
- Date slicer uses DimDate[day], optional country slicer uses FactSales[country].
- No hard-coded currency sign. Render currency from Snapshot.

## Page 2 — Customer segmentation
- Cards: RFM Customers, RFM Net Revenue, Average Recency Days, Repeat Customer Rate (if shown, label this last card as historical whole-window, not dynamically segmented).
- Left: horizontal bars FactRFM[segment] by RFM Customers.
- Right: FactRFM[segment] by RFM Net Revenue.
- Bottom: detail table customer_id, segment, recency_days, frequency, monetary, three RFM scores.
- Slicer: FactRFM[segment] for RFM visuals only. Disable interaction with historical cards.
- Fixed reporting window and cutoff, no date or country slicers.

## Page 3 — Churn and retention
- Cards: Churn Scored Customers, Flagged Customers, Flagged Customer Rate, Average Churn Probability.
- Left: bar chart flagged 0/1 by Churn Scored Customers; rename visible category labels with legend or table annotation (0 not flagged; 1 flagged).
- Right: table customer_id, probability, flagged sorted by probability descending; conditional formatting on probability, no claim of certainty.
- Bottom: ModelStatus filtered kind=churn including status, model_id, as_of, horizon, lookback.
- Slicer: DimCustomer[customer_id]. No historical date/product/country filters.

## Page 4 — Customer value
- Cards: Value Scored Customers, Predicted Horizon Gross, Average Predicted Gross, Historical Horizon Baseline.
- Left: clustered bar chart per customer expected_gross vs historical_rate, top 15 by expected_gross.
- Right: table customer_id, expected_gross, historical_rate.
- Bottom: ModelStatus filtered kind=value; display horizon in days. Forecast is gross spend within the model horizon, not net revenue or lifetime profit.
- Slicer: DimCustomer[customer_id].

## Page 5 — Product and recommendation intelligence
- Cards: Net Revenue, Units Sold, Recommendation Customers With Results, Recommendation Rows. Label the first two historical and the latter two snapshot.
- Left: top products by Net Revenue, DimProduct product_id/name, sort by Net Revenue. Distinct order counts are nonadditive across products.
- Right: top recommended products by Recommendation Rows, label fixed model date and mode.
- Bottom: table FactRecommendation customer_id, product_id, rank, score, mode; ModelStatus filtered kind=recommendations.
- Product and customer slicers may filter both; no synced date/country slicers. A separate historical date slicer must have interactions disabled on recommendations.
- Score is similarity, not conversion probability. Cold-start results are valid popularity fallback.

## Page 6 — Data quality
- Show Snapshot row and ModelStatus rows, dataset, currency, date bounds, source UTC, generated timestamp, model versions/horizons/counts.
- Table of historical measures versus Snapshot expected totals. Use reconcile.dax as the acceptance check.
- Empty snapshot: historical totals 0, ratios/averages blank. Inactive model: no result rows, status unavailable, predicted KPIs blank.
