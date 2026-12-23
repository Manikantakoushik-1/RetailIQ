import { demoDataset, fixture } from './live-data.ts'
export const modelId = 'a'.repeat(64)
const evaluation = {
  n: 100,
  positives: 40,
  auc: 0.75,
  average_precision: 0.68,
  f1: 0.6,
  brier: 0.19,
  baseline_brier: 0.24,
  tp: 30,
  fp: 30,
  tn: 30,
  fn: 10,
}
export const modelFixture = {
  model: {
    model_id: modelId,
    plan: {
      train: '2025-03-01',
      validation: '2025-06-01',
      test: '2025-09-01',
      observed_through: '2025-10-01',
      lookback: 60,
      horizon: 30,
      data_kind: 'synthetic',
    },
    train_n: 100,
    prevalence: 0.4,
    threshold: 0.5,
    validation: evaluation,
    test: evaluation,
  },
}
export const firstId = '9007199254740993'
export function churnFixture(url: URL): unknown {
  if (url.pathname.endsWith('/churn/model')) return modelFixture
  if (url.pathname.endsWith('/churn/predictions')) {
    const second = Boolean(url.searchParams.get('cursor'))
    return {
      model_id: modelId,
      dataset_slug: demoDataset.slug,
      as_of: url.searchParams.get('as_of'),
      horizon: 30,
      items: Array.from({ length: second ? 1 : 25 }, (_, i) => ({
        customer_id: (BigInt(firstId) + BigInt((second ? 25 : 0) + i)).toString(),
        probability: 0.7,
        flagged: true,
        rfm: { recency_days: 20, frequency: 2, monetary: '-1.1000' },
        contributions: [0.5, -0.2, 0.3],
      })),
      next_cursor: second ? null : 'next',
    }
  }
  return fixture(url)
}
