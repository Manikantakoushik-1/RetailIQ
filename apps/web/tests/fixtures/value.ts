import { demoDataset, fixture } from './live-data.ts'
export const modelId = 'a'.repeat(64)
const evaluation = {
  n: 100,
  mae: 17.61,
  rmse: 22.63,
  mean_baseline_mae: 26.61,
  rate_baseline_mae: 55.72,
  actual_mean: 31.31,
  predicted_mean: 30.19,
  zero_outcomes: 35,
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
    currency: 'GBP',
    regularization: 0.01,
    validation: evaluation,
    test: evaluation,
  },
}
export const firstId = '9007199254740993'
export function valueFixture(url: URL): unknown {
  if (url.pathname.endsWith('/value/model')) return modelFixture
  if (url.pathname.endsWith('/value/predictions')) {
    const second = Boolean(url.searchParams.get('cursor'))
    return {
      model_id: modelId,
      dataset_slug: demoDataset.slug,
      as_of: url.searchParams.get('as_of'),
      horizon: 30,
      currency: 'GBP',
      items: Array.from({ length: second ? 1 : 25 }, (_, i) => ({
        customer_id: (BigInt(firstId) + BigInt((second ? 25 : 0) + i)).toString(),
        expected_gross: 40.5,
        historical_rate: 50,
        rfm: { recency_days: 20, frequency: 2, monetary: '-1.1000' },
      })),
      next_cursor: second ? null : 'next',
    }
  }
  return fixture(url)
}
