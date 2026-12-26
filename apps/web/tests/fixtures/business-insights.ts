import { demoDataset, fixture } from './live-data.ts'

export const insightWindow = {
  start: '2025-10-01',
  end: '2025-12-01',
  country: '',
  granularity: 'day' as const,
}
const metrics = (gross: string, returns: string, net: string, sales: number, refunds: number) => ({
  gross_sales: gross,
  return_amount: returns,
  net_revenue: net,
  sale_orders: sales,
  return_orders: refunds,
  transactions: sales + refunds,
  line_items: sales + refunds,
  units_sold: String(sales),
  units_returned: String(refunds),
  net_units: String(sales - refunds),
})
export const emptyMetrics = metrics('0.0000', '0.0000', '0.0000', 0, 0)
export const insightFixture = {
  rule_version: 'business-insights-v1',
  dataset_id: demoDataset.id,
  dataset_slug: demoDataset.slug,
  currency: 'GBP',
  start: insightWindow.start,
  end: insightWindow.end,
  country: null,
  timezone: 'UTC',
  previous_start: '2025-08-01',
  first_event_day: '2025-01-01',
  latest_event_day: '2025-11-30',
  current: metrics('100.0000', '20.0000', '80.0000', 25, 5),
  previous: metrics('100.0000', '0.0000', '100.0000', 20, 0),
  comparison: 'comparable',
  net_change_ratio: '-0.2000',
  return_ratio: '0.2000',
  identified_customers: 20,
  repeat_customers: 4,
  repeat_ratio: '0.2000',
  leading_product: {
    product_id: 'P1',
    name: 'Demo product',
    gross_sales: '60.0000',
    net_revenue: '50.0000',
    gross_share: '0.6000',
  },
  churn: {
    state: 'ready',
    cohort_size: 100,
    evidence: {
      model_id: 'a'.repeat(64),
      data_kind: 'synthetic',
      lookback_start: '2025-10-02',
      as_of: '2025-12-01',
      observed_through: '2025-10-01',
      horizon: 30,
      threshold: 0.5,
      flagged: 25,
      flagged_share: '0.2500',
    },
  },
  signals: [
    'review_returns',
    'revenue_decline',
    'review_model_risk',
    'review_repeat_purchase',
    'review_product_concentration',
  ],
}
export const emptyInsight = {
  ...insightFixture,
  country: 'Nowhere',
  current: emptyMetrics,
  previous: emptyMetrics,
  comparison: 'missing_activity',
  net_change_ratio: null,
  return_ratio: null,
  identified_customers: 0,
  repeat_customers: 0,
  repeat_ratio: null,
  leading_product: null,
  churn: { state: 'country_filtered', cohort_size: null, evidence: null },
  signals: [],
}
export function businessFixture(url: URL): unknown {
  if (!url.pathname.endsWith('/business-insights')) return fixture(url)
  return url.searchParams.get('country') === 'Nowhere' ? emptyInsight : insightFixture
}
