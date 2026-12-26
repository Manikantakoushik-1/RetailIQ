import { demoDataset, fixture } from './live-data.ts'
import { modelFixture as churn } from './churn.ts'
import { modelFixture as value } from './value.ts'
import { modelFixture as recommendations } from './recommendations.ts'
export const inventoryFixture = {
  dataset_id: demoDataset.id,
  dataset_slug: demoDataset.slug,
  currency: demoDataset.currency,
  latest_event_day: '2025-11-30',
  churn: { state: 'active', model: churn.model },
  value: { state: 'active', model: value.model },
  recommendations: { state: 'active', model: recommendations.model },
}
export const shiftFixture = {
  dataset_id: demoDataset.id,
  dataset_slug: demoDataset.slug,
  kind: 'churn',
  model_id: churn.model.model_id,
  as_of: '2025-12-01',
  start: '2025-10-02',
  status: 'ready',
  cohort_size: 100,
  features: [
    {
      feature: 'recency_days',
      training_mean: 10,
      training_scale: 2,
      cohort_mean: 12,
      standardized_shift: 1,
    },
    {
      feature: 'log_frequency',
      training_mean: 2,
      training_scale: 1,
      cohort_mean: 1,
      standardized_shift: -1,
    },
    {
      feature: 'signed_log_monetary',
      training_mean: 5,
      training_scale: 4,
      cohort_mean: 5,
      standardized_shift: 0,
    },
  ],
}
export function monitoringFixture(url: URL): unknown {
  if (url.pathname.endsWith('/model-monitoring')) return inventoryFixture
  if (url.pathname.endsWith('/feature-shift'))
    return { ...shiftFixture, kind: url.searchParams.get('kind') }
  return fixture(url)
}
